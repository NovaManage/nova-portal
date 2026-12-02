-- A policy's premium breakdown is saved in one go (owner, Nov 30 2026).
--
-- BP10000417's broker breakdown (17,672 + 23,916 = 41,588) was refused: "breakdown totals 34901.31
-- but premium is 41588.00". The portal saved each line on its own, and on a live policy the check
-- that the lines add up to the premium (assert_allocations_tie, deferred to the end of the
-- transaction) ran after the first line, with the second still on its old figure. Saved here in one
-- transaction, the check runs once, on the breakdown as entered.
--
-- Runs as the person (security invoker): row level security and the hidden-column guard decide as for
-- any edit. Only lines of the policy named are touched; a line id from another policy is refused.
create or replace function public.save_allocation_premiums(p_policy uuid, p_lines jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  l jsonb;
  n int;
begin
  for l in select * from jsonb_array_elements(p_lines) loop
    update policy_allocations
       set premium = nullif(l->>'premium', '')::numeric(14,2)
     where id = (l->>'id')::uuid and policy_id = p_policy;
    get diagnostics n = row_count;
    if n = 0 then
      raise exception 'A line of the breakdown is not on this policy, or you may not change it.';
    end if;
  end loop;
end;
$$;

revoke all on function public.save_allocation_premiums(uuid, jsonb) from public, anon;
grant execute on function public.save_allocation_premiums(uuid, jsonb) to authenticated;
