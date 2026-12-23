-- Inventory: a planned unit for each appliance, and billing now (owner, Dec 23 2026).
--
-- 1. A planned unit for each appliance. A purchase of five fridges had one planned unit for all of them, and
--    each expected fridge looked the same, so only one could be planned. Saving a purchase now takes a planned
--    unit per appliance (intended_unit_ids, in order; the old one-for-the-line intended_unit_id still works),
--    and the purchase page sets each one afterwards.
-- 2. Billing now. A week was prepared once, and only up to the Sunday before, so an appliance billed early on
--    a Wednesday waited until the Monday after next. A run can now also be made now (kind 'now'): everything
--    not yet billed up to today. The Monday run of the week still comes, with whatever came after.
begin;

/* ------------------------------------------------------------------ 1. saving a purchase: a planned unit per appliance */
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

/* ------------------------------------------------------------------ 2. a run made now */
alter table public.inventory_runs add column if not exists kind text not null default 'weekly';
alter table public.inventory_runs drop constraint if exists inventory_runs_kind_check;
alter table public.inventory_runs add constraint inventory_runs_kind_check check (kind in ('weekly', 'now'));
-- A weekly run covers its Monday to Sunday; a run made now covers up to the day it was made (its week_end).
alter table public.inventory_runs drop constraint if exists inventory_runs_check;
alter table public.inventory_runs add constraint inventory_runs_check
  check ((kind = 'weekly' and week_end = week_start + 6) or (kind = 'now' and week_end between week_start and week_start + 6));
-- One weekly run a week, as before; runs made now as often as needed.
alter table public.inventory_runs drop constraint if exists inventory_runs_week_start_key;
create unique index if not exists inventory_runs_weekly_once on public.inventory_runs (week_start) where kind = 'weekly';

commit;
