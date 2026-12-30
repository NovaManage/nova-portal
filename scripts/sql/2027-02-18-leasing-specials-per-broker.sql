-- Leasing: Nova's specials allowed per broker on a unit (owner, Dec 30 2026: "Give the option to allow our specials per
-- broker"). leasing_unit_facts.broker_specials keeps its meaning, every broker who sees the unit may offer the specials;
-- when it is off, the brokers listed here may, and no one else. Written by the listing (Units, the make-ready board,
-- Move-outs) with the same rules as leasing_unit_brokers. Applied once; never edited afterwards.
begin;

create table if not exists public.leasing_unit_broker_specials (
  id          uuid primary key default gen_random_uuid(),
  unit_id     uuid not null references public.leasing_units (id) on delete cascade,
  broker_id   uuid not null references public.leasing_brokers (id) on delete cascade,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null,
  unique (unit_id, broker_id)
);
create index if not exists leasing_unit_broker_specials_broker on public.leasing_unit_broker_specials (broker_id);
comment on table public.leasing_unit_broker_specials is 'The outside brokers who may offer Nova''s specials on a unit, when not every broker who sees it may (leasing_unit_facts.broker_specials off).';

alter table public.leasing_unit_broker_specials enable row level security;
drop policy if exists leasing_unit_broker_specials_read on public.leasing_unit_broker_specials;
create policy leasing_unit_broker_specials_read on public.leasing_unit_broker_specials for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'compliance.make_ready.board', 'compliance.move_outs.inspections'], 'view')));
drop policy if exists leasing_unit_broker_specials_insert on public.leasing_unit_broker_specials;
create policy leasing_unit_broker_specials_insert on public.leasing_unit_broker_specials for insert to authenticated
  with check ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_unit_broker_specials_delete on public.leasing_unit_broker_specials;
create policy leasing_unit_broker_specials_delete on public.leasing_unit_broker_specials for delete to authenticated
  using ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_unit_broker_specials_scope on public.leasing_unit_broker_specials;
create policy leasing_unit_broker_specials_scope on public.leasing_unit_broker_specials as restrictive for all to authenticated
  using (exists (select 1 from public.leasing_units u where u.id = leasing_unit_broker_specials.unit_id))
  with check (exists (select 1 from public.leasing_units u where u.id = leasing_unit_broker_specials.unit_id));
revoke all on public.leasing_unit_broker_specials from authenticated;
grant select, insert, delete on public.leasing_unit_broker_specials to authenticated;
revoke all on public.leasing_unit_broker_specials from anon;
grant select, insert, update, delete on public.leasing_unit_broker_specials to service_role;
drop trigger if exists leasing_unit_broker_specials_log on public.leasing_unit_broker_specials;
create trigger leasing_unit_broker_specials_log after insert or update or delete on public.leasing_unit_broker_specials
  for each row execute function private.log_changes();

comment on column public.leasing_unit_facts.broker_specials is 'Every broker who sees the unit may offer Nova''s specials; when off, only those in leasing_unit_broker_specials.';

commit;
