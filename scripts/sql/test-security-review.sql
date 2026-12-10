/*
 * The independent security review's findings (docs/permissions-review.md), retested: each attack
 * there, as the person who could make it, must now be refused, and the matching normal use still works.
 * Run it on the TEST project only, after every pages-and-parts migration. One transaction that ends
 * by raising RESULTS(n): ..., so it always rolls back and leaves nothing behind. Every check says ok.
 *
 * Before the fixes, the attack checks fail (each was run that way first and its failure kept in the
 * pull request).
 */
begin;
create temp table results (who text, check_name text, expected text, actual text, ok boolean) on commit drop;
grant all on results to authenticated;

create or replace function pg_temp.as_user(email text) returns void language plpgsql as $$
declare uid uuid;
begin
  select id into uid from public.profiles where profiles.email = as_user.email;
  if uid is null then raise exception 'No test user %', email; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create or replace function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create or replace function pg_temp.expect(who text, name text, expected text, actual text) returns void language sql as $$
  insert into results values (who, name, expected, actual, expected = actual);
$$;
-- 'yes' when the statement changed a row, 'no' when it was refused or changed nothing.
create or replace function pg_temp.did(q text) returns text language plpgsql as $$
declare n int;
begin
  execute 'with x as (' || q || ' returning 1) select count(*) from x' into n;
  return case when n > 0 then 'yes' else 'no' end;
exception when others then return 'no';
end $$;
-- 'yes' when the statement ran, 'no' when it raised.
create or replace function pg_temp.runs(q text) returns text language plpgsql as $$
begin
  execute q;
  return 'yes';
exception when others then return 'no';
end $$;
-- How many rows a query returns, or -1 when it is refused.
create or replace function pg_temp.n(q text) returns int language plpgsql as $$
declare k int;
begin
  execute 'select count(*) from (' || q || ') x' into k;
  return k;
exception when others then return -1;
end $$;
grant execute on function pg_temp.did(text), pg_temp.runs(text), pg_temp.n(text),
  pg_temp.expect(text, text, text, text), pg_temp.as_user(text) to authenticated;

-- A person on a role with their own settings (keys as stored; never older derived ones).
create or replace function pg_temp.mk(p_email text, p_template text, p_own jsonb, p_reviewer boolean default false)
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid(); k text; v text;
begin
  insert into public.signup_invites (email, token) values (p_email, 'sec-review-' || uid);
  insert into auth.users (id, email, aud, role) values (uid, p_email, 'authenticated', 'authenticated');
  update public.profiles set perm_template = p_template, time_card_reviewer = p_reviewer, active = true where id = uid;
  delete from public.perm_overrides where profile_id = uid;
  for k, v in select key, value from jsonb_each_text(p_own) loop
    insert into public.perm_overrides (profile_id, perm_key, level) values (uid, k, v);
  end loop;
  return uid;
end $$;

/* ------------------------------------------------------------------ C1 */
do $$
begin
  -- Only Payroll overview at View: no settings at all.
  perform pg_temp.mk('t-rv-payview@test.novaportal.invalid', 'no_access', '{"payroll.overview": "view"}');
  -- Pay runs at Edit, but Hours and time cards lowered to View; may send for review.
  perform pg_temp.mk('t-rv-hoursview@test.novaportal.invalid', 'no_access',
    '{"payroll.runs": "edit", "payroll.runs.hours": "view", "payroll.send_for_review": "allow"}');
  -- The same with Hours and time cards at Edit.
  perform pg_temp.mk('t-rv-hoursedit@test.novaportal.invalid', 'no_access',
    '{"payroll.runs": "edit", "payroll.send_for_review": "allow"}');
  -- Payroll setup › Emails at Edit.
  perform pg_temp.mk('t-rv-emails@test.novaportal.invalid', 'no_access', '{"payroll.setup": "edit"}');

  perform pg_temp.as_user('t-rv-payview@test.novaportal.invalid');
  perform pg_temp.expect('payroll viewer', 'C1 change the approval email', 'no',
    pg_temp.did('update public.payroll_settings set value = value where key = (select key from public.payroll_settings limit 1)'));
  perform pg_temp.expect('payroll viewer', 'C1 delete a payroll setting', 'no',
    pg_temp.did('delete from public.payroll_settings where key = (select key from public.payroll_settings limit 1)'));
  perform pg_temp.expect('payroll viewer', 'C1 add a payroll setting', 'no',
    pg_temp.did('insert into public.payroll_settings (key, value) values (''zz_review_test'', ''x'')'));
  perform pg_temp.as_postgres();

  perform pg_temp.as_user('t-rv-hoursview@test.novaportal.invalid');
  perform pg_temp.expect('hours at view', 'C1 write a review send with its part at View', 'no',
    pg_temp.did('update public.payroll_exception_sends set to_email = to_email where id = (select id from public.payroll_exception_sends limit 1)'));
  perform pg_temp.as_postgres();

  perform pg_temp.as_user('t-rv-hoursedit@test.novaportal.invalid');
  perform pg_temp.expect('hours at edit', 'C1 still writes a review send with its part at Edit', 'yes',
    pg_temp.did('update public.payroll_exception_sends set to_email = to_email where id = (select id from public.payroll_exception_sends limit 1)'));
  perform pg_temp.as_postgres();

  perform pg_temp.as_user('t-rv-emails@test.novaportal.invalid');
  perform pg_temp.expect('setup emails at edit', 'C1 still changes the payroll emails', 'yes',
    pg_temp.did('update public.payroll_settings set value = value where key = (select key from public.payroll_settings limit 1)'));
  perform pg_temp.as_postgres();

  perform pg_temp.as_user('admin@test.novaportal.invalid');
  perform pg_temp.expect('admin', 'L2 log AI usage straight to the table', 'no',
    pg_temp.did('insert into public.ai_usage (purpose, model, cost_usd, created_by) values (''t'', ''t'', 0, auth.uid())'));
  perform pg_temp.as_postgres();

  -- Rule 11: no write rule a read permission meets.
  perform pg_temp.expect('database', 'C1 write rules a read permission meets', '0', (
    select count(*)::text from pg_policies
     where schemaname in ('public', 'storage') and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
       and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ '''view''::text|sees_module\(|works_in_a_module\('));
end $$;

/* ------------------------------------------- C2, H1, R1, R2, R3, L3, L1 */
do $$
declare person uuid; off uuid; planned uuid;
begin
  person := pg_temp.mk('t-rv-person@test.novaportal.invalid', 'office_editor', '{}');
  -- Someone switched off, with a setting of their own (Collections today at None).
  off := pg_temp.mk('t-rv-off@test.novaportal.invalid', 'administrator', '{"collections.today": "none"}');
  update public.profiles set active = false where id = off;

  perform pg_temp.as_user('admin@test.novaportal.invalid');
  perform pg_temp.expect('admin', 'H1 a manager saves a person''s settings on Permissions', 'yes',
    pg_temp.runs(format('select public.apply_access_changes(%L, null, ''{"insurance.policies.money": "view"}''::jsonb)', person)));
  perform pg_temp.expect('admin', 'R1 a switched-off person''s settings can be changed', 'yes',
    pg_temp.runs(format('select public.apply_access_changes(%L, null, ''{"insurance.policies.money": "view"}''::jsonb)', off)));
  perform pg_temp.expect('admin', 'R1 Save as role from a switched-off person keeps what they have', 'yes',
    pg_temp.runs(format('select public.save_role_from_person(%L, ''zz_rv_off'', ''ZZ review off'')', off)));
  perform pg_temp.as_postgres();
  perform pg_temp.expect('database', 'R1 the role saved from them is not empty', 'yes',
    case when (select count(*) from public.perm_template_grants where template_key = 'zz_rv_off') > 0 then 'yes' else 'no' end);
  perform pg_temp.as_user('admin@test.novaportal.invalid');
  perform pg_temp.expect('admin', 'L3 Save as role never overwrites a role', 'no',
    pg_temp.runs(format('select public.save_role_from_person(%L, ''read_only'', ''Read-only'')', person)));
  perform pg_temp.expect('admin', 'R2 the Administrator role takes no settings of its own', 'no',
    pg_temp.runs('select public.save_role(''administrator'', ''Administrator'', null, ''{"insurance.overview": "view"}''::jsonb)'));
  perform pg_temp.expect('admin', 'R3 still saves an ordinary role', 'yes',
    pg_temp.runs('select public.save_role(''zz_rv_role'', ''ZZ review role'', null, ''{"insurance.overview": "view"}''::jsonb)'));
  insert into public.signup_invites (email, token, perm_template, perm_changes, perm_scope)
  values ('t-rv-planned-role@test.novaportal.invalid', 'rv-role-' || gen_random_uuid(), 'zz_rv_role', '{}', '[]');
  perform pg_temp.expect('admin', 'R3 a role open invitations plan isn''t deleted without a place to move them', 'no',
    pg_temp.runs('select public.delete_role(''zz_rv_role'')'));
  perform pg_temp.as_postgres();

  perform pg_temp.as_user('t-rv-person@test.novaportal.invalid');
  perform pg_temp.expect('office editor', 'H1 someone who doesn''t manage permissions can''t save them', 'no',
    pg_temp.runs(format('select public.apply_access_changes(%L, ''administrator'', ''{}''::jsonb)', person)));
  perform pg_temp.expect('office editor', 'L1 look up whether an address has a portal login', 'no',
    pg_temp.runs('select public.portal_readers(array[''admin@test.novaportal.invalid''], ''collections'')'));
  perform pg_temp.as_postgres();

  -- C2: an older open invitation with no plan, and a newer withdrawn one planned as Administrator,
  -- for the same address. Joining uses the open one, so the withdrawn plan must not apply.
  -- (Only one open invitation per address: the planned one is made and withdrawn first, and the open
  -- one is dated earlier, as if it had been made before.)
  perform pg_temp.as_user('admin@test.novaportal.invalid');
  insert into public.signup_invites (email, token, perm_template, perm_changes, perm_scope)
  values ('t-rv-join@test.novaportal.invalid', 'rv-join-planned', 'administrator', '{}', '[]') returning id into planned;
  update public.signup_invites set revoked_at = now() where id = planned;
  perform pg_temp.as_postgres();
  insert into public.signup_invites (email, token, created_at) values ('t-rv-join@test.novaportal.invalid', 'rv-join-open', now() - interval '1 hour');
  insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 't-rv-join@test.novaportal.invalid', 'authenticated', 'authenticated');
  perform pg_temp.expect('new person', 'C2 a withdrawn invitation''s plan is never applied', 'no_access',
    (select perm_template from public.profiles where email = 't-rv-join@test.novaportal.invalid'));
end $$;

/* --------------------------------------------------------------- H6, H7, M2 */
do $$
declare rv uuid; other_case uuid;
begin
  perform pg_temp.mk('t-rv-review@test.novaportal.invalid', 'no_access',
    '{"collections.review": "edit", "collections.review_rm": "allow"}');
  perform pg_temp.mk('t-rv-letters@test.novaportal.invalid', 'no_access',
    '{"collections.settings": "edit", "collections.settings.timeline": "view", "collections.settings.people": "view", "collections.settings.payments": "view", "collections.settings.automation": "view", "collections.settings.testing": "edit"}');
  perform pg_temp.mk('t-rv-moveouts@test.novaportal.invalid', 'no_access',
    '{"compliance.settings": "edit", "compliance.settings.technicians": "view"}');
  select id into rv from public.collections_reviews where decision is null and left_on is null limit 1;
  select id into other_case from public.collections_cases where review_id is distinct from rv limit 1;

  perform pg_temp.as_user('t-rv-review@test.novaportal.invalid');
  perform pg_temp.expect('review editor', 'H6 rewrite a review row''s balance', 'no',
    pg_temp.did(format('update public.collections_reviews set owed = 1 where id = %L', rv)));
  perform pg_temp.expect('review editor', 'H6 rewrite a review row''s tenant', 'no',
    pg_temp.did(format('update public.collections_reviews set tenant_id = tenant_id + 1 where id = %L', rv)));
  perform pg_temp.expect('review editor', 'H6 clear a review row''s Section 8 and do-not-NTQ flags', 'no',
    pg_temp.did(format('update public.collections_reviews set s8_tenant = false, do_not_ntq = false where id = %L', rv)));
  perform pg_temp.expect('review editor', 'H6 point a review row at another case', 'no',
    pg_temp.did(format('update public.collections_reviews set case_id = %L where id = %L', other_case, rv)));
  perform pg_temp.expect('review editor', 'H6 add a review row of my own', 'no',
    pg_temp.did('insert into public.collections_reviews (cycle_id, location_id, tenant_id, name) select cycle_id, location_id, tenant_id + 999999, ''x'' from public.collections_reviews limit 1'));
  perform pg_temp.expect('review editor', 'H6 still records a decision', 'yes',
    pg_temp.did(format('update public.collections_reviews set decision = ''skip'', decision_note = ''test'', decided_by = auth.uid(), decided_at = now() where id = %L', rv)));
  perform pg_temp.as_postgres();

  perform pg_temp.as_user('t-rv-letters@test.novaportal.invalid');
  perform pg_temp.expect('letters editor', 'M2 change Automation with Edit on Letters only', 'no',
    pg_temp.did('update public.collections_settings set automation_on = not coalesce(automation_on, false) where id = true'));
  perform pg_temp.expect('letters editor', 'M2 still changes Letters', 'yes',
    pg_temp.did('update public.collections_settings set ntq_fee = coalesce(ntq_fee, 0) + 1 where id = true'));
  perform pg_temp.expect('letters editor', 'H7 set the test tenant straight in the settings', 'no',
    pg_temp.did('update public.collections_settings set test_tenant = ''{"location_id": 1, "tenant_id": 1, "name": "x"}''::jsonb where id = true'));
  perform pg_temp.expect('letters editor', 'H7 mark a tenant as a test tenant', 'no',
    pg_temp.did('insert into public.collections_test_tenants (location_id, tenant_id, name) values (1, 1, ''x'')'));
  perform pg_temp.as_postgres();

  perform pg_temp.as_user('admin@test.novaportal.invalid');
  perform pg_temp.expect('admin', 'H7 someone who manages permissions marks a test tenant', 'yes',
    pg_temp.did('insert into public.collections_test_tenants (location_id, tenant_id, name) values (1, 1, ''x'')'));
  perform pg_temp.as_postgres();

  perform pg_temp.as_user('t-rv-moveouts@test.novaportal.invalid');
  perform pg_temp.expect('move-out settings editor', 'M2 change the technician settings', 'no',
    pg_temp.did('update public.compliance_settings set min_to_rank = min_to_rank + 1 where id = true'));
  perform pg_temp.expect('move-out settings editor', 'M2 still changes the move-out settings', 'yes',
    pg_temp.did('update public.compliance_settings set inspect_days = inspect_days + 1 where id = true'));
  perform pg_temp.as_postgres();
end $$;

/* ---------------------------------------------------------------------- H2 */
-- Someone with the Insurance and case pages, Money and accruals set to None on its own, and claim Amounts
-- and Adjuster, case Balances and Tenant identity at None.
--   - Insurance money (Money and accruals, and a claim's Amounts): anyone with an Insurance page sees it (owner, Dec 10 2026: "insurance access means
--     money access"; 2027-01-14-insurance-money-with-insurance.sql), so it reaches them through every
--     view, but still never straight from its table (column grants: the app reads the twin views), and
--     they still can't change it.
--   - The other parts: none of that data reaches them, from any table or view.
do $$
declare
  hidden_checks text[][] := array[
    array['policy premium, straight from the table', 'select 1 from public.policies where total_premium is not null'],
    array['policy taxes and refunds, straight from the table', 'select 1 from public.policies where coalesce(taxes_and_fees, expected_refund, actual_refund_amount) is not null'],
    array['a property''s share of the premium, straight from the table', 'select 1 from public.policy_allocations where premium is not null'],
    array['a renewal''s premium today, straight from the table', 'select 1 from public.renewal_cycles where incumbent_premium is not null'],
    array['claim amounts, straight from the table', 'select 1 from public.claims where coalesce(reserve_amount, paid_amount, deductible) is not null'],
    array['the adjuster''s email and phone', 'select 1 from public.claims where coalesce(adjuster_email, adjuster_phone) is not null'],
    -- Without Adjuster contact, claims are read only through the server, which strips by part (lib/permissions/redact.ts).
    array['claims with their own session, without Adjuster contact (v_claims)', 'select 1 from public.v_claims'],
    array['case balances, straight from the table', 'select 1 from public.collections_cases where coalesce(balance_at_ntq, owed_now, rent) is not null'],
    array['case balances (twin view)', 'select 1 from public.collections_cases_seen where coalesce(balance_at_ntq, owed_now, rent) is not null'],
    array['tenant identity flags on a case', 'select 1 from public.collections_cases where auto ? ''ssn'' or auto ? ''dob'''],
    array['paid since the NTQ on a case', 'select 1 from public.collections_cases where auto ? ''paid_since_ntq'''],
    array['dollar figures in a case''s activity', 'select 1 from public.collections_events where text ~ ''\$[0-9]'''],
    -- By table and column: a quote's premium is also called premium (Quotes, shown; checked below).
    array['change log: a case balance before and after', 'select 1 from public.v_change_log v, unnest(v.detail) d where v.table_name || ''.'' || (d->>''field'') = ''collections_cases.owed_now'' and coalesce(d->>''old'', d->>''new'') is not null'],
    array['change log: raw before and after values', 'select 1 from public.change_log where table_name || ''.'' || field_name in (''policies.total_premium'', ''policy_allocations.premium'', ''collections_cases.owed_now'', ''claims.reserve_amount'') and coalesce(old_value, new_value) is not null']
  ];
  -- Insurance money, through the views the pages read: shown with any Insurance page. (v_renewal_change is
  -- left out: the seed's renewals link draft policies, so it has no rows on the test project for anyone.)
  money_checks text[][] := array[
    array['the twin policy view', 'select 1 from public.policies_seen where total_premium is not null'],
    array['the policy list and side list (v_policy_list)', 'select 1 from public.v_policy_list where total_premium is not null'],
    array['a property''s share of the premium (twin view)', 'select 1 from public.policy_allocations_seen where premium is not null'],
    array['a renewal''s premium today (twin view)', 'select 1 from public.renewal_cycles_seen where incumbent_premium is not null'],
    array['Overview: the renewal calendar', 'select 1 from public.v_renewal_calendar where total_premium is not null'],
    array['Overview: payments due (cash_events)', 'select 1 from public.cash_events'],
    array['Overview: accruals', 'select 1 from public.accrual_entries'],
    array['Overview: financing terms', 'select 1 from public.policy_finance_terms'],
    array['Overview: the cash forecast', 'select 1 from public.v_cash_forecast'],
    array['Overview: refunds (v_refund_check)', 'select 1 from public.v_refund_check where coalesce(expected_refund, actual_refund_amount) is not null'],
    array['Overview: data completeness (v_import_completeness)', 'select 1 from public.v_import_completeness where total_premium is not null'],
    array['Analytics: carrier concentration', 'select 1 from public.v_carrier_concentration where premium is not null and premium <> 0'],
    array['Analytics: history', 'select 1 from public.v_history where premium is not null'],
    array['Analytics: funding mix (2027-01-15-insurance-funding-mix-readable.sql)', 'select 1 from public.v_funding_mix where premium is not null and premium <> 0'],
    array['Analytics: building cost', 'select 1 from public.v_building_cost where premium_share is not null and premium_share <> 0'],
    array['change log: a policy premium before and after', 'select 1 from public.v_change_log v, unnest(v.detail) d where v.table_name || ''.'' || (d->>''field'') in (''policies.total_premium'', ''policy_allocations.premium'') and coalesce(d->>''old'', d->>''new'') is not null']
  ];
  c text[];
  q uuid;
  -- Whether the database holds the rule yet (2027-01-14-insurance-money-with-insurance.sql adds the column).
  -- Before it, Insurance money stays hidden from them exactly as it was; once applied, it is shown.
  money_rule boolean := exists (select 1 from information_schema.columns
                                 where table_schema = 'public' and table_name = 'perm_catalog' and column_name = 'with_module');
  seen text := case when money_rule then 'shown' else 'hidden' end;
  money_level text := case when money_rule then 'view' else 'none' end;
begin
  -- A quote with taxes and a revised premium to look for (the seed has neither; rolled back with the rest).
  select id into q from public.renewal_quotes where premium is not null limit 1;
  update public.renewal_quotes set taxes_and_fees = 123.45 where id = q;
  insert into public.quote_revisions (quote_id, premium, note) values (q, 4321.00, 'security review test');
  perform pg_temp.mk('t-rv-nomoney@test.novaportal.invalid', 'no_access',
    '{"insurance.overview": "view", "insurance.policies": "view", "insurance.renewals": "view", "insurance.claims": "view",
      "insurance.analytics": "view", "admin.changelog": "view", "insurance.policies.money": "none",
      "insurance.claims.amounts": "none", "insurance.claims.adjuster": "none",
      "collections.cases": "view", "collections.cases.balances": "none", "collections.cases.identity": "none"}');
  -- Only the Renewals page: still sees the money (Money follows the module, not the Policies page).
  perform pg_temp.mk('t-rv-renewalsonly@test.novaportal.invalid', 'no_access', '{"insurance.renewals": "view"}');
  -- Claims with Adjuster contact, Amounts set to None: still sees the amounts (claim Amounts follow the module too).
  perform pg_temp.mk('t-rv-claimsamounts@test.novaportal.invalid', 'no_access', '{"insurance.claims": "view", "insurance.claims.amounts": "none"}');
  -- No Insurance page at all: no money.
  perform pg_temp.mk('t-rv-noinsurance@test.novaportal.invalid', 'no_access', '{"collections.cases": "view"}');

  perform pg_temp.as_user('t-rv-nomoney@test.novaportal.invalid');
  foreach c slice 1 in array hidden_checks loop
    perform pg_temp.expect('money parts at None', 'H2 ' || c[1], 'hidden',
      case when pg_temp.n(c[2]) > 0 then 'shown' else 'hidden' end);
  end loop;
  foreach c slice 1 in array money_checks loop
    perform pg_temp.expect('money parts at None', 'H2 Insurance money with an Insurance page: ' || c[1], seen,
      case when pg_temp.n(c[2]) > 0 then 'shown' else 'hidden' end);
  end loop;
  perform pg_temp.expect('money parts at None', 'H2 still can''t change a premium', 'no',
    pg_temp.did('update public.policies set total_premium = total_premium + 1 where id = (select id from public.policies limit 1)'));
  -- They still see the rest: policies, claims and cases themselves.
  perform pg_temp.expect('money parts at None', 'H2 still sees the policies', 'yes',
    case when pg_temp.n('select id, policy_number from public.policies_seen') > 0 then 'yes' else 'no' end);
  perform pg_temp.expect('money parts at None', 'H2 still sees the cases', 'yes',
    case when pg_temp.n('select id, name from public.collections_cases_seen') > 0 then 'yes' else 'no' end);
  -- A quote's premium and taxes are Renewals › Quotes and premiums (owner, Dec 10 2026).
  perform pg_temp.expect('money parts at None', 'H2 still sees a quote''s premium', 'yes',
    case when pg_temp.n('select 1 from public.renewal_quotes where premium is not null') > 0 then 'yes' else 'no' end);
  perform pg_temp.expect('money parts at None', 'H2 still sees a quote''s taxes and fees', 'yes',
    case when pg_temp.n('select 1 from public.renewal_quotes where taxes_and_fees is not null') > 0 then 'yes' else 'no' end);
  perform pg_temp.expect('money parts at None', 'H2 still sees a quote''s revised premiums', 'yes',
    case when pg_temp.n('select 1 from public.quote_revisions where premium is not null') > 0 then 'yes' else 'no' end);
  perform pg_temp.as_postgres();

  perform pg_temp.as_user('t-rv-renewalsonly@test.novaportal.invalid');
  perform pg_temp.expect('renewals only', 'H2 sees a renewal''s premium today', seen,
    case when pg_temp.n('select 1 from public.renewal_cycles_seen where incumbent_premium is not null') > 0 then 'shown' else 'hidden' end);
  perform pg_temp.as_postgres();

  perform pg_temp.as_user('t-rv-claimsamounts@test.novaportal.invalid');
  perform pg_temp.expect('claims, amounts set None', 'H2 sees a claim''s amounts (v_claims)', seen,
    case when pg_temp.n('select 1 from public.v_claims where coalesce(reserve_amount, paid_amount, deductible) is not null') > 0 then 'shown' else 'hidden' end);
  perform pg_temp.expect('claims, amounts set None', 'H2 sees a claim''s amounts (twin view)', seen,
    case when pg_temp.n('select 1 from public.claims_seen where coalesce(reserve_amount, paid_amount, deductible) is not null') > 0 then 'shown' else 'hidden' end);
  perform pg_temp.expect('claims, amounts set None', 'H2 still can''t change a claim''s amounts', 'no',
    pg_temp.did('update public.claims set paid_amount = coalesce(paid_amount, 0) + 1 where id = (select id from public.claims limit 1)'));
  perform pg_temp.as_postgres();

  perform pg_temp.as_user('t-rv-noinsurance@test.novaportal.invalid');
  perform pg_temp.expect('no Insurance page', 'H2 no policy premium through the twin view', 'hidden',
    case when pg_temp.n('select 1 from public.policies_seen where total_premium is not null') > 0 then 'shown' else 'hidden' end);
  perform pg_temp.as_postgres();

  -- Their levels, as every row rule reads them.
  perform pg_temp.expect('money parts at None', 'H2 Money and accruals at View with Insurance pages, whatever its setting', money_level,
    (select private.perm_level_for(id, 'insurance.policies.money') from public.profiles where email = 't-rv-nomoney@test.novaportal.invalid'));
  perform pg_temp.expect('renewals only', 'H2 Money and accruals at View, not Edit', money_level,
    (select private.perm_level_for(id, 'insurance.policies.money') from public.profiles where email = 't-rv-renewalsonly@test.novaportal.invalid'));
  perform pg_temp.expect('claims, amounts set None', 'H2 claim Amounts at View with Claims, whatever its setting', money_level,
    (select private.perm_level_for(id, 'insurance.claims.amounts') from public.profiles where email = 't-rv-claimsamounts@test.novaportal.invalid'));
  perform pg_temp.expect('no Insurance page', 'H2 no Money and accruals', 'none',
    (select private.perm_level_for(id, 'insurance.policies.money') from public.profiles where email = 't-rv-noinsurance@test.novaportal.invalid'));

  -- Someone with the parts still sees all of it.
  perform pg_temp.as_user('admin@test.novaportal.invalid');
  perform pg_temp.expect('admin', 'H2 sees premiums through the twin view', 'yes',
    case when pg_temp.n('select 1 from public.policies_seen where total_premium is not null') > 0 then 'yes' else 'no' end);
  perform pg_temp.expect('admin', 'H2 sees case balances through the twin view', 'yes',
    case when pg_temp.n('select 1 from public.collections_cases_seen where owed_now is not null') > 0 then 'yes' else 'no' end);
  perform pg_temp.expect('admin', 'H2 sees the cash forecast', 'yes',
    case when pg_temp.n('select 1 from public.v_cash_forecast') > 0 then 'yes' else 'no' end);
  perform pg_temp.expect('admin', 'H2 sees the funding mix with its premiums', 'yes',
    case when pg_temp.n('select 1 from public.v_funding_mix where premium is not null') > 0 then 'yes' else 'no' end);
  -- Every view answers the Administrator: one that reads a hidden column straight from its table refuses
  -- every signed-in session and its page is quietly empty (v_funding_mix until 2027-01-15).
  perform pg_temp.expect('admin', 'H2 every view answers: ' || vw.relname, 'yes',
      case when pg_temp.n(format('select 1 from public.%I limit 1', vw.relname)) >= 0 then 'yes' else 'refused' end)
    from pg_class vw join pg_namespace ns on ns.oid = vw.relnamespace
   where ns.nspname = 'public' and vw.relkind = 'v';
  perform pg_temp.as_postgres();
end $$;

do $$ declare bad text; begin
  select string_agg(who || ' | ' || check_name || ': want ' || expected || ', got ' || actual, '; ') into bad from results where not ok;
  raise exception 'RESULTS(%): %', (select count(*) from results), coalesce(bad, 'all ok');
end $$;
