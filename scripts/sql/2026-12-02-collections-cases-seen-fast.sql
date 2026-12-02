/*
  collections_cases_seen, the same rows and columns, worked out once per read instead of once per row.

  Written and applied Nov 24 2026; dated after 2026-11-25-permissions-column-parts.sql and the files
  after it, which it builds on, so this folder still applies in order.

  Why: the twin view joined private.hidden_collections_cases(t.id) for every case, and that function
  asked private.shows() three times and private.seen_case_auto() (which asks twice more) for each row:
  five permission look-ups per case. The open cases took 0.45–1.6 seconds to read, the whole list over
  a second, on every collections page and in the menu's status line on every page (owner, Nov 24 2026:
  "fix the collections view slowdown").

  What changes: only how the view gets its hidden columns. private.hidden_collections_cases_all()
  asks whether this request holds Balances and Identity once, then gives every case's hidden columns,
  each null (or the auto keys removed) exactly as before. The view joins it by id to the table read
  with the person's own rights (security_invoker), so the rows are the person's rows as before: the
  function's rows for any case they may not see never meet a row of theirs. Who sees what is unchanged;
  private.hidden_collections_cases(rid) stays as it was for anything that calls it.

  If the generator in 2026-11-25-permissions-column-parts.sql is ever run again, it rebuilds this view
  the old way: run this file again after it.

  Checked before applying: on the test project, every row and column of the view, the open cases and
  all of them, hashed identically before and after for every profile there (admin, editor, viewer,
  reviewer, tech and the others) and the service role. Open cases as admin: 365 ms before, 7 ms after;
  every case: 1,511 ms before, 13 ms after. Someone limited to certain properties gains little: their
  time is the table's own property rule (collections_cases_scope, private.rm_code_ok per row).
*/

-- Every case's hidden columns, for whoever is asking: their parts looked up once. `materialized` is
-- what makes it once: without it Postgres folds the CTE into the query and asks again for every row
-- (tried: no faster than before).
create or replace function private.hidden_collections_cases_all()
returns table (id uuid, balance_at_ntq numeric, owed_now numeric, rent numeric, auto jsonb)
language sql stable security definer set search_path = public as $$
  with p as materialized (
    select private.shows('collections.cases.balances') as balances,
           private.shows('collections.cases.identity') as identity
  )
  select x.id,
         case when p.balances then x.balance_at_ntq end,
         case when p.balances then x.owed_now end,
         case when p.balances then x.rent end,
         -- As private.seen_case_auto: without the SSN and date-of-birth flags lacking Identity,
         -- without what was paid since the NTQ lacking Balances.
         case when x.auto is null then null else
           x.auto - (case when p.identity then '{}'::text[] else array['ssn', 'dob'] end)
                  - (case when p.balances then '{}'::text[] else array['paid_since_ntq'] end) end
    from public.collections_cases x cross join p;
$$;
revoke all on function private.hidden_collections_cases_all() from public, anon;
grant execute on function private.hidden_collections_cases_all() to authenticated, service_role;

-- The view, column for column as the generator writes it, joined to the function above by id.
do $$
declare cols text; ret text;
begin
  -- The function's declared types must be the table's (a change to a column's type fails here, not silently).
  select string_agg(format('%s', format_type(a.atttypid, a.atttypmod)), ',' order by a.attnum) into ret
    from pg_attribute a
   where a.attrelid = 'public.collections_cases'::regclass and a.attname in ('balance_at_ntq', 'owed_now', 'rent', 'auto');
  if ret <> 'numeric,numeric,numeric,jsonb' then
    raise exception 'collections_cases hidden column types changed (%): update hidden_collections_cases_all first', ret;
  end if;

  select string_agg(case when h.col is null then format('t.%I', a.attname)
                         else format('h.%I::%s as %I', a.attname, format_type(a.atttypid, a.atttypmod), a.attname) end,
                    ', ' order by a.attnum)
    into cols
    from pg_attribute a left join private.hidden_columns h on h.tbl = 'collections_cases' and h.col = a.attname
   where a.attrelid = 'public.collections_cases'::regclass and a.attnum > 0 and not a.attisdropped;
  execute format('create or replace view public.collections_cases_seen with (security_invoker = on) as select %s '
    || 'from public.collections_cases t left join private.hidden_collections_cases_all() h on h.id = t.id', cols);
end $$;

revoke all on public.collections_cases_seen from anon;
grant select on public.collections_cases_seen to authenticated, service_role;
