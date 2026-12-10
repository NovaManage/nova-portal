/*
 * Insurance › Reports: the funding mix (premium by how each policy is paid, per year) was always empty.
 *
 * v_funding_mix read policies.total_premium straight from the table. Signed-in sessions can't read that
 * column there (it is a hidden column: column grants, private.hidden_columns), so the view refused every
 * signed-in session, the Administrator included ("permission denied for table policies"), and the page
 * showed nothing. It now reads the premium through private.hidden_policies(id), as v_carrier_concentration
 * and v_history already do: the figure for anyone who sees Money and accruals (since
 * 2027-01-14-insurance-money-with-insurance.sql, anyone with an Insurance page), null otherwise.
 *
 * Same columns, in the same order, so the page and the grants are unchanged. Runs as the person reading
 * it (security_invoker), so row level security on policies still decides which policies count.
 */
begin;

create or replace view public.v_funding_mix with (security_invoker = on) as
select extract(year from pol.effective_date)::integer as policy_year,
       pol.pay_type,
       count(*) as policy_count,
       sum((private.hidden_policies(pol.id)).total_premium) as premium,
       round(100.0 * sum((private.hidden_policies(pol.id)).total_premium)
             / nullif(sum(sum((private.hidden_policies(pol.id)).total_premium))
                        over (partition by extract(year from pol.effective_date)::integer), 0), 1) as pct_of_year
  from public.policies pol
 where pol.status <> 'superseded'::policy_status and pol.is_draft = false
 group by extract(year from pol.effective_date)::integer, pol.pay_type;

commit;
