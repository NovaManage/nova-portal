/*
 * Tubs and unit paints from both of AppWork's places (owner, Dec 9 2026): the tubs also take the
 * tub technician's finished Tub Reglazing tasks on the make-ready board, and the unit paints also
 * take the painters' finished paint work orders.
 *
 * The work orders the painters finished are read with the tubs' morning read and kept beside his
 * (appwork_tub_orders), told apart by `kind`; `cost` is the work order's Cost as AppWork gives it,
 * read for the paints as the make-ready task's Cost is. His make-ready tub tasks are copied in from
 * the board's own copy (compliance_mr_items) under minus the task's id, so a tub decision
 * (appwork_tub_jobs.order_id) always names a kept row; AppWork's ids are positive, so they never meet.
 *
 * The table's rules are unchanged: read and written as before, on the part Tubs and unit paints.
 */
alter table public.appwork_tub_orders add column if not exists kind text not null default 'tub';
alter table public.appwork_tub_orders drop constraint if exists appwork_tub_orders_kind;
alter table public.appwork_tub_orders add constraint appwork_tub_orders_kind check (kind in ('tub', 'paint'));
alter table public.appwork_tub_orders add column if not exists cost numeric;
create index if not exists appwork_tub_orders_kind_done on public.appwork_tub_orders (kind, completed_at);
