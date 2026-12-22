/*
 * Compliance: a work order is credited to whoever completed it, and each order keeps its assignment
 * history (owner, Dec 22 2026).
 *
 * AppWork's order says who it is assigned to now. An order can be handed from one technician to
 * another, and closed by someone other than its assignee, so the portal now keeps who completed it
 * (AppWork's last "completed" event: created_by, created_by_id, created_by_type) and counts a
 * completed order for that person. When the completion is not known yet (the order has not been read
 * in full) or was closed by an admin, it stays with the technician it is assigned to.
 *
 * compliance_order_assignments: one row per AppWork event that assigned, took back or completed an
 * order, as AppWork kept it. Written only by the daily and three-hourly reads (service role), read
 * with View on either Technicians part, and only for a work order the person can see.
 *
 * compliance_tech_feed_v4 credits a completed order to its completer.
 */
begin;

alter table public.compliance_work_orders
  add column if not exists completed_by text,
  add column if not exists completed_by_id integer,
  add column if not exists completed_by_type text;

create table if not exists public.compliance_order_assignments (
  event_id   bigint primary key,
  order_id   bigint not null references public.compliance_work_orders (order_id) on delete cascade,
  kind       text not null check (kind in ('assigned', 'revoked', 'completed')),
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
grant select on public.compliance_order_assignments to authenticated;
revoke all on public.compliance_order_assignments from anon;
grant select, insert, update, delete on public.compliance_order_assignments to service_role;

-- Brought over from the events already kept on each order (timing_raw); the reads keep both from here on.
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

insert into public.compliance_order_assignments (event_id, order_id, kind, tech_id, tech_name, at, by_name, by_type)
select (x->>'id')::bigint, o.order_id,
       case x->>'event_name' when 'assigned' then 'assigned' when 'assignment_revoked' then 'revoked' else 'completed' end,
       case when x->>'event_name' = 'completed'
            then case when (x->>'created_by_id') ~ '^[0-9]+$' then (x->>'created_by_id')::integer end
            else case when (x->>'tech_id') ~ '^[0-9]+$' then (x->>'tech_id')::integer end end,
       nullif(btrim(case when x->>'event_name' = 'completed' then x->>'created_by' else x->>'assignee_name' end), ''),
       (x->>'datetime')::timestamptz,
       nullif(btrim(x->>'created_by'), ''), nullif(btrim(x->>'created_by_type'), '')
  from public.compliance_work_orders o, jsonb_array_elements(o.timing_raw) x
 where jsonb_typeof(o.timing_raw) = 'array'
   and x->>'event_name' in ('assigned', 'assignment_revoked', 'completed')
   and (x->>'id') ~ '^[0-9]+$' and (x->>'datetime') is not null
on conflict (event_id) do nothing;

create or replace function public.compliance_tech_feed_v4(p_since timestamptz, p_seen timestamptz default null)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with seen as (
    select coalesce(p_seen, (select max(started_at) from public.compliance_runs where status = 'done')) as at
  ), o as (
    -- A completed order is credited to the technician who completed it; until that is known, or when an
    -- admin closed it, to the technician it is assigned to.
    select case when w.state = 'completed' and w.completed_by is not null and w.completed_by_type ilike '%tech%'
                then w.completed_by else w.assigned_to end as who,
           floor(extract(epoch from w.created_at_aw) / 60)::bigint as c,
           floor(extract(epoch from w.completed_at) / 60)::bigint as d,
           w.work_minutes as m,
           (w.state = 'open') as open,
           case when jsonb_typeof(w.work_spans) = 'array' and jsonb_array_length(w.work_spans) > 0
                then (select jsonb_agg(case when jsonb_array_length(e) = 3 and exists (
                         select 1 from public.compliance_accepted_time a where a.order_id = w.order_id and a.span_start = (e->>0)::bigint)
                       then jsonb_build_array(e->0, e->1, 2) else e end)
                        from jsonb_array_elements(w.work_spans) e) end as s
      from public.compliance_work_orders w, seen
     where ((w.state = 'completed' and w.completed_at >= p_since
             and ((w.completed_by is not null and w.completed_by_type ilike '%tech%')
               or (w.assigned_to is not null and coalesce(w.assigned_to_type, 'tech') ilike '%tech%')))
         or (w.state = 'open' and w.assigned_to is not null and coalesce(w.assigned_to_type, 'tech') ilike '%tech%'
             and (seen.at is null or w.seen_at >= seen.at)))
    union all
    select i.assigned_to,
           floor(extract(epoch from i.created_at_aw) / 60)::bigint,
           floor(extract(epoch from i.completed_at) / 60)::bigint,
           null::numeric,
           (i.state = 'open'),
           null::jsonb
      from public.compliance_tech_inspections i, seen
     where i.assigned_to is not null and i.tech_id is not null
       and ((i.state = 'completed' and i.completed_at >= p_since)
         or (i.state = 'open' and (seen.at is null or i.seen_at >= seen.at)))
  ), names as (
    select who, (row_number() over (order by who)) - 1 as i from (select distinct who from o) x
  )
  select json_build_object(
    'n', coalesce((select json_agg(who order by i) from names), '[]'::json),
    'r', coalesce((select json_agg(json_build_array(names.i, o.c, o.d, o.m, o.open, o.s)) from o join names using (who)), '[]'::json));
$$;
revoke execute on function public.compliance_tech_feed_v4(timestamptz, timestamptz) from public, anon;
grant execute on function public.compliance_tech_feed_v4(timestamptz, timestamptz) to authenticated;

commit;
