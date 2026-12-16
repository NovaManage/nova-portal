/*
  Leaving a property or a unit out of one module (owner, Dec 15 2026: a general per-module exclusion,
  "leave a single property or a single unit out of one module only", in the property foundation the way
  "No longer managed" works; portal consistency sweep B6, docs/portal-consistency-plan.md).

  module_exclusions holds one row per module and property, or per module and Rent Manager unit:
    - module        the one module it is left out of (Insurance, Payroll, Collections, Compliance, Leasing,
                    Inventory), or 'all': the company's own property or unit, left out of every module
                    (owner, Dec 15 2026: "assign on the permissions"; set on Administration › Permissions
                    with Edit on Property ties). A property Nova no longer manages is "No longer managed"
                    instead (properties.active, Administration › Properties).
    - property_id   the portal property (a Rent Manager property or a part under one). Leaving a property out
                    leaves its parts out too (lib/property-foundation.ts excludedFrom).
    - rm_unit_id    with it, only that unit: Rent Manager's UnitID in the property's own location (a unit id
                    is never looked up in another location), and unit_name to show it by.
  Modules read it through loadPropertyFoundation and ask excludedFrom(f, module, propertyId, unitId); their
  own older lists move onto it in follow-ups (check:properties own-exclusion keeps them from growing).

  Who: anyone who sees the property list or the module reads that module's rows. Writing a module's row
  needs Edit on the property list or on that module's own setup part (never View, check-security rule 11).
  It follows a person's property limit (rule 8), points at the property list (rule 9), and every change is
  logged under Administration with the property foundation (rule 15; lib/change-log.ts, regenerated below).

  Apply on the test project, then the live project, after 2027-01-26-shared-notify.sql, and run
  check-security.sql after each.
*/
begin;

create table if not exists public.module_exclusions (
  id          uuid primary key default gen_random_uuid(),
  module      text not null check (module in ('insurance', 'payroll', 'collections', 'compliance', 'leasing', 'inventory', 'all')),
  property_id uuid not null references public.properties (id) on delete cascade,
  rm_unit_id  int check (rm_unit_id is null or rm_unit_id > 0),
  unit_name   text,
  why         text check (why is null or length(why) <= 500),
  at          timestamptz not null default now(),
  by          uuid default auth.uid() references public.profiles (id),
  check (rm_unit_id is not null or unit_name is null)
);
comment on table public.module_exclusions is
  'A property (and its parts) or one Rent Manager unit left out of one module. lib/property-foundation.ts excludedFrom.';
create unique index if not exists module_exclusions_property on public.module_exclusions (module, property_id) where rm_unit_id is null;
create unique index if not exists module_exclusions_unit on public.module_exclusions (module, property_id, rm_unit_id) where rm_unit_id is not null;
create index if not exists module_exclusions_by_property on public.module_exclusions (property_id);

alter table public.module_exclusions enable row level security;

-- Each module's setup part, the one that already decides what that module covers.
create or replace function private.module_exclusion_writer(m text) returns text
language sql immutable set search_path = public as $$
  select case m
    when 'insurance' then 'insurance.lists.properties'
    when 'payroll' then 'payroll.setup.properties'
    when 'collections' then 'collections.settings.timeline'
    when 'compliance' then 'compliance.settings.move_outs'
    when 'leasing' then 'leasing.settings.general'
    when 'inventory' then 'inventory.setup.rm'
    when 'all' then 'admin.permissions.ties'
  end;
$$;
revoke all on function private.module_exclusion_writer(text) from public, anon;
grant execute on function private.module_exclusion_writer(text) to authenticated, service_role;

-- Read: anyone who sees the property list, a module's rows by anyone with a page in it, and the company's own
-- (module 'all') by anyone with a page in any module, since every module leaves it out.
drop policy if exists module_exclusions_read on public.module_exclusions;
create policy module_exclusions_read on public.module_exclusions for select to authenticated
  using ((select private.can('insurance.lists.properties', 'view')) or private.sees_module(module)
         or (module = 'all' and (select private.works_in_a_module())));
-- Write: the module's own setup part, or the property list for a single module; the company's own only from
-- Permissions (Property ties).
drop policy if exists module_exclusions_insert on public.module_exclusions;
create policy module_exclusions_insert on public.module_exclusions for insert to authenticated
  with check ((module <> 'all' and (select private.can('insurance.lists.properties', 'edit'))) or private.can(private.module_exclusion_writer(module), 'edit'));
drop policy if exists module_exclusions_update on public.module_exclusions;
create policy module_exclusions_update on public.module_exclusions for update to authenticated
  using ((module <> 'all' and (select private.can('insurance.lists.properties', 'edit'))) or private.can(private.module_exclusion_writer(module), 'edit'))
  with check ((module <> 'all' and (select private.can('insurance.lists.properties', 'edit'))) or private.can(private.module_exclusion_writer(module), 'edit'));
drop policy if exists module_exclusions_delete on public.module_exclusions;
create policy module_exclusions_delete on public.module_exclusions for delete to authenticated
  using ((module <> 'all' and (select private.can('insurance.lists.properties', 'edit'))) or private.can(private.module_exclusion_writer(module), 'edit'));

-- A person's property limit: only rows of properties they may see.
drop policy if exists module_exclusions_scope on public.module_exclusions;
create policy module_exclusions_scope on public.module_exclusions as restrictive for all to authenticated
  using ((select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check ((select private.scope_all()) or property_id in (select private.scoped_property_ids()));

revoke all on public.module_exclusions from anon;
grant select, insert, update, delete on public.module_exclusions to authenticated;
grant select, insert, update, delete on public.module_exclusions to service_role;

drop trigger if exists module_exclusions_log on public.module_exclusions;
create trigger module_exclusions_log after insert or update or delete on public.module_exclusions
  for each row execute function private.log_keyed_changes('except', 'anyone', 'id', 'at', 'by');

/* The change log's sections, regenerated from lib/change-log.ts (module_exclusions is the property
   foundation's, so Administration's). */
create or replace function private.change_log_section(t text) returns text
language sql immutable set search_path = public as $$
  select case
    when t in ('buildings', 'job_assignments', 'module_access', 'module_exclusions', 'modules', 'perm_audit', 'perm_overrides', 'perm_scope', 'perm_template_grants', 'perm_templates', 'profiles', 'properties', 'property_group_members', 'property_groups', 'property_links', 'rm_properties', 'signup_invites') then 'admin'
    when t in ('appwork_paint_jobs', 'appwork_rm_units', 'appwork_translations', 'appwork_tub_jobs', 'appwork_tub_orders', 'payroll_approvals', 'payroll_bill_groups', 'payroll_commission_types', 'payroll_ctsavings_matches', 'payroll_ctsavings_roster', 'payroll_ctsavings_uploads', 'payroll_data_stamp', 'payroll_departments', 'payroll_employee_settings', 'payroll_employee_work_state', 'payroll_employees', 'payroll_exception_reviews', 'payroll_exception_sends', 'payroll_fc_pull_log', 'payroll_fc_snapshots', 'payroll_gl', 'payroll_gl_accounts', 'payroll_invoice_targets', 'payroll_listing_locations', 'payroll_locations', 'payroll_manager_assignments', 'payroll_notifications_sent', 'payroll_options', 'payroll_period_notes', 'payroll_periods', 'payroll_properties', 'payroll_punch_edits', 'payroll_rate_kinds', 'payroll_rates', 'payroll_reminders', 'payroll_review_confirmations', 'payroll_review_rows', 'payroll_rm_discovery', 'payroll_rm_gl_overrides', 'payroll_rm_jobs', 'payroll_rm_location_checks', 'payroll_rm_mappings', 'payroll_rm_postings', 'payroll_run_adjustments', 'payroll_run_cache', 'payroll_run_demos', 'payroll_run_events', 'payroll_run_guide', 'payroll_run_inputs', 'payroll_run_types', 'payroll_runs', 'payroll_settings', 'payroll_units', 'payroll_wc_types') then 'payroll'
    when t in ('collections_alloc_groups', 'collections_calls', 'collections_cases', 'collections_court_docs', 'collections_cycles', 'collections_dashboard_runs', 'collections_events', 'collections_mail_log', 'collections_pm_contacts', 'collections_previews', 'collections_reviews', 'collections_rm_writes', 'collections_settings', 'collections_sheet_import') then 'collections'
    when t in ('compliance_accepted_time', 'compliance_inspections', 'compliance_make_readies', 'compliance_move_outs', 'compliance_mr_cards', 'compliance_mr_crews', 'compliance_mr_items', 'compliance_mr_state', 'compliance_mr_week_units', 'compliance_mr_writes', 'compliance_runs', 'compliance_settings', 'compliance_tech_inspections', 'compliance_vio_cases', 'compliance_vio_docs', 'compliance_vio_events', 'compliance_vio_issuers', 'compliance_vio_items', 'compliance_vio_orders', 'compliance_vio_settings', 'compliance_vio_writes', 'compliance_work_orders') then 'compliance'
    when t in ('leasing_agent_properties', 'leasing_agents', 'leasing_autoreplies', 'leasing_calls', 'leasing_events', 'leasing_inbox_runs', 'leasing_inbox_skipped', 'leasing_job_runs', 'leasing_knowledge', 'leasing_lead_rm', 'leasing_leads', 'leasing_listings', 'leasing_offers', 'leasing_places', 'leasing_research_runs', 'leasing_research_threads', 'leasing_settings', 'leasing_showings', 'leasing_unit_facts', 'leasing_unit_reads', 'leasing_unit_types', 'leasing_units') then 'leasing'
    when t in ('inventory_count_lines', 'inventory_counts', 'inventory_documents', 'inventory_excluded', 'inventory_flags', 'inventory_items', 'inventory_lots', 'inventory_move_costs', 'inventory_moves', 'inventory_piece_costs', 'inventory_pieces', 'inventory_purchase_lines', 'inventory_purchases', 'inventory_rm_customers', 'inventory_rm_map', 'inventory_rm_postings', 'inventory_run_bills', 'inventory_run_lines', 'inventory_runs', 'inventory_settings', 'inventory_units', 'inventory_vendor_lines') then 'inventory'
    when t in ('accrual_entries', 'ai_settings', 'broker_contacts', 'broker_emails', 'brokerages', 'carriers', 'cash_events', 'claim_communications', 'claim_documents', 'claims', 'coverage_standards', 'document_readings', 'entities', 'exclusions', 'finance_agreement_policies', 'finance_companies', 'gl_accounts', 'notice_conditions', 'notice_reminders_sent', 'policies', 'policy_actions', 'policy_allocations', 'policy_coverage_terms', 'policy_documents', 'policy_finance_terms', 'policy_links', 'policy_notices', 'policy_types', 'quote_comparisons', 'quote_documents', 'quote_exclusions', 'quote_review_answers', 'quote_revisions', 'quote_standards', 'quote_sublimits', 'rec_events', 'rec_letters', 'rec_settings', 'rec_submission_items', 'rec_submissions', 'recommendation_documents', 'recommendations', 'renewal_briefs', 'renewal_comparisons', 'renewal_cycles', 'renewal_events', 'renewal_learnings', 'renewal_quotes', 'renewal_reminders_sent', 'renewal_runs', 'renewal_settings', 'renewal_side_by_side', 'renewal_tasks', 'sublimits') then 'insurance'
    when t like 'payroll\_%' then 'payroll'
    when t like 'collections\_%' then 'collections'
    when t like 'compliance\_%' then 'compliance'
    when t like 'leasing\_%' then 'leasing'
    when t like 'inventory\_%' then 'inventory'
    when t like 'perm\_%' then 'admin'
    else 'insurance'
  end;
$$;
revoke all on function private.change_log_section(text) from public, anon;
grant execute on function private.change_log_section(text) to authenticated, service_role;

commit;
