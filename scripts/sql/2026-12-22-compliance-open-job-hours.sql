/*
 * Compliance › Technicians: hours worked on jobs not completed yet (owner, Dec 3 2026).
 *
 * Technicians were held to account for days the portal showed few or no hours, when they had worked
 * the whole day on work orders they had not finished (waiting on parts, the tenant not home, a second
 * visit needed). A completed order's hours are start to done; an open one has no done, so its hours
 * are the stretches its timers ran in AppWork's tech app (start_timer / stop_timer, and add_timer for
 * time typed in by hand), from the last assignment on. The morning read now reads every open order
 * assigned to a technician in full and keeps those stretches here, as [start in minutes since 1970,
 * minutes] (lib/compliance-core.ts timerSpans).
 *
 * compliance_tech_feed_v4 is v3 with a sixth value on each open work order: its stretches. v3 stays for
 * a page still running the older code during a deploy.
 */
begin;

alter table public.compliance_work_orders add column if not exists work_spans jsonb;
-- Signed-in people hold select on the whole of compliance_work_orders, so the new column needs no grant of its own.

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
    select w.assigned_to as who,
           floor(extract(epoch from w.created_at_aw) / 60)::bigint as c,
           floor(extract(epoch from w.completed_at) / 60)::bigint as d,
           w.work_minutes as m,
           (w.state = 'open') as open,
           case when w.state = 'open' and jsonb_typeof(w.work_spans) = 'array' and jsonb_array_length(w.work_spans) > 0
                then w.work_spans end as s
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
