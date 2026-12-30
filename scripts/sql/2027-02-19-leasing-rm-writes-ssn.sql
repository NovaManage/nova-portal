-- Leasing: the whole SSN copied when a prospect moves to another location (owner, Dec 30 2026) is a logged write too:
-- 'ssn' rows say how many people's SSN were copied, never the number. And the change log's section function again, so
-- the new leasing_unit_broker_specials (2027-02-18) shows under Leasing (generated: changeLogSectionSql(), lib/change-log.ts).
-- Applied once; never edited afterwards.
begin;
alter table public.leasing_rm_writes drop constraint if exists leasing_rm_writes_action_check;
alter table public.leasing_rm_writes add constraint leasing_rm_writes_action_check
  check (action in ('reserve', 'move_in', 'create_prospect', 'transfer', 'lost', 'history', 'release', 'ssn'));

create or replace function private.change_log_section(t text) returns text
language sql immutable set search_path = public as $$
  select case
    when t in ('buildings', 'job_assignments', 'module_access', 'module_exclusions', 'modules', 'perm_audit', 'perm_overrides', 'perm_scope', 'perm_template_grants', 'perm_templates', 'profiles', 'properties', 'property_group_members', 'property_groups', 'property_links', 'property_streets', 'rm_properties', 'signup_invites') then 'admin'
    when t in ('appwork_paint_jobs', 'appwork_rm_units', 'appwork_translations', 'appwork_tub_jobs', 'appwork_tub_orders', 'payroll_approvals', 'payroll_bill_groups', 'payroll_commission_types', 'payroll_ctsavings_matches', 'payroll_ctsavings_roster', 'payroll_ctsavings_uploads', 'payroll_data_stamp', 'payroll_departments', 'payroll_employee_settings', 'payroll_employee_work_state', 'payroll_employees', 'payroll_exception_reviews', 'payroll_exception_sends', 'payroll_fc_pull_log', 'payroll_fc_snapshots', 'payroll_gl', 'payroll_gl_accounts', 'payroll_invoice_targets', 'payroll_listing_locations', 'payroll_locations', 'payroll_manager_assignments', 'payroll_notifications_sent', 'payroll_options', 'payroll_period_notes', 'payroll_periods', 'payroll_properties', 'payroll_punch_edits', 'payroll_rate_kinds', 'payroll_rates', 'payroll_reminders', 'payroll_review_confirmations', 'payroll_review_rows', 'payroll_rm_discovery', 'payroll_rm_gl_overrides', 'payroll_rm_jobs', 'payroll_rm_location_checks', 'payroll_rm_mappings', 'payroll_rm_postings', 'payroll_run_adjustments', 'payroll_run_cache', 'payroll_run_demos', 'payroll_run_events', 'payroll_run_guide', 'payroll_run_inputs', 'payroll_run_types', 'payroll_runs', 'payroll_settings', 'payroll_units', 'payroll_wc_types') then 'payroll'
    when t in ('collections_alloc_groups', 'collections_calls', 'collections_cases', 'collections_court_docs', 'collections_cycles', 'collections_dashboard_runs', 'collections_events', 'collections_mail_log', 'collections_pm_contacts', 'collections_previews', 'collections_reviews', 'collections_rm_writes', 'collections_settings', 'collections_sheet_import') then 'collections'
    when t in ('compliance_accepted_time', 'compliance_inspections', 'compliance_make_readies', 'compliance_move_outs', 'compliance_mr_cards', 'compliance_mr_crews', 'compliance_mr_items', 'compliance_mr_state', 'compliance_mr_week_units', 'compliance_mr_writes', 'compliance_order_assignments', 'compliance_runs', 'compliance_settings', 'compliance_tech_inspections', 'compliance_vio_cases', 'compliance_vio_docs', 'compliance_vio_events', 'compliance_vio_issuers', 'compliance_vio_items', 'compliance_vio_orders', 'compliance_vio_settings', 'compliance_vio_writes', 'compliance_work_orders') then 'compliance'
    when t in ('leasing_agent_properties', 'leasing_agents', 'leasing_autoreplies', 'leasing_brokers', 'leasing_calls', 'leasing_events', 'leasing_inbox_runs', 'leasing_inbox_skipped', 'leasing_job_runs', 'leasing_knowledge', 'leasing_lead_rm', 'leasing_leads', 'leasing_listings', 'leasing_offers', 'leasing_places', 'leasing_research_runs', 'leasing_research_threads', 'leasing_rm_writes', 'leasing_settings', 'leasing_showings', 'leasing_unit_broker_specials', 'leasing_unit_brokers', 'leasing_unit_facts', 'leasing_unit_reads', 'leasing_unit_types', 'leasing_units') then 'leasing'
    when t in ('inventory_count_lines', 'inventory_counts', 'inventory_documents', 'inventory_excluded', 'inventory_flags', 'inventory_items', 'inventory_lots', 'inventory_move_costs', 'inventory_moves', 'inventory_piece_costs', 'inventory_pieces', 'inventory_purchase_lines', 'inventory_purchases', 'inventory_rm_customers', 'inventory_rm_map', 'inventory_rm_plan', 'inventory_rm_postings', 'inventory_run_bills', 'inventory_run_lines', 'inventory_runs', 'inventory_settings', 'inventory_units', 'inventory_vendor_lines') then 'inventory'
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

commit;
