/*
 * What our renewals show: two guards from the reviews of 2026-12-20 (owner, Dec 2 2026).
 *
 *   renewal_learnings_read   reading a look at the renewals needs View on Our standards AND View on the renewals'
 *                            quotes: its facts carry every renewal's decision notes and the brokers' answers, which
 *                            are Quotes' (making one already needed both).
 *   decide_learning_suggestion
 *                            records a decision on one suggestion only while it is still open (or, to take a claim
 *                            back after a change failed, only while it is still as claimed), in one statement. Two
 *                            people deciding the same suggestion at once used to overwrite each other, and one
 *                            "add" could be applied twice. It runs as the person asking (security invoker), so
 *                            row level security still decides who may.
 */
begin;

drop policy if exists renewal_learnings_read on public.renewal_learnings;
create policy renewal_learnings_read on public.renewal_learnings for select to authenticated
  using ((select private.can_any(array['insurance.renewals.standards'], 'view'))
     and (select private.can('insurance.renewals.quotes', 'view')));

create or replace function public.decide_learning_suggestion(p_learning uuid, p_suggestion text, p_from text, p_patch jsonb)
returns boolean
language sql security invoker set search_path = public, pg_temp as $$
  with changed as (
    update renewal_learnings l
       set suggestions = (select jsonb_agg(case when e->>'id' = p_suggestion then e || p_patch else e end order by n)
                            from jsonb_array_elements(l.suggestions) with ordinality as t(e, n))
     where l.id = p_learning
       and exists (select 1 from jsonb_array_elements(l.suggestions) e
                    where e->>'id' = p_suggestion and coalesce(e->>'status', 'open') = p_from)
    returning 1)
  select exists (select 1 from changed);
$$;
revoke all on function public.decide_learning_suggestion(uuid, text, text, jsonb) from public, anon;
grant execute on function public.decide_learning_suggestion(uuid, text, text, jsonb) to authenticated;

commit;
