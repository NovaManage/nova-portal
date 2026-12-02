/*
 * Compliance: inspections count as a technician's work (owner, Nov 2026).
 *
 * AppWork counts an inspection a technician completes (move-out, move-in, annual...) as one of his
 * completed tasks, and an open one as assigned work. The Technicians page counted only work orders,
 * so a technician who did 13 orders and 1 inspection showed 13 where AppWork showed 14.
 *
 * compliance_inspections keeps only move-out inspections, with the tenant's name, and belongs to
 * Move-out inspections. The Technicians page needs every inspection, but only who did it and when,
 * so it gets its own slim copy (no tenant), in the Technicians area like the work orders.
 *
 * compliance_tech_feed_v3 is v2 with these inspections added (no hands-on minutes: AppWork keeps
 * no timer on an inspection). v2 stays for a page still running the older code during a deploy.
 */
begin;

create table if not exists public.compliance_tech_inspections (
  inspection_id    bigint primary key,
  template         text,
  property_id      bigint,          -- AppWork's own property id, as on compliance_work_orders
  property_name    text,
  unit_number      text,
  status           text,
  state            text not null check (state in ('open', 'completed', 'cancelled')),
  assigned_to      text,
  tech_id          bigint,          -- set when AppWork assigned it to a technician (not an office user)
  created_at_aw    timestamptz,
  completed_at     timestamptz,
  seen_at          timestamptz not null default now()
);
create index if not exists compliance_ti_done on public.compliance_tech_inspections (state, completed_at);

alter table public.compliance_tech_inspections enable row level security;
drop policy if exists compliance_tech_inspections_read on public.compliance_tech_inspections;
create policy compliance_tech_inspections_read on public.compliance_tech_inspections for select to authenticated
  using ((select private.can('compliance.technicians', 'view')));
-- The same property limit as the work orders (Technicians is closed to a limited person anyway).
drop policy if exists compliance_tech_inspections_scope on public.compliance_tech_inspections;
create policy compliance_tech_inspections_scope on public.compliance_tech_inspections as restrictive for all to authenticated
  using ((select private.scope_all()) or (property_id in (select private.scoped_appwork_ids())))
  with check ((select private.scope_all()) or (property_id in (select private.scoped_appwork_ids())));

grant select on public.compliance_tech_inspections to authenticated;
grant select, insert, update, delete on public.compliance_tech_inspections to service_role;

create or replace function public.compliance_tech_feed_v3(p_since timestamptz, p_seen timestamptz default null)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with seen as (
    select coalesce(p_seen, (select max(started_at) from public.compliance_runs where status = 'done')) as at
  ), o as (
    select w.assigned_to as who,
           floor(extract(epoch from w.created_at_aw) / 60)::bigint as c,
           floor(extract(epoch from w.completed_at) / 60)::bigint as d,
           w.work_minutes as m,
           (w.state = 'open') as open
      from public.compliance_work_orders w, seen
     where w.assigned_to is not null
       and coalesce(w.assigned_to_type, 'tech') ilike '%tech%'
       and ((w.state = 'completed' and w.completed_at >= p_since)
         or (w.state = 'open' and (seen.at is null or w.seen_at >= seen.at)))
    union all
    select i.assigned_to,
           floor(extract(epoch from i.created_at_aw) / 60)::bigint,
           floor(extract(epoch from i.completed_at) / 60)::bigint,
           null::numeric,
           (i.state = 'open')
      from public.compliance_tech_inspections i, seen
     where i.assigned_to is not null and i.tech_id is not null
       and ((i.state = 'completed' and i.completed_at >= p_since)
         or (i.state = 'open' and (seen.at is null or i.seen_at >= seen.at)))
  ), names as (
    select who, (row_number() over (order by who)) - 1 as i from (select distinct who from o) x
  )
  select json_build_object(
    'n', coalesce((select json_agg(who order by i) from names), '[]'::json),
    'r', coalesce((select json_agg(json_build_array(names.i, o.c, o.d, o.m, o.open)) from o join names using (who)), '[]'::json));
$$;
revoke execute on function public.compliance_tech_feed_v3(timestamptz, timestamptz) from public, anon;
grant execute on function public.compliance_tech_feed_v3(timestamptz, timestamptz) to authenticated;

commit;
