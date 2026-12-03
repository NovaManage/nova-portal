/*
 * Compliance › Technicians: hours worked day by day, from when the timers ran (owner, Dec 3 2026).
 *
 * Hours worked were start to done added up job by job, which put a day's work on the day a job was
 * finished and none on the days before. They are now counted day by day from AppWork's timer logs, on
 * finished jobs and open ones alike (lib/compliance-core.ts dayMinutes); how long each job took from
 * start to done is still kept, and shown on its own. The morning read now keeps the timer stretches
 * (work_spans) on completed work orders too, worked out from the events it already keeps.
 *
 * compliance_tech_feed_v4 sends those stretches on every work order, not only on open ones. Same
 * arguments and shape as before (2026-12-22-compliance-open-job-hours.sql), so the page needs no other change.
 */
begin;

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
           case when jsonb_typeof(w.work_spans) = 'array' and jsonb_array_length(w.work_spans) > 0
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
