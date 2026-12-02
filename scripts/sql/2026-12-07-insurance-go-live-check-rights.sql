-- Going live failed for everyone with "permission denied for table policy_allocations"
-- (WBP1000417, Nov 26 2026).
--
-- assert_policy_ready (the policies_ready_check trigger) checks, as a draft goes live, that its
-- property shares add up to its premium. It ran as the signed-in person, and since the shares and
-- the premium became hidden columns (2026-11-25-permissions-column-parts.sql) no signed-in session
-- can read them. Its sibling on policy_allocations, assert_allocations_tie, had the same flaw and was
-- fixed in 2026-12-05-insurance-renewal-steps.sql; this one was missed.
--
-- The check runs with the owner's rights now. It only reads and refuses; nobody can call it directly.
-- check-security.sql rule 13 now names any trigger function like this, so the next one is caught.
alter function public.assert_policy_ready() security definer set search_path = public, pg_temp;
revoke execute on function public.assert_policy_ready() from public, anon, authenticated;

-- The same for the check that a finance agreement belongs on a financed or carrier-installment
-- policy (policy_finance_terms_paytype). It reads only policy_number and pay_type, which signed-in
-- people may read, so it works today; it would fail the same way the day either is hidden.
alter function public.assert_finance_terms_match_pay_type() security definer set search_path = public, pg_temp;
revoke execute on function public.assert_finance_terms_match_pay_type() from public, anon, authenticated;
