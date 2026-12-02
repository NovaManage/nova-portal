/*
 * The weekly security check, run by the portal itself (owner, Nov 2026).
 *
 * The eleven rules of scripts/sql/check-security.sql become one database function,
 * private.security_check(), that returns each rule and what failed instead of stopping at the first.
 * Every Monday morning pg_cron calls /api/cron/security-check through public.cron_call (the path is
 * added to its fixed list here, with /api/cron/rm-properties, which was missing); the route runs the
 * check with the server's own client, keeps the result, and emails whoever holds the Overseer job
 * (Permissions › Jobs): "All 11 security checks pass", or exactly
 * which rule failed and what it found. While the last run failed, Home warns everyone who manages
 * permissions, until a run passes.
 *
 *   private.security_check()            the rules; the server only
 *   private.security_check_runs         each run and its result; no signed-in session reads it
 *   public.run_security_check(trigger)  runs it and keeps the result; the service role only
 *   public.security_check_recipients()  whoever holds the Overseer job; the service role only
 *   public.security_check_status()      the last run, for someone who manages permissions (Home)
 *
 * check-security.sql now asks this function, so the rules live in one place. A rule changes in a new
 * dated migration that replaces the function (and its number in the email, "All 11").
 *
 * Apply after the pages-and-parts migrations (it reads private.can, private.manages_permissions and
 * perm_catalog). The schedule is Mondays 12:15 UTC: 7:15 AM New York in winter, 8:15 AM in summer.
 */
begin;

-- The pages-and-parts migrations must be in (the check reads what they made).
do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 14) then
    raise exception 'Apply the pages-and-parts migrations first (step 14, 2026-11-25-permissions-make-ready.sql).';
  end if;
end $$;

-- (The column is "detail": plpgsql's own FOUND would shadow a column called found.)
drop function if exists private.security_check();
create or replace function private.security_check()
returns table (rule int, title text, ok boolean, detail text)
language plpgsql stable security definer set search_path = public, pg_catalog as $$
declare bad text; more text;
begin
  -- 1. Every table in public has row level security on.
  select string_agg(c.relname, ', ' order by c.relname) into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  rule := 1; title := 'Every table has row level security on'; ok := bad is null;
  detail := case when bad is null then null else 'Tables without row level security: ' || bad end; return next;

  -- 2. Every view has security_invoker = on.
  select string_agg(c.relname, ', ' order by c.relname) into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'v'
     and not coalesce(c.reloptions::text[] @> array['security_invoker=on'], false);
  rule := 2; title := 'Every view runs as the person reading it (security_invoker)'; ok := bad is null;
  detail := case when bad is null then null else 'Views without security_invoker: ' || bad end; return next;

  -- 3. anon holds nothing outside the syd_* board.
  select string_agg(distinct table_name, ', ') into bad
    from information_schema.role_table_grants
   where table_schema = 'public' and grantee = 'anon' and table_name not like 'syd\_%';
  rule := 3; title := 'Signed-out visitors hold nothing outside the board'; ok := bad is null;
  detail := case when bad is null then null else 'anon holds privileges on: ' || bad end; return next;

  -- 4. A policy for signed-in people has the grant it needs.
  select string_agg(distinct p.tablename || ' (' || x.priv || ')', ', ') into bad
    from pg_policies p
    cross join lateral (select unnest(case p.cmd when 'ALL' then array['SELECT', 'INSERT', 'UPDATE', 'DELETE']
                                                 else array[p.cmd] end) as priv) x
   where p.schemaname = 'public' and p.tablename not like 'syd\_%'
     and not (p.tablename = 'portal_credentials' and x.priv = 'DELETE')
     and (p.roles && array['authenticated', 'public']::name[])
     and p.permissive = 'PERMISSIVE'
     and not has_table_privilege('authenticated', format('%I.%I', p.schemaname, p.tablename), x.priv)
     and not (x.priv in ('SELECT', 'UPDATE')
              and has_any_column_privilege('authenticated', format('%I.%I', p.schemaname, p.tablename), x.priv));
  rule := 4; title := 'Every rule has the grant it needs'; ok := bad is null;
  detail := case when bad is null then null else 'Policies whose grant is missing: ' || bad end; return next;

  -- 5. Nobody signed in can TRUNCATE.
  select string_agg(distinct table_name, ', ') into bad
    from information_schema.role_table_grants
   where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type = 'TRUNCATE';
  rule := 5; title := 'Nobody signed in can empty a table'; ok := bad is null;
  detail := case when bad is null then null else 'TRUNCATE is granted on: ' || bad end; return next;

  -- 6. Only the functions a signed-out visitor needs are callable signed out.
  select string_agg(p.proname, ', ' order by p.proname) into bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and has_function_privilege('anon', p.oid, 'execute')
     and p.proname not in ('claim_reset_link', 'invite_for_token', 'syd_key_ok');
  rule := 6; title := 'Signed-out visitors can call only what they need'; ok := bad is null;
  detail := case when bad is null then null else 'Callable signed out with the owner''s rights: ' || bad end; return next;

  -- 7. No payroll rule names the reviewer role or switch.
  select string_agg(distinct tablename, ', ') into bad
    from pg_policies
   where schemaname = 'public' and tablename like 'payroll\_%'
     and (coalesce(qual, '') || coalesce(with_check, '')) ~* '(reviewer|time_card_reviewer)';
  rule := 7; title := 'The time-card reviewer reads no payroll table'; ok := bad is null;
  detail := case when bad is null then null else 'The reviewer role or switch is named in a policy on: ' || bad end; return next;

  -- 8. Property limits: every table with a property-shaped column, the storage buckets.
  select string_agg(distinct c.table_name, ', ') into bad
    from information_schema.columns c
    join pg_class k on k.relname = c.table_name and k.relnamespace = 'public'::regnamespace and k.relkind in ('r', 'p')
   where c.table_schema = 'public'
     and c.column_name in ('property_id', 'location_id', 'property_short', 'aw_property_id', 'policy_id', 'case_id',
       'claim_id', 'recommendation_id', 'notice_id', 'cycle_id', 'quote_id', 'order_id', 'run_id', 'short_name',
       'location_key', 'tenant_id', 'property', 'property_name', 'building_id', 'allocation_id', 'letter_id',
       'review_id', 'entity_id')
     and c.table_name not in ('property_links', 'rm_session')
     and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.table_name
                       and p.policyname = c.table_name || '_scope' and p.permissive = 'RESTRICTIVE');
  detail := case when bad is null then null else 'Tables that ignore property limits: ' || bad end;
  select string_agg(id, ', ') into more from storage.buckets where id not in ('collections-docs', 'policy-documents');
  if more is not null then detail := concat_ws('. ', detail, 'Storage buckets with no property-limit decision: ' || more); end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                  and policyname = 'collections_docs_scope' and permissive = 'RESTRICTIVE') then
    detail := concat_ws('. ', detail, 'The collections-docs bucket ignores property limits');
  end if;
  if exists (select 1 from public.perm_catalog where limited_cap = 'part' and key = 'insurance.policies')
     and not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                      and policyname = 'policy_docs_scope' and permissive = 'RESTRICTIVE') then
    detail := concat_ws('. ', detail, 'The policy-documents bucket ignores property limits');
  end if;
  rule := 8; title := 'Every table and file follows a person''s property limit'; ok := detail is null; return next;

  -- 9. Rent Manager is the source of every property.
  select string_agg(c.table_name, ', ') into bad
    from information_schema.columns c
    join pg_class k on k.relname = c.table_name and k.relnamespace = 'public'::regnamespace and k.relkind in ('r', 'p')
   where c.table_schema = 'public' and c.column_name = 'property_id'
     and c.table_name not in ('compliance_inspections', 'compliance_work_orders', 'appwork_tub_orders',
       'compliance_tech_inspections', 'rm_properties')
     and not exists (
       select 1 from pg_constraint f
        where f.conrelid = k.oid and f.contype = 'f' and f.confrelid = 'public.properties'::regclass
          and f.conkey = array[(select attnum from pg_attribute where attrelid = k.oid and attname = 'property_id')]);
  detail := case when bad is null then null else 'property_id columns that don''t point at the property list: ' || bad end;
  if not exists (select 1 from pg_trigger where tgname = 'properties_source' and tgrelid = 'public.properties'::regclass) then
    detail := concat_ws('. ', detail, 'The property list no longer keeps Rent Manager as its source (trigger properties_source is missing)');
  end if;
  select string_agg(name, ', ' order by name) into more from public.properties
   where parent_property_id is null and rm_property_id is null and active;
  if more is not null then detail := concat_ws('. ', detail, 'Properties not tied to Rent Manager yet (Administration › Properties): ' || more); end if;
  rule := 9; title := 'Every property comes from Rent Manager'; ok := detail is null; return next;

  -- 10. Pages and parts decide every rule, not the older areas or the old role.
  select string_agg(distinct p.schemaname || '.' || p.tablename || ': ' || m[1], ', ') into bad
    from pg_policies p
    cross join lateral regexp_matches(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''),
                                      'private\.can\(''([a-z_.]+)''::text', 'g') m
    join public.perm_catalog c on c.key = m[1] and c.derived and c.kind = 'area' and c.source is not null
   where p.permissive = 'PERMISSIVE';
  detail := case when bad is null then null else 'Policies checking an older area instead of a page or part: ' || bad end;
  select string_agg(tablename || '.' || policyname, ', ') into more from pg_policies
   where (coalesce(qual, '') || coalesce(with_check, '')) ~* '(current_role_is|has_module|module_access)';
  if more is not null then detail := concat_ws('. ', detail, 'Policies reading the old role or module switch: ' || more); end if;
  -- Comments and quoted strings are taken out first, in one pass: private.shows mentions "the old
  -- profiles.role" in a comment, and this function holds these very words as its pattern.
  select string_agg(n.nspname || '.' || p.proname, ', ') into more
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and p.prokind = 'f'
     and p.proname not in ('current_role_is', 'has_module', 'handle_new_auth_user', 'guard_self_profile_edit')
     and regexp_replace(p.prosrc, '''([^'']|'''')*''|--[^\n]*|/\*([^*]|\*+[^*/])*\*+/', ' ', 'g')
         ~* '(current_role_is|has_module|module_access|\.role\M|role::text)';
  if more is not null then detail := concat_ws('. ', detail, 'Functions deciding by the old role: ' || more); end if;
  rule := 10; title := 'Pages and parts decide every rule'; ok := detail is null; return next;

  -- 11. A write needs Edit, an action or managing permissions; View never meets one.
  select string_agg(schemaname || '.' || tablename || '.' || policyname, ', ') into bad
    from pg_policies
   where schemaname in ('public', 'storage') and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ '''view''::text|sees_module\(|works_in_a_module\(';
  detail := case when bad is null then null else 'Write rules a read permission meets: ' || bad end;
  select string_agg(schemaname || '.' || tablename || '.' || policyname, ', ') into more
    from pg_policies
   where schemaname in ('public', 'storage') and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
     and roles && array['authenticated', 'public']::name[]
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) !~ '''edit''::text|''allow''::text|is_perm_admin\(';
  if more is not null then detail := concat_ws('. ', detail, 'Write rules that check no permission: ' || more); end if;
  rule := 11; title := 'Every write needs Edit on the part that owns it'; ok := detail is null; return next;
end $$;
revoke all on function private.security_check() from public, anon, authenticated;
grant execute on function private.security_check() to service_role;

-- Each run, kept so Home can say the last one failed, until one passes.
create table if not exists private.security_check_runs (
  id bigserial primary key,
  ran_at timestamptz not null default now(),
  trigger text not null default 'cron',
  ok boolean not null,
  results jsonb not null
);
revoke all on private.security_check_runs from public, anon, authenticated;
grant select, insert on private.security_check_runs to service_role;
grant usage, select on sequence private.security_check_runs_id_seq to service_role;

-- Runs the check and keeps the result. The service role only (the cron route, after CRON_SECRET).
create or replace function public.run_security_check(trigger text default 'cron')
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare res jsonb; good boolean; at timestamptz;
begin
  select coalesce(jsonb_agg(to_jsonb(r) order by r.rule), '[]'::jsonb), coalesce(bool_and(r.ok), false)
    into res, good from private.security_check() r;
  insert into private.security_check_runs (trigger, ok, results) values (coalesce(run_security_check.trigger, 'cron'), good, res)
    returning ran_at into at;
  -- A year of Mondays is plenty.
  delete from private.security_check_runs where ran_at < now() - interval '400 days';
  return jsonb_build_object('ok', good, 'ran_at', at, 'results', res);
end $$;
revoke all on function public.run_security_check(text) from public, anon, authenticated;
grant execute on function public.run_security_check(text) to service_role;

-- Who is told: whoever holds the Overseer job on Permissions › Jobs (owner, Nov 19 2026: The owner, through
-- the job). A person with an account while they are active, or the job's outside address. Never a
-- fixed address: change the job and the next Monday's email goes to its new holder.
create or replace function public.security_check_recipients()
returns setof text language sql stable security definer set search_path = public as $$
  select coalesce(case when p.active then p.email end, j.external_email)
    from job_assignments j left join profiles p on p.id = j.profile_id
   where j.job_key = 'overseer'
     and coalesce(case when p.active then p.email end, j.external_email) is not null;
$$;
revoke all on function public.security_check_recipients() from public, anon, authenticated;
grant execute on function public.security_check_recipients() to service_role;

-- The last run, for Home: only to someone who manages permissions; nothing for anyone else.
create or replace function public.security_check_status()
returns table (ran_at timestamptz, ok boolean, failed jsonb)
language sql stable security definer set search_path = public as $$
  select r.ran_at, r.ok,
         coalesce((select jsonb_agg(x) from jsonb_array_elements(r.results) x where not (x ->> 'ok')::boolean), '[]'::jsonb)
    from private.security_check_runs r
   where private.can('admin.permissions', 'edit')
   order by r.ran_at desc limit 1;
$$;
revoke all on function public.security_check_status() from public, anon;
grant execute on function public.security_check_status() to authenticated, service_role;

-- pg_cron's one way out: the fixed list (the seven paths as they were), with the morning Rent Manager
-- property read and the weekly check added.
create or replace function public.cron_call(path text, timeout_ms int default 290000)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  token text;
  base constant text := 'https://nova-realty-portal.vercel.app';
  req bigint;
begin
  if cron_call.path is null or cron_call.path not in (
    '/api/cron/renewal-reminders',
    '/api/cron/fingercheck-pull',
    '/api/cron/payroll-watch',
    '/api/cron/collections',
    '/api/cron/collections-import',
    '/api/cron/collections-dashboard',
    '/api/cron/compliance',
    -- The morning Rent Manager property read (trigger_rm_properties, 2026-11-18) was never on this
    -- list, so it was refused every day, on live too (owner, Nov 19 2026).
    '/api/cron/rm-properties',
    '/api/cron/security-check'
  ) then
    raise exception 'cron_call: not a scheduled job path';
  end if;

  update public.cron_calls c
     set status_code = r.status_code, error_msg = r.error_msg, settled_at = now()
    from net._http_response r
   where c.settled_at is null and c.request_id = r.id;

  update public.cron_calls set settled_at = now()
   where settled_at is null and called_at < now() - interval '1 hour';

  delete from public.cron_calls where called_at < now() - interval '30 days';

  select decrypted_secret into token from vault.decrypted_secrets where name = 'renewal_cron_secret';
  if token is null then raise exception 'renewal_cron_secret is not in the vault'; end if;
  select net.http_get(
    url := base || cron_call.path || '?source=postgres',
    headers := jsonb_build_object('Authorization', 'Bearer ' || token),
    timeout_milliseconds := timeout_ms
  ) into req;

  insert into public.cron_calls (path, request_id) values (cron_call.path, req);
end;
$$;
revoke execute on function public.cron_call(text, int) from public, anon, authenticated;

create or replace function public.trigger_security_check()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/security-check', 120000); end; $$;
revoke execute on function public.trigger_security_check() from public, anon, authenticated;

-- Mondays 12:15 UTC: 7:15 AM New York in winter, 8:15 AM in summer.
select cron.unschedule('security-check') where exists (select 1 from cron.job where jobname = 'security-check');
select cron.schedule('security-check', '15 12 * * 1', 'select public.trigger_security_check()');

commit;
