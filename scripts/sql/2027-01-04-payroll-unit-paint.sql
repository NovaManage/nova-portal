/*
 * Unit paints, paid and billed like the tubs (owner, Dec 8 2026).
 *
 * The painters do a unit's paint as a task on its make-ready card in AppWork (not a work order,
 * as the tubs are). On the task they type the amount Nova owes them in its Cost field and the
 * unit type in its description or a comment. The pay run's Unit paints page reads those tasks
 * from the make-ready board's copy (compliance_mr_items), prices each at the rate for the unit
 * type (one coat or two, said by the Cost), flags what does not agree, and a person decides each.
 *
 * compliance_mr_items  gains `cost` and `description`, as the board's read finds them.
 * appwork_paint_jobs   the decision on a paint task, one row per task, so none is paid twice:
 *                      included in a run, left out of one, paid outside the portal, or declined;
 *                      and the unit type and coats a person set, and the concerns they accepted.
 *                      No typed note and no amount is kept here: the pay is worked out from the
 *                      rates, and the reason a job was left out is in the run's history.
 *
 * Rates (a change is a new dated row on Setup, not a deploy): one coat Studio $600, 1 bedroom $700,
 * 2 bedroom $900, 3 bedroom $1,100; the second coat $100 more; the owner is billed the pay plus $150
 * a unit. The bills post to 5203 Paint (Make Ready) with a "PAINT" (Unit Turn Paint) charge in Nova
 * South, one bill per location, as the tub bills do.
 *
 * Nothing is paid until a painter is chosen on the Unit paints page (appwork_paint_painters starts
 * empty), so this can be applied before the feature is used.
 */
begin;

alter table public.compliance_mr_items add column if not exists cost numeric(12, 2) check (cost is null or cost > 0);
alter table public.compliance_mr_items add column if not exists description text;

create table if not exists public.appwork_paint_jobs (
  item_id        bigint primary key,
  card_id        bigint not null,
  aw_property_id bigint not null,
  run_id         uuid references public.payroll_runs(id) on delete set null,
  decision       text check (decision in ('include', 'exclude', 'paid_elsewhere', 'decline')),
  unit_type      text check (unit_type in ('studio', '1br', '2br', '3br')),
  coats          smallint check (coats in (1, 2)),
  accepted_flags jsonb not null default '[]'::jsonb,
  decided_by     uuid references public.profiles(id),
  decided_at     timestamptz
);
create index if not exists appwork_paint_jobs_run on public.appwork_paint_jobs (run_id);

alter table public.appwork_paint_jobs enable row level security;

-- Read with View on the part that shows it (Tubs and unit paints); written with Edit on it.
drop policy if exists appwork_paint_jobs_read on public.appwork_paint_jobs;
create policy appwork_paint_jobs_read on public.appwork_paint_jobs for select to authenticated
  using ((select private.can_any(array['payroll.runs.tubs'], 'view')));
drop policy if exists appwork_paint_jobs_insert on public.appwork_paint_jobs;
create policy appwork_paint_jobs_insert on public.appwork_paint_jobs for insert to authenticated
  with check ((select private.can('payroll.runs.tubs', 'edit')));
drop policy if exists appwork_paint_jobs_update on public.appwork_paint_jobs;
create policy appwork_paint_jobs_update on public.appwork_paint_jobs for update to authenticated
  using ((select private.can('payroll.runs.tubs', 'edit'))) with check ((select private.can('payroll.runs.tubs', 'edit')));
drop policy if exists appwork_paint_jobs_delete on public.appwork_paint_jobs;
create policy appwork_paint_jobs_delete on public.appwork_paint_jobs for delete to authenticated
  using ((select private.can('payroll.runs.tubs', 'edit')));
-- A limited person sees only their properties' paints (the part is None for them anyway: limitedCap none).
drop policy if exists appwork_paint_jobs_scope on public.appwork_paint_jobs;
create policy appwork_paint_jobs_scope on public.appwork_paint_jobs as restrictive for all to authenticated
  using ((select private.scope_all()) or aw_property_id in (select private.scoped_appwork_ids()))
  with check ((select private.scope_all()) or aw_property_id in (select private.scoped_appwork_ids()));

grant select, insert, update, delete on public.appwork_paint_jobs to authenticated;
grant select, insert, update, delete on public.appwork_paint_jobs to service_role;

-- A decision changes the run's bills, so it moves the stamp the stored figures hang on.
drop trigger if exists payroll_touch on public.appwork_paint_jobs;
create trigger payroll_touch after insert or update or delete or truncate
  on public.appwork_paint_jobs for each statement execute function private.payroll_touch();

insert into public.payroll_rate_kinds (key, label, blurb, unit, sort_order, active) values
  ('paint_pay_studio', 'Unit paint, studio — paid', 'What the painter is paid to paint a studio, one coat.', 'money_per_unit', 220, true),
  ('paint_pay_1br', 'Unit paint, 1 bedroom — paid', 'Paid to paint a 1 bedroom, one coat.', 'money_per_unit', 221, true),
  ('paint_pay_2br', 'Unit paint, 2 bedroom — paid', 'Paid to paint a 2 bedroom, one coat.', 'money_per_unit', 222, true),
  ('paint_pay_3br', 'Unit paint, 3 bedroom — paid', 'Paid to paint a 3 bedroom, one coat.', 'money_per_unit', 223, true),
  ('paint_pay_second_coat', 'Unit paint, second coat — paid', 'Added to the pay when the unit has two coats.', 'money_per_unit', 224, true),
  ('paint_bill_upcharge', 'Unit paint — up-charge billed', 'Added to the painter''s pay for what the owner is billed, per unit.', 'money_per_unit', 230, true)
on conflict (key) do nothing;

insert into public.payroll_rates (kind_key, value, effective_from, note)
select k, v, d::date, n from (values
  ('paint_pay_studio', 600, '2026-11-01', 'Owner, 8 December 2026: one coat.'),
  ('paint_pay_1br', 700, '2026-11-01', 'Owner, 8 December 2026: one coat.'),
  ('paint_pay_2br', 900, '2026-11-01', 'Owner, 8 December 2026: one coat.'),
  ('paint_pay_3br', 1100, '2026-11-01', 'Owner, 8 December 2026: one coat.'),
  ('paint_pay_second_coat', 100, '2026-11-01', 'Owner, 8 December 2026: two coats are $100 more than one, for every unit type.'),
  ('paint_bill_upcharge', 150, '2026-11-01', 'Owner, 8 December 2026: owners are billed the painter''s pay plus $150 per unit.')
) as x(k, v, d, n)
where not exists (select 1 from public.payroll_rates r where r.kind_key = x.k and r.effective_from = x.d::date);

insert into public.payroll_gl_accounts (code, label, used_for, sort_order, role, active)
select '5203', 'Paint (make ready)', 'Unit paint bill lines', 81, 'paint', true
where not exists (select 1 from public.payroll_gl_accounts where role = 'paint');

-- One paint bill per location, for the locations the database holds.
insert into public.payroll_bill_groups (key, run_type, label, location_key, account_name, has_unit, kind, sort_order, active)
select x.key, 'regular', x.label, x.loc, 'Nova Realty Management', true, 'paint', x.sort, true
from (values ('paint_nova', 'Nova South Paint Bill', 'Nova', 85), ('paint_cra', 'Carriage Paint Bill', 'CRA', 86),
             ('paint_sbm', 'SBM Portfolio Paint Bill', 'SBM', 87)) as x(key, label, loc, sort)
where exists (select 1 from public.payroll_locations l where l.key = x.loc)
on conflict (key) do nothing;

-- The painters are chosen on the Unit paints page from AppWork's assign list: none until then.
insert into public.payroll_settings (key, value) values
  ('appwork_paint_painters', '[]'),
  ('appwork_paint_since', '2026-12-01')
on conflict (key) do nothing;

commit;
