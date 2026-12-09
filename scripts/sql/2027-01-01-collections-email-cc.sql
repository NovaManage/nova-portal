/*
 * Collections: who is copied on each email (owner, Dec 9 2026: "the option to assign who I want cc'd
 * on the emails to the attorney and the quit day review").
 *
 *   collections_settings.email_cc   { email key: [addresses] }, one list per email the portal sends
 *                                   (attorney, prequit, review, digest, marshal, pm_reinstatement;
 *                                   lib/collections-cc.ts). Part of Setup › People: changing it needs
 *                                   Edit on collections.settings.people, here as on the screen.
 *
 * The table's grants are table-wide, so the new column is readable and writable by the same people as
 * every other setting, through the same row rules. The settings-sections guard is the one from
 * 2026-11-25-permissions-review-fixes.sql with email_cc added to People (test:permissions reads the
 * newest file that defines it and checks it against lib/collections-settings-sections.ts).
 */
begin;

alter table public.collections_settings add column if not exists email_cc jsonb not null default '{}'::jsonb
  check (jsonb_typeof(email_cc) = 'object' and length(email_cc::text) <= 8000);

-- Which columns each settings section holds (lib/collections-settings-sections.ts and
-- lib/compliance-settings-sections.ts say the same; test:permissions keeps them equal).
create or replace function private.guard_settings_sections() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := to_jsonb(old); n jsonb := to_jsonb(new); s record;
begin
  if auth.uid() is null then return new; end if;
  for s in select * from (values
    ('collections_settings', 'collections.settings.timeline', 'Timeline', array['review_day', 'review_friday_to_monday', 'min_balance', 'quit_days', 'validity_days', 'reinstatement_wait_days', 'prequit_days', 'quit_from', 'excluded_codes', 'location_ids', 'excluded_properties', 'paid_threshold']),
    ('collections_settings', 'collections.settings.people', 'People', array['lead_email', 'supervisor_email', 'attorney_email', 'marshal_email', 'email_cc']),
    ('collections_settings', 'collections.settings.letters', 'Letters', array['ntq_template_name', 'reinstatement_template_name', 'ntq_fee', 'letter_merge_path', 'letter_profiles', 'right_to_counsel_path']),
    ('collections_settings', 'collections.settings.payments', 'Payments', array['online_refs', 'alloc_lookback_days', 'alloc_auto_fix', 'rm_tenant_url', 'calls_per_run']),
    ('collections_settings', 'collections.settings.automation', 'Automation', array['automation_on', 'ai_on']),
    ('compliance_settings', 'compliance.settings.move_outs', 'Move-out inspection', array['inspect_days', 'move_out_templates']),
    ('compliance_settings', 'compliance.settings.technicians', 'Technician', array['open_limit', 'stale_days', 'min_to_rank', 'exclude_techs'])
  ) v(tbl, part, label, cols) where v.tbl = tg_table_name loop
    if exists (select 1 from unnest(s.cols) c where (o -> c) is distinct from (n -> c))
       and not private.can(s.part, 'edit') then
      raise exception 'You may not change the % settings.', s.label;
    end if;
  end loop;
  if tg_table_name = 'collections_settings' and (o -> 'test_tenant') is distinct from (n -> 'test_tenant') then
    raise exception 'The test tenant is chosen on Collections setup › Testing.';
  end if;
  return new;
end;
$$;

commit;
