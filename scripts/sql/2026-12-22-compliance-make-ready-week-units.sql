/*
 * Compliance › Make-ready board: the units Nova is turning this week (owner, Dec 3 2026).
 *
 * The operations lead and the maintenance lead plan each week: which of the vacant units the crews
 * work on that week. The board's "Being turned" list, the one it opens on, shows that week's units
 * only; every other vacant unit waits under "Every vacant unit". A row here is one unit picked for one
 * week (its Monday, as the board's week plan counts weeks). A week can be planned ahead. Until a week
 * is planned, the board shows the last week's units still not ready as carried over (worked out when
 * the board is read, never written here), so Monday morning's list is never empty by default.
 *
 * Owned by the board's part (compliance.make_ready.board): read with View, changed with Edit. A row
 * shows only where its unit does: the restrictive rule reads the unit with the person's own rights,
 * so their property limit applies through it.
 */
begin;

create table if not exists public.compliance_mr_week_units (
  week_of        date not null check (extract(isodow from week_of) = 1),
  make_ready_id  bigint not null references public.compliance_make_readies (id) on delete cascade,
  added_by       uuid default auth.uid(),
  added_at       timestamptz not null default now(),
  primary key (week_of, make_ready_id)
);
create index if not exists compliance_mr_week_units_unit on public.compliance_mr_week_units (make_ready_id);

alter table public.compliance_mr_week_units enable row level security;
drop policy if exists compliance_mr_week_units_read on public.compliance_mr_week_units;
create policy compliance_mr_week_units_read on public.compliance_mr_week_units for select to authenticated
  using ((select private.can_any(array['compliance.make_ready.board'], 'view')));
drop policy if exists compliance_mr_week_units_insert on public.compliance_mr_week_units;
create policy compliance_mr_week_units_insert on public.compliance_mr_week_units for insert to authenticated
  with check ((select private.can('compliance.make_ready.board', 'edit')));
drop policy if exists compliance_mr_week_units_delete on public.compliance_mr_week_units;
create policy compliance_mr_week_units_delete on public.compliance_mr_week_units for delete to authenticated
  using ((select private.can('compliance.make_ready.board', 'edit')));
-- Only for units the person can see (their property limit, through the unit's own rules).
drop policy if exists compliance_mr_week_units_scope on public.compliance_mr_week_units;
create policy compliance_mr_week_units_scope on public.compliance_mr_week_units as restrictive for all to authenticated
  using (exists (select 1 from public.compliance_make_readies m where m.id = make_ready_id))
  with check (exists (select 1 from public.compliance_make_readies m where m.id = make_ready_id));
grant select, insert, delete on public.compliance_mr_week_units to authenticated;
revoke all on public.compliance_mr_week_units from anon;
grant select, insert, update, delete on public.compliance_mr_week_units to service_role;

-- Who picked or took off which unit for which week is in the change log, with the rest of the plan.
drop trigger if exists compliance_mr_week_units_log on public.compliance_mr_week_units;
create trigger compliance_mr_week_units_log after insert or update or delete on public.compliance_mr_week_units
  for each row execute function private.log_changes();

commit;
