/*
 * Unit paints: the tasks' photos, and the first run takes the paints finished just after it (owner, Dec 8 2026).
 *
 * compliance_mr_items.photos     each task's photos by AppWork's id (never the address, which
 *                                expires), shown on the unit paints like the tubs' photos.
 * compliance_mr_state.item_shape the names of the fields AppWork's board sends for a task, its events
 *                                and its files (names only, no values): AppWork documents none of them,
 *                                and this is how the portal can tell what a task's Cost and photos are
 *                                called.
 * appwork_paint_run_until        a run that takes paints finished after its period, once: "This one
 *                                time is an exception since we started it this pay period, but going
 *                                forward we will stick to the same schedule as tubs" — the Nov 22 to
 *                                Dec 5 run takes the paints finished through Dec 7.
 */
begin;

alter table public.compliance_mr_items add column if not exists photos jsonb not null default '[]'::jsonb;
alter table public.compliance_mr_state add column if not exists item_shape jsonb;

insert into public.payroll_settings (key, value)
select 'appwork_paint_run_until', json_build_object(r.id::text, '2026-12-07')::text
from public.payroll_runs r join public.payroll_periods p on p.id = r.period_id
where r.run_type = 'regular' and p.starts_on = '2026-11-22' and p.ends_on = '2026-12-05'
on conflict (key) do nothing;

commit;
