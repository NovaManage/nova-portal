/*
 * Permissions: a part's data is hidden in the database too, on every page (security review H2, Nov 2026).
 * Step 13 of the pages-and-parts migrations: apply after 2026-11-25-permissions-review-fixes.sql.
 *
 * Some parts are columns of a table another part owns, and row level security can't hide a column:
 *   - Policies › Money and accruals: a policy's premium, taxes and fees, expected and actual refund,
 *     each property's share of the premium, and a renewal's premium today (incumbent_premium);
 *   - Claims › Amounts (reserve, paid, deductible) and Claims › Adjuster contact (email, phone);
 *   - NTQ and legal cases › Balances and ledger (balance at the NTQ, owed now, rent, paid since the
 *     NTQ) and › Tenant identity (whether Rent Manager has the SSN and date of birth).
 * Until now these were stripped on the page that owned them only, and anyone who could read the
 * table read them straight from the database or saw them on other pages. Now:
 *   1. No signed-in session can read those columns from their tables (column privileges).
 *   2. Each table has a twin view, <table>_seen (security_invoker: the person's row rules and property
 *      limit hold), with every column, the hidden ones read through private.hidden_<table>(id), which
 *      gives each value only to someone who holds its part (or to the server's own client). The app
 *      reads these views; writes still go to the tables.
 *   3. Every other view that showed one of those columns reads it the same way, so a premium is never
 *      on Overview, Renewals, Analytics or anywhere else for someone without Money and accruals. Each
 *      rewritten view is proven to return exactly what it returned before for the server's client.
 *   4. The money tables (payments, accruals, financing) are read only with Money and accruals as well.
 *   5. The change log and a case's activity text follow the same parts: v_change_log hides a hidden
 *      column's before and after (and every money-table row), and collections_events_seen hides the
 *      dollar figures in a case's activity from someone without Balances and ledger.
 */
begin;

do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 12) then
    raise exception 'Apply the pages-and-parts migrations in order: step 12 (2026-11-25-permissions-review-fixes.sql) first.';
  end if;
  if exists (select 1 from private.perm_migrations where step = 13) then
    raise exception 'Step 13 (2026-11-25-permissions-column-parts.sql) is already applied.';
  end if;
end $$;

-- Whether this request may see a part's data: the person holds the part, or it is the server's own client.
create or replace function private.shows(part text) returns boolean
language sql stable security definer set search_path = public as $$
  -- The request's own database role, from its claims (not the old profiles.role).
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
      or private.can(part, 'view');
$$;
revoke all on function private.shows(text) from public, anon;
grant execute on function private.shows(text) to authenticated, service_role;

-- The columns a part holds inside another part's table (lib/permissions/pages.ts COLUMN_PART, plus a
-- renewal's copy of the premium and a case's automatic reads).
create table if not exists private.hidden_columns (tbl text not null, col text not null, part text not null, primary key (tbl, col));
revoke all on private.hidden_columns from public, anon, authenticated;
truncate private.hidden_columns;
insert into private.hidden_columns values
  ('policies', 'total_premium', 'insurance.policies.money'),
  ('policies', 'taxes_and_fees', 'insurance.policies.money'),
  ('policies', 'expected_refund', 'insurance.policies.money'),
  ('policies', 'actual_refund_amount', 'insurance.policies.money'),
  ('policy_allocations', 'premium', 'insurance.policies.money'),
  ('renewal_cycles', 'incumbent_premium', 'insurance.policies.money'),
  ('claims', 'reserve_amount', 'insurance.claims.amounts'),
  ('claims', 'paid_amount', 'insurance.claims.amounts'),
  ('claims', 'deductible', 'insurance.claims.amounts'),
  ('claims', 'adjuster_email', 'insurance.claims.adjuster'),
  ('claims', 'adjuster_phone', 'insurance.claims.adjuster'),
  ('collections_cases', 'balance_at_ntq', 'collections.cases.balances'),
  ('collections_cases', 'owed_now', 'collections.cases.balances'),
  ('collections_cases', 'rent', 'collections.cases.balances'),
  -- The automatic reads (auto) hold the SSN and date-of-birth flags and what was paid since the NTQ:
  -- given whole only with both parts; otherwise without the keys of the part they lack.
  ('collections_cases', 'auto', 'collections.cases.balances');

-- A case's automatic reads, without the keys of the parts this request doesn't hold.
create or replace function private.seen_case_auto(a jsonb) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when a is null then null else
    a - (case when private.shows('collections.cases.identity') then '{}'::text[] else array['ssn', 'dob'] end)
      - (case when private.shows('collections.cases.balances') then '{}'::text[] else array['paid_since_ntq'] end) end;
$$;
revoke all on function private.seen_case_auto(jsonb) from public, anon;
grant execute on function private.seen_case_auto(jsonb) to authenticated, service_role;

-- One function per table: a row's hidden columns (one row of its own type), each null without its part.
do $$
declare t text; ret text; sel text;
begin
  for t in select distinct tbl from private.hidden_columns loop
    select string_agg(format('%I %s', h.col, format_type(a.atttypid, a.atttypmod)), ', ' order by a.attnum),
           string_agg(case when h.col = 'auto' then 'private.seen_case_auto(x.auto)'
                           else format('case when private.shows(%L) then x.%I end', h.part, h.col) end, ', ' order by a.attnum)
      into ret, sel
      from private.hidden_columns h join pg_attribute a on a.attrelid = format('public.%I', t)::regclass and a.attname = h.col
     where h.tbl = t;
    execute format('drop type if exists private.%I cascade', 'hidden_' || t || '_t');
    execute format('create type private.%I as (%s)', 'hidden_' || t || '_t', ret);
    execute format('grant usage on type private.%I to authenticated, service_role', 'hidden_' || t || '_t');
    execute format('create or replace function private.%I(rid uuid) returns private.%I language sql stable security definer '
      || 'set search_path = public as $f$ select row(%s)::private.%I from public.%I x where x.id = rid $f$',
      'hidden_' || t, 'hidden_' || t || '_t', sel, 'hidden_' || t || '_t', t);
    execute format('revoke all on function private.%I(uuid) from public, anon', 'hidden_' || t);
    execute format('grant execute on function private.%I(uuid) to authenticated, service_role', 'hidden_' || t);
  end loop;
end $$;

-- The twin views the app reads: every column, the hidden ones only with their part.
do $$
declare t text; cols text;
begin
  for t in select distinct tbl from private.hidden_columns loop
    select string_agg(case when h.col is null then format('t.%I', a.attname)
                           else format('h.%I::%s as %I', a.attname, format_type(a.atttypid, a.atttypmod), a.attname) end,
                      ', ' order by a.attnum)
      into cols
      from pg_attribute a left join private.hidden_columns h on h.tbl = t and h.col = a.attname
     where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0 and not a.attisdropped;
    execute format('drop view if exists public.%I', t || '_seen');
    execute format('create view public.%I with (security_invoker = on) as select %s from public.%I t '
      || 'left join lateral private.%I(t.id) h on true', t || '_seen', cols, t, 'hidden_' || t);
    execute format('revoke all on public.%I from anon', t || '_seen');
    execute format('grant select on public.%I to authenticated, service_role', t || '_seen');
  end loop;
end $$;

-- Every other view that shows a hidden column reads it the same way. Each is proven to give the
-- server's client exactly the rows it gave before.
do $$
declare v record; d text; m text[]; al text; h record; before_md5 text; after_md5 text; n int := 0;
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  for v in select distinct c.oid, c.relname
             from pg_depend dep join pg_rewrite r on r.oid = dep.objid join pg_class c on c.oid = r.ev_class
             join pg_class t on t.oid = dep.refobjid join pg_attribute a on a.attrelid = t.oid and a.attnum = dep.refobjsubid
             join private.hidden_columns hc on hc.tbl = t.relname and hc.col = a.attname
            where c.relkind = 'v' and c.relnamespace = 'public'::regnamespace and t.relnamespace = 'public'::regnamespace
              and c.relname not like '%\_seen' loop
    execute format('select md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from public.%I x', v.relname) into before_md5;
    d := pg_get_viewdef(v.oid);
    for m in select distinct regexp_matches(d, '(?:FROM|JOIN)\s+\(*(policies|policy_allocations|claims|renewal_cycles|collections_cases)(?:\s+(\w+))?', 'g') loop
      al := coalesce(m[2], m[1]);
      if upper(al) in ('ON', 'LEFT', 'RIGHT', 'JOIN', 'WHERE', 'GROUP', 'ORDER', 'CROSS', 'USING', 'FULL', 'INNER') then al := m[1]; end if;
      for h in select hc.col from private.hidden_columns hc where hc.tbl = m[1] loop
        d := regexp_replace(d, '\m' || al || '\.' || h.col || '\M',
               format('(private.%I(%s.id)).%I', 'hidden_' || m[1], al, h.col), 'g');
      end loop;
    end loop;
    execute format('create or replace view public.%I as %s', v.relname, d);
    execute format('alter view public.%I set (security_invoker = on)', v.relname);
    execute format('select md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from public.%I x', v.relname) into after_md5;
    if before_md5 is distinct from after_md5 then
      raise exception 'Rewriting % changed what it returns.', v.relname;
    end if;
    n := n + 1;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  raise notice '% views read hidden columns through their part.', n;
end $$;

-- The money tables: read only with Money and accruals too (whichever page shows them).
do $$
declare pol record;
begin
  for pol in select * from pg_policies where schemaname = 'public' and permissive = 'PERMISSIVE' and cmd = 'SELECT'
                and tablename in ('cash_events', 'accrual_entries', 'policy_finance_terms', 'finance_agreement_policies') loop
    execute format('alter policy %I on public.%I using ((%s) and (select private.can(''insurance.policies.money'', ''view'')))',
      pol.policyname, pol.tablename, pol.qual);
  end loop;
end $$;

-- A case's activity: its dollar figures only with Balances and ledger.
create or replace function private.hidden_collections_events(rid uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when private.shows('collections.cases.balances') then e.text
              else regexp_replace(e.text, '-?\$\s?[0-9][0-9,]*(\.[0-9]+)?', '$…', 'g') end
    from collections_events e where e.id = rid;
$$;
revoke all on function private.hidden_collections_events(uuid) from public, anon;
grant execute on function private.hidden_collections_events(uuid) to authenticated, service_role;
do $$
declare cols text;
begin
  select string_agg(case when a.attname = 'text' then 'private.hidden_collections_events(t.id) as text' else format('t.%I', a.attname) end,
                    ', ' order by a.attnum) into cols
    from pg_attribute a where a.attrelid = 'public.collections_events'::regclass and a.attnum > 0 and not a.attisdropped;
  drop view if exists public.collections_events_seen;
  execute format('create view public.collections_events_seen with (security_invoker = on) as select %s from public.collections_events t', cols);
end $$;
revoke all on public.collections_events_seen from anon;
grant select on public.collections_events_seen to authenticated, service_role;

-- A policy's history: what each action changed (its summary's dollar figures, and the policy's money
-- as it stood before) only with Money and accruals.
drop type if exists private.hidden_policy_actions_t cascade;
create type private.hidden_policy_actions_t as (summary text, prior jsonb);
grant usage on type private.hidden_policy_actions_t to authenticated, service_role;
create or replace function private.hidden_policy_actions(rid uuid) returns private.hidden_policy_actions_t
language sql stable security definer set search_path = public as $$
  select case when private.shows('insurance.policies.money') then row(a.summary, a.prior)::private.hidden_policy_actions_t
              else row(regexp_replace(a.summary, '-?\$\s?[0-9][0-9,]*(\.[0-9]+)?', '$…', 'g'),
                       a.prior - array['total_premium', 'taxes_and_fees', 'expected_refund', 'actual_refund_amount', 'premium'])
                     ::private.hidden_policy_actions_t end
    from policy_actions a where a.id = rid;
$$;
revoke all on function private.hidden_policy_actions(uuid) from public, anon;
grant execute on function private.hidden_policy_actions(uuid) to authenticated, service_role;
do $$
declare cols text;
begin
  select string_agg(case when a.attname in ('summary', 'prior') then format('h.%I', a.attname) else format('t.%I', a.attname) end,
                    ', ' order by a.attnum) into cols
    from pg_attribute a where a.attrelid = 'public.policy_actions'::regclass and a.attnum > 0 and not a.attisdropped;
  drop view if exists public.policy_actions_seen;
  execute format('create view public.policy_actions_seen with (security_invoker = on) as select %s from public.policy_actions t '
    || 'left join lateral private.hidden_policy_actions(t.id) h on true', cols);
end $$;
revoke all on public.policy_actions_seen from anon;
grant select on public.policy_actions_seen to authenticated, service_role;

-- The change log: a hidden column's before and after, and every money-table row, only with its part.
create or replace function private.hidden_change_log(rid bigint) returns table (old_value text, new_value text, row_snapshot jsonb)
language plpgsql stable security definer set search_path = public as $$
declare r change_log; hide text[];
begin
  select * into r from change_log c where c.id = rid;
  if r.id is null then return; end if;
  if r.table_name in ('cash_events', 'accrual_entries', 'policy_finance_terms', 'finance_agreement_policies')
     and not private.shows('insurance.policies.money') then
    return query select null::text, null::text, null::jsonb;
    return;
  end if;
  select coalesce(array_agg(h.col), '{}') into hide from private.hidden_columns h
   where h.tbl = r.table_name
     and not (private.shows(h.part) and (h.col <> 'auto' or private.shows('collections.cases.identity')));
  return query select case when r.field_name = any (hide) then null else r.old_value end,
                      case when r.field_name = any (hide) then null else r.new_value end,
                      case when r.row_snapshot is null then null else r.row_snapshot - hide end;
end;
$$;
revoke all on function private.hidden_change_log(bigint) from public, anon;
grant execute on function private.hidden_change_log(bigint) to authenticated, service_role;
do $$
declare d text := pg_get_viewdef('public.v_change_log'::regclass);
begin
  if position('c.old_value' in d) = 0 or position('c.new_value' in d) = 0 or position('c.row_snapshot' in d) = 0 then
    raise exception 'v_change_log is not as expected.';
  end if;
  d := replace(replace(replace(d, 'c.old_value', '(private.hidden_change_log(c.id)).old_value'),
         'c.new_value', '(private.hidden_change_log(c.id)).new_value'), 'c.row_snapshot', '(private.hidden_change_log(c.id)).row_snapshot');
  execute 'create or replace view public.v_change_log as ' || d;
  alter view public.v_change_log set (security_invoker = on);
end $$;

-- 1. No signed-in session reads a hidden column from its table (every other column stays readable).
do $$
declare t text; cols text;
begin
  for t in select distinct tbl from private.hidden_columns
           union select 'collections_events' union select 'change_log' union select 'policy_actions' loop
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into cols
      from pg_attribute a
     where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0 and not a.attisdropped
       and not exists (select 1 from private.hidden_columns h where h.tbl = t and h.col = a.attname)
       and not (t = 'collections_events' and a.attname = 'text')
       and not (t = 'change_log' and a.attname in ('old_value', 'new_value', 'row_snapshot'))
       and not (t = 'policy_actions' and a.attname in ('summary', 'prior'));
    execute format('revoke select on public.%I from authenticated', t);
    execute format('grant select (%s) on public.%I to authenticated', cols, t);
  end loop;
end $$;

-- Writing a hidden column needs Edit on its part (security review H5): saving a policy or a claim
-- without Money and accruals, Amounts or Adjuster contact never touches those columns. Only where
-- people type them (policies, property shares, claims): a case's balances come from Rent Manager and
-- a renewal's premium today is copied from the policy, both by the portal itself.
create or replace function private.guard_hidden_columns() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end; n jsonb := to_jsonb(new); h record;
begin
  if auth.uid() is null then return new; end if;
  for h in select col, part from private.hidden_columns where tbl = tg_table_name and col <> 'auto' loop
    -- A new row's zero is "not entered yet" (a policy's premium can't be empty).
    if (tg_op = 'INSERT' and n ->> h.col is not null and n ->> h.col !~ '^0+(\.0+)?$')
       or (tg_op = 'UPDATE' and (n -> h.col) is distinct from (o -> h.col)) then
      if not private.can(h.part, 'edit') then
        raise exception 'You may not change % here (it needs Edit on %).', replace(h.col, '_', ' '),
          (select label from perm_catalog where key = h.part);
      end if;
    end if;
  end loop;
  return new;
end;
$$;
do $$
declare t text;
begin
  for t in select unnest(array['policies', 'policy_allocations', 'claims']) loop
    execute format('drop trigger if exists %I on public.%I', t || '_guard_hidden', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function private.guard_hidden_columns()',
      t || '_guard_hidden', t);
  end loop;
end $$;

-- Nothing a signed-in person calls reads a hidden column with their own rights any more.
do $$
declare bad text;
begin
  select string_agg(n.nspname || '.' || p.proname, ', ') into bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and not p.prosecdef and p.prokind = 'f'
     and has_function_privilege('authenticated', p.oid, 'execute')
     and p.prosrc ~ '\m(total_premium|taxes_and_fees|expected_refund|actual_refund_amount|incumbent_premium|reserve_amount|paid_amount|adjuster_email|adjuster_phone|balance_at_ntq|owed_now)\M';
  if bad is not null then raise exception 'Functions that would read a hidden column as the person: %', bad; end if;
end $$;

insert into private.perm_migrations (step, name) values (13, '2026-11-25-permissions-column-parts.sql');

commit;
