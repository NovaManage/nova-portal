/*
 * Compliance › Make-ready board: Rent Manager says which units are vacant, not AppWork (owner, Dec 10
 * 2026: "AppWork has a few units that are not vacant but are still on the Make Ready board").
 *
 * The board's read (run by the server) reads each unit's occupancy in its own Rent Manager location and
 * keeps it on the unit's card (compliance_mr_cards.rm_status). A unit Rent Manager has vacant that has no
 * card on AppWork's board comes on the portal's board by itself (source 'rent_manager'), named by its
 * location and UnitID there (never carried to another location), waiting for its move-out inspection.
 * Its AppWork property (from the property's confirmed link) keeps it inside the property limit as before.
 *
 * rm_status: vacant (nobody in it), reserved (held for an applicant, still empty), occupied (a tenant
 * lives there, on notice or not), off (a unit status Rent Manager doesn't count as vacant: an office, a
 * model, down).
 */
begin;

alter table public.compliance_mr_cards add column if not exists rm_status text
  check (rm_status in ('vacant', 'reserved', 'occupied', 'off'));
alter table public.compliance_mr_cards add column if not exists rm_status_at timestamptz;

alter table public.compliance_make_readies add column if not exists rm_location_id integer;
alter table public.compliance_make_readies add column if not exists rm_unit_id integer;
alter table public.compliance_make_readies add column if not exists rm_status text
  check (rm_status in ('vacant', 'reserved', 'occupied', 'off'));
alter table public.compliance_make_readies add column if not exists rm_status_at timestamptz;
alter table public.compliance_make_readies add column if not exists property_id uuid
  references public.properties (id) on delete set null;
create unique index if not exists compliance_make_readies_rm_unit
  on public.compliance_make_readies (rm_location_id, rm_unit_id) where rm_location_id is not null;
create index if not exists compliance_make_readies_property_id on public.compliance_make_readies (property_id);

alter table public.compliance_make_readies drop constraint if exists compliance_make_readies_source_check;
alter table public.compliance_make_readies add constraint compliance_make_readies_source_check
  check (source in ('inspection', 'sheet', 'added', 'rent_manager'));

alter table public.compliance_mr_state add column if not exists rm_read_at timestamptz;
alter table public.compliance_mr_state add column if not exists rm_error text;

-- What Rent Manager says about a unit is the server's to write, like the card and the inspection: a
-- person's insert or edit never sets it.
create or replace function private.make_ready_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user <> 'authenticated' then return new; end if;
  if tg_op = 'INSERT' then
    new.source := 'added'; new.added_by := auth.uid(); new.added_at := now(); new.inspection_done_at := null;
    new.set_aside_at := null; new.set_aside_until := null; new.set_aside_note := null; new.set_aside_by := null;
    new.rm_location_id := null; new.rm_unit_id := null; new.rm_status := null; new.rm_status_at := null; new.property_id := null;
  else
    new.card_id := old.card_id; new.aw_property_id := old.aw_property_id; new.unit_label := old.unit_label; new.loc := old.loc;
    new.source := old.source; new.inspection_done_at := old.inspection_done_at; new.added_at := old.added_at; new.added_by := old.added_by;
    new.rm_location_id := old.rm_location_id; new.rm_unit_id := old.rm_unit_id; new.rm_status := old.rm_status;
    new.rm_status_at := old.rm_status_at; new.property_id := old.property_id;
    new.updated_by := auth.uid(); new.updated_at := now();
    if new.set_aside_at is distinct from old.set_aside_at then
      new.set_aside_by := case when new.set_aside_at is null then null else auth.uid() end;
    else
      new.set_aside_by := old.set_aside_by;
    end if;
  end if;
  return new;
end $$;

commit;
