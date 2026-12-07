/*
 * Leasing: the showings calendar (owner, Dec 7 2026: "I don't see the Calendar page"). Page
 * leasing.calendar (/leasing/calendar), part leasing.calendar.showings: the week's showings by agent
 * and day. It only reads: booking, moving and marking a showing stay on the lead (Edit on Leads).
 * View on the part reads showings and the leads and units they are for, within a person's properties
 * (each table's own scope rule still applies).
 */
begin;

insert into public.perm_catalog (key, kind, module, area_key, record, label, description, sensitive, sort, limited_cap, needs, default_off)
values
  ('leasing.calendar', 'page', 'leasing', null, null, 'Showings calendar',
   'The week’s showings by agent and day, what came of each, and the ones still waiting for their result.', false, 416, null, null, false),
  ('leasing.calendar.showings', 'part', 'leasing', 'leasing.calendar', null, 'Showings',
   'Each showing: when, with whom, which unit, and whether they came.', false, 417, null, null, false)
on conflict (key) do nothing;

insert into public.perm_template_grants (template_key, perm_key, level)
values ('office_editor', 'leasing.calendar', 'view'), ('read_only', 'leasing.calendar', 'view')
on conflict (template_key, perm_key) do nothing;

drop policy if exists leasing_showings_read on public.leasing_showings;
create policy leasing_showings_read on public.leasing_showings for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.leads.leads', 'leasing.reports.reports', 'leasing.calendar.showings'], 'view')));
drop policy if exists leasing_leads_read on public.leasing_leads;
create policy leasing_leads_read on public.leasing_leads for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.leads.leads', 'leasing.reports.reports', 'leasing.calendar.showings'], 'view')));
drop policy if exists leasing_units_read on public.leasing_units;
create policy leasing_units_read on public.leasing_units for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'leasing.leads.leads', 'leasing.reports.reports', 'leasing.calendar.showings'], 'view')));

commit;
