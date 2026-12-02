/*
 * Compliance, fourth pass: a smaller, self-contained technicians' feed.
 *
 * compliance_tech_feed_v2 (beside the first, which the code no longer calls) returns { n: [technician names], r: [[name index, created, completed,
 * minutes start → done, open], …] } — each name once instead of on every row, no order id — and,
 * given no "seen since", takes the latest good read itself, so a page can ask for it at the same
 * time as everything else instead of after reading the runs.
 *
 * Applied once, 2026-11-12, as migration compliance_4.
 */
create or replace function public.compliance_tech_feed_v2(p_since timestamptz, p_seen timestamptz default null)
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
  ), names as (
    select who, (row_number() over (order by who)) - 1 as i from (select distinct who from o) x
  )
  select json_build_object(
    'n', coalesce((select json_agg(who order by i) from names), '[]'::json),
    'r', coalesce((select json_agg(json_build_array(names.i, o.c, o.d, o.m, o.open)) from o join names using (who)), '[]'::json));
$$;
revoke execute on function public.compliance_tech_feed_v2(timestamptz, timestamptz) from public, anon;
grant execute on function public.compliance_tech_feed_v2(timestamptz, timestamptz) to authenticated;
