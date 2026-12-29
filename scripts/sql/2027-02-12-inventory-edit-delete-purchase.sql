-- Inventory: a purchase can be edited or deleted after it is saved, and purchase orders name the Rent Manager
-- user who requested them (owner, Dec 29 2026).
--
-- 1. inventory_rm_map.po_user_id: in the billing location, the Rent Manager user a purchase order names as its
--    requester (Rent Manager refuses one without: "Unable to find the specified request user"). That
--    location's own user, picked in Inventory setup.
-- 2. A saved purchase can change only while nothing from it has gone anywhere: none of it is in Rent Manager
--    (or may be: a posting whose answer was lost is looked for first, by the server action), no appliance from
--    it has been received, placed or billed, and none of its counted stock has been used.
--    private.inventory_purchase_lock(id) says why not, in words; null when it may change.
-- 3. public.inventory_delete_purchase(id): deletes it with its lines, appliances, lots, the receipt of its
--    counted stock and its failed postings. The server action then removes the document's file.
-- 4. public.inventory_save_purchase(p): with replace_id, the edit replaces the purchase it was opened from, in
--    one transaction.
begin;

alter table public.inventory_rm_map add column if not exists po_user_id int;
comment on column public.inventory_rm_map.po_user_id is
  'Billing location: the Rent Manager user (that location''s UserID) named as requester on the portal''s purchase orders.';

create or replace function private.inventory_purchase_lock(pid uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when not exists (select 1 from inventory_purchases where id = pid) then 'That purchase isn’t here.'
    when exists (select 1 from inventory_rm_postings where purchase_id = pid and (rm_id is not null or state in ('posted', 'waiting_check')))
      then 'It is in Rent Manager already. Change it there, or void it there and then here.'
    when exists (select 1 from inventory_rm_postings where purchase_id = pid and state in ('posting', 'unknown'))
      then 'It may be in Rent Manager: look for it first (Check in Rent Manager).'
    when exists (select 1 from inventory_pieces pc join inventory_purchase_lines l on l.id = pc.purchase_line_id
                  where l.purchase_id = pid and pc.status <> 'ordered')
      then 'An appliance from it has been received or placed already.'
    when exists (select 1 from inventory_moves m join inventory_pieces pc on pc.id = m.piece_id
                  join inventory_purchase_lines l on l.id = pc.purchase_line_id
                  where l.purchase_id = pid and m.voided_at is null)
      then 'An appliance from it has been billed or moved already.'
    when exists (select 1 from inventory_lots lo join inventory_purchase_lines l on l.id = lo.purchase_line_id
                  where l.purchase_id = pid and (lo.on_hand <> lo.qty or exists (select 1 from inventory_move_costs mc where mc.lot_id = lo.id)))
      then 'Some of its stock has been used already.'
    else null end
$$;
revoke all on function private.inventory_purchase_lock(uuid) from public, anon, authenticated;

-- For the purchase page: why it can't be edited or deleted, to anyone who can see purchases.
create or replace function public.inventory_purchase_lock(pid uuid) returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not private.can('inventory.purchases.purchases', 'view') then return 'You can’t see purchases.'; end if;
  return private.inventory_purchase_lock(pid);
end $$;
revoke all on function public.inventory_purchase_lock(uuid) from public, anon;
grant execute on function public.inventory_purchase_lock(uuid) to authenticated, service_role;

-- Takes a purchase out, with everything it made; refuses when it may not change. Called by the delete and by
-- an edit's save, each after its own permission check.
create or replace function private.inventory_drop_purchase(pid uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare why text; p record;
begin
  select id, created_at, document_id into p from inventory_purchases where id = pid for update;
  why := private.inventory_purchase_lock(pid);
  if why is not null then raise exception '%', why using errcode = 'P0001'; end if;
  -- The receipt the save wrote for its counted stock: same item and quantity, written in the same transaction
  -- as the purchase (so at its exact time), with no appliance.
  delete from inventory_moves m using inventory_purchase_lines l
   where l.purchase_id = pid and l.stock and m.kind = 'receive' and m.piece_id is null and m.item_id = l.item_id
     and m.qty = l.qty and m.at = p.created_at;
  delete from inventory_pieces pc using inventory_purchase_lines l where l.purchase_id = pid and pc.purchase_line_id = l.id;
  delete from inventory_rm_postings where purchase_id = pid;
  delete from inventory_purchases where id = pid;   -- lines and lots go with it
  return p.document_id;
end $$;
-- Only through the two functions below, which check the person's permission first.
revoke all on function private.inventory_drop_purchase(uuid) from public, anon, authenticated;

create or replace function public.inventory_delete_purchase(pid uuid) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if not private.can('inventory.purchases.purchases', 'edit') then
    raise exception 'You can’t delete purchases.' using errcode = '42501';
  end if;
  return private.inventory_drop_purchase(pid);
end $$;
revoke all on function public.inventory_delete_purchase(uuid) from public, anon;
grant execute on function public.inventory_delete_purchase(uuid) to authenticated, service_role;

create or replace function public.inventory_save_purchase(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  pid uuid; lid uuid; ln jsonb; i int; serial text; cost int; total int := 0; today date := (now() at time zone 'America/New_York')::date;
  it record; serials jsonb; pc uuid;
begin
  if not private.can('inventory.purchases.purchases', 'edit') then
    raise exception 'You can’t save purchases.' using errcode = '42501';
  end if;
  if coalesce(trim(p->>'vendor_name'), '') = '' then raise exception 'Fill in the vendor.'; end if;
  if (p->>'doc_date') is null then raise exception 'Fill in the document’s date.'; end if;
  if jsonb_array_length(coalesce(p->'lines', '[]')) = 0 then raise exception 'The purchase has no lines.'; end if;
  -- An edit replaces the purchase it was opened from, in this same transaction, when nothing from it has
  -- gone anywhere yet (owner, Dec 29 2026); a refusal leaves the purchase as it was.
  if (p->>'replace_id') is not null then
    perform private.inventory_drop_purchase((p->>'replace_id')::uuid);
  end if;
  if (p->>'document_id') is not null and exists (select 1 from inventory_purchases where document_id = (p->>'document_id')::uuid and status = 'saved') then
    raise exception 'This document is saved already.';
  end if;

  begin
    insert into inventory_purchases (document_id, vendor_name, rm_vendor_id, doc_kind, doc_number, doc_date, total_cents, extras, pay_bank_id)
    values ((p->>'document_id')::uuid, trim(p->>'vendor_name'), (p->>'rm_vendor_id')::int, coalesce(p->>'doc_kind', 'bill'),
            nullif(trim(p->>'doc_number'), ''), (p->>'doc_date')::date, (p->>'total_cents')::int, coalesce(p->'extras', '[]'),
            (p->>'pay_bank_id')::int)
    returning id into pid;
  exception when unique_violation then
    raise exception 'This vendor’s document % is saved already.', p->>'doc_number' using errcode = 'P0001', hint = 'duplicate';
  end;

  for ln in select * from jsonb_array_elements(p->'lines') loop
    insert into inventory_purchase_lines (purchase_id, sort, description, model, sku, item_id, stock, qty, cents, share_cents, total_cents,
                                          hi_qty, hi_cents, lo_qty, lo_cents)
    values (pid, (ln->>'sort')::int, ln->>'description', nullif(ln->>'model', ''), nullif(ln->>'sku', ''), (ln->>'item_id')::uuid,
            (ln->>'stock')::boolean, (ln->>'qty')::int, (ln->>'cents')::int, coalesce((ln->>'share_cents')::int, 0),
            coalesce((ln->>'total_cents')::int, 0), coalesce((ln->>'hi_qty')::int, 0), (ln->>'hi_cents')::int,
            coalesce((ln->>'lo_qty')::int, 0), (ln->>'lo_cents')::int)
    returning id into lid;
    if not (ln->>'stock')::boolean then continue; end if;
    total := total + (ln->>'total_cents')::int;

    select id, tracked, active into it from inventory_items where id = (ln->>'item_id')::uuid;
    if it.id is null or not it.active then raise exception 'A line’s item is not in the catalog: %.', ln->>'description'; end if;

    if not it.tracked then
      -- Counted stock: at most two lots, one per piece price, on hand at once (plan 3.1, step 5).
      if coalesce((ln->>'hi_qty')::int, 0) > 0 then
        insert into inventory_lots (item_id, purchase_line_id, source, received_on, qty, on_hand, cents)
        values (it.id, lid, 'purchase', today, (ln->>'hi_qty')::int, (ln->>'hi_qty')::int, (ln->>'hi_cents')::int);
      end if;
      if coalesce((ln->>'lo_qty')::int, 0) > 0 then
        insert into inventory_lots (item_id, purchase_line_id, source, received_on, qty, on_hand, cents)
        values (it.id, lid, 'purchase', today, (ln->>'lo_qty')::int, (ln->>'lo_qty')::int, (ln->>'lo_cents')::int);
      end if;
      insert into inventory_moves (client_id, kind, item_id, qty, note) values (gen_random_uuid(), 'receive', it.id, (ln->>'qty')::int,
        'From ' || trim(p->>'vendor_name') || coalesce(' ' || nullif(trim(p->>'doc_number'), ''), ''));
    else
      -- An appliance a piece: the first hi_qty pieces carry the odd cents. Serials the document listed go on in order.
      serials := coalesce(ln->'serials', '[]');
      if jsonb_array_length(serials) > (ln->>'qty')::int then raise exception 'More serial numbers than appliances on: %.', ln->>'description'; end if;
      for i in 0 .. (ln->>'qty')::int - 1 loop
        cost := case when i < coalesce((ln->>'hi_qty')::int, 0) then (ln->>'hi_cents')::int else (ln->>'lo_cents')::int end;
        serial := nullif(upper(regexp_replace(coalesce(serials->>i, ''), '[^A-Za-z0-9]', '', 'g')), '');
        begin
          insert into inventory_pieces (item_id, purchase_line_id, serial, serial_folded, brand, model, status, intended_unit_id)
          values (it.id, lid, serial, case when serial is null then null else translate(serial, 'OQDILSBZ', '00011582') end,
                  nullif(ln->>'brand', ''), nullif(ln->>'model', ''), 'ordered',
                  coalesce(nullif(ln->'intended_unit_ids'->>i, '')::uuid, (ln->>'intended_unit_id')::uuid))
          returning id into pc;
        exception when unique_violation then
          raise exception 'Serial % is already on another appliance.', serial using errcode = 'P0001', hint = 'serial';
        end;
        insert into inventory_piece_costs (piece_id, cents) values (pc, cost);
      end loop;
    end if;
  end loop;

  if total <> (p->>'total_cents')::int then
    raise exception 'The lines come to % cents and the document to % cents: they must match.', total, p->>'total_cents';
  end if;

  insert into inventory_vendor_lines (vendor_key, line_key, item_id, not_stock)
  select l->>'vendor_key', l->>'line_key', (l->>'item_id')::uuid, coalesce((l->>'not_stock')::boolean, false)
    from jsonb_array_elements(coalesce(p->'learn', '[]')) l
   where coalesce(l->>'vendor_key', '') <> '' and coalesce(l->>'line_key', '') <> ''
  on conflict (vendor_key, line_key) do update set item_id = excluded.item_id, not_stock = excluded.not_stock, learned_at = now();

  if (p->>'document_id') is not null then
    update inventory_documents set status = 'saved' where id = (p->>'document_id')::uuid;
  end if;
  return pid;
end $$;
revoke all on function public.inventory_save_purchase(jsonb) from public, anon;
grant execute on function public.inventory_save_purchase(jsonb) to authenticated, service_role;

commit;
