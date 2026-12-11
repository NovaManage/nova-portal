/*
  The change log reads its hidden values once per query instead of three times per row.

  Why (owner, Dec 10 2026: "fix v_change_log"): v_change_log showed each change's before, after and
  row snapshot through private.hidden_change_log(c.id), called three times for every row of
  change_log. Each call read its row again and asked private.shows() about every hidden column of
  its table: about 70 ms a call for a signed-in person on the test project. The view groups the whole
  table, so even "limit 1" paid that for every row: with 15,630 changes it ran for most of an hour,
  the Change log page could not load, and test-security-review.sql ("every view answers") never
  finished. The live log grows by about 6,000 changes a year, so the page slowed down there too.

  What changes: nothing about who sees what. private.change_log_values() works out, once per query,
  which columns of each table this person may not see and whether they see Insurance money, then
  returns every change's before, after and snapshot with those taken out by the same rules as
  private.hidden_change_log (a money table's row empty without insurance.policies.money; a hidden
  column's before and after empty, and its key taken out of the snapshot). The view joins it by id
  to the rows of change_log its row level security lets this person read, so a row they cannot
  read is still never shown. hidden_change_log is dropped: nothing else called it.

  Checked before applying, on the test project in transactions that rolled back: for the test
  admin, editor, viewer and reviewer, the newest two changes of every table plus the 60 newest from
  tables with hidden columns or money (151 to 201 rows) gave the same before, after and snapshot from
  both functions, including the 28 the reviewer may not see. As the test admin, the Change log
  page's own query (12 months, newest first, 1,000 rows) answered in about 3.5 s, and the whole
  function over 15,630 changes in 1.7 s; before, "limit 1" did not finish in 50 s.

  Apply on the test project and then the live project, and run check-security.sql after each.
*/

create or replace function private.change_log_values()
returns table (id bigint, old_value text, new_value text, row_snapshot jsonb)
language sql stable security definer set search_path = public as $$
  -- Which columns of each table this person may not see, and whether they see Insurance money: asked
  -- once for the whole query, not once per row. Both are "materialized": left to the planner, they were
  -- folded into the join and asked again for every change (38 s for 15,630 changes instead of 1.7 s).
  with hide as materialized (
    select h.tbl, array_agg(h.col) as cols from private.hidden_columns h
     where not (private.shows(h.part) and (h.col <> 'auto' or private.shows('collections.cases.identity')))
     group by h.tbl
  ), money as materialized (
    select private.shows('insurance.policies.money') as ok
  )
  select c.id,
         case when c.table_name in ('cash_events', 'accrual_entries', 'policy_finance_terms', 'finance_agreement_policies') and not m.ok then null
              when c.field_name = any (coalesce(x.cols, '{}')) then null else c.old_value end,
         case when c.table_name in ('cash_events', 'accrual_entries', 'policy_finance_terms', 'finance_agreement_policies') and not m.ok then null
              when c.field_name = any (coalesce(x.cols, '{}')) then null else c.new_value end,
         case when c.table_name in ('cash_events', 'accrual_entries', 'policy_finance_terms', 'finance_agreement_policies') and not m.ok then null
              when c.row_snapshot is null then null else c.row_snapshot - coalesce(x.cols, '{}') end
    from change_log c cross join money m left join hide x on x.tbl = c.table_name
$$;
revoke all on function private.change_log_values() from public, anon;
grant execute on function private.change_log_values() to authenticated, service_role;

-- The view itself: the same columns and grouping, its values from the join instead of the per-row calls.
do $$
declare d text := pg_get_viewdef('public.v_change_log'::regclass);
begin
  if position('(private.hidden_change_log(c.id)).old_value' in d) = 0 or position('(private.hidden_change_log(c.id)).new_value' in d) = 0
     or position('(private.hidden_change_log(c.id)).row_snapshot' in d) = 0 or position('FROM change_log c' in d) = 0 then
    raise exception 'v_change_log is not as expected.';
  end if;
  d := replace(replace(replace(d, '(private.hidden_change_log(c.id)).old_value', 'v.old_value'),
         '(private.hidden_change_log(c.id)).new_value', 'v.new_value'), '(private.hidden_change_log(c.id)).row_snapshot', 'v.row_snapshot');
  d := replace(d, 'FROM change_log c', 'FROM change_log c JOIN private.change_log_values() v ON v.id = c.id');
  execute 'create or replace view public.v_change_log as ' || d;
  alter view public.v_change_log set (security_invoker = on);
end $$;

drop function private.hidden_change_log(bigint);
