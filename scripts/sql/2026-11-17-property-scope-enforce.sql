/*
 * Permissions, part 4 (property scope), step 3: every table follows a person's limit.
 *
 * Each table holding property data gets one RESTRICTIVE policy, "<table>_scope". Postgres
 * ANDs a restrictive policy with the table's existing (permissive) ones, so the area and
 * field rules stay exactly as they are and the limit is added on top, for reading, adding,
 * changing and deleting alike. For everyone not limited it is one cached lookup
 * (private.scope_all()) per query.
 *
 * Three kinds of table:
 *   1. One property per row: the row's own property decides (a portal property, a Rent
 *      Manager location and code or name, an AppWork property, a Payroll short name).
 *   2. A record under another one (a claim's documents, a case's events, a quote's
 *      details): it follows its parent, decided by the parent's property. The helpers
 *      read the parent as their owner, so a person who may see claims but not policies is
 *      not shut out of a claim by the policies table's own rules.
 *   3. Mixed: one row covers several properties, or none (a pay run, a policy's payment
 *      schedule, the change log, a dashboard run). Only people with no limit read these
 *      directly. Anyone limited is served by the server, which shows only their part (or
 *      says the page is not available to them yet). This fails closed: a new mixed table
 *      shows a limited person nothing until someone decides what their part is.
 *
 * A record whose property can't be tied to an allowed one (no property, or no confirmed
 * match on the property list) is hidden from a limited person.
 *
 * Tables that hold no property data (carriers, brokers, settings, templates, people,
 * logs of the portal's own work) get no rule; scripts/sql/check-security.sql rule 8 lists
 * every table with a property-shaped column and fails if one has neither a rule nor a
 * reason to be without one.
 */
begin;

/* ---------------------------------------------------------- parent checks (kind 2) */

create or replace function private.policy_ok(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  -- A policy is theirs when any of its allocations is at one of their properties; what they
  -- then see of it is only their allocations (policy_allocations' own rule).
  select private.scope_all() or exists (
    select 1 from policy_allocations a
     where a.policy_id = pid and a.property_id in (select private.scoped_property_ids()));
$$;
create or replace function private.cycle_ok(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce((select private.policy_ok(c.policy_id) from renewal_cycles c where c.id = cid), false);
$$;
create or replace function private.quote_ok(qid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce((select private.cycle_ok(q.cycle_id) from renewal_quotes q where q.id = qid), false);
$$;
-- A claim, recommendation or notice is theirs by its own property. One that names only its
-- policy is hidden from a limited person: a policy covers several properties, and the record
-- may be about one that isn't theirs (fails closed).
create or replace function private.claim_ok(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce((select private.property_ok(c.property_id) from claims c where c.id = cid), false);
$$;
create or replace function private.rec_ok(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce((select private.property_ok(r.property_id) from recommendations r where r.id = rid), false);
$$;
create or replace function private.notice_ok(nid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce((select private.property_ok(n.property_id) from policy_notices n where n.id = nid), false);
$$;
create or replace function private.letter_ok(lid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce((select private.policy_ok(l.policy_id) from rec_letters l where l.id = lid), false);
$$;
create or replace function private.case_ok(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce((select private.rm_code_ok(c.location_id, c.property_short)
    from collections_cases c where c.id = cid), false);
$$;
create or replace function private.review_ok(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce((select private.rm_code_ok(r.location_id, r.property_short)
    from collections_reviews r where r.id = rid), false);
$$;
-- A call is stored by tenant, not property: it is theirs when that tenant's review or case
-- (in the same Rent Manager location) is.
create or replace function private.tenant_ok(loc integer, tid integer)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all()
      or loc in (select private.scoped_rm_locations())
      or exists (select 1 from collections_reviews r where r.location_id = loc and r.tenant_id = tid
                   and private.rm_code_ok(r.location_id, r.property_short))
      or exists (select 1 from collections_cases c where c.location_id = loc and c.tenant_id = tid
                   and private.rm_code_ok(c.location_id, c.property_short));
$$;
create or replace function private.tub_order_ok(oid bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce((select private.appwork_ok(o.property_id) from appwork_tub_orders o where o.order_id = oid), false);
$$;

do $$
declare f text;
begin
  foreach f in array array['private.policy_ok(uuid)', 'private.cycle_ok(uuid)', 'private.quote_ok(uuid)',
    'private.claim_ok(uuid)', 'private.rec_ok(uuid)', 'private.notice_ok(uuid)', 'private.letter_ok(uuid)',
    'private.case_ok(uuid)', 'private.review_ok(uuid)', 'private.tenant_ok(integer, integer)',
    'private.tub_order_ok(bigint)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

/* ---------------------------------------------------------- the rules */

create or replace function pg_temp.scope(t text, cond text) returns void language plpgsql as $$
begin
  execute format('drop policy if exists %I on public.%I', t || '_scope', t);
  execute format('create policy %I on public.%I as restrictive for all to authenticated using (%s) with check (%s)',
    t || '_scope', t, cond, cond);
end $$;

-- The unlimited case first, asked once per query.
create or replace function pg_temp.s(expr text) returns text language sql as $$
  select '(select private.scope_all()) or (' || expr || ')';
$$;

-- 1. One property per row ---------------------------------------------------------
-- Insurance
select pg_temp.scope('properties',              pg_temp.s('id in (select private.scoped_property_ids())'));
select pg_temp.scope('buildings',               pg_temp.s('property_id in (select private.scoped_property_ids())'));
select pg_temp.scope('property_group_members',  pg_temp.s('property_id in (select private.scoped_property_ids())'));
select pg_temp.scope('policy_allocations',      pg_temp.s('property_id in (select private.scoped_property_ids())'));
select pg_temp.scope('accrual_entries',         pg_temp.s('property_id in (select private.scoped_property_ids())'));
-- Decided by the row's own columns, so a write is checked as it will be saved, not as it was.
select pg_temp.scope('claims',                  pg_temp.s('property_id in (select private.scoped_property_ids())'));
select pg_temp.scope('recommendations',         pg_temp.s('property_id in (select private.scoped_property_ids())'));
select pg_temp.scope('policy_notices',          pg_temp.s('property_id in (select private.scoped_property_ids())'));
-- Collections (Rent Manager location + the property's code)
select pg_temp.scope('collections_cases',       pg_temp.s('private.rm_code_ok(location_id, property_short)'));
select pg_temp.scope('collections_reviews',     pg_temp.s('private.rm_code_ok(location_id, property_short)'));
select pg_temp.scope('collections_alloc_groups',pg_temp.s('private.rm_code_ok(location_id, property_short)'));
select pg_temp.scope('collections_calls',       pg_temp.s('private.tenant_ok(location_id, tenant_id)'));
-- Compliance (Rent Manager location + the property's name; AppWork property)
select pg_temp.scope('compliance_move_outs',    pg_temp.s('private.rm_name_ok(location_id, property)'));
select pg_temp.scope('compliance_inspections',  pg_temp.s('property_id in (select private.scoped_appwork_ids())'));
select pg_temp.scope('compliance_work_orders',  pg_temp.s('property_id in (select private.scoped_appwork_ids())'));
select pg_temp.scope('appwork_rm_units',        pg_temp.s('aw_property_id in (select private.scoped_appwork_ids())'));
select pg_temp.scope('appwork_tub_orders',      pg_temp.s('property_id in (select private.scoped_appwork_ids())'));
-- Payroll setup that is per property (Payroll short name)
select pg_temp.scope('payroll_properties',      pg_temp.s('upper(short_name) in (select private.scoped_payroll_shorts())'));
select pg_temp.scope('payroll_units',           pg_temp.s('upper(short_name) in (select private.scoped_payroll_shorts())'));
select pg_temp.scope('payroll_manager_assignments', pg_temp.s('upper(short_name) in (select private.scoped_payroll_shorts())'));

-- property_groups: a group is listed when any member is theirs.
select pg_temp.scope('property_groups', pg_temp.s(
  'exists (select 1 from property_group_members m where m.group_id = property_groups.id and m.property_id in (select private.scoped_property_ids()))'));

-- 2. Under another record ----------------------------------------------------------
select pg_temp.scope('policies',                pg_temp.s('private.policy_ok(id)'));
select pg_temp.scope('policy_documents',        pg_temp.s('private.policy_ok(policy_id)'));
select pg_temp.scope('policy_actions',          pg_temp.s('private.policy_ok(policy_id)'));
select pg_temp.scope('policy_links',            pg_temp.s('private.policy_ok(predecessor_id) and private.policy_ok(successor_id)'));
select pg_temp.scope('renewal_cycles',          pg_temp.s('private.policy_ok(policy_id)'));
select pg_temp.scope('renewal_reminders_sent',  pg_temp.s('private.policy_ok(policy_id)'));
select pg_temp.scope('quote_comparisons',       pg_temp.s('private.policy_ok(policy_id)'));
select pg_temp.scope('rec_letters',             pg_temp.s('private.policy_ok(policy_id)'));
select pg_temp.scope('rec_submissions',         pg_temp.s('private.letter_ok(letter_id)'));
select pg_temp.scope('renewal_quotes',          pg_temp.s('private.cycle_ok(cycle_id)'));
select pg_temp.scope('renewal_briefs',          pg_temp.s('private.cycle_ok(cycle_id)'));
select pg_temp.scope('renewal_comparisons',     pg_temp.s('private.cycle_ok(cycle_id)'));
select pg_temp.scope('renewal_events',          pg_temp.s('private.cycle_ok(cycle_id)'));
select pg_temp.scope('renewal_side_by_side',    pg_temp.s('private.cycle_ok(cycle_id)'));
select pg_temp.scope('renewal_tasks',           pg_temp.s('private.cycle_ok(cycle_id)'));
select pg_temp.scope('broker_emails',           pg_temp.s('case when cycle_id is not null then private.cycle_ok(cycle_id) else private.quote_ok(quote_id) end'));
select pg_temp.scope('quote_documents',         pg_temp.s('case when cycle_id is not null then private.cycle_ok(cycle_id) else private.quote_ok(quote_id) end'));
select pg_temp.scope('quote_exclusions',        pg_temp.s('private.quote_ok(quote_id)'));
select pg_temp.scope('quote_revisions',         pg_temp.s('private.quote_ok(quote_id)'));
select pg_temp.scope('quote_standards',         pg_temp.s('private.quote_ok(quote_id)'));
select pg_temp.scope('quote_sublimits',         pg_temp.s('private.quote_ok(quote_id)'));
select pg_temp.scope('claim_communications',    pg_temp.s('private.claim_ok(claim_id)'));
select pg_temp.scope('claim_documents',         pg_temp.s('private.claim_ok(claim_id)'));
select pg_temp.scope('rec_events',              pg_temp.s('private.rec_ok(recommendation_id)'));
select pg_temp.scope('recommendation_documents',pg_temp.s('private.rec_ok(recommendation_id)'));
select pg_temp.scope('rec_submission_items',    pg_temp.s('private.rec_ok(recommendation_id)'));
select pg_temp.scope('notice_conditions',       pg_temp.s('private.notice_ok(notice_id)'));
select pg_temp.scope('notice_reminders_sent',   pg_temp.s('private.notice_ok(notice_id)'));
-- An allocation's finance terms are its own; terms over the whole policy are mixed.
select pg_temp.scope('policy_finance_terms',    pg_temp.s(
  'allocation_id is not null and exists (select 1 from policy_allocations a where a.id = allocation_id and a.property_id in (select private.scoped_property_ids()))'));
select pg_temp.scope('collections_events',      pg_temp.s(
  'case when case_id is not null then private.case_ok(case_id) when review_id is not null then private.review_ok(review_id) else false end'));
select pg_temp.scope('collections_rm_writes',   pg_temp.s('case_id is not null and private.case_ok(case_id)'));
select pg_temp.scope('collections_court_docs',  pg_temp.s('private.case_ok(case_id)'));
select pg_temp.scope('collections_sheet_import',pg_temp.s('case_id is not null and private.case_ok(case_id)'));
select pg_temp.scope('appwork_tub_jobs',        pg_temp.s('private.tub_order_ok(order_id)'));
-- A carrier login kept for one policy follows that policy; a login for the carrier as a whole is not property data.
select pg_temp.scope('portal_credentials',      pg_temp.s('policy_id is null or private.policy_ok(policy_id)'));

-- Files. Collections documents are stored under their case ("<case id>/..." or
-- "letters/<case id>/..."): a file is theirs when that case is. Insurance documents need
-- Policies, which is closed to limited people (2026-11-17-property-scope-whole-areas.sql).
create or replace function private.collections_doc_ok(path text)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce((
    select private.case_ok(seg::uuid)
      from (select case when split_part(path, '/', 1) = 'letters' then split_part(path, '/', 2)
                        else split_part(path, '/', 1) end as seg) x
     where seg ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'), false);
$$;
revoke execute on function private.collections_doc_ok(text) from public, anon;
grant execute on function private.collections_doc_ok(text) to authenticated;
drop policy if exists collections_docs_scope on storage.objects;
-- The letter templates (templates/...) are the same for every property: readable, never written by a limited person.
create policy collections_docs_scope on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'collections-docs' or (select private.scope_all()) or private.collections_doc_ok(name)
         or split_part(name, '/', 1) = 'templates')
  with check (bucket_id <> 'collections-docs' or (select private.scope_all()) or private.collections_doc_ok(name));

-- 3. Mixed: only people with no limit read these directly --------------------------
do $$
declare t text;
begin
  foreach t in array array[
    -- insurance amounts over a whole policy, and history across records
    'cash_events', 'finance_agreement_policies', 'change_log', 'document_readings',
    -- collections dashboards, previews and mail across every property (the months themselves,
    -- collections_cycles, hold no property and stay readable so the review page can list them)
    'collections_dashboard_runs', 'collections_previews', 'collections_mail_log',
    -- AppWork notes translated, keyed by text not property
    'appwork_translations',
    -- payroll: a run covers every property and person at once
    'payroll_runs', 'payroll_run_inputs', 'payroll_run_cache', 'payroll_run_demos', 'payroll_run_events',
    'payroll_run_guide', 'payroll_run_adjustments', 'payroll_approvals', 'payroll_review_rows',
    'payroll_review_confirmations', 'payroll_exception_reviews', 'payroll_exception_sends',
    'payroll_fc_snapshots', 'payroll_fc_pull_log', 'payroll_gl', 'payroll_ctsavings_uploads',
    'payroll_ctsavings_matches', 'payroll_ctsavings_roster', 'payroll_employees', 'payroll_employee_settings',
    'payroll_employee_work_state', 'payroll_bill_groups', 'payroll_invoice_targets', 'payroll_locations',
    'payroll_listing_locations', 'payroll_periods', 'payroll_rates', 'payroll_rm_postings', 'payroll_rm_jobs',
    'payroll_rm_mappings', 'payroll_rm_gl_overrides', 'payroll_rm_location_checks', 'payroll_rm_discovery',
    'payroll_notifications_sent', 'payroll_data_stamp',
    -- settings include the tubs' Rent Manager charges per property
    'payroll_settings'] loop
    perform pg_temp.scope(t, '(select private.scope_all())');
  end loop;
end $$;

commit;
