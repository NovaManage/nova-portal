/*
 * Compliance: when each technician last used the AppWork app (owner, Dec 31 2026), for the Technicians page.
 *
 * compliance_tech_activity: one row per AppWork technician, active or disabled, with AppWork's own "Last Activity".
 * An empty time means AppWork has none: the technician never used the app. Names and times only, no email, phone
 * number or pass code. Written only by the reads (service role), read with View on either Technicians part. It names
 * no property, and Technicians is closed to a person limited to some properties, so it needs no property rule.
 */
begin;

create table if not exists public.compliance_tech_activity (
  tech_id           integer primary key,
  name              text not null,
  active            boolean not null default true,
  last_activity_at  timestamptz,
  seen_at           timestamptz not null default now()
);

alter table public.compliance_tech_activity enable row level security;
drop policy if exists compliance_tech_activity_read on public.compliance_tech_activity;
create policy compliance_tech_activity_read on public.compliance_tech_activity for select to authenticated
  using ((select private.can_any(array['compliance.technicians.ranking', 'compliance.technicians.jobs'], 'view')));
-- Read only for signed-in people (the database gives new tables every right by default): nobody types into it.
revoke insert, update, delete, truncate on public.compliance_tech_activity from authenticated;
grant select on public.compliance_tech_activity to authenticated;
revoke all on public.compliance_tech_activity from anon;
grant select, insert, update, delete on public.compliance_tech_activity to service_role;

commit;
