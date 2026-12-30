-- Leasing: reserving units, listing units from Compliance, outside brokers (owner, Dec 29 2026).
--
--   leasing_units.reserved_move_in   the move-in on the unit's Rent Manager reservation (the prospect's ReservedMoveIn),
--                                    read with the units; a future reservation counts as reserved too.
--   leasing_unit_facts                reserved_note (the team's note on a reserved unit), broker_share (which outside
--                                    brokers see the unit: none, all, or those chosen), broker_specials (brokers may
--                                    offer Nova's move-in specials on it), listed_from (the page its offer was last
--                                    switched on: Units, the make-ready board or Move-outs).
--   leasing_brokers                   the outside brokers, each tied to their portal sign-in; Leasing setup keeps them.
--   leasing_unit_brokers              the brokers chosen for a unit shared with some brokers only.
--   leasing_rm_writes                 each reservation and move-in date the portal wrote to Rent Manager, and its answer.
--   leasing_lead_rm.matched_by      'portal': the prospect the portal made to reserve a unit for the lead.
--   perm_catalog                      the Units for brokers page, Outside brokers on Leasing setup, Reserve units in Rent
--                                    Manager, Change move-in dates in Rent Manager, List units for leasing (twice: the
--                                    make-ready board and Move-outs each have their own) and the Outside broker role.
-- The make-ready board and Move-outs read each unit's offer and brokers and its move-in; Units reads each reserved
-- unit's turn on the board. Applied once; never edited afterwards.
begin;

alter table public.leasing_units add column if not exists reserved_move_in date;
comment on column public.leasing_units.reserved_move_in is 'The move-in on the unit''s Rent Manager reservation (the prospect''s ReservedMoveIn), while it is reserved.';

alter table public.leasing_unit_facts
  add column if not exists reserved_note text check (reserved_note is null or length(reserved_note) <= 1000),
  add column if not exists broker_share text not null default 'none' check (broker_share in ('none', 'all', 'some')),
  add column if not exists broker_specials boolean not null default false,
  add column if not exists listed_from text check (listed_from in ('units', 'make_ready', 'move_outs'));
comment on column public.leasing_unit_facts.broker_share is 'Which outside brokers see the unit while it is vacant, offered and not reserved: none, all, or those in leasing_unit_brokers.';

create table if not exists public.leasing_brokers (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid unique references public.profiles (id) on delete set null,
  name        text not null check (length(name) between 1 and 120),
  firm        text check (firm is null or length(firm) <= 120),
  email       text check (email is null or length(email) <= 200),
  phone       text check (phone is null or length(phone) <= 40),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
comment on table public.leasing_brokers is 'Outside brokers who may see the units Nova shares with them, each tied to their portal sign-in.';
alter table public.leasing_brokers enable row level security;
drop policy if exists leasing_brokers_read on public.leasing_brokers;
create policy leasing_brokers_read on public.leasing_brokers for select to authenticated
  using ((select private.can_any(array['leasing.settings.brokers', 'leasing.units.units', 'compliance.make_ready.board', 'compliance.move_outs.inspections'], 'view')));
drop policy if exists leasing_brokers_insert on public.leasing_brokers;
create policy leasing_brokers_insert on public.leasing_brokers for insert to authenticated
  with check ((select private.can('leasing.settings.brokers', 'edit')));
drop policy if exists leasing_brokers_update on public.leasing_brokers;
create policy leasing_brokers_update on public.leasing_brokers for update to authenticated
  using ((select private.can('leasing.settings.brokers', 'edit'))) with check ((select private.can('leasing.settings.brokers', 'edit')));
drop policy if exists leasing_brokers_delete on public.leasing_brokers;
create policy leasing_brokers_delete on public.leasing_brokers for delete to authenticated
  using ((select private.can('leasing.settings.brokers', 'edit')));
grant select, insert, update, delete on public.leasing_brokers to authenticated;
revoke all on public.leasing_brokers from anon;
grant select, insert, update, delete on public.leasing_brokers to service_role;
drop trigger if exists leasing_brokers_log on public.leasing_brokers;
create trigger leasing_brokers_log after insert or update or delete on public.leasing_brokers
  for each row execute function private.log_changes();

create table if not exists public.leasing_unit_brokers (
  id          uuid primary key default gen_random_uuid(),
  unit_id     uuid not null references public.leasing_units (id) on delete cascade,
  broker_id   uuid not null references public.leasing_brokers (id) on delete cascade,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  unique (unit_id, broker_id)
);
create index if not exists leasing_unit_brokers_broker on public.leasing_unit_brokers (broker_id);
comment on table public.leasing_unit_brokers is 'The outside brokers chosen for a unit shared with some brokers only.';
alter table public.leasing_unit_brokers enable row level security;
drop policy if exists leasing_unit_brokers_read on public.leasing_unit_brokers;
create policy leasing_unit_brokers_read on public.leasing_unit_brokers for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'compliance.make_ready.board', 'compliance.move_outs.inspections'], 'view')));
drop policy if exists leasing_unit_brokers_insert on public.leasing_unit_brokers;
create policy leasing_unit_brokers_insert on public.leasing_unit_brokers for insert to authenticated
  with check ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_unit_brokers_delete on public.leasing_unit_brokers;
create policy leasing_unit_brokers_delete on public.leasing_unit_brokers for delete to authenticated
  using ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_unit_brokers_scope on public.leasing_unit_brokers;
create policy leasing_unit_brokers_scope on public.leasing_unit_brokers as restrictive for all to authenticated
  using (exists (select 1 from public.leasing_units u where u.id = leasing_unit_brokers.unit_id))
  with check (exists (select 1 from public.leasing_units u where u.id = leasing_unit_brokers.unit_id));
revoke all on public.leasing_unit_brokers from authenticated;
grant select, insert, delete on public.leasing_unit_brokers to authenticated;
revoke all on public.leasing_unit_brokers from anon;
grant select, insert, update, delete on public.leasing_unit_brokers to service_role;
drop trigger if exists leasing_unit_brokers_log on public.leasing_unit_brokers;
create trigger leasing_unit_brokers_log after insert or update or delete on public.leasing_unit_brokers
  for each row execute function private.log_changes();

create table if not exists public.leasing_rm_writes (
  id              uuid primary key default gen_random_uuid(),
  at              timestamptz not null default now(),
  by              uuid,
  action          text not null check (action in ('reserve', 'move_in', 'create_prospect')),
  lead_id         uuid references public.leasing_leads (id) on delete set null,
  unit_id         uuid references public.leasing_units (id) on delete set null,
  rm_location_id  integer not null,
  rm_prospect_id  integer,
  rm_unit_id      integer,
  detail          jsonb not null default '{}'::jsonb,
  ok              boolean not null,
  error           text
);
create index if not exists leasing_rm_writes_unit on public.leasing_rm_writes (unit_id, at desc);
create index if not exists leasing_rm_writes_lead on public.leasing_rm_writes (lead_id, at desc);
comment on table public.leasing_rm_writes is 'Each reservation and move-in date the portal wrote to Rent Manager, with what was sent and Rent Manager''s answer. Written by the server only.';
alter table public.leasing_rm_writes enable row level security;
drop policy if exists leasing_rm_writes_read on public.leasing_rm_writes;
create policy leasing_rm_writes_read on public.leasing_rm_writes for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'leasing.leads.leads'], 'view')));
drop policy if exists leasing_rm_writes_scope on public.leasing_rm_writes;
create policy leasing_rm_writes_scope on public.leasing_rm_writes as restrictive for all to authenticated
  using ((unit_id is null or exists (select 1 from public.leasing_units u where u.id = leasing_rm_writes.unit_id))
     and (lead_id is null or exists (select 1 from public.leasing_leads l where l.id = leasing_rm_writes.lead_id)));
-- New tables come with every grant by default: signed-in people only read the log; the server writes it.
revoke all on public.leasing_rm_writes from authenticated;
grant select on public.leasing_rm_writes to authenticated;
revoke all on public.leasing_rm_writes from anon;
grant select, insert, update, delete on public.leasing_rm_writes to service_role;

-- A prospect the portal made in Rent Manager to reserve a unit for a lead is tied to it by the portal itself.
alter table public.leasing_lead_rm drop constraint if exists leasing_lead_rm_matched_by_check;
alter table public.leasing_lead_rm add constraint leasing_lead_rm_matched_by_check check (matched_by in ('email', 'phone', 'portal'));

-- Who reads what (lib/permissions/pages.ts): the board and Move-outs see each unit's offer and brokers; Units sees the board.
drop policy if exists leasing_units_read on public.leasing_units;
create policy leasing_units_read on public.leasing_units for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'leasing.leads.leads', 'leasing.reports.reports', 'leasing.calendar.showings',
    'compliance.violations.cases', 'compliance.make_ready.board', 'compliance.move_outs.inspections'], 'view')));
drop policy if exists leasing_unit_facts_read on public.leasing_unit_facts;
create policy leasing_unit_facts_read on public.leasing_unit_facts for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'leasing.leads.leads', 'leasing.reports.reports',
    'compliance.make_ready.board', 'compliance.move_outs.inspections'], 'view')));
drop policy if exists compliance_make_readies_read on public.compliance_make_readies;
create policy compliance_make_readies_read on public.compliance_make_readies for select to authenticated
  using ((select private.can_any(array['compliance.make_ready.board', 'leasing.units.units'], 'view')));
drop policy if exists compliance_mr_cards_read on public.compliance_mr_cards;
create policy compliance_mr_cards_read on public.compliance_mr_cards for select to authenticated
  using ((select private.can_any(array['compliance.make_ready.board', 'leasing.units.units'], 'view')));

insert into public.perm_catalog (key, kind, module, area_key, record, label, description, sensitive, sort, limited_cap, needs, default_off)
values
  ('leasing.brokers', 'page', 'leasing', null, null, 'Units for brokers',
   'The units Nova shares with outside brokers: what each is, its rent and where it is, while it is free to lease.', false, 418, null, null, false),
  ('leasing.brokers.units', 'part', 'leasing', 'leasing.brokers', null, 'Shared units',
   'Each unit shared with the broker signed in (Nova’s own people see every shared unit).', false, 419, null, null, false),
  ('leasing.settings.brokers', 'part', 'leasing', 'leasing.settings', null, 'Outside brokers',
   'The outside brokers who may see the units shared with them, each tied to their sign-in.', false, 410, null, null, false),
  ('leasing.reserve_unit', 'action', 'leasing', 'leasing.leads', null, 'Reserve units in Rent Manager',
   'Reserves a unit for a lead on the lead’s Rent Manager prospect, making the prospect first when there is none (owner, Dec 29 2026).', false, 420, null, 'edit', false),
  ('leasing.move_in_rm', 'action', 'leasing', 'leasing.units', null, 'Change move-in dates in Rent Manager',
   'Sets a reserved unit’s move-in date on its Rent Manager prospect (owner, Dec 29 2026).', false, 421, null, 'edit', false),
  ('compliance.list_units_mr', 'action', 'compliance', 'compliance.make_ready', null, 'List units for leasing',
   'Offers a unit on the board to renters, or holds it back, and chooses which outside brokers see it (owner, Dec 29 2026).', false, 133, null, 'view', false),
  ('compliance.list_units_mo', 'action', 'compliance', 'compliance.move_outs', null, 'List units for leasing',
   'Offers a vacated unit to renters, or holds it back, and chooses which outside brokers see it (owner, Dec 29 2026).', false, 134, null, 'view', false)
on conflict (key) do nothing;

insert into public.perm_templates (key, label, description, all_access, is_system, sort)
values ('outside_broker', 'Outside broker', 'A broker outside Nova: the Units for brokers page only, to see the units Nova shares with them. Nothing else.', false, true, 8)
on conflict (key) do nothing;

insert into public.perm_template_grants (template_key, perm_key, level)
values ('outside_broker', 'leasing.brokers', 'view'),
       ('office_editor', 'leasing.brokers', 'view'), ('read_only', 'leasing.brokers', 'view')
on conflict (template_key, perm_key) do nothing;
-- The Leasing role, where there is one: the brokers page and the two Rent Manager writes.
insert into public.perm_template_grants (template_key, perm_key, level)
select 'leasing', k, l from (values ('leasing.brokers', 'edit'), ('leasing.reserve_unit', 'allow'), ('leasing.move_in_rm', 'allow')) v(k, l)
 where exists (select 1 from public.perm_templates where key = 'leasing')
on conflict (template_key, perm_key) do nothing;

create or replace function private.change_log_section(t text) returns text
language sql immutable set search_path = public as $$
  select case
    when t in ('buildings', 'job_assignments', 'module_access', 'module_exclusions', 'modules', 'perm_audit', 'perm_overrides', 'perm_scope', 'perm_template_grants', 'perm_templates', 'profiles', 'properties', 'property_group_members', 'property_groups', 'property_links', 'property_streets', 'rm_properties', 'signup_invites') then 'admin'
    when t in ('appwork_paint_jobs', 'appwork_rm_units', 'appwork_translations', 'appwork_tub_jobs', 'appwork_tub_orders', 'payroll_approvals', 'payroll_bill_groups', 'payroll_commission_types', 'payroll_ctsavings_matches', 'payroll_ctsavings_roster', 'payroll_ctsavings_uploads', 'payroll_data_stamp', 'payroll_departments', 'payroll_employee_settings', 'payroll_employee_work_state', 'payroll_employees', 'payroll_exception_reviews', 'payroll_exception_sends', 'payroll_fc_pull_log', 'payroll_fc_snapshots', 'payroll_gl', 'payroll_gl_accounts', 'payroll_invoice_targets', 'payroll_listing_locations', 'payroll_locations', 'payroll_manager_assignments', 'payroll_notifications_sent', 'payroll_options', 'payroll_period_notes', 'payroll_periods', 'payroll_properties', 'payroll_punch_edits', 'payroll_rate_kinds', 'payroll_rates', 'payroll_reminders', 'payroll_review_confirmations', 'payroll_review_rows', 'payroll_rm_discovery', 'payroll_rm_gl_overrides', 'payroll_rm_jobs', 'payroll_rm_location_checks', 'payroll_rm_mappings', 'payroll_rm_postings', 'payroll_run_adjustments', 'payroll_run_cache', 'payroll_run_demos', 'payroll_run_events', 'payroll_run_guide', 'payroll_run_inputs', 'payroll_run_types', 'payroll_runs', 'payroll_settings', 'payroll_units', 'payroll_wc_types') then 'payroll'
    when t in ('collections_alloc_groups', 'collections_calls', 'collections_cases', 'collections_court_docs', 'collections_cycles', 'collections_dashboard_runs', 'collections_events', 'collections_mail_log', 'collections_pm_contacts', 'collections_previews', 'collections_reviews', 'collections_rm_writes', 'collections_settings', 'collections_sheet_import') then 'collections'
    when t in ('compliance_accepted_time', 'compliance_inspections', 'compliance_make_readies', 'compliance_move_outs', 'compliance_mr_cards', 'compliance_mr_crews', 'compliance_mr_items', 'compliance_mr_state', 'compliance_mr_week_units', 'compliance_mr_writes', 'compliance_order_assignments', 'compliance_runs', 'compliance_settings', 'compliance_tech_inspections', 'compliance_vio_cases', 'compliance_vio_docs', 'compliance_vio_events', 'compliance_vio_issuers', 'compliance_vio_items', 'compliance_vio_orders', 'compliance_vio_settings', 'compliance_vio_writes', 'compliance_work_orders') then 'compliance'
    when t in ('leasing_agent_properties', 'leasing_agents', 'leasing_autoreplies', 'leasing_brokers', 'leasing_calls', 'leasing_events', 'leasing_inbox_runs', 'leasing_inbox_skipped', 'leasing_job_runs', 'leasing_knowledge', 'leasing_lead_rm', 'leasing_leads', 'leasing_listings', 'leasing_offers', 'leasing_places', 'leasing_research_runs', 'leasing_research_threads', 'leasing_rm_writes', 'leasing_settings', 'leasing_showings', 'leasing_unit_brokers', 'leasing_unit_facts', 'leasing_unit_reads', 'leasing_unit_types', 'leasing_units') then 'leasing'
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
revoke all on function private.change_log_section(text) from public, anon;
grant execute on function private.change_log_section(text) to authenticated, service_role;

commit;
