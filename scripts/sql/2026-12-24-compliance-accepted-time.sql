/*
 * Compliance › Technicians: time typed in by hand, accepted as worked (owner, Dec 3 2026).
 *
 * Time a technician types in by hand (AppWork's add_timer) counts on the day it was typed; one entry
 * over the 8-hour cap (JOB_HOURS_CAP) is left out, as a timer left running is ("leave the typed in by
 * hand hours as is"). Someone with Edit on the ranking can accept such an entry as real time: it then
 * counts in full on the day it was typed. A row here is one accepted entry: the work order and the
 * entry's start (minutes since 1970, as work_spans keeps it), with the minutes typed, who accepted it
 * and when. Undoing it deletes the row.
 *
 * Owned by the ranking (compliance.technicians.ranking): read with View on the ranking or the jobs,
 * written with Edit on the ranking. Only for a work order the person can see.
 *
 * compliance_tech_feed_v4 marks an accepted entry with 2 in place of 1 (typed), so the page counts it.
 */
begin;

create table if not exists public.compliance_accepted_time (
  order_id     bigint not null references public.compliance_work_orders (order_id) on delete cascade,
  span_start   bigint not null,
  minutes      numeric not null check (minutes > 0),
  accepted_by  uuid default auth.uid(),
  accepted_at  timestamptz not null default now(),
  primary key (order_id, span_start)
);

alter table public.compliance_accepted_time enable row level security;
drop policy if exists compliance_accepted_time_read on public.compliance_accepted_time;
create policy compliance_accepted_time_read on public.compliance_accepted_time for select to authenticated
  using ((select private.can_any(array['compliance.technicians.ranking', 'compliance.technicians.jobs'], 'view')));
drop policy if exists compliance_accepted_time_insert on public.compliance_accepted_time;
create policy compliance_accepted_time_insert on public.compliance_accepted_time for insert to authenticated
  with check ((select private.can('compliance.technicians.ranking', 'edit')));
drop policy if exists compliance_accepted_time_delete on public.compliance_accepted_time;
create policy compliance_accepted_time_delete on public.compliance_accepted_time for delete to authenticated
  using ((select private.can('compliance.technicians.ranking', 'edit')));
drop policy if exists compliance_accepted_time_scope on public.compliance_accepted_time;
create policy compliance_accepted_time_scope on public.compliance_accepted_time as restrictive for all to authenticated
  using (exists (select 1 from public.compliance_work_orders w where w.order_id = compliance_accepted_time.order_id))
  with check (exists (select 1 from public.compliance_work_orders w where w.order_id = compliance_accepted_time.order_id));
grant select, insert, delete on public.compliance_accepted_time to authenticated;
revoke all on public.compliance_accepted_time from anon;
grant select, insert, update, delete on public.compliance_accepted_time to service_role;

-- Who accepted which entry, and who took it back, is in the change log.
drop trigger if exists compliance_accepted_time_log on public.compliance_accepted_time;
create trigger compliance_accepted_time_log after insert or update or delete on public.compliance_accepted_time
  for each row execute function private.log_changes();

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
                then (select jsonb_agg(case when jsonb_array_length(e) = 3 and exists (
                         select 1 from public.compliance_accepted_time a where a.order_id = w.order_id and a.span_start = (e->>0)::bigint)
                       then jsonb_build_array(e->0, e->1, 2) else e end)
                        from jsonb_array_elements(w.work_spans) e) end as s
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
