/*
  The change log: each change filed under the section of the part that owns its table, a record of every
  table people edit, and a rule that keeps it so (portal consistency sweep B6, Dec 15 2026;
  docs/portal-consistency-plan.md).

  1. Sections by owner, not by name. private.change_log_section picked a section by the table's name, so
     AppWork's tub and paint pay (appwork_*), Rent Manager's property list, properties, buildings and
     property groups all landed under Insurance. It is now generated from the permission catalog
     (lib/change-log.ts changeLogSectionSql: each table's owning part's module; the property foundation
     and Administration's own tables under Administration; anything no part owns by prefix, else
     Insurance). npm run test:permissions checks this file holds the generated function word for word.
     Who reads what follows: tub and paint pay now need Payroll's change-log part and every pay figure,
     like the rest of Payroll; property and group changes need Administration's change-log part.

  2. Every table people edit has a change-log trigger. New: private.log_keyed_changes, which is
     log_listed_changes plus the row's key in the snapshot of an update, for tables keyed by something
     other than a uuid id (a setting's key, an AppWork order). Each trigger names what is progress, not a
     decision (a sync's seen_at, an AI reading), and most log only what a person changed ('people'), so
     the morning syncs and the readers add nothing.

  3. private.change_log_exempt: every table signed-in people may write that has no change-log trigger,
     with why. check-security.sql rule 15 and private.security_check() rule 13
     (2027-01-26-shared-change-log-security-check.sql) fail on a table that is in neither. The group
     'to_review' is what was there before this rule and still needs its module to decide (the plan's
     follow-ups); it only shrinks.

  Apply on the test project, then the live project, then 2027-01-26-shared-change-log-security-check.sql,
  and run check-security.sql after each.
*/
begin;

/* ------------------------------------------------------------------ 1. sections by owner */
create or replace function private.change_log_section(t text) returns text
language sql immutable set search_path = public as $$
  select case
    when t in ('buildings', 'job_assignments', 'module_access', 'modules', 'perm_audit', 'perm_overrides', 'perm_scope', 'perm_template_grants', 'perm_templates', 'profiles', 'properties', 'property_group_members', 'property_groups', 'property_links', 'rm_properties', 'signup_invites') then 'admin'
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

/* ------------------------------------------------------------------ 2. the logging function */
-- Arguments: 'only' | 'except', then 'people' | 'anyone', then the key columns (comma-separated), then the
-- columns 'only' logs or 'except' leaves out. An update's row carries the key in row_snapshot, so a
-- setting's or an order's change says which one it was; an insert's or delete's snapshot leaves out the
-- 'except' columns (a reading can be large).
create or replace function private.log_keyed_changes()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  mode text := tg_argv[0];
  who text := tg_argv[1];
  keys text[] := string_to_array(tg_argv[2], ',');
  cols text[] := coalesce(tg_argv[3:], '{}');
  oldj jsonb; newj jsonb; snap jsonb; keyj jsonb; k text; raw text; rid uuid;
begin
  if mode not in ('only', 'except') or who not in ('people', 'anyone') or keys is null then
    raise exception 'log_keyed_changes on %: arguments are only|except, people|anyone, key columns, then columns', tg_table_name;
  end if;
  if who = 'people' and auth.uid() is null then return null; end if;
  if tg_op <> 'DELETE' then newj := to_jsonb(new); end if;
  if tg_op <> 'INSERT' then oldj := to_jsonb(old); end if;
  raw := coalesce(newj, oldj)->>'id';
  rid := case when raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raw::uuid end;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into keyj from jsonb_each(coalesce(newj, oldj)) e where e.key = any (keys);
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(newj) loop
      continue when (mode = 'only' and k <> all (cols)) or (mode = 'except' and k = any (cols));
      if coalesce(oldj->>k, '') is distinct from coalesce(newj->>k, '') then
        insert into change_log (table_name, record_id, operation, field_name, old_value, new_value, row_snapshot, changed_by)
        values (tg_table_name, rid, 'UPDATE', k, oldj->>k, newj->>k, keyj, auth.uid());
      end if;
    end loop;
    return null;
  end if;
  snap := coalesce(newj, oldj);
  if mode = 'only' then
    select coalesce(jsonb_object_agg(e.key, e.value), '{}') into snap from jsonb_each(snap) e where e.key = any (cols || keys);
  else
    snap := snap - cols;
  end if;
  insert into change_log (table_name, record_id, operation, row_snapshot, changed_by)
  values (tg_table_name, rid, tg_op, snap, auth.uid());
  return null;
end $$;
revoke all on function private.log_keyed_changes() from public, anon, authenticated;

/* ------------------------------------------------------------------ 2. the triggers */
do $$
declare r record;
begin
  for r in select * from (values
    -- Administration and the property foundation
    ('rm_properties',             'only',   'people', 'location_id,property_id', array['is_property']),
    ('property_group_members',    'except', 'people', 'group_id,property_id',    array[]::text[]),
    ('property_links',            'except', 'people', 'id',                      array['seen_at', 'confirmed_by', 'confirmed_at']),
    ('job_assignments',           'except', 'people', 'job_key',                 array['set_by', 'set_at']),
    -- Payroll (tub and paint pay are decided on the pay run; the settings hold Rent Manager caches the server writes)
    ('appwork_tub_jobs',          'except', 'people', 'order_id',                array['decided_by', 'decided_at']),
    ('appwork_paint_jobs',        'except', 'people', 'item_id',                 array['decided_by', 'decided_at']),
    ('payroll_settings',          'except', 'people', 'key',                     array['updated_by', 'updated_at']),
    ('payroll_rm_mappings',       'except', 'people', 'id',                      array['proposed_at', 'confirmed_by', 'confirmed_at']),
    ('payroll_rm_gl_overrides',   'except', 'people', 'id',                      array['set_by', 'set_at', 'cleared_by', 'cleared_at']),
    -- Leasing (the unit-type sync's and reader's columns are progress)
    ('leasing_unit_types',        'except', 'people', 'id',                      array['seen_at', 'set_by', 'set_at', 'read_kind', 'read_bedrooms', 'read_bathrooms', 'read_den']),
    ('leasing_lead_rm',           'except', 'people', 'id',                      array['seen_at']),
    -- Compliance and Inventory documents (the reader's columns are progress)
    ('compliance_vio_docs',       'except', 'people', 'id',                      array['reading', 'read_error', 'read_at']),
    ('inventory_documents',       'except', 'people', 'id',                      array['reading', 'problem']),
    -- Inventory's Rent Manager postings: what a person checked or marked paid (costs stay with Billing; the posting is its own record)
    ('inventory_rm_postings',     'except', 'people', 'id',                      array['payload', 'amount_cents', 'error', 'tries', 'claimed_at', 'checked_by', 'checked_at']),
    -- Insurance setup and decisions
    ('ai_settings',               'except', 'people', 'id',                      array['updated_at']),
    ('rec_settings',              'except', 'people', 'id',                      array['updated_at', 'updated_by']),
    ('coverage_standards',        'except', 'people', 'id',                      array['created_at']),
    ('exclusions',                'except', 'people', 'id',                      array[]::text[]),
    ('sublimits',                 'except', 'people', 'id',                      array[]::text[]),
    ('notice_conditions',         'except', 'people', 'notice_id,recommendation_id', array['created_by', 'created_at']),
    ('policy_coverage_terms',     'except', 'people', 'policy_id,quote_id,cycle_id', array['recorded_by', 'recorded_at']),
    ('finance_agreement_policies','except', 'people', 'finance_terms_id,policy_id', array[]::text[])
  ) as t(tbl, mode, who, keys, cols) loop
    execute format('drop trigger if exists %I on public.%I', r.tbl || '_log', r.tbl);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.log_keyed_changes(%s)',
      r.tbl || '_log', r.tbl, array_to_string(array[quote_literal(r.mode), quote_literal(r.who), quote_literal(r.keys)]
        || array(select quote_literal(c) from unnest(r.cols) c), ', '));
  end loop;
end $$;

/* ------------------------------------------------------------------ 3. the tables with no trigger, and why */
create table if not exists private.change_log_exempt (
  tbl text primary key,
  kind text not null check (kind in ('own_record', 'permissions', 'progress', 'copy', 'secret', 'to_review')),
  why text not null
);
revoke all on private.change_log_exempt from public, anon, authenticated;
comment on table private.change_log_exempt is
  'Tables signed-in people may write that have no change-log trigger, with why (check-security.sql rule 15). to_review only shrinks.';

insert into private.change_log_exempt (tbl, kind, why) values
  -- A record of its own: logging it would log the log.
  ('change_log', 'own_record', 'The change log itself.'),
  ('perm_audit', 'own_record', 'The permission history.'),
  ('collections_events', 'own_record', 'A case''s history.'),
  ('compliance_vio_events', 'own_record', 'A violation''s history.'),
  ('leasing_events', 'own_record', 'A lead''s history.'),
  ('payroll_run_events', 'own_record', 'A pay run''s history.'),
  ('rec_events', 'own_record', 'A recommendation''s history.'),
  ('renewal_events', 'own_record', 'A renewal''s history.'),
  ('payroll_punch_edits', 'own_record', 'Every punch changed in Fingercheck, with who and why.'),
  ('collections_mail_log', 'own_record', 'Every Collections email sent.'),
  ('collections_rm_writes', 'own_record', 'Every Collections write to Rent Manager.'),
  ('compliance_mr_writes', 'own_record', 'Every make-ready write to AppWork.'),
  ('compliance_vio_writes', 'own_record', 'Every violation write to another system.'),
  ('payroll_rm_postings', 'own_record', 'Every Payroll posting to Rent Manager.'),
  ('payroll_rm_jobs', 'own_record', 'Every Payroll posting job.'),
  ('cron_calls', 'own_record', 'Every scheduled job''s call.'),
  ('collections_calls', 'own_record', 'Calls read from the phone system.'),
  ('leasing_calls', 'own_record', 'Calls read from the phone system.'),
  ('payroll_fc_pull_log', 'own_record', 'Every Fingercheck pull.'),
  -- Permissions: recorded in perm_audit by the permission actions and triggers.
  ('perm_overrides', 'permissions', 'Recorded in perm_audit.'),
  ('perm_scope', 'permissions', 'Recorded in perm_audit.'),
  ('perm_template_grants', 'permissions', 'Recorded in perm_audit.'),
  ('perm_templates', 'permissions', 'Recorded in perm_audit.'),
  ('perm_catalog', 'permissions', 'Generated from lib/permissions/pages.ts by migrations; nobody edits it.'),
  -- Progress: a run, a "sent once" marker or a stamp, not a decision.
  ('collections_dashboard_runs', 'progress', 'The dashboard''s morning run.'),
  ('compliance_runs', 'progress', 'Compliance''s runs.'),
  ('leasing_inbox_runs', 'progress', 'The inbox reader''s runs.'),
  ('leasing_job_runs', 'progress', 'Leasing''s scheduled runs.'),
  ('leasing_research_runs', 'progress', 'The research reader''s runs.'),
  ('renewal_runs', 'progress', 'The renewal reader''s runs.'),
  ('notice_reminders_sent', 'progress', 'A reminder sent once.'),
  ('renewal_reminders_sent', 'progress', 'A reminder sent once.'),
  ('payroll_notifications_sent', 'progress', 'A notice sent once.'),
  ('payroll_exception_sends', 'progress', 'An exceptions email sent.'),
  ('payroll_data_stamp', 'progress', 'When Payroll''s data last changed.'),
  ('leasing_inbox_skipped', 'progress', 'Emails the inbox reader left alone.'),
  ('compliance_mr_state', 'progress', 'Where each make-ready card was last read.'),
  ('payroll_employee_work_state', 'progress', 'Where each employee''s time card stands.'),
  ('payroll_run_guide', 'progress', 'The guided steps of a run (its history is payroll_run_events).'),
  -- A copy of another system, or worked out by the portal.
  ('appwork_rm_units', 'copy', 'AppWork''s and Rent Manager''s units.'),
  ('appwork_tub_orders', 'copy', 'AppWork''s tub orders.'),
  ('appwork_translations', 'copy', 'Translations of AppWork text.'),
  ('payroll_fc_snapshots', 'copy', 'Fingercheck''s time cards as pulled.'),
  ('payroll_run_cache', 'copy', 'A pay run worked out and kept.'),
  ('payroll_rm_discovery', 'copy', 'What Rent Manager has, as read.'),
  ('payroll_rm_location_checks', 'copy', 'Rent Manager location checks.'),
  ('payroll_gl', 'copy', 'The GL lines worked out for a run.'),
  ('payroll_run_demos', 'copy', 'Practice runs.'),
  ('leasing_unit_reads', 'copy', 'What the reader found in a unit''s files.'),
  ('leasing_units', 'copy', 'Rent Manager''s units, as read.'),
  ('inventory_units', 'copy', 'Rent Manager''s units, as read.'),
  ('compliance_mr_cards', 'copy', 'AppWork''s make-ready cards.'),
  ('compliance_mr_items', 'copy', 'AppWork''s make-ready items.'),
  ('compliance_work_orders', 'copy', 'AppWork''s work orders.'),
  ('compliance_inspections', 'copy', 'AppWork''s inspections.'),
  ('compliance_tech_inspections', 'copy', 'AppWork''s technician inspections.'),
  ('document_readings', 'copy', 'What the reader found in a document.'),
  ('collections_previews', 'copy', 'A morning run''s preview.'),
  ('collections_sheet_import', 'copy', 'The old Collections sheet, as imported.'),
  ('inventory_lots', 'copy', 'Inventory''s cost lots, worked out from purchases.'),
  ('inventory_move_costs', 'copy', 'Costs worked out for each move.'),
  ('inventory_piece_costs', 'copy', 'Costs worked out for each appliance.'),
  ('inventory_vendor_lines', 'copy', 'A vendor statement''s lines, as read.'),
  ('inventory_run_lines', 'copy', 'A weekly run''s lines, worked out.'),
  ('renewal_side_by_side', 'copy', 'A side-by-side worked out by the reader.'),
  ('renewal_comparisons', 'copy', 'A comparison worked out by the reader.'),
  ('quote_comparisons', 'copy', 'A comparison worked out by the reader.'),
  ('renewal_briefs', 'copy', 'A brief written by the reader.'),
  -- A secret: never copied into a log.
  ('password_reset_links', 'secret', 'Single-use reset links.'),
  -- Before this rule (Dec 15 2026): people may edit these, and their module decides whether each gets a
  -- trigger or moves to a group above (docs/portal-consistency-plan.md, B6 follow-ups). Only shrinks.
  ('broker_emails', 'to_review', 'Insurance: emails to brokers.'),
  ('claim_documents', 'to_review', 'Insurance: a claim''s files.'),
  ('quote_documents', 'to_review', 'Insurance: a quote''s files.'),
  ('quote_exclusions', 'to_review', 'Insurance: a quote''s exclusions.'),
  ('quote_review_answers', 'to_review', 'Insurance: answers to a quote''s review.'),
  ('quote_revisions', 'to_review', 'Insurance: a quote''s revisions.'),
  ('quote_standards', 'to_review', 'Insurance: a quote against the standards.'),
  ('quote_sublimits', 'to_review', 'Insurance: a quote''s sublimits.'),
  ('rec_submission_items', 'to_review', 'Insurance: a recommendation submission''s items.'),
  ('rec_submissions', 'to_review', 'Insurance: recommendation submissions.'),
  ('recommendation_documents', 'to_review', 'Insurance: a recommendation''s files.'),
  ('renewal_learnings', 'to_review', 'Insurance: what renewals taught.'),
  ('renewal_tasks', 'to_review', 'Insurance: a renewal''s tasks.'),
  ('collections_cycles', 'to_review', 'Collections: the monthly cycles.'),
  ('leasing_research_threads', 'to_review', 'Leasing: research threads.'),
  ('payroll_approvals', 'to_review', 'Payroll: the approver''s answers (also in the run''s history).'),
  ('payroll_ctsavings_matches', 'to_review', 'Payroll: MyCTSavings matches.'),
  ('payroll_ctsavings_roster', 'to_review', 'Payroll: the MyCTSavings roster.'),
  ('payroll_ctsavings_uploads', 'to_review', 'Payroll: MyCTSavings uploads.'),
  ('payroll_exception_reviews', 'to_review', 'Payroll: the reviewer''s answers to exceptions.'),
  ('payroll_review_confirmations', 'to_review', 'Payroll: the reviewer''s confirmations.'),
  ('payroll_review_rows', 'to_review', 'Payroll: the reviewer''s rows.'),
  ('payroll_run_inputs', 'to_review', 'Payroll: what was typed into a run.')
on conflict (tbl) do update set kind = excluded.kind, why = excluded.why;

commit;
