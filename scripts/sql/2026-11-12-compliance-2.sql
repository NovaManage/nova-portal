/*
 * Compliance, second pass (the owner, 11/12/2026):
 *  - Move-outs are held to AppWork's own move-out inspections (created from the make-ready
 *    board) and the make-ready itself. Work orders are never inspections: the link to a work
 *    order and the list of orders at the unit go.
 *  - The operations lead watches the process, not the deposit: "inspect within N days" replaces the deposit
 *    deadline. The move-out templates are chosen on Setup from AppWork's own list.
 *  - The inspection keeps what says the work was done properly: items checked of how many,
 *    charges, approval, who completed it.
 *  - The technicians page reads one compact feed (compliance_tech_feed) instead of every
 *    order's every column, and works the figures out in the browser.
 *
 * Applied once, 2026-11-12, as migration compliance_2.
 */

/* --------------------------------------------------------------- settings */
alter table public.compliance_settings add column if not exists inspect_days int not null default 3 check (inspect_days between 0 and 60);
alter table public.compliance_settings add column if not exists move_out_templates bigint[] not null default '{}';
alter table public.compliance_settings add column if not exists aw_templates jsonb not null default '[]';
alter table public.compliance_settings drop column if exists deposit_days;
alter table public.compliance_settings drop column if exists inspection_words;
grant update (inspect_days, move_out_templates, open_limit, stale_days, min_to_rank, exclude_techs, updated_by, updated_at)
  on public.compliance_settings to authenticated;

/* ------------------------------------------------------------- inspections */
alter table public.compliance_inspections add column if not exists num_items int;
alter table public.compliance_inspections add column if not exists completed_items int;
alter table public.compliance_inspections add column if not exists total_cost_cents bigint;
alter table public.compliance_inspections add column if not exists has_charges boolean;
alter table public.compliance_inspections add column if not exists is_approved boolean;
alter table public.compliance_inspections add column if not exists completed_by text;

/* --------------------------------------------------------------- move-outs */
alter table public.compliance_move_outs rename column unit_orders to unit_inspections;
alter table public.compliance_move_outs add column if not exists make_ready jsonb;
alter table public.compliance_move_outs drop column if exists inspection_order;
-- What the first reads matched were work orders, never inspections: the next read fills these in.
update public.compliance_move_outs set inspection = null, unit_inspections = '[]';

/* ---------------------------------------------------- the technicians' feed */
/*
 * Every technician's completed work orders since a day, and those open now (as the latest good
 * read saw them), as compact rows: [order id, technician, created, completed, minutes from start
 * to done, open]. Times are minutes since 1970. Security invoker: row level security applies,
 * so only someone with the compliance module gets anything.
 */
create or replace function public.compliance_tech_feed(p_since timestamptz, p_seen timestamptz)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(json_agg(json_build_array(
           o.order_id, o.assigned_to,
           floor(extract(epoch from o.created_at_aw) / 60)::bigint,
           floor(extract(epoch from o.completed_at) / 60)::bigint,
           o.work_minutes, o.state = 'open')), '[]'::json)
    from public.compliance_work_orders o
   where o.assigned_to is not null
     and coalesce(o.assigned_to_type, 'tech') ilike '%tech%'
     and ((o.state = 'completed' and o.completed_at >= p_since)
       or (o.state = 'open' and (p_seen is null or o.seen_at >= p_seen)));
$$;
revoke execute on function public.compliance_tech_feed(timestamptz, timestamptz) from public, anon;
grant execute on function public.compliance_tech_feed(timestamptz, timestamptz) to authenticated;

create index if not exists compliance_wo_tech_done on public.compliance_work_orders (state, completed_at);
