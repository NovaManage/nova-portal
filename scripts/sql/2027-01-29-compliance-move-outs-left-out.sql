-- Compliance: properties left out of move-outs, chosen on Setup (owner, Dec 15 2026; consistency sweep).
--
-- Move-outs are read at every managed Rent Manager property on Administration › Properties
-- (2027-01-28-compliance-move-out-places.sql). The management company's own property is a managed,
-- tied property (in its own portfolio group), so it would be read too: it is left out here instead,
-- as Collections leaves properties out of its review (collections_settings.excluded_properties), until
-- the shared exclusion model replaces both. Each entry is "location:PropertyID", never carried across
-- locations. It belongs to the Move-out inspection settings, so the section guard covers it.

alter table public.compliance_settings
  add column if not exists excluded_properties text[] not null default '{}';
comment on column public.compliance_settings.excluded_properties is
  'Rent Manager properties ("location:PropertyID") whose move-outs are not read: the management company''s own, and the like.';

-- The section guard as 2027-01-17-collections-performance-excluded-properties.sql left it, with excluded_properties
-- added to Move-out inspection (lib/compliance-settings-sections.ts says the same; test:permissions keeps them equal).
create or replace function private.guard_settings_sections() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := to_jsonb(old); n jsonb := to_jsonb(new); s record;
begin
  if auth.uid() is null then return new; end if;
  for s in select * from (values
    ('collections_settings', 'collections.settings.timeline', 'Timeline', array['review_day', 'review_friday_to_monday', 'min_balance', 'quit_days', 'validity_days', 'reinstatement_wait_days', 'prequit_days', 'quit_from', 'excluded_codes', 'location_ids', 'excluded_properties', 'performance_excluded_properties', 'paid_threshold']),
    ('collections_settings', 'collections.settings.people', 'People', array['lead_email', 'supervisor_email', 'attorney_email', 'marshal_email', 'email_cc']),
    ('collections_settings', 'collections.settings.letters', 'Letters', array['ntq_template_name', 'reinstatement_template_name', 'ntq_fee', 'letter_merge_path', 'letter_profiles', 'right_to_counsel_path']),
    ('collections_settings', 'collections.settings.payments', 'Payments', array['online_refs', 'alloc_lookback_days', 'alloc_auto_fix', 'rm_tenant_url', 'calls_per_run']),
    ('collections_settings', 'collections.settings.automation', 'Automation', array['automation_on', 'ai_on']),
    ('compliance_settings', 'compliance.settings.move_outs', 'Move-out inspection', array['inspect_days', 'move_out_templates', 'excluded_properties']),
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
