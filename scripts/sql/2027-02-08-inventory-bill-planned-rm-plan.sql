-- Inventory: an appliance billed to its planned unit before it is installed, a serial number first for
-- everyone else, and the Rent Manager accounts set once (owner, Dec 23 2026).
--
-- 1. Billing to the planned unit. The Inventory lead wants to back-bill a unit's owner for the appliance set
--    aside for that unit before it is installed or its serial is entered. Only people given the new action
--    "Bill an appliance to its planned unit" (inventory.bill_planned, given by name like posting; no built-in
--    role has it) can. It is a 'planned' movement on the planned unit: the weekly run bills it like an
--    install. Installed later in that unit, nothing more is billed; installed elsewhere, or written off, the
--    next run credits the owner who paid and bills where it really went (lib/inventory-run-core.ts).
-- 2. A serial number first. Without that action, an appliance with no serial number can't be installed,
--    moved, set aside for a unit, or written off once it has arrived: its serial is entered first (read from
--    the box sticker, or typed on the appliance's page). One still on order can still be written off, since
--    it never came with a sticker.
-- 3. The Rent Manager accounts, set once: Nova's vendor by its name and each item type's expense account by
--    its number, the same everywhere. The portal finds them in each location's own Rent Manager and keeps
--    what it found (inventory_rm_map) only when a person saves it, as before.

/* ------------------------------------------------------------------ 1. the 'planned' movement */
alter table public.inventory_moves drop constraint if exists inventory_moves_kind_check;
alter table public.inventory_moves add constraint inventory_moves_kind_check
  check (kind in ('receive', 'take', 'return', 'install', 'move', 'count', 'damage', 'vendor_return', 'opening', 'planned'));
alter table public.inventory_moves drop constraint if exists inventory_moves_check;
alter table public.inventory_moves add constraint inventory_moves_check
  check ((kind in ('take', 'return', 'install', 'move', 'planned')) = (unit_id is not null or (kind in ('take', 'return') and property_id is not null)));

insert into public.perm_catalog (key, kind, module, area_key, record, label, description, sensitive, sort, limited_cap, needs, default_off)
values ('inventory.bill_planned', 'action', 'inventory', 'inventory.appliances', null, 'Bill an appliance to its planned unit',
        'Bills an appliance to the unit it is set aside for before it is installed, and sets a planned unit before its serial number is in. Everyone else enters the serial number first.',
        false, 521, null, 'edit', false)
on conflict (key) do nothing;

-- The serial number first, for whoever doesn't have the action. The server's own jobs (no signed-in person)
-- are not asked.
create or replace function private.inventory_serial_first() returns trigger
language plpgsql security definer set search_path = public as $$
declare pc record;
begin
  if auth.uid() is null then return new; end if;
  if tg_table_name = 'inventory_moves' then
    if new.kind = 'planned' and not private.can('inventory.bill_planned', 'allow') then
      raise exception 'Only someone allowed to bill an appliance to its planned unit can.' using errcode = '42501';
    end if;
    if new.kind in ('install', 'move') and new.piece_id is not null then
      select serial into pc from inventory_pieces where id = new.piece_id;
      if pc.serial is null and not private.can('inventory.bill_planned', 'allow') then
        raise exception 'Enter its serial number first.' using errcode = '42501';
      end if;
    end if;
  elsif new.intended_unit_id is distinct from old.intended_unit_id then
    -- Billed to its planned unit already: the plan stays, and installing it elsewhere credits the owner.
    if exists (select 1 from inventory_moves where piece_id = new.id and kind = 'planned' and voided_at is null) then
      raise exception 'It was billed to its planned unit: install it where it goes, and the next run credits the owner if that is another unit.';
    end if;
    if new.serial is null and not private.can('inventory.bill_planned', 'allow') then
      raise exception 'Enter its serial number first.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.inventory_serial_first() from public, anon;

drop trigger if exists inventory_moves_serial_first on public.inventory_moves;
create trigger inventory_moves_serial_first before insert on public.inventory_moves
  for each row execute function private.inventory_serial_first();
drop trigger if exists inventory_pieces_serial_first on public.inventory_pieces;
create trigger inventory_pieces_serial_first before update of intended_unit_id on public.inventory_pieces
  for each row execute function private.inventory_serial_first();

-- Billing an appliance to its planned unit: a 'planned' movement there, once. The weekly run bills it.
create or replace function public.inventory_bill_planned(p_piece uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare pc record; u record; mid uuid;
begin
  if not (private.can('inventory.bill_planned', 'allow') and private.can('inventory.appliances.appliances', 'edit')) then
    raise exception 'You can’t bill an appliance to its planned unit.' using errcode = '42501';
  end if;
  select id, item_id, status, intended_unit_id into pc from inventory_pieces where id = p_piece for update;
  if pc.id is null then raise exception 'That appliance isn’t here.'; end if;
  if pc.status not in ('ordered', 'in_stock') then raise exception 'Only an appliance not installed yet is billed to its planned unit.'; end if;
  if pc.intended_unit_id is null then raise exception 'Set its planned unit first.'; end if;
  if exists (select 1 from inventory_moves where piece_id = p_piece and kind = 'planned' and voided_at is null) then
    raise exception 'It is billed to its planned unit already.';
  end if;
  select id, property_id into u from inventory_units where id = pc.intended_unit_id;
  insert into inventory_moves (client_id, kind, item_id, piece_id, qty, unit_id, property_id, note)
  values (gen_random_uuid(), 'planned', pc.item_id, pc.id, 0, u.id, u.property_id, 'Billed to its planned unit before it is installed.')
  returning id into mid;
  return mid;
end $$;
revoke all on function public.inventory_bill_planned(uuid) from public, anon;
grant execute on function public.inventory_bill_planned(uuid) to authenticated, service_role;

-- Voiding: takes and bring-backs as before; an early bill too, before a run bills it, by someone with the action.
create or replace function public.inventory_void_move(p_move uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare m record; c record;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say why it is voided.'; end if;
  select * into m from inventory_moves where id = p_move for update;
  if m.id is null or m.voided_at is not null then raise exception 'That entry is already voided or gone.'; end if;
  if m.kind = 'planned' then
    if not (private.can('inventory.bill_planned', 'allow') and private.can('inventory.appliances.appliances', 'edit')) then
      raise exception 'You can’t take back an early bill.' using errcode = '42501';
    end if;
  elsif not private.can_any(array['inventory.activity.moves', 'inventory.stock.stock'], 'edit') then
    raise exception 'You can’t void entries.' using errcode = '42501';
  end if;
  if m.run_id is not null then raise exception 'It was billed already: bring it back instead, and the next run credits it.'; end if;
  if m.kind not in ('take', 'return', 'planned') then raise exception 'Only takes, bring-backs and early bills are voided here.'; end if;
  for c in select lot_id, qty from inventory_move_costs where move_id = p_move loop
    update inventory_lots set on_hand = on_hand + c.qty where id = c.lot_id;
  end loop;
  delete from inventory_move_costs where move_id = p_move;
  update inventory_moves set voided_at = now(), voided_by = auth.uid(), void_reason = trim(p_reason) where id = p_move;
end $$;
revoke all on function public.inventory_void_move(uuid, text) from public, anon;
grant execute on function public.inventory_void_move(uuid, text) to authenticated, service_role;

-- Writing off: an appliance that arrived needs its serial number first, unless the person has the action.
create or replace function public.inventory_write_off(p_piece uuid, p_how text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare pc record;
begin
  if not private.can('inventory.appliances.appliances', 'edit') then
    raise exception 'You can’t write off appliances.' using errcode = '42501';
  end if;
  if p_how not in ('damaged', 'returned') then raise exception 'Damaged or returned to the vendor.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say what happened.'; end if;
  select id, item_id, status, serial into pc from inventory_pieces where id = p_piece for update;
  if pc.id is null then raise exception 'That appliance isn’t here.'; end if;
  if pc.status not in ('ordered', 'in_stock') then
    raise exception 'Only an appliance in the warehouse, or still expected, is written off here.';
  end if;
  if pc.status = 'in_stock' and pc.serial is null and not private.can('inventory.bill_planned', 'allow') then
    raise exception 'Enter its serial number first.' using errcode = '42501';
  end if;
  update inventory_pieces set status = p_how where id = p_piece;
  insert into inventory_moves (client_id, kind, item_id, piece_id, qty, note)
  values (gen_random_uuid(), case when p_how = 'damaged' then 'damage' else 'vendor_return' end, pc.item_id, pc.id,
          case when pc.status = 'in_stock' then -1 else 0 end, left(trim(p_reason), 1000));
end $$;
revoke all on function public.inventory_write_off(uuid, text, text) from public, anon;
grant execute on function public.inventory_write_off(uuid, text, text) to authenticated, service_role;

/* ------------------------------------------------------------------ 3. the Rent Manager accounts, set once */
-- One row: Nova's vendor by its name and each type's expense account by its number, the same in every
-- location. Owned by Setup › Rent Manager accounts.
create table if not exists public.inventory_rm_plan (
  id           int primary key default 1 check (id = 1),
  vendor_name  text,
  expense      jsonb not null default '{}'::jsonb,   -- { flooring: '6055', appliances: '6051', … }: account numbers
  updated_at   timestamptz not null default now(),
  updated_by   uuid references public.profiles (id)
);
alter table public.inventory_rm_plan enable row level security;

drop policy if exists inventory_rm_plan_read on public.inventory_rm_plan;
create policy inventory_rm_plan_read on public.inventory_rm_plan for select to authenticated
  using ((select private.can_any(array['inventory.setup.rm', 'inventory.billing.runs'], 'view')));
drop policy if exists inventory_rm_plan_insert on public.inventory_rm_plan;
create policy inventory_rm_plan_insert on public.inventory_rm_plan for insert to authenticated
  with check ((select private.can('inventory.setup.rm', 'edit')));
drop policy if exists inventory_rm_plan_update on public.inventory_rm_plan;
create policy inventory_rm_plan_update on public.inventory_rm_plan for update to authenticated
  using ((select private.can('inventory.setup.rm', 'edit'))) with check ((select private.can('inventory.setup.rm', 'edit')));

revoke all on public.inventory_rm_plan from anon;
grant select, insert, update on public.inventory_rm_plan to authenticated;
grant select, insert, update, delete on public.inventory_rm_plan to service_role;

drop trigger if exists inventory_rm_plan_log on public.inventory_rm_plan;
create trigger inventory_rm_plan_log after insert or update or delete on public.inventory_rm_plan
  for each row execute function private.log_changes();
