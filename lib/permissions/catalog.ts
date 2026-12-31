/**
 * Everything a person can be granted in the portal, in one place.
 *
 * Three kinds:
 *  - AREA: a part of a module (Payroll › Pay runs). None / View / Edit.
 *  - FIELD: one piece of information inside an area, as people see it on screen
 *    ("Hourly rate" on an Employee). View / Edit, and by default it follows its area,
 *    so a person only needs a field setting where they differ.
 *  - ACTION: a high-stakes step that is granted on its own, never bundled into
 *    Edit (post to Rent Manager, approve payroll, delete a policy). None / Allow.
 *
 * The database seed (perm_catalog) and the People page are both generated from this
 * file, so the two can't drift. Table names map each area to the data it covers,
 * which is what the row level security policies check (permissions part 2).
 *
 * Fields come from the columns people actually see. Internal columns (ids, file
 * storage paths, hashes, encrypted secrets, raw payloads) are not offered: nobody
 * reads them, and the area already covers them. Some money is not in a column at
 * all but inside stored Fingercheck and run snapshots, so those are listed as
 * computed fields (DATA_POINTS) and enforced where the snapshot is read.
 */

export type Level = 'none' | 'view' | 'edit';
export type ActionLevel = 'none' | 'allow';
export type ModuleKey = 'insurance' | 'payroll' | 'collections' | 'compliance' | 'leasing' | 'inventory' | 'admin';

export type Area = {
  key: string;
  module: ModuleKey;
  label: string;
  description: string;
  /** The tables this area's policies cover. */
  tables: string[];
};

export type Field = {
  key: string;          // area.table.column, or area.data.<name> for computed ones
  area: string;
  record: string;       // what it sits on, as people say it: "Policy", "Employee"
  label: string;
  sensitive: boolean;
  /** The column it maps to, or null for a value computed from a snapshot. */
  column: { table: string; column: string } | null;
};

export type Action = {
  key: string;
  module: ModuleKey;
  area: string;
  label: string;
  description: string;
};

export const MODULE_LABEL: Record<ModuleKey, string> = {
  insurance: 'Insurance', payroll: 'Payroll', collections: 'Collections',
  compliance: 'Compliance', leasing: 'Leasing', inventory: 'Inventory', admin: 'Administration',
};

/* ------------------------------------------------------------------ areas */

export const AREAS: Area[] = [
  // Insurance
  { key: 'insurance.policies', module: 'insurance', label: 'Policies',
    description: 'Policies, their properties and premium breakdown, finance terms, payment schedules, accruals and journals.',
    tables: ['policies', 'policy_allocations', 'policy_documents', 'policy_links', 'policy_finance_terms',
      'finance_agreement_policies', 'cash_events', 'accrual_entries', 'policy_actions', 'document_readings'] },
  { key: 'insurance.notices', module: 'insurance', label: 'Carrier notices',
    description: 'Cancellation, non-renewal and other notices with their answer dates.',
    tables: ['policy_notices', 'notice_conditions', 'notice_reminders_sent'] },
  { key: 'insurance.renewals', module: 'insurance', label: 'Renewals',
    description: 'Renewal cycles, broker quotes, comparisons and broker emails.',
    tables: ['renewal_cycles', 'renewal_events', 'renewal_quotes', 'renewal_tasks', 'renewal_briefs',
      'renewal_comparisons', 'renewal_side_by_side', 'renewal_runs', 'renewal_reminders_sent', 'quote_comparisons',
      'quote_documents', 'quote_exclusions', 'quote_revisions', 'quote_standards', 'quote_sublimits', 'broker_emails'] },
  { key: 'insurance.claims', module: 'insurance', label: 'Claims',
    description: 'Losses against policies, what was said and the documents.',
    tables: ['claims', 'claim_communications', 'claim_documents'] },
  { key: 'insurance.recommendations', module: 'insurance', label: 'Recommendations',
    description: 'Carrier inspection recommendations, letters and submissions.',
    tables: ['recommendations', 'recommendation_documents', 'rec_letters', 'rec_events', 'rec_submissions', 'rec_submission_items'] },
  { key: 'insurance.lists', module: 'insurance', label: 'Insurance lists & settings',
    description: 'Carriers, brokers, finance companies, policy types, standards, property groups and reminder settings.',
    tables: ['carriers', 'brokerages', 'broker_contacts', 'finance_companies', 'policy_types', 'coverage_standards',
      'exclusions', 'sublimits', 'property_groups', 'property_group_members', 'renewal_settings', 'rec_settings'] },
  { key: 'insurance.credentials', module: 'insurance', label: 'Carrier portal logins',
    description: 'Saved usernames and passwords for carrier and broker websites.',
    tables: ['portal_credentials'] },
  { key: 'insurance.reports', module: 'insurance', label: 'Insurance reports',
    description: 'Overview, analytics and premium history (read only).', tables: [] },

  // Payroll
  { key: 'payroll.runs', module: 'payroll', label: 'Pay runs',
    description: 'Runs, their steps and figures, Fingercheck pulls, bills, approval, Rent Manager posting and the general ledger.',
    tables: ['payroll_runs', 'payroll_periods', 'payroll_period_notes', 'payroll_run_inputs', 'payroll_run_events', 'payroll_run_adjustments',
      'payroll_run_guide', 'payroll_run_cache', 'payroll_run_demos', 'payroll_fc_snapshots', 'payroll_fc_pull_log',
      'payroll_gl', 'payroll_approvals', 'payroll_rm_jobs', 'payroll_rm_postings', 'payroll_rm_gl_overrides',
      'payroll_ctsavings_uploads', 'payroll_notifications_sent', 'payroll_data_stamp', 'change_log'] },
  { key: 'payroll.exceptions', module: 'payroll', label: 'Time-card exceptions',
    description: 'Daily exceptions, answers to them and the run sign-off.',
    tables: ['payroll_exception_reviews', 'payroll_exception_sends', 'payroll_review_rows',
      'payroll_review_confirmations', 'payroll_employee_work_state', 'payroll_punch_edits'] },
  { key: 'payroll.tubs', module: 'payroll', label: 'Tubs',
    description: 'Tub refinishing jobs from AppWork and the decisions on them.',
    tables: ['appwork_tub_jobs', 'appwork_tub_orders', 'appwork_translations'] },
  { key: 'payroll.people', module: 'payroll', label: 'Employees',
    description: 'Employees and their payroll settings: tax type, gas eligibility, positions and MyCTSavings.',
    tables: ['payroll_employees', 'payroll_employee_settings', 'payroll_ctsavings_roster', 'payroll_ctsavings_matches'] },
  { key: 'payroll.setup', module: 'payroll', label: 'Payroll setup',
    description: 'Rates, departments, properties and units, bill groups, invoice targets, GL accounts and Rent Manager mappings.',
    tables: ['payroll_departments', 'payroll_locations', 'payroll_properties', 'payroll_units', 'payroll_rates',
      'payroll_rate_kinds', 'payroll_wc_types', 'payroll_bill_groups', 'payroll_commission_types',
      'payroll_invoice_targets', 'payroll_gl_accounts', 'payroll_listing_locations', 'payroll_manager_assignments',
      'payroll_options', 'payroll_settings', 'payroll_reminders', 'payroll_run_types', 'payroll_rm_mappings', 'payroll_rm_location_checks',
      'payroll_rm_discovery', 'appwork_rm_units'] },
  { key: 'payroll.insights', module: 'payroll', label: 'Payroll insights',
    description: 'What payroll costs against what is recovered, across runs (read only).', tables: [] },

  // Collections
  { key: 'collections.cases', module: 'collections', label: 'NTQ & legal cases',
    description: 'Notices to quit, court cases, stipulations, calls and Rent Manager case writes.',
    tables: ['collections_cases', 'collections_events', 'collections_calls', 'collections_court_docs', 'collections_rm_writes'] },
  { key: 'collections.review', module: 'collections', label: 'Monthly review',
    description: 'The monthly list of tenants who owe, and the decision on each.',
    tables: ['collections_cycles', 'collections_reviews', 'collections_previews', 'collections_sheet_import'] },
  { key: 'collections.payments', module: 'collections', label: 'Online payments',
    description: 'Online payment allocation checks and fixes.', tables: ['collections_alloc_groups'] },
  { key: 'collections.performance', module: 'collections', label: 'Collections performance',
    description: 'Daily collections figures.',
    tables: ['collections_dashboard_runs'] },
  { key: 'collections.settings', module: 'collections', label: 'Collections setup',
    description: 'Timeline, letters, contacts and automation settings.',
    tables: ['collections_settings', 'collections_pm_contacts', 'collections_mail_log'] },

  // Compliance
  { key: 'compliance.move_outs', module: 'compliance', label: 'Move-out inspections',
    description: 'Move-outs, their inspections and why tenants left.',
    tables: ['compliance_move_outs', 'compliance_inspections'] },
  { key: 'compliance.make_ready', module: 'compliance', label: 'Make-ready board',
    description: 'Units being turned after their move-out inspection: their tasks in AppWork, crews, the week plan and units set aside.',
    tables: ['compliance_make_readies', 'compliance_mr_cards', 'compliance_mr_items', 'compliance_mr_crews', 'compliance_mr_week_units', 'compliance_mr_writes', 'compliance_mr_state'] },
  { key: 'compliance.technicians', module: 'compliance', label: 'Technicians',
    description: 'Work orders, inspections done and the technician ranking.', tables: ['compliance_work_orders', 'compliance_tech_inspections', 'compliance_accepted_time', 'compliance_order_assignments', 'compliance_tech_activity'] },
  { key: 'compliance.settings', module: 'compliance', label: 'Compliance setup',
    description: 'Templates, limits and data reads.', tables: ['compliance_settings', 'compliance_runs'] },

  // Administration and shared lists
  { key: 'admin.people', module: 'admin', label: 'People',
    description: 'Who has an account, their details and invitations.',
    tables: ['profiles', 'signup_invites', 'module_access'] },
  { key: 'admin.permissions', module: 'admin', label: 'Permissions',
    description: "Change what other people can see and do. Edit here means full control of everyone's access.",
    tables: ['perm_templates', 'perm_template_grants', 'perm_overrides', 'job_assignments', 'perm_audit'] },
  { key: 'admin.properties', module: 'admin', label: 'Properties & entities',
    description: 'The shared list of properties, buildings, entities and GL accounts every module uses.',
    tables: ['properties', 'buildings', 'entities', 'gl_accounts'] },
  { key: 'admin.ai', module: 'admin', label: 'AI settings & usage',
    description: 'The monthly AI cap, models and the usage log.', tables: ['ai_settings', 'ai_usage'] },
];

/* --------------------------------------------------------------- records */

/** What each table is, as people say it on screen. */
export const RECORD: Record<string, string> = {
  policies: 'Policy', policy_allocations: 'Property on a policy', policy_documents: 'Policy document',
  policy_links: 'Policy link', policy_finance_terms: 'Finance agreement', finance_agreement_policies: 'Policy on an agreement',
  cash_events: 'Scheduled payment', accrual_entries: 'Accrual entry', policy_actions: 'Policy activity',
  document_readings: 'Document reading', policy_notices: 'Carrier notice', notice_conditions: 'Notice condition',
  renewal_cycles: 'Renewal', renewal_events: 'Renewal note', renewal_quotes: 'Quote', renewal_tasks: 'Renewal task',
  quote_revisions: 'Quote revision', quote_standards: 'Quote standard check', quote_sublimits: 'Quote sublimit',
  quote_exclusions: 'Quote exclusion', quote_documents: 'Quote document', broker_emails: 'Broker email',
  claims: 'Claim', claim_communications: 'Claim note', claim_documents: 'Claim document',
  recommendations: 'Recommendation', recommendation_documents: 'Recommendation document', rec_letters: 'Recommendation letter',
  rec_events: 'Recommendation note', rec_submissions: 'Submission to carrier',
  carriers: 'Carrier', brokerages: 'Brokerage', broker_contacts: 'Broker contact', finance_companies: 'Finance company',
  policy_types: 'Policy type', coverage_standards: 'Coverage standard', exclusions: 'Exclusion', sublimits: 'Sublimit',
  property_groups: 'Property group', renewal_settings: 'Renewal settings', rec_settings: 'Recommendation settings',
  portal_credentials: 'Carrier portal login',
  payroll_runs: 'Pay run', payroll_periods: 'Pay period', payroll_period_notes: 'Pay period note', payroll_run_inputs: 'Run input file',
  payroll_run_adjustments: 'Run adjustment', payroll_fc_snapshots: 'Fingercheck pull', payroll_gl: 'General ledger check',
  payroll_approvals: 'Approval request', payroll_rm_postings: 'Rent Manager posting', payroll_rm_jobs: 'Posting job',
  payroll_rm_gl_overrides: 'GL account override', payroll_ctsavings_uploads: 'MyCTSavings upload', change_log: 'Change log entry',
  payroll_exception_reviews: 'Exception answer', payroll_exception_sends: 'Exceptions email', payroll_review_rows: 'Sign-off answer',
  payroll_review_confirmations: 'Run sign-off', payroll_employee_work_state: 'Employee work state',
  appwork_tub_jobs: 'Tub decision', appwork_tub_orders: 'Tub work order',
  payroll_employees: 'Employee', payroll_employee_settings: 'Employee payroll settings',
  payroll_ctsavings_roster: 'MyCTSavings participant', payroll_ctsavings_matches: 'MyCTSavings match',
  payroll_departments: 'Department', payroll_locations: 'Payroll location', payroll_properties: 'Payroll property',
  payroll_units: 'Unit', payroll_rates: 'Rate', payroll_rate_kinds: 'Rate type', payroll_wc_types: "Workers' comp class",
  payroll_bill_groups: 'Bill group', payroll_commission_types: 'Commission type', payroll_invoice_targets: 'Invoice target',
  payroll_gl_accounts: 'Payroll GL account', payroll_listing_locations: 'Listing location',
  payroll_manager_assignments: 'Manager assignment', payroll_options: 'Payroll option', payroll_settings: 'Payroll setting',
  payroll_reminders: 'Payroll reminder',
  payroll_punch_edits: 'Punch change in Fingercheck',
  payroll_run_types: 'Run type', payroll_rm_mappings: 'Rent Manager mapping', payroll_rm_location_checks: 'Location check',
  appwork_rm_units: 'AppWork unit match',
  collections_cases: 'Case', collections_events: 'Case activity', collections_calls: 'Phone call',
  collections_court_docs: 'Court document', collections_rm_writes: 'Rent Manager write',
  collections_cycles: 'Monthly review', collections_reviews: 'Tenant in review', collections_sheet_import: 'Sheet import row',
  collections_alloc_groups: 'Online payment', collections_dashboard_runs: 'Performance read',
  collections_settings: 'Collections settings',
  collections_pm_contacts: 'Property manager contact',
  compliance_move_outs: 'Move-out', compliance_inspections: 'Inspection', compliance_work_orders: 'Work order', compliance_accepted_time: 'Time typed by hand, accepted', compliance_order_assignments: 'Work order assignment', compliance_tech_activity: 'Technician’s last activity in AppWork',
  compliance_tech_inspections: "Technician's inspection",
  compliance_make_readies: 'Unit being turned', compliance_mr_cards: 'Make-ready card', compliance_mr_items: 'Make-ready task',
  compliance_mr_crews: 'Crew', compliance_mr_week_units: 'Unit planned for a week', compliance_mr_writes: 'Change sent to AppWork', compliance_mr_state: 'Make-ready board read',
  compliance_settings: 'Compliance settings', compliance_runs: 'Compliance read',
  profiles: 'Person', signup_invites: 'Invitation', properties: 'Property', buildings: 'Building', entities: 'Entity',
  gl_accounts: 'GL account', ai_settings: 'AI settings', ai_usage: 'AI call',
};

/* ---------------------------------------------------------------- columns */

/**
 * The columns people see, per table (ids, timestamps and audit columns removed).
 * Kept here, not read at runtime, so the catalog is reviewable in a diff when the
 * schema changes. scripts/permissions-check.mts compares it with the database.
 */
const COLUMNS: Record<string, string> = {
  accrual_entries: 'period_month category source amount memo',
  cash_events: 'due_date kind amount is_computed notes',
  policies: 'policy_number effective_date expiration_date total_premium pay_type status cancellation_date cancellation_basis expected_refund actual_refund_amount refund_received_date notes is_draft source_row taxes_and_fees',
  policy_allocations: 'premium effective_date ended_date endorsement_note',
  policy_documents: 'kind file_name notes active uploaded_at',
  policy_finance_terms: 'down_payment installment_count first_installment_date finance_fee stated_installment agreement_number covers_premium note active down_payment_date agreement_total_premium apr installment_amount due_day installment_fee',
  finance_agreement_policies: 'premium',
  policy_links: 'kind effective_date note',
  policy_actions: 'kind summary performed_at undone_at',
  policy_notices: 'kind received_date effective_date deadline_date source reference summary resolved_at resolution reinstated_at reinstatement_note extended_to extension_note',
  renewal_cycles: 'expiration_date incumbent_premium stage decision_note opened_at closed_at cancelled_reason',
  renewal_events: 'kind occurred_at body indicated_premium',
  renewal_quotes: 'is_incumbent status premium taxes_and_fees coverage additional_insured requires_bor quoted_at valid_until notes',
  renewal_tasks: 'label detail done_at note',
  quote_revisions: 'premium noted_at note',
  quote_standards: 'status note',
  quote_sublimits: 'amount',
  quote_exclusions: 'note',
  broker_emails: 'kind to_addresses reply_to subject body sent_at delivered',
  claims: 'claim_number date_of_loss reported_date status description cause reserve_amount paid_amount deductible adjuster_name adjuster_email adjuster_phone closed_date outcome',
  claim_communications: 'occurred_on party who channel summary',
  claim_documents: 'kind file_name active uploaded_at',
  recommendations: 'received_date rec_number rec_text due_date status photos_sent carrier_approved notes completed_at resolution_kind resolution_note resolved_on assigned_to last_chased_on original_due_date extension_granted_by extension_note photos_sent_on due_date_estimated',
  rec_letters: 'received_date due_date asap reference threatens_cancellation threat_note carrier_signed_off_at signed_off_note notes blocks_renewal blocks_renewal_note renewal_released_at renewal_released_note reinspection_offered_on reinspection_book_by reinspection_on reinspection_note signature_required signature_due_by signed_returned_on',
  rec_events: 'occurred_on kind with_whom channel summary',
  rec_submissions: 'sent_on sent_to channel note',
  carriers: 'name active aliases',
  brokerages: 'name active',
  broker_contacts: 'name email phone extension active',
  finance_companies: 'name active',
  policy_types: 'code name gl_account_premium gl_account_finance gl_account_billing_fee active category sort_order',
  coverage_standards: 'name requirement minimum_amount severity note sort active',
  exclusions: 'name stance note active',
  sublimits: 'name minimum_amount note active',
  property_groups: 'name kind note active',
  renewal_settings: 'recipients days_before_start days_incumbent_due days_others_due business_days_only reminders_active hurdle_small_pct hurdle_mid_pct hurdle_large_pct band_small_max band_mid_max broker_reply_to notice_nudges_active',
  rec_settings: 'default_assignee',
  portal_credentials: 'label portal_url username notes',
  payroll_runs: 'run_type status note closed_at input_source',
  payroll_periods: 'run_type starts_on ends_on process_on',
  payroll_period_notes: 'note',
  payroll_run_inputs: 'source row_count imported_at file_name excluded control',
  payroll_run_adjustments: 'kind key value',
  payroll_fc_snapshots: 'pulled_at trigger period_start period_end check_date mode counts errors',
  payroll_gl: 'check_date checked_at result fc_file_name fc_error',
  payroll_approvals: 'for_email for_name sent_at opened_at answered_at answer note revoked_at',
  payroll_rm_postings: 'doc_kind location_name label amount status rm_id tie_ok error finished_at',
  payroll_rm_jobs: 'total done status message started_at finished_at',
  payroll_rm_gl_overrides: 'line_label location_id old_gl_ref new_gl_ref new_gl_label set_at cleared_at',
  payroll_ctsavings_uploads: 'uploaded_at file_name row_count',
  change_log: 'table_name operation field_name old_value new_value changed_at',
  payroll_exception_reviews: 'rule note reviewed_at status who item_date detail accepted_at',
  payroll_exception_sends: 'sent_at to_email is_test item_count',
  payroll_review_rows: 'answer note seen answered_at',
  payroll_review_confirmations: 'confirmed_at notified',
  payroll_employee_work_state: 'employee_number employee_name state sui_code check_date',
  appwork_tub_jobs: 'decision photos_ok scope tile note decided_at tub_count tile_count',
  appwork_tub_orders: 'property_name unit_number category subcategory description assigned_to completed_at',
  payroll_employees: 'name display_name hourly_rate kind active',
  payroll_employee_settings: 'employee_number employee_name tax_type bill_as_position gas_eligible offhours_excluded offhours_reason offhours_from cts_required cts_reason',
  payroll_ctsavings_roster: 'employee_number employee_name status contribution_pct flat_amount effective_date note',
  payroll_ctsavings_matches: 'employee_number employee_name participant_name confirmed_at',
  payroll_departments: 'code description wc_type bill_group is_sbm_trade active sort_order',
  payroll_locations: 'key label rm_account note active',
  payroll_properties: 'short_name units maintenance_dept janitor_dept security_dept add_maintenance_dept note active listing_location portfolio rm_property',
  payroll_units: 'code rm_unit short_name street city state zip listing_location portfolio building rm_property note active is_property',
  payroll_rates: 'kind_key value effective_from note',
  payroll_rate_kinds: 'key label blurb unit active',
  payroll_wc_types: 'name rate_per_100 note',
  payroll_bill_groups: 'key run_type label location_key account_name has_unit kind active',
  payroll_commission_types: 'code label charge_mode fixed_amount percent_of_rent percent_floor needs_rent verify_paid_over bills',
  payroll_invoice_targets: 'run_type account_number charge_prefix label short_names source_group active catch_all note',
  payroll_gl_accounts: 'code label used_for role active',
  payroll_listing_locations: 'listing_label payroll_location commission_location active',
  payroll_manager_assignments: 'short_name manager_name units note active',
  payroll_options: 'key value label',
  payroll_settings: 'key value',
  payroll_run_types: 'key label cadence period_anchor_end month_start_day process_lag_days active',
  payroll_rm_mappings: 'location_name kind portal_key rm_label confirmed_at',
  payroll_rm_location_checks: 'location_name confirmed_at note',
  appwork_rm_units: 'aw_property_name aw_unit_number unit_code confirmed_at',
  collections_cases: 'status location_name tenant_display_id name property_short property_name unit manager_name balance_at_ntq owed_now rent approved_on issued_on signed_on sent_marshal_on served_on quit_on quit_overridden hold_until prequit_sent_on audit_ok sent_attorney_on docket_no court stip invalid_on invalid_reason reinstatement_sent_on outcome closed_on dnq_override',
  collections_events: 'at kind text undone_at',
  collections_calls: 'at direction tenant_number staff_name staff_number status talk_sec recorded transcript summary purpose sentiment scores action_required',
  collections_court_docs: 'title filed_on source link summary added_at',
  collections_rm_writes: 'at step method ok error note',
  collections_cycles: 'month pulled_at tenant_count note',
  collections_reviews: 'location_name tenant_display_id name property_short property_name unit manager_name rent balance owed section8 paid_this_month payments_this_month on_time_6 paid_months_6 contacts_30 last_contact_on promise do_not_ntq notes recommendation rec_reason rec_wait_until in_case decision wait_until decided_at decision_note',
  collections_sheet_import: 'tab row_no status note docket',
  collections_alloc_groups: 'month location_name name property_short property_name unit manager_name payments summary issues status note decided_at',
  collections_dashboard_runs: 'as_of trigger started_at finished_at status counts issues error',
  collections_settings: 'review_day min_balance excluded_codes quit_days quit_from validity_days reinstatement_wait_days prequit_days lead_email supervisor_email attorney_email marshal_email automation_on ai_on ntq_template_name reinstatement_template_name ntq_fee alloc_lookback_days calls_per_run alloc_auto_fix excluded_properties paid_threshold test_tenant',
  collections_pm_contacts: 'manager_name email phone',
  compliance_move_outs: 'loc tenant portfolio property unit unit_type manager move_in move_out notice_date eviction eviction_detail transfer reason_auto reason_evidence notes inspection reason_set reason_note reoccupied_on',
  compliance_inspections: 'template property_name unit_number tenant status state assigned_to completed_at due_date scheduled_for num_items completed_items total_cost_cents has_charges is_approved completed_by',
  compliance_work_orders: 'property_name unit_number category subcategory description priority status state assigned_to assigned_to_type assigned_at started_at completed_at work_minutes',
  compliance_settings: 'open_limit stale_days min_to_rank exclude_techs since inspect_days move_out_templates aw_templates',
  compliance_runs: 'as_of trigger started_at finished_at status counts issues error',
  profiles: 'full_name email active last_sign_in_at',
  signup_invites: 'email full_name note expires_at claimed_at revoked_at',
  properties: 'name street city state zip active unit_count in_rent_manager payroll_short_name',
  buildings: 'name city unit_count note active',
  entities: 'name active',
  gl_accounts: 'number name postable parent active',
  ai_settings: 'reading_active monthly_cap_usd model_read model_light',
  ai_usage: 'at purpose model cost_usd ok error',
};

/**
 * Fields that are sensitive: shown with a lock on the People page and, in part 3,
 * also masked inside the database (not only stripped on the server).
 */
const SENSITIVE = new Set([
  'payroll_employees.hourly_rate', 'payroll_rates.value', 'payroll_ctsavings_roster.contribution_pct',
  // Not payroll_rm_postings.amount: those are owner bills, which the owner decided are
  // not sensitive (bill lines show as they always have to anyone who sees Pay runs).
  'payroll_ctsavings_roster.flat_amount', 'payroll_wc_types.rate_per_100',
  'payroll_employee_settings.gas_eligible', 'payroll_employee_work_state.sui_code',
  'collections_calls.transcript', 'collections_calls.recorded', 'collections_calls.tenant_number',
  'portal_credentials.username', 'portal_credentials.portal_url',
  'claims.adjuster_phone', 'claims.adjuster_email',
]);

/** Values held inside stored snapshots rather than columns. */
const DATA_POINTS: Array<{ area: string; record: string; name: string; label: string; sensitive: boolean }> = [
  { area: 'payroll.runs', record: 'Pay run', name: 'gross_pay', label: 'Employee gross pay', sensitive: true },
  { area: 'payroll.runs', record: 'Pay run', name: 'net_pay', label: 'Employee net pay', sensitive: true },
  { area: 'payroll.runs', record: 'Pay run', name: 'pay_rates', label: 'Pay rates used in the run', sensitive: true },
  { area: 'payroll.runs', record: 'Pay run', name: 'gas_pay', label: 'Gas pay amounts', sensitive: true },
  { area: 'payroll.runs', record: 'Pay run', name: 'employer_tax', label: 'Employer taxes', sensitive: true },
  { area: 'payroll.runs', record: 'Pay run', name: 'contractor_pay', label: 'Contractor pay', sensitive: true },
  { area: 'payroll.runs', record: 'Pay run', name: 'commissions', label: 'Commission amounts', sensitive: true },
  { area: 'payroll.runs', record: 'Pay run', name: 'deductions', label: '401(k) and other deductions', sensitive: true },
  { area: 'payroll.runs', record: 'Pay run', name: 'bills', label: 'Owner bills and back-charges', sensitive: false },
  { area: 'payroll.runs', record: 'Pay run', name: 'hours', label: 'Hours and punches', sensitive: false },
  { area: 'payroll.runs', record: 'Pay run', name: 'totals', label: 'Run totals', sensitive: false },
  { area: 'payroll.insights', record: 'Insights', name: 'cost_by_person', label: 'Cost by person', sensitive: true },
  { area: 'payroll.insights', record: 'Insights', name: 'cost_by_property', label: 'Cost by property', sensitive: false },
  { area: 'collections.cases', record: 'Case', name: 'tenant_ssn_dob', label: 'Tenant SSN and date of birth', sensitive: true },
  { area: 'collections.cases', record: 'Case', name: 'ledger', label: 'Tenant ledger from Rent Manager', sensitive: false },
  { area: 'insurance.reports', record: 'Reports', name: 'premium_totals', label: 'Premium and cost totals', sensitive: false },
];

const LABEL_OVERRIDES: Record<string, string> = {
  rm: 'Rent Manager', rm_id: 'Rent Manager ID', rm_unit: 'Rent Manager unit', rm_property: 'Rent Manager property',
  rm_account: 'Rent Manager account', gl: 'GL', apr: 'APR', sui_code: 'SUI code', bor: 'BOR',
  requires_bor: 'Requires broker of record', tie_ok: 'Ties out', fc_file_name: 'Fingercheck file',
  fc_error: 'Fingercheck error', ntq_fee: 'NTQ fee', section8: 'Section 8', on_time_6: 'On time, last 6 months',
  paid_months_6: 'Months paid, last 6', contacts_30: 'Contacts, last 30 days', dnq_override: 'Do-not-NTQ override',
  tenant_display_id: 'Tenant ID', rec_text: 'Recommendation', rec_number: 'Number', cts_required: 'MyCTSavings required',
  cts_reason: 'MyCTSavings reason', is_sbm_trade: 'SBM trade', wc_type: "Workers' comp class",
  rate_per_100: 'Rate per $100', total_cost_cents: 'Total cost', talk_sec: 'Talk time',
};

const humanize = (col: string) => {
  if (LABEL_OVERRIDES[col]) return LABEL_OVERRIDES[col];
  const s = col.replace(/_(at|on)$/, (m) => (m === '_at' ? ' at' : ' on')).replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const areaOfTable = new Map<string, string>();
for (const a of AREAS) for (const t of a.tables) areaOfTable.set(t, a.key);

export const FIELDS: Field[] = [
  ...Object.entries(COLUMNS).flatMap(([table, cols]) => {
    const area = areaOfTable.get(table);
    if (!area) return [];
    return cols.split(' ').map((column) => ({
      key: `${area}.${table}.${column}`,
      area,
      record: RECORD[table] ?? humanize(table),
      label: humanize(column),
      sensitive: SENSITIVE.has(`${table}.${column}`),
      column: { table, column },
    }));
  }),
  ...DATA_POINTS.map((d) => ({
    key: `${d.area}.data.${d.name}`, area: d.area, record: d.record, label: d.label,
    sensitive: d.sensitive, column: null,
  })),
];

/* --------------------------------------------------------------- actions */

/**
 * High-stakes steps, each granted on its own. The keys are what server code and
 * policies check. templates.ts records who holds each today.
 */
export const ACTIONS: Action[] = [
  { key: 'insurance.go_live', module: 'insurance', area: 'insurance.policies', label: 'Post a policy schedule (go live)',
    description: 'Generates and posts the accrual and payment schedule for a draft.' },
  { key: 'insurance.end_policy', module: 'insurance', area: 'insurance.policies', label: 'Cancel or rewrite a policy',
    description: 'Writes off, refunds or rewrites the remaining schedule.' },
  { key: 'insurance.undo', module: 'insurance', area: 'insurance.policies', label: 'Undo a posted change',
    description: 'Reverses a go-live, endorsement, cancellation or other recorded action, or reopens a policy.' },
  { key: 'insurance.delete_policy', module: 'insurance', area: 'insurance.policies', label: 'Delete a policy',
    description: 'Removes a policy and everything it posted.' },
  { key: 'insurance.delete_document', module: 'insurance', area: 'insurance.policies', label: 'Delete a policy document',
    description: 'Removes an uploaded document from a policy.' },
  { key: 'insurance.read_documents_ai', module: 'insurance', area: 'insurance.policies', label: 'Read documents with AI',
    description: 'Reads quotes, policies and renewals with AI to fill in the figures.' },
  { key: 'insurance.delete_notice', module: 'insurance', area: 'insurance.notices', label: 'Delete a carrier notice',
    description: 'Removes a notice and its answer dates.' },
  { key: 'insurance.email_brokers', module: 'insurance', area: 'insurance.renewals', label: 'Email brokers',
    description: 'Sends quote requests and follow-ups to brokers.' },
  { key: 'insurance.delete_renewal', module: 'insurance', area: 'insurance.renewals', label: 'Delete a renewal',
    description: 'Removes a renewal cycle with its quotes.' },
  { key: 'insurance.send_test_reminder', module: 'insurance', area: 'insurance.renewals', label: 'Send a test reminder',
    description: 'Sends a sample renewal or notice reminder email.' },
  { key: 'insurance.delete_claim', module: 'insurance', area: 'insurance.claims', label: 'Delete a claim',
    description: 'Removes a claim or one of its log entries.' },
  { key: 'insurance.delete_recommendation', module: 'insurance', area: 'insurance.recommendations', label: 'Delete a recommendation',
    description: 'Removes a recommendation, its notes or a letter.' },
  { key: 'insurance.renewal_settings', module: 'insurance', area: 'insurance.lists', label: 'Change reminder settings',
    description: 'Who gets renewal and notice reminders, and when.' },
  { key: 'insurance.see_credentials', module: 'insurance', area: 'insurance.credentials', label: 'Reveal saved passwords',
    description: 'Shows the password of a carrier or broker website login.' },
  { key: 'payroll.pull_fingercheck', module: 'payroll', area: 'payroll.runs', label: 'Pull from Fingercheck',
    description: 'Reads time cards and payroll from Fingercheck (read only on their side).' },
  { key: 'payroll.fingercheck_diagnostics', module: 'payroll', area: 'payroll.runs', label: 'Test the Fingercheck connection',
    description: 'Runs the connection check and shows what Fingercheck returned.' },
  { key: 'payroll.test_runs', module: 'payroll', area: 'payroll.runs', label: 'Start a test run',
    description: 'Runs an old period again to compare, without posting anything.' },
  { key: 'payroll.skip_step', module: 'payroll', area: 'payroll.runs', label: 'Skip a run step',
    description: 'Passes a step without its check, with a reason.' },
  { key: 'payroll.mark_bill_paid', module: 'payroll', area: 'payroll.runs', label: 'Mark a bill paid',
    description: 'Records that an owner bill was paid.' },
  { key: 'payroll.send_for_approval', module: 'payroll', area: 'payroll.runs', label: 'Send the run for approval',
    description: 'Emails the approval link with the figures, or records the approval.' },
  { key: 'payroll.post_rm', module: 'payroll', area: 'payroll.runs', label: 'Post to Rent Manager',
    description: 'Posts owner bills and invoices into Rent Manager.' },
  { key: 'payroll.override_rm_gl', module: 'payroll', area: 'payroll.runs', label: 'Change a bill’s GL account',
    description: 'Posts one bill line to a different Rent Manager GL account.' },
  { key: 'payroll.close_run', module: 'payroll', area: 'payroll.runs', label: 'Close or reopen a run',
    description: 'Closes the run so its figures stop changing, or reopens it.' },
  { key: 'payroll.delete_run', module: 'payroll', area: 'payroll.runs', label: 'Delete a run',
    description: 'Removes a run and its figures.' },
  { key: 'payroll.send_for_review', module: 'payroll', area: 'payroll.exceptions', label: 'Send exceptions for review',
    description: 'Emails the time-card exceptions to the exception reviewer.' },
  { key: 'payroll.answer_exceptions', module: 'payroll', area: 'payroll.exceptions', label: 'Answer time-card exceptions',
    description: 'Marks exceptions fixed or not an exception, and signs off the run.' },
  { key: 'payroll.accept_answers', module: 'payroll', area: 'payroll.exceptions', label: 'Accept or deny the reviewer’s answers',
    description: '“Not an exception” answers need someone else to accept them.' },
  { key: 'payroll.view_as_reviewer', module: 'payroll', area: 'payroll.exceptions', label: 'View as the reviewer',
    description: 'Opens the review page exactly as the reviewer sees it.' },
  { key: 'payroll.decide_tubs', module: 'payroll', area: 'payroll.tubs', label: 'Decide tubs',
    description: 'Pulls tub jobs from AppWork and records what is billed.' },
  { key: 'payroll.confirm_ctsavings', module: 'payroll', area: 'payroll.people', label: 'Confirm MyCTSavings matches',
    description: 'Confirms which employee each MyCTSavings participant is.' },
  { key: 'payroll.manage_settings', module: 'payroll', area: 'payroll.setup', label: 'Change payroll settings',
    description: 'Notifications and employee payroll settings.' },
  { key: 'payroll.map_rm', module: 'payroll', area: 'payroll.setup', label: 'Map Rent Manager locations',
    description: 'Reads Rent Manager and confirms which accounts and properties match.' },
  { key: 'payroll.set_gl_code', module: 'payroll', area: 'payroll.setup', label: 'Set the Fingercheck ledger code',
    description: 'Changes the ledger code Fingercheck uses.' },
  { key: 'collections.write_rm', module: 'collections', area: 'collections.cases', label: 'Write cases to Rent Manager',
    description: 'Issues NTQs, letters and charges and other case steps in Rent Manager.' },
  { key: 'collections.send_attorney', module: 'collections', area: 'collections.cases', label: 'Send a case to the attorney',
    description: 'Records the hand-off and emails the attorney.' },
  { key: 'collections.send_email', module: 'collections', area: 'collections.cases', label: 'Send collections emails',
    description: 'Case, pre-quit and test emails.' },
  { key: 'collections.import_sheet', module: 'collections', area: 'collections.review', label: 'Import the collections sheet',
    description: 'Brings in rows from the old Google Sheet and resolves them.' },
  { key: 'collections.fix_payments', module: 'collections', area: 'collections.payments', label: 'Fix online payment allocations',
    description: 'Reallocates online payments in Rent Manager.' },
  { key: 'collections.refresh', module: 'collections', area: 'collections.performance', label: 'Refresh collections data',
    description: 'Runs a fresh read from Rent Manager now.' },
  { key: 'compliance.mark_move_out', module: 'compliance', area: 'compliance.move_outs', label: 'Mark a move-out',
    description: 'Sets why a tenant left and links the inspection.' },
  { key: 'compliance.refresh', module: 'compliance', area: 'compliance.move_outs', label: 'Refresh compliance data',
    description: 'Runs a fresh read from Rent Manager and AppWork now.' },
  { key: 'compliance.change_tasks', module: 'compliance', area: 'compliance.make_ready', label: 'Change tasks in AppWork',
    description: 'Adds tasks to a unit\u2019s card in AppWork, and changes their day, who has them, done or N/A, and comments.' },
  { key: 'admin.invite', module: 'admin', area: 'admin.people', label: 'Invite people',
    description: 'Sends, resends and revokes invitations, and sends password resets.' },
  { key: 'admin.deactivate', module: 'admin', area: 'admin.people', label: 'Deactivate people',
    description: 'Turns a person’s access to the portal off or back on.' },
];

/* -------------------------------------------------------------- helpers */

export const AREA_BY_KEY = new Map(AREAS.map((a) => [a.key, a]));
export const ACTION_BY_KEY = new Map(ACTIONS.map((a) => [a.key, a]));
export const FIELD_BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));

export const fieldsOf = (area: string) => FIELDS.filter((f) => f.area === area);
export const actionsOf = (area: string) => ACTIONS.filter((a) => a.area === area);

/**
 * What a limit to certain properties does to areas that aren't about one property. The
 * database decides this (perm_catalog.limited_cap: scripts/sql/2026-11-17-property-scope-whole-areas.sql,
 * then scripts/sql/2026-11-19-property-scope-their-part.sql); this copy is for wording a
 * refusal and the People & permissions summary, and test:permissions keeps the two in step.
 *   none: records cover every property at once and can't yet be cut down; closed.
 *   part: records cover every property, but the portal shows a limited person only their
 *         properties' part of them (their rows, and figures worked out from those rows
 *         alone), read only. Any reader that does not cut them down refuses a limited person
 *         (lib/permissions/server.ts refusal, unless the caller says it shows only their part).
 *   view: settings for every property; readable (their own work uses them), never changed.
 */
export const LIMITED_CAP: Readonly<Record<string, 'none' | 'view' | 'part'>> = {
  ...Object.fromEntries(AREAS.filter((a) => a.module === 'payroll').map((a) => [a.key, 'none' as const])),
  // A run's bills and back-charges, for their properties (owner, Nov 2026). The rest of Payroll stays closed.
  'payroll.runs': 'part',
  'insurance.policies': 'part', 'insurance.renewals': 'part', 'insurance.reports': 'part',
  'collections.performance': 'part', 'compliance.technicians': 'none',
  'insurance.lists': 'view', 'admin.properties': 'view', 'collections.settings': 'view', 'compliance.settings': 'view',
};
/** The areas closed to a limited person. */
export const WHOLE_RECORD_AREAS: readonly string[] = Object.keys(LIMITED_CAP).filter((k) => LIMITED_CAP[k] === 'none');
/** The areas a limited person sees only their own properties' part of, read only. */
export const PART_AREAS: readonly string[] = Object.keys(LIMITED_CAP).filter((k) => LIMITED_CAP[k] === 'part');
