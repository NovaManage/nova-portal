/*
 * Compliance: each work order keeps its history, as AppWork kept it (owner, Dec 22 2026).
 *
 * compliance_order_assignments: one row per status event of an order (created, assigned, taken back,
 * completed, cancelled, reopened, or another change of status, by its own name in "event"). AppWork shows a
 * reopened order as a new "assigned" after its "completed", so those are kept as they come. Written only by
 * the reads (service role), read with View on either Technicians part, and only for a work order the person
 * can see. It is the record the Technicians page will count assignments from; nothing counts from it yet.
 *
 * compliance_work_orders also keeps who completed each order (its last "completed" event), for the record:
 * no count, ranking or score reads it (owner, Dec 22 2026: the completer was always the holder in the 813
 * completions kept, and the ranking stays as it is).
 *
 * compliance_runs.trigger gains 'daytime': the read every three hours in the working day
 * (/api/cron/compliance-daytime, on cron_call's fixed list below), so AppWork is fresher than once a morning.
 */
begin;

alter table public.compliance_work_orders
  add column if not exists completed_by text,
  add column if not exists completed_by_id integer,
  add column if not exists completed_by_type text;

create table if not exists public.compliance_order_assignments (
  event_id   bigint primary key,
  order_id   bigint not null references public.compliance_work_orders (order_id) on delete cascade,
  event      text not null,
  kind       text not null check (kind in ('created', 'assigned', 'revoked', 'completed', 'cancelled', 'reopened', 'status')),
  tech_id    integer,
  tech_name  text,
  at         timestamptz not null,
  by_name    text,
  by_type    text
);
create index if not exists compliance_order_assignments_order on public.compliance_order_assignments (order_id, at);

alter table public.compliance_order_assignments enable row level security;
drop policy if exists compliance_order_assignments_read on public.compliance_order_assignments;
create policy compliance_order_assignments_read on public.compliance_order_assignments for select to authenticated
  using ((select private.can_any(array['compliance.technicians.ranking', 'compliance.technicians.jobs'], 'view')));
drop policy if exists compliance_order_assignments_scope on public.compliance_order_assignments;
create policy compliance_order_assignments_scope on public.compliance_order_assignments as restrictive for all to authenticated
  using (exists (select 1 from public.compliance_work_orders w where w.order_id = compliance_order_assignments.order_id));
-- Read only for signed-in people (the database gives new tables every right by default): nobody types into it.
revoke insert, update, delete, truncate on public.compliance_order_assignments from authenticated;
grant select on public.compliance_order_assignments to authenticated;
revoke all on public.compliance_order_assignments from anon;
grant select, insert, update, delete on public.compliance_order_assignments to service_role;

-- Brought over from the events already kept on each order (timing_raw); the reads keep both from here on.
-- Only assignments, takings back and completions were kept before; the reads add the rest as each order is read in full.
update public.compliance_work_orders w
   set completed_by = nullif(btrim(e->>'created_by'), ''),
       completed_by_id = case when (e->>'created_by_id') ~ '^[0-9]+$' then (e->>'created_by_id')::integer end,
       completed_by_type = nullif(btrim(e->>'created_by_type'), '')
  from (select o.order_id,
               (select x from jsonb_array_elements(o.timing_raw) x where x->>'event_name' = 'completed'
                 order by x->>'datetime' desc limit 1) as e
          from public.compliance_work_orders o
         where o.state = 'completed' and jsonb_typeof(o.timing_raw) = 'array') c
 where c.order_id = w.order_id and c.e is not null;

insert into public.compliance_order_assignments (event_id, order_id, event, kind, tech_id, tech_name, at, by_name, by_type)
select (x->>'id')::bigint, o.order_id, lower(x->>'event_name'),
       case lower(x->>'event_name') when 'assigned' then 'assigned' when 'assignment_revoked' then 'revoked' else 'completed' end,
       case when lower(x->>'event_name') = 'completed'
            then case when (x->>'created_by_id') ~ '^[0-9]+$' then (x->>'created_by_id')::integer end
            else case when (x->>'tech_id') ~ '^[0-9]+$' then (x->>'tech_id')::integer end end,
       nullif(btrim(case when lower(x->>'event_name') = 'completed' then x->>'created_by' else x->>'assignee_name' end), ''),
       (x->>'datetime')::timestamptz,
       nullif(btrim(x->>'created_by'), ''), nullif(btrim(x->>'created_by_type'), '')
  from public.compliance_work_orders o, jsonb_array_elements(o.timing_raw) x
 where jsonb_typeof(o.timing_raw) = 'array'
   and lower(x->>'event_name') in ('assigned', 'assignment_revoked', 'completed')
   and (x->>'id') ~ '^[0-9]+$' and (x->>'datetime') is not null
on conflict (event_id) do nothing;

-- The daytime read.
alter table public.compliance_runs drop constraint if exists compliance_runs_trigger_check;
alter table public.compliance_runs add constraint compliance_runs_trigger_check check (trigger in ('schedule', 'daytime', 'refresh'));

-- cron_call's fixed list gains /api/cron/compliance-daytime; otherwise unchanged from 2027-01-19-collections-stipulations-cron.sql.
create or replace function public.cron_call(path text, timeout_ms int default 290000)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  token text;
  base constant text := 'https://nova-realty-portal.vercel.app';
  req bigint;
begin
  if cron_call.path is null or cron_call.path not in (
    '/api/cron/renewal-reminders',
    '/api/cron/fingercheck-pull',
    '/api/cron/payroll-watch',
    '/api/cron/collections',
    '/api/cron/collections-import',
    '/api/cron/collections-dashboard',
    '/api/cron/compliance',
    '/api/cron/rm-properties',
    '/api/cron/security-check',
    '/api/cron/leasing-inbox',
    '/api/cron/leasing-units',
    '/api/cron/leasing-sync',
    '/api/cron/inventory-weekly',
    '/api/cron/inventory-watch',
    '/api/cron/collections-stipulations',
    '/api/cron/compliance-daytime'
  ) then
    raise exception 'cron_call: not a scheduled job path';
  end if;

  update public.cron_calls c
     set status_code = r.status_code, error_msg = r.error_msg, settled_at = now()
    from net._http_response r
   where c.settled_at is null and c.request_id = r.id;

  update public.cron_calls set settled_at = now()
   where settled_at is null and called_at < now() - interval '1 hour';

  delete from public.cron_calls where called_at < now() - interval '30 days';

  select decrypted_secret into token from vault.decrypted_secrets where name = 'renewal_cron_secret';
  if token is null then raise exception 'renewal_cron_secret is not in the vault'; end if;
  select net.http_get(
    url := base || cron_call.path || '?source=postgres',
    headers := jsonb_build_object('Authorization', 'Bearer ' || token),
    timeout_milliseconds := timeout_ms
  ) into req;

  insert into public.cron_calls (path, request_id) values (cron_call.path, req);
end;
$$;
revoke execute on function public.cron_call(text, int) from public, anon, authenticated;

create or replace function public.trigger_compliance_daytime()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/compliance-daytime', 290000); end; $$;
revoke execute on function public.trigger_compliance_daytime() from public, anon, authenticated;

-- 14:20, 17:20, 20:20 and 23:20 UTC: 9:20 AM, 12:20, 3:20 and 6:20 PM in New York in winter (an hour later in summer).
select cron.unschedule('compliance-daytime') where exists (select 1 from cron.job where jobname = 'compliance-daytime');
select cron.schedule('compliance-daytime', '20 14,17,20,23 * * *', 'select public.trigger_compliance_daytime()');

-- The change log files the new table under Compliance, as lib/change-log.ts changeLogSectionSql() writes it (word for word).
create or replace function private.change_log_section(t text) returns text
language sql immutable set search_path = public as $$
  select case
    when t in ('buildings', 'job_assignments', 'module_access', 'module_exclusions', 'modules', 'perm_audit', 'perm_overrides', 'perm_scope', 'perm_template_grants', 'perm_templates', 'profiles', 'properties', 'property_group_members', 'property_groups', 'property_links', 'property_streets', 'rm_properties', 'signup_invites') then 'admin'
    when t in ('appwork_paint_jobs', 'appwork_rm_units', 'appwork_translations', 'appwork_tub_jobs', 'appwork_tub_orders', 'payroll_approvals', 'payroll_bill_groups', 'payroll_commission_types', 'payroll_ctsavings_matches', 'payroll_ctsavings_roster', 'payroll_ctsavings_uploads', 'payroll_data_stamp', 'payroll_departments', 'payroll_employee_settings', 'payroll_employee_work_state', 'payroll_employees', 'payroll_exception_reviews', 'payroll_exception_sends', 'payroll_fc_pull_log', 'payroll_fc_snapshots', 'payroll_gl', 'payroll_gl_accounts', 'payroll_invoice_targets', 'payroll_listing_locations', 'payroll_locations', 'payroll_manager_assignments', 'payroll_notifications_sent', 'payroll_options', 'payroll_period_notes', 'payroll_periods', 'payroll_properties', 'payroll_punch_edits', 'payroll_rate_kinds', 'payroll_rates', 'payroll_reminders', 'payroll_review_confirmations', 'payroll_review_rows', 'payroll_rm_discovery', 'payroll_rm_gl_overrides', 'payroll_rm_jobs', 'payroll_rm_location_checks', 'payroll_rm_mappings', 'payroll_rm_postings', 'payroll_run_adjustments', 'payroll_run_cache', 'payroll_run_demos', 'payroll_run_events', 'payroll_run_guide', 'payroll_run_inputs', 'payroll_run_types', 'payroll_runs', 'payroll_settings', 'payroll_units', 'payroll_wc_types') then 'payroll'
    when t in ('collections_alloc_groups', 'collections_calls', 'collections_cases', 'collections_court_docs', 'collections_cycles', 'collections_dashboard_runs', 'collections_events', 'collections_mail_log', 'collections_pm_contacts', 'collections_previews', 'collections_reviews', 'collections_rm_writes', 'collections_settings', 'collections_sheet_import') then 'collections'
    when t in ('compliance_accepted_time', 'compliance_inspections', 'compliance_make_readies', 'compliance_move_outs', 'compliance_mr_cards', 'compliance_mr_crews', 'compliance_mr_items', 'compliance_mr_state', 'compliance_mr_week_units', 'compliance_mr_writes', 'compliance_order_assignments', 'compliance_runs', 'compliance_settings', 'compliance_tech_inspections', 'compliance_vio_cases', 'compliance_vio_docs', 'compliance_vio_events', 'compliance_vio_issuers', 'compliance_vio_items', 'compliance_vio_orders', 'compliance_vio_settings', 'compliance_vio_writes', 'compliance_work_orders') then 'compliance'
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
