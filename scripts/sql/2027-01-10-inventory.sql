/*
 * Inventory: a new module (owner, Dec 9 2026; docs/inventory-plan.md).
 *
 * Flooring, door locks, smoke detectors and appliances, from the vendor's document to the owner's bill.
 * Replaces the bilingual flooring form, its response sheet and the appliance / locks / smoke sheet.
 *
 *   Buying     a vendor's document is uploaded and read; its extras spread over the stock to the penny
 *              (lib/inventory-money.ts); counted stock goes on hand in layers (lots), each appliance is a
 *              record of its own, found later by its own serial number.
 *   Field      techs take counted stock to a unit, bring it back, receive and install appliances, and
 *              count once a month, from their phones, in English or Spanish.
 *   Billing    once a week (Monday, for the week before) the week's takes and installs are priced by the
 *              item's rule and cut into bills of at most the cap per location, customer and item type;
 *              the Inventory lead presses Post; the portal writes Rent Manager (lib/inventory-rm.ts).
 *
 * Pages and parts (lib/permissions/pages.ts):
 *   inventory.today       /inventory                     part today.queue (reads)
 *   inventory.purchases   /inventory/purchases           part purchases.purchases owns documents, purchases,
 *                                                        purchase lines, vendor lines, lots
 *   inventory.stock       /inventory/stock               part stock.stock owns counts
 *   inventory.appliances  /inventory/appliances          part appliances.appliances owns pieces, piece costs
 *   inventory.activity    /inventory/activity            part activity.moves (reads)
 *   inventory.billing     /inventory/billing             part billing.runs owns runs, run bills, run lines,
 *                                                        Rent Manager postings, move costs; action post_rm
 *   inventory.setup       /inventory/setup               parts setup.catalog (items), setup.rm (Rent
 *                                                        Manager map, customers, units), setup.general
 *                                                        (settings); action read_now
 *   inventory.field       /inventory/field…              part field.entries owns moves and count lines,
 *                                                        and also writes pieces (receiving, installing)
 *
 * Field staff see no money: every cost is in a table the field part can't read (purchase lines, lots,
 * piece costs, move costs, runs and postings). A take is costed oldest stock first inside the database
 * (public.inventory_take), so two phones taking the last cases at once can't both have them.
 *
 * Files (documents, photos, statements) are in the private bucket inventory-files with no policy for
 * signed-in people: the server signs each upload and download after its own permission check.
 */
begin;

/* ------------------------------------------------------------------ the module */
insert into public.modules (key, label, blurb, icon, home_path, sort_order, default_grant, active)
values ('inventory', 'Inventory', 'Flooring, appliances, smoke detectors and door locks, from the vendor’s bill to the owner’s.', '▤', '/inventory', 60, false, true)
on conflict (key) do nothing;

/* ------------------------------------------------------------------ a person's language (field pages) */
alter table public.profiles add column if not exists language text not null default 'en' check (language in ('en', 'es'));

-- Anyone signed in sets their own language, and nothing else of their profile.
create or replace function public.set_my_language(lang text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in.'; end if;
  if lang not in ('en', 'es') then raise exception 'Language must be en or es.'; end if;
  update public.profiles set language = lang where id = auth.uid();
end $$;
revoke all on function public.set_my_language(text) from public, anon;
grant execute on function public.set_my_language(text) to authenticated;

/* ------------------------------------------------------------------ the Inventory lead job */
alter table public.job_assignments drop constraint if exists job_assignments_job_key_check;
alter table public.job_assignments add constraint job_assignments_job_key_check
  check (job_key in ('exception_reviewer', 'run_preparer', 'approver', 'overseer', 'inventory_lead'));

-- Whoever holds the Inventory lead job: Today's morning email and the weekly run. The service role only.
create or replace function public.inventory_lead_recipients()
returns setof text language sql stable security definer set search_path = public as $$
  select coalesce(case when p.active then p.email end, j.external_email)
    from job_assignments j left join profiles p on p.id = j.profile_id
   where j.job_key = 'inventory_lead'
     and coalesce(case when p.active then p.email end, j.external_email) is not null;
$$;
revoke all on function public.inventory_lead_recipients() from public, anon, authenticated;
grant execute on function public.inventory_lead_recipients() to service_role;

/* ------------------------------------------------------------------ setup */
create table if not exists public.inventory_settings (
  id                int primary key default 1 check (id = 1),
  cap_cents         int not null default 500000 check (cap_cents between 10000 and 10000000),  -- one check never over $5,000 (owner)
  auto_post         boolean not null default false,   -- the first runs wait for the Inventory lead's click (owner)
  stale_days        int not null default 14 check (stale_days between 1 and 120),
  billing_location  int,                              -- the Rent Manager location that invoices the portfolios (set in Setup)
  updated_at        timestamptz not null default now(),
  updated_by        uuid default auth.uid()
);
insert into public.inventory_settings (id) values (1) on conflict (id) do nothing;

-- The catalog: what is stocked. Appliances are type and size only (owner): brand, model, colour and serial
-- belong to each appliance. Prices follow the item's rule (lib/inventory-money.ts priceOf).
create table if not exists public.inventory_items (
  id              uuid primary key default gen_random_uuid(),
  category        text not null check (category in ('flooring', 'door_locks', 'smoke_detectors', 'appliances')),
  tracked         boolean not null default false,     -- one record per piece (appliances), else counted
  name            text not null check (length(trim(name)) > 0),
  name_es         text not null check (length(trim(name_es)) > 0),
  unit_word       text not null default 'piece',      -- 'case', 'piece'
  appliance_kind  text check (appliance_kind in ('fridge', 'range_electric', 'range_gas')),
  size            text,
  rm_item_id      int,                                -- the inventory item in the billing location
  price_rule      text not null check (price_rule in ('percent', 'add', 'flat', 'none')),
  price_bp        int check (price_bp is null or price_bp between 0 and 100000),
  price_cents     int check (price_cents is null or price_cents >= 0),
  photo_required  boolean not null default true,
  reorder_point   int check (reorder_point is null or reorder_point >= 0),
  active          boolean not null default true,
  sort            int not null default 0,
  created_at      timestamptz not null default now(),
  check ((price_rule = 'percent') = (price_bp is not null)),
  check ((price_rule in ('add', 'flat')) = (price_cents is not null)),
  check (tracked = (category = 'appliances')),
  check ((appliance_kind is not null) = tracked)
);
create unique index if not exists inventory_items_kind_size on public.inventory_items (appliance_kind, size) where appliance_kind is not null;

-- Rent Manager, per location: the customer account it is billed to in the billing location, the Nova Realty
-- Management vendor, the bank its bills are paid from and the expense account per item type. Looked up in
-- that location and confirmed by a person before first use; nothing carried from one location to another.
create table if not exists public.inventory_rm_map (
  location_id    int primary key,
  location_name  text not null,
  customer_id    int,                -- the portfolio's customer account (a tenant) in the billing location
  vendor_id      int,                -- Nova Realty Management, in this location
  bank_id        int,                -- this location's usual bank for its checks
  gl             jsonb not null default '{}'::jsonb,   -- { flooring: GLAccountID, door_locks: …, … } in this location
  charge_types   jsonb not null default '{}'::jsonb,   -- billing location only: income charge type per item type
  pay_banks      jsonb not null default '[]'::jsonb,   -- billing location only: [{ id, name }] Nova's accounts and card
  confirmed_at   timestamptz,
  confirmed_by   uuid references public.profiles (id),
  updated_at     timestamptz not null default now()
);

-- A property billed to another customer account than its location's (a portfolio inside a location).
create table if not exists public.inventory_rm_customers (
  property_id  uuid primary key references public.properties (id) on delete cascade,
  customer_id  int not null,
  set_at       timestamptz not null default now(),
  set_by       uuid default auth.uid()
);

-- Every Rent Manager unit, read each morning (the server writes it; people read it to pick a unit).
create table if not exists public.inventory_units (
  id              uuid primary key default gen_random_uuid(),
  rm_location_id  int not null,
  rm_unit_id      int not null,
  rm_property_id  int not null,
  property_id     uuid not null references public.properties (id) on delete cascade,
  name            text not null,
  address         text,
  seen_at         timestamptz not null default now(),
  gone_at         timestamptz,
  unique (rm_location_id, rm_unit_id)
);
create index if not exists inventory_units_property on public.inventory_units (property_id);

/* ------------------------------------------------------------------ buying */
create table if not exists public.inventory_documents (
  id           uuid primary key default gen_random_uuid(),
  file_path    text not null,
  file_name    text not null,
  mime         text not null,
  sha256       text not null unique,                -- the same file is never read twice
  status       text not null default 'reading' check (status in ('reading', 'read', 'failed', 'saved', 'discarded')),
  reading      jsonb,
  problem      text,
  uploaded_by  uuid default auth.uid() references public.profiles (id),
  uploaded_at  timestamptz not null default now()
);

create table if not exists public.inventory_purchases (
  id              uuid primary key default gen_random_uuid(),
  document_id     uuid references public.inventory_documents (id) on delete set null,
  vendor_name     text not null,
  rm_vendor_id    int,
  doc_kind        text not null default 'bill' check (doc_kind in ('sales_order', 'bill', 'invoice', 'receipt', 'estimate', 'opening')),
  doc_number      text,
  doc_date        date not null,
  total_cents     int not null,
  extras          jsonb not null default '[]'::jsonb,   -- [{ kind, cents }]
  pay_bank_id     int,
  status          text not null default 'saved' check (status in ('saved', 'void')),
  created_by      uuid default auth.uid() references public.profiles (id),
  created_at      timestamptz not null default now()
);
-- The same vendor's document can't be entered twice.
create unique index if not exists inventory_purchases_doc on public.inventory_purchases (lower(vendor_name), doc_number)
  where doc_number is not null and status <> 'void';

create table if not exists public.inventory_purchase_lines (
  id            uuid primary key default gen_random_uuid(),
  purchase_id   uuid not null references public.inventory_purchases (id) on delete cascade,
  sort          int not null,
  description   text not null,
  model         text,
  sku           text,
  item_id       uuid references public.inventory_items (id),
  stock         boolean not null,
  qty           int not null check (qty > 0),
  cents         int not null,                          -- the line as the document has it
  share_cents   int not null default 0,                -- its share of the extras
  total_cents   int not null,                          -- cents + share
  hi_qty        int not null default 0 check (hi_qty >= 0),   -- pieces at the higher price (the odd cents)
  hi_cents      int,
  lo_qty        int not null default 0 check (lo_qty >= 0),
  lo_cents      int,
  check (not stock or item_id is not null),
  check (not stock or hi_qty + lo_qty = qty),
  check (not stock or hi_qty * coalesce(hi_cents, 0) + lo_qty * coalesce(lo_cents, 0) = total_cents)
);
create index if not exists inventory_purchase_lines_purchase on public.inventory_purchase_lines (purchase_id);

-- How a vendor's line was matched before, so the next time is automatic.
create table if not exists public.inventory_vendor_lines (
  id          uuid primary key default gen_random_uuid(),
  vendor_key  text not null,
  line_key    text not null,
  item_id     uuid references public.inventory_items (id) on delete cascade,
  not_stock   boolean not null default false,
  learned_at  timestamptz not null default now(),
  unique (vendor_key, line_key),
  check (not_stock or item_id is not null)
);

-- Counted stock in layers, oldest first (lib/inventory-money.ts takeOldestFirst).
create table if not exists public.inventory_lots (
  id                uuid primary key default gen_random_uuid(),
  seq               bigint generated always as identity,
  item_id           uuid not null references public.inventory_items (id),
  purchase_line_id  uuid references public.inventory_purchase_lines (id) on delete cascade,
  source            text not null check (source in ('purchase', 'opening', 'count')),
  received_on       date not null,
  qty               int not null check (qty > 0),
  on_hand           int not null check (on_hand >= 0),
  cents             int not null check (cents >= 0),
  created_at        timestamptz not null default now(),
  check (on_hand <= qty)
);
create index if not exists inventory_lots_item on public.inventory_lots (item_id, received_on, seq) where on_hand > 0;

/* ------------------------------------------------------------------ appliances */
create table if not exists public.inventory_pieces (
  id                uuid primary key default gen_random_uuid(),
  item_id           uuid not null references public.inventory_items (id),
  purchase_line_id  uuid references public.inventory_purchase_lines (id) on delete set null,
  serial            text,
  serial_folded     text,
  brand             text,
  model             text,
  color             text,
  status            text not null default 'ordered'
                      check (status in ('ordered', 'in_stock', 'installed', 'damaged', 'returned')),
  intended_unit_id  uuid references public.inventory_units (id) on delete set null,
  current_unit_id   uuid references public.inventory_units (id) on delete set null,
  received_at       timestamptz,
  installed_at      timestamptz,
  created_at        timestamptz not null default now()
);
create unique index if not exists inventory_pieces_serial on public.inventory_pieces (serial) where serial is not null;
create index if not exists inventory_pieces_folded on public.inventory_pieces (serial_folded);
create index if not exists inventory_pieces_status on public.inventory_pieces (status);

-- What each appliance cost (its purchase line's share of the extras): office only.
create table if not exists public.inventory_piece_costs (
  piece_id  uuid primary key references public.inventory_pieces (id) on delete cascade,
  cents     int not null check (cents >= 0)
);

/* ------------------------------------------------------------------ every movement */
create table if not exists public.inventory_moves (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid unique,                -- the phone's id for the entry: one sent twice is kept once
  kind          text not null check (kind in ('receive', 'take', 'return', 'install', 'move', 'count', 'damage', 'vendor_return', 'opening')),
  item_id       uuid not null references public.inventory_items (id),
  piece_id      uuid references public.inventory_pieces (id) on delete cascade,
  qty           int not null,               -- signed: what it did to the warehouse
  unit_id       uuid references public.inventory_units (id),
  from_unit_id  uuid references public.inventory_units (id),
  property_id   uuid references public.properties (id),   -- the unit's property, or a common area's
  reason        text,                       -- a key ('make_ready', 'repair', 'tenant_request', 'emergency', …)
  note          text check (note is null or length(note) <= 1000),
  note_lang     text check (note_lang in ('en', 'es')),
  photos        text[] not null default '{}',
  by            uuid not null default auth.uid() references public.profiles (id),
  at            timestamptz not null default now(),
  day           date not null default (now() at time zone 'America/New_York')::date,
  run_id        uuid,                       -- the weekly run that billed it
  voided_at     timestamptz,
  voided_by     uuid references public.profiles (id),
  void_reason   text,
  check ((kind in ('take', 'return', 'install', 'move')) = (unit_id is not null or (kind in ('take', 'return') and property_id is not null)))
);
create index if not exists inventory_moves_day on public.inventory_moves (day);
create index if not exists inventory_moves_unbilled on public.inventory_moves (day) where run_id is null and voided_at is null;
create index if not exists inventory_moves_unit on public.inventory_moves (unit_id, item_id);
create index if not exists inventory_moves_piece on public.inventory_moves (piece_id);
create index if not exists inventory_moves_by on public.inventory_moves (by, day);

-- Which lots a take used, or a bring-back returned to, and at what cost (office only).
create table if not exists public.inventory_move_costs (
  id       uuid primary key default gen_random_uuid(),
  move_id  uuid not null references public.inventory_moves (id) on delete cascade,
  lot_id   uuid not null references public.inventory_lots (id),
  qty      int not null,                    -- taken from the lot (+) or returned to it (−)
  cents    int not null
);
create index if not exists inventory_move_costs_move on public.inventory_move_costs (move_id);
create index if not exists inventory_move_costs_lot on public.inventory_move_costs (lot_id);

-- What the field raises for the office: an appliance not in the portal, a box nobody expected, an install
-- in another unit than planned. Today lists them until someone in the office deals with each.
create table if not exists public.inventory_flags (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('unknown_appliance', 'unexpected_box', 'other_unit')),
  piece_id     uuid references public.inventory_pieces (id) on delete cascade,
  unit_id      uuid references public.inventory_units (id),
  serial       text,
  brand        text,
  model        text,
  reason       text,
  photo        text,
  by           uuid not null default auth.uid() references public.profiles (id),
  at           timestamptz not null default now(),
  resolved_at  timestamptz,
  resolved_by  uuid references public.profiles (id),
  resolution   text check (resolution is null or length(resolution) <= 500)
);
create index if not exists inventory_flags_open on public.inventory_flags (at) where resolved_at is null;

/* ------------------------------------------------------------------ the monthly count */
create table if not exists public.inventory_counts (
  id          uuid primary key default gen_random_uuid(),
  month       date not null unique check (extract(day from month) = 1),
  status      text not null default 'open' check (status in ('open', 'closed')),
  opened_by   uuid default auth.uid() references public.profiles (id),
  opened_at   timestamptz not null default now(),
  closed_by   uuid references public.profiles (id),
  closed_at   timestamptz
);
create table if not exists public.inventory_count_lines (
  id        uuid primary key default gen_random_uuid(),
  count_id  uuid not null references public.inventory_counts (id) on delete cascade,
  item_id   uuid not null references public.inventory_items (id),
  piece_id  uuid references public.inventory_pieces (id) on delete cascade,  -- an appliance seen on the shelf
  counted   int,
  expected  int,                -- filled when the count is closed, never shown to the person counting
  reason    text,
  by        uuid not null default auth.uid() references public.profiles (id),
  at        timestamptz not null default now()
);
create unique index if not exists inventory_count_lines_item on public.inventory_count_lines (count_id, item_id) where piece_id is null;
create unique index if not exists inventory_count_lines_piece on public.inventory_count_lines (count_id, piece_id) where piece_id is not null;

/* ------------------------------------------------------------------ the weekly run */
create table if not exists public.inventory_runs (
  id           uuid primary key default gen_random_uuid(),
  week_start   date not null unique check (extract(isodow from week_start) = 1),
  week_end     date not null,
  status       text not null default 'prepared' check (status in ('prepared', 'posting', 'posted', 'stopped', 'empty')),
  prepared_at  timestamptz not null default now(),
  posted_at    timestamptz,
  posted_by    uuid references public.profiles (id),
  summary      jsonb not null default '{}'::jsonb,
  check (week_end = week_start + 6)
);

create table if not exists public.inventory_run_bills (
  id            uuid primary key default gen_random_uuid(),
  run_id        uuid not null references public.inventory_runs (id) on delete cascade,
  kind          text not null default 'bill' check (kind in ('bill', 'credit', 'refund', 'over_cap')),
  location_id   int not null,
  customer_id   int,
  category      text not null check (category in ('flooring', 'door_locks', 'smoke_detectors', 'appliances')),
  part          int not null default 1,
  parts         int not null default 1,
  total_cents   int not null,
  done_ref      text,               -- a credit or refund handled by a person: the Rent Manager reference
  done_by       uuid references public.profiles (id),
  done_at       timestamptz
);
create index if not exists inventory_run_bills_run on public.inventory_run_bills (run_id);

create table if not exists public.inventory_run_lines (
  id            uuid primary key default gen_random_uuid(),
  run_id        uuid not null references public.inventory_runs (id) on delete cascade,
  bill_id       uuid not null references public.inventory_run_bills (id) on delete cascade,
  location_id   int not null,
  property_id   uuid references public.properties (id),
  unit_id       uuid references public.inventory_units (id),
  unit_label    text not null,
  item_id       uuid not null references public.inventory_items (id),
  rm_item_id    int,
  qty           int not null,
  unit_cents    int not null,
  markup_cents  int not null,
  move_ids      uuid[] not null,
  sort          int not null
);
create index if not exists inventory_run_lines_bill on public.inventory_run_lines (bill_id);

-- The Rent Manager ledger (as payroll's): claim before writing; 'posting' and 'unknown' stop further posts
-- until a read-back settles them; the first document of each kind in each location waits for a person.
create table if not exists public.inventory_rm_postings (
  id            uuid primary key default gen_random_uuid(),
  doc_key       text not null unique,
  kind          text not null check (kind in ('purchase_order', 'vendor_bill', 'invoice', 'location_bill', 'attachment')),
  purchase_id   uuid references public.inventory_purchases (id) on delete set null,
  run_id        uuid references public.inventory_runs (id) on delete set null,
  bill_id       uuid references public.inventory_run_bills (id) on delete set null,
  location_id   int not null,
  state         text not null default 'posting'
                  check (state in ('posting', 'posted', 'unknown', 'failed', 'closed_period', 'waiting_check')),
  rm_id         int,
  rm_ref        text,
  amount_cents  int,
  payload       jsonb,
  error         text,
  tries         int not null default 0,
  claimed_at    timestamptz not null default now(),
  posted_at     timestamptz,
  checked_by    uuid references public.profiles (id),
  checked_at    timestamptz,
  paid_at       timestamptz
);
create index if not exists inventory_rm_postings_open on public.inventory_rm_postings (state) where state <> 'posted';

/* ------------------------------------------------------------------ office views (cost included) */
create or replace view public.inventory_on_hand with (security_invoker = on) as
  select l.item_id, sum(l.on_hand)::int as on_hand, sum(l.on_hand * l.cents)::bigint as value_cents,
         max(l.received_on) as last_received
    from public.inventory_lots l
   group by l.item_id;

/* ------------------------------------------------------------------ row level security */
alter table public.inventory_settings enable row level security;
alter table public.inventory_items enable row level security;
alter table public.inventory_rm_map enable row level security;
alter table public.inventory_rm_customers enable row level security;
alter table public.inventory_units enable row level security;
alter table public.inventory_documents enable row level security;
alter table public.inventory_purchases enable row level security;
alter table public.inventory_purchase_lines enable row level security;
alter table public.inventory_vendor_lines enable row level security;
alter table public.inventory_lots enable row level security;
alter table public.inventory_pieces enable row level security;
alter table public.inventory_piece_costs enable row level security;
alter table public.inventory_moves enable row level security;
alter table public.inventory_move_costs enable row level security;
alter table public.inventory_counts enable row level security;
alter table public.inventory_count_lines enable row level security;
alter table public.inventory_runs enable row level security;
alter table public.inventory_run_bills enable row level security;
alter table public.inventory_run_lines enable row level security;
alter table public.inventory_rm_postings enable row level security;
alter table public.inventory_flags enable row level security;

-- Inventory's reference lists: any Inventory page (the field pages included) reads them.
do $$
declare t text;
begin
  foreach t in array array['inventory_settings', 'inventory_items', 'inventory_units'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.sees_module(''inventory'')))', t || '_read', t);
  end loop;
end $$;

-- A small helper so each policy below reads as one line: select, insert, update, delete for a table.
create or replace function pg_temp.policies(t text, readers text[], writer text, cmds text[] default array['insert', 'update', 'delete'])
returns void language plpgsql as $$
declare c text; w text := format('(select private.can(%L, ''edit''))', writer);
begin
  if readers is not null then
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.can_any(%L::text[], ''view'')))',
                   t || '_read', t, readers);
  end if;
  foreach c in array cmds loop
    execute format('drop policy if exists %I on public.%I', t || '_' || c, t);
    if c = 'insert' then
      execute format('create policy %I on public.%I for insert to authenticated with check (%s)', t || '_' || c, t, w);
    elsif c = 'update' then
      execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)', t || '_' || c, t, w, w);
    else
      execute format('create policy %I on public.%I for delete to authenticated using (%s)', t || '_' || c, t, w);
    end if;
  end loop;
end $$;

-- Setup.
select pg_temp.policies('inventory_settings', null, 'inventory.setup.general', array['update']);
select pg_temp.policies('inventory_items', null, 'inventory.setup.catalog');
select pg_temp.policies('inventory_rm_map', array['inventory.setup.rm', 'inventory.billing.runs', 'inventory.purchases.purchases'], 'inventory.setup.rm');
select pg_temp.policies('inventory_rm_customers', array['inventory.setup.rm', 'inventory.billing.runs'], 'inventory.setup.rm');
-- Units are read from Rent Manager by the server alone.
select pg_temp.policies('inventory_units', null, 'inventory.setup.rm', array[]::text[]);

-- Buying (office).
select pg_temp.policies('inventory_documents', array['inventory.purchases.purchases', 'inventory.today.queue'], 'inventory.purchases.purchases');
select pg_temp.policies('inventory_purchases', array['inventory.purchases.purchases', 'inventory.appliances.appliances', 'inventory.billing.runs', 'inventory.today.queue'], 'inventory.purchases.purchases');
select pg_temp.policies('inventory_purchase_lines', array['inventory.purchases.purchases', 'inventory.appliances.appliances', 'inventory.stock.stock'], 'inventory.purchases.purchases');
select pg_temp.policies('inventory_vendor_lines', array['inventory.purchases.purchases'], 'inventory.purchases.purchases');
select pg_temp.policies('inventory_lots', array['inventory.purchases.purchases', 'inventory.stock.stock', 'inventory.billing.runs', 'inventory.today.queue'], 'inventory.purchases.purchases');

-- Appliances: the field part reads them (no cost here) and receives and installs them.
select pg_temp.policies('inventory_pieces', array['inventory.appliances.appliances', 'inventory.field.entries', 'inventory.stock.stock',
  'inventory.activity.moves', 'inventory.billing.runs', 'inventory.today.queue'], 'inventory.appliances.appliances');
drop policy if exists inventory_pieces_field_update on public.inventory_pieces;
create policy inventory_pieces_field_update on public.inventory_pieces for update to authenticated
  using ((select private.can('inventory.field.entries', 'edit'))) with check ((select private.can('inventory.field.entries', 'edit')));
select pg_temp.policies('inventory_piece_costs', array['inventory.appliances.appliances', 'inventory.billing.runs', 'inventory.stock.stock'], 'inventory.appliances.appliances');

-- Movements: the office sees them all; someone with only the field pages sees their own.
drop policy if exists inventory_moves_read on public.inventory_moves;
create policy inventory_moves_read on public.inventory_moves for select to authenticated using (
  (select private.can_any(array['inventory.activity.moves', 'inventory.appliances.appliances', 'inventory.stock.stock',
                                'inventory.billing.runs', 'inventory.today.queue'], 'view'))
  or ((select private.can('inventory.field.entries', 'view')) and by = (select auth.uid())));
select pg_temp.policies('inventory_moves', null, 'inventory.field.entries', array['insert']);
drop policy if exists inventory_moves_scope on public.inventory_moves;
create policy inventory_moves_scope on public.inventory_moves as restrictive for all to authenticated
  using (property_id is null or (select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check (property_id is null or (select private.scope_all()) or property_id in (select private.scoped_property_ids()));

-- Flags: the field raises them and sees its own; Today and Appliances see them all and settle them.
drop policy if exists inventory_flags_read on public.inventory_flags;
create policy inventory_flags_read on public.inventory_flags for select to authenticated using (
  (select private.can_any(array['inventory.today.queue', 'inventory.appliances.appliances'], 'view'))
  or ((select private.can('inventory.field.entries', 'view')) and by = (select auth.uid())));
select pg_temp.policies('inventory_flags', null, 'inventory.field.entries', array['insert']);
drop policy if exists inventory_flags_update on public.inventory_flags;
create policy inventory_flags_update on public.inventory_flags for update to authenticated
  using ((select private.can('inventory.appliances.appliances', 'edit'))) with check ((select private.can('inventory.appliances.appliances', 'edit')));

-- Costs of takes: written only by public.inventory_take / inventory_return (the database's own rights).
select pg_temp.policies('inventory_move_costs', array['inventory.billing.runs', 'inventory.stock.stock', 'inventory.activity.moves'], 'inventory.billing.runs', array[]::text[]);

-- Counts: the field part counts; Stock opens and closes the month.
select pg_temp.policies('inventory_counts', array['inventory.stock.stock', 'inventory.field.entries', 'inventory.today.queue'], 'inventory.stock.stock');
select pg_temp.policies('inventory_count_lines', array['inventory.stock.stock', 'inventory.field.entries'], 'inventory.field.entries');
-- The office gives each difference its reason before closing the month.
drop policy if exists inventory_count_lines_stock_update on public.inventory_count_lines;
create policy inventory_count_lines_stock_update on public.inventory_count_lines for update to authenticated
  using ((select private.can('inventory.stock.stock', 'edit'))) with check ((select private.can('inventory.stock.stock', 'edit')));

-- Billing.
select pg_temp.policies('inventory_runs', array['inventory.billing.runs', 'inventory.today.queue'], 'inventory.billing.runs', array['update']);
select pg_temp.policies('inventory_run_bills', array['inventory.billing.runs', 'inventory.appliances.appliances'], 'inventory.billing.runs', array['update']);
select pg_temp.policies('inventory_run_lines', array['inventory.billing.runs', 'inventory.appliances.appliances'], 'inventory.billing.runs', array[]::text[]);
select pg_temp.policies('inventory_rm_postings', array['inventory.billing.runs', 'inventory.purchases.purchases', 'inventory.today.queue'], 'inventory.billing.runs', array['update']);

-- Property limits. Units, customer overrides and movements by their property; what is billed per
-- location by the person's locations (a run, its postings and the map cover whole locations).
drop policy if exists inventory_units_scope on public.inventory_units;
create policy inventory_units_scope on public.inventory_units as restrictive for all to authenticated
  using ((select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check ((select private.scope_all()) or property_id in (select private.scoped_property_ids()));
drop policy if exists inventory_rm_customers_scope on public.inventory_rm_customers;
create policy inventory_rm_customers_scope on public.inventory_rm_customers as restrictive for all to authenticated
  using ((select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check ((select private.scope_all()) or property_id in (select private.scoped_property_ids()));
drop policy if exists inventory_rm_map_scope on public.inventory_rm_map;
create policy inventory_rm_map_scope on public.inventory_rm_map as restrictive for all to authenticated
  using ((select private.scope_all()) or location_id in (select private.scoped_rm_locations()))
  with check ((select private.scope_all()) or location_id in (select private.scoped_rm_locations()));
drop policy if exists inventory_run_bills_scope on public.inventory_run_bills;
create policy inventory_run_bills_scope on public.inventory_run_bills as restrictive for all to authenticated
  using ((select private.scope_all()) or location_id in (select private.scoped_rm_locations()))
  with check ((select private.scope_all()) or location_id in (select private.scoped_rm_locations()));
drop policy if exists inventory_rm_postings_scope on public.inventory_rm_postings;
create policy inventory_rm_postings_scope on public.inventory_rm_postings as restrictive for all to authenticated
  using ((select private.scope_all()) or location_id in (select private.scoped_rm_locations()))
  with check ((select private.scope_all()) or location_id in (select private.scoped_rm_locations()));
drop policy if exists inventory_run_lines_scope on public.inventory_run_lines;
create policy inventory_run_lines_scope on public.inventory_run_lines as restrictive for all to authenticated
  using ((select private.scope_all()) or location_id in (select private.scoped_rm_locations())
         or property_id in (select private.scoped_property_ids()))
  with check ((select private.scope_all()) or location_id in (select private.scoped_rm_locations()));

-- Grants matching the policies (a policy without its grant silently does nothing).
grant select, update on public.inventory_settings to authenticated;
grant select, insert, update, delete on public.inventory_items, public.inventory_rm_map, public.inventory_rm_customers,
  public.inventory_documents, public.inventory_purchases, public.inventory_purchase_lines, public.inventory_vendor_lines,
  public.inventory_lots, public.inventory_pieces, public.inventory_piece_costs, public.inventory_counts,
  public.inventory_count_lines to authenticated;
grant select on public.inventory_units, public.inventory_move_costs, public.inventory_run_lines, public.inventory_on_hand to authenticated;
-- A movement is a record: added, voided with a reason (public.inventory_void_move), never changed or taken away.
grant select, insert on public.inventory_moves to authenticated;
grant select, insert, update on public.inventory_flags to authenticated;
grant select, update on public.inventory_runs, public.inventory_run_bills, public.inventory_rm_postings to authenticated;

revoke all on public.inventory_settings, public.inventory_items, public.inventory_rm_map, public.inventory_rm_customers,
  public.inventory_units, public.inventory_documents, public.inventory_purchases, public.inventory_purchase_lines,
  public.inventory_vendor_lines, public.inventory_lots, public.inventory_pieces, public.inventory_piece_costs,
  public.inventory_moves, public.inventory_move_costs, public.inventory_counts, public.inventory_count_lines,
  public.inventory_runs, public.inventory_run_bills, public.inventory_run_lines, public.inventory_rm_postings,
  public.inventory_on_hand, public.inventory_flags from anon;
grant select, insert, update, delete on public.inventory_settings, public.inventory_items, public.inventory_rm_map,
  public.inventory_rm_customers, public.inventory_units, public.inventory_documents, public.inventory_purchases,
  public.inventory_purchase_lines, public.inventory_vendor_lines, public.inventory_lots, public.inventory_pieces,
  public.inventory_piece_costs, public.inventory_moves, public.inventory_move_costs, public.inventory_counts,
  public.inventory_count_lines, public.inventory_runs, public.inventory_run_bills, public.inventory_run_lines,
  public.inventory_rm_postings, public.inventory_flags to service_role;
grant select on public.inventory_on_hand to service_role;

/* ------------------------------------------------------------------ saving a reviewed purchase */
-- Everything a document adds, in one transaction: the purchase and its lines (costs worked out by
-- lib/inventory-money.ts costDocument and tied here again), a lot for each counted line, one record per
-- appliance with its own cost and serial (when the document had one), the vendor's wording remembered for
-- next time, and the document marked saved. Pieces and their costs belong to Appliances, so a person who
-- edits Purchases saves through this function rather than with grants on those tables.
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
                  nullif(ln->>'brand', ''), nullif(ln->>'model', ''), 'ordered', (ln->>'intended_unit_id')::uuid)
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

/* ------------------------------------------------------------------ taking and bringing back, oldest first */
-- The same rule as lib/inventory-money.ts takeOldestFirst / returnNewestFirst (scripts/test-inventory-money.mts),
-- done here so the lots are locked while they are counted: two phones can't take the same last case.
create or replace function public.inventory_take(
  p_client_id uuid, p_item uuid, p_qty int, p_unit uuid, p_property uuid, p_reason text,
  p_note text default null, p_note_lang text default null, p_photos text[] default '{}', p_kind text default 'take')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  mid uuid; have int; left_qty int := p_qty; l record; n int; prop uuid := p_property;
begin
  if not private.can('inventory.field.entries', 'edit') then raise exception 'You can’t record stock here.' using errcode = '42501'; end if;
  if p_kind not in ('take', 'return') then raise exception 'Not a take or a bring-back.'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'The quantity must be a whole number above zero.'; end if;
  select id into mid from inventory_moves where client_id = p_client_id;
  if mid is not null then return mid; end if;   -- sent twice from a phone: kept once
  if not exists (select 1 from inventory_items where id = p_item and not tracked and active) then
    raise exception 'That item isn’t counted stock.';
  end if;
  if p_unit is not null then select property_id into prop from inventory_units where id = p_unit; end if;
  if prop is null then raise exception 'Pick the unit or the property.'; end if;
  if not (private.scope_all() or prop in (select private.scoped_property_ids())) then
    raise exception 'That property isn’t one of yours.' using errcode = '42501';
  end if;

  perform 1 from inventory_lots where item_id = p_item for update;
  insert into inventory_moves (client_id, kind, item_id, qty, unit_id, property_id, reason, note, note_lang, photos)
  values (p_client_id, p_kind, p_item, case when p_kind = 'take' then -p_qty else p_qty end, p_unit, prop, p_reason,
          nullif(trim(p_note), ''), p_note_lang, coalesce(p_photos, '{}'))
  returning id into mid;

  if p_kind = 'take' then
    select coalesce(sum(on_hand), 0) into have from inventory_lots where item_id = p_item;
    if p_qty > have then raise exception 'Only % on hand.', have using errcode = 'P0001', hint = 'on_hand'; end if;
    for l in select id, on_hand, cents from inventory_lots where item_id = p_item and on_hand > 0 order by received_on, seq loop
      exit when left_qty = 0;
      n := least(left_qty, l.on_hand);
      update inventory_lots set on_hand = on_hand - n where id = l.id;
      insert into inventory_move_costs (move_id, lot_id, qty, cents) values (mid, l.id, n, l.cents);
      left_qty := left_qty - n;
    end loop;
  else
    -- What this unit (or common area) still holds of the item, newest lot first.
    for l in select c.lot_id, sum(c.qty)::int as held, max(c.cents) as cents, max(lt.received_on) as ro, max(lt.seq) as seq
               from inventory_move_costs c join inventory_moves m on m.id = c.move_id join inventory_lots lt on lt.id = c.lot_id
              where m.item_id = p_item and m.voided_at is null and m.kind in ('take', 'return')
                and (case when p_unit is null then m.unit_id is null and m.property_id = prop else m.unit_id = p_unit end)
              group by c.lot_id having sum(c.qty) > 0
              order by max(lt.received_on) desc, max(lt.seq) desc loop
      exit when left_qty = 0;
      n := least(left_qty, l.held);
      update inventory_lots set on_hand = on_hand + n where id = l.lot_id;
      insert into inventory_move_costs (move_id, lot_id, qty, cents) values (mid, l.lot_id, -n, l.cents);
      left_qty := left_qty - n;
    end loop;
    if left_qty > 0 then
      raise exception 'This unit has only % of these to bring back.', p_qty - left_qty using errcode = 'P0001', hint = 'took';
    end if;
  end if;
  return mid;
end $$;
revoke all on function public.inventory_take(uuid, uuid, int, uuid, uuid, text, text, text, text[], text) from public, anon;
grant execute on function public.inventory_take(uuid, uuid, int, uuid, uuid, text, text, text, text[], text) to authenticated, service_role;

-- Voiding a take or bring-back before it is billed puts the stock back where it came from.
create or replace function public.inventory_void_move(p_move uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare m record; c record;
begin
  if not private.can_any(array['inventory.activity.moves', 'inventory.stock.stock'], 'edit') then
    raise exception 'You can’t void entries.' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say why it is voided.'; end if;
  select * into m from inventory_moves where id = p_move for update;
  if m.id is null or m.voided_at is not null then raise exception 'That entry is already voided or gone.'; end if;
  if m.run_id is not null then raise exception 'It was billed already: bring it back instead, and the next run credits it.'; end if;
  if m.kind not in ('take', 'return') then raise exception 'Only takes and bring-backs are voided here.'; end if;
  for c in select lot_id, qty from inventory_move_costs where move_id = p_move loop
    update inventory_lots set on_hand = on_hand + c.qty where id = c.lot_id;
  end loop;
  delete from inventory_move_costs where move_id = p_move;
  update inventory_moves set voided_at = now(), voided_by = auth.uid(), void_reason = trim(p_reason) where id = p_move;
end $$;
revoke all on function public.inventory_void_move(uuid, text) from public, anon;
grant execute on function public.inventory_void_move(uuid, text) to authenticated, service_role;

-- Closing a month's count: each counted item's difference becomes a 'count' movement; a gain is a new lot at
-- the item's latest cost, a loss leaves oldest first. A difference without a reason refuses the close.
create or replace function public.inventory_close_count(p_count uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cl record; have int; diff int; left_qty int; l record; n int; mid uuid; last_cents int;
begin
  if not private.can('inventory.stock.stock', 'edit') then raise exception 'You can’t close the count.' using errcode = '42501'; end if;
  perform 1 from inventory_counts where id = p_count and status = 'open' for update;
  if not found then raise exception 'That count is closed already.'; end if;
  for cl in select * from inventory_count_lines where count_id = p_count and piece_id is null and counted is not null loop
    perform 1 from inventory_lots where item_id = cl.item_id for update;
    select coalesce(sum(on_hand), 0) into have from inventory_lots where item_id = cl.item_id;
    diff := cl.counted - have;
    update inventory_count_lines set expected = have where id = cl.id;
    continue when diff = 0;
    if coalesce(trim(cl.reason), '') = '' then raise exception 'Every difference needs a reason before the count closes.'; end if;
    insert into inventory_moves (kind, item_id, qty, reason, note) values ('count', cl.item_id, diff, 'count', cl.reason) returning id into mid;
    if diff > 0 then
      select cents into last_cents from inventory_lots where item_id = cl.item_id order by received_on desc, seq desc limit 1;
      insert into inventory_lots (item_id, source, received_on, qty, on_hand, cents)
      values (cl.item_id, 'count', (now() at time zone 'America/New_York')::date, diff, diff, coalesce(last_cents, 0));
    else
      left_qty := -diff;
      for l in select id, on_hand, cents from inventory_lots where item_id = cl.item_id and on_hand > 0 order by received_on, seq loop
        exit when left_qty = 0;
        n := least(left_qty, l.on_hand);
        update inventory_lots set on_hand = on_hand - n where id = l.id;
        insert into inventory_move_costs (move_id, lot_id, qty, cents) values (mid, l.id, n, l.cents);
        left_qty := left_qty - n;
      end loop;
    end if;
  end loop;
  update inventory_counts set status = 'closed', closed_by = auth.uid(), closed_at = now() where id = p_count;
end $$;
revoke all on function public.inventory_close_count(uuid) from public, anon;
grant execute on function public.inventory_close_count(uuid) to authenticated, service_role;

-- Damaged, or sent back to the vendor (office only, plan 3.2): the appliance leaves the warehouse and its cost
-- is Nova's, never billed. Done here because movements are otherwise written only from the field's pages.
create or replace function public.inventory_write_off(p_piece uuid, p_how text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare pc record;
begin
  if not private.can('inventory.appliances.appliances', 'edit') then
    raise exception 'You can’t write off appliances.' using errcode = '42501';
  end if;
  if p_how not in ('damaged', 'returned') then raise exception 'Damaged or returned to the vendor.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say what happened.'; end if;
  select id, item_id, status into pc from inventory_pieces where id = p_piece for update;
  if pc.id is null then raise exception 'That appliance isn’t here.'; end if;
  if pc.status not in ('ordered', 'in_stock') then
    raise exception 'Only an appliance in the warehouse, or still expected, is written off here.';
  end if;
  update inventory_pieces set status = p_how where id = p_piece;
  insert into inventory_moves (client_id, kind, item_id, piece_id, qty, note)
  values (gen_random_uuid(), case when p_how = 'damaged' then 'damage' else 'vendor_return' end, pc.item_id, pc.id,
          case when pc.status = 'in_stock' then -1 else 0 end, left(trim(p_reason), 1000));
end $$;
revoke all on function public.inventory_write_off(uuid, text, text) from public, anon;
grant execute on function public.inventory_write_off(uuid, text, text) to authenticated, service_role;

/* ------------------------------------------------------------------ the change log */
-- What people change: setup, the catalog, purchases, appliances, movements, counts and runs. Lots, move
-- costs and postings are the server's bookkeeping, kept in their own tables.
do $$
declare t text;
begin
  foreach t in array array['inventory_settings', 'inventory_items', 'inventory_rm_map', 'inventory_rm_customers',
    'inventory_purchases', 'inventory_purchase_lines', 'inventory_pieces', 'inventory_moves', 'inventory_counts',
    'inventory_count_lines', 'inventory_runs', 'inventory_run_bills', 'inventory_flags'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_log', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.log_changes()', t || '_log', t);
  end loop;
end $$;

-- Inventory is a section of the change log (lib/change-log.ts says the same).
create or replace function private.change_log_section(t text) returns text
language sql immutable set search_path = public as $$
  select case
    when t like 'payroll\_%' then 'payroll'
    when t like 'collections\_%' then 'collections'
    when t like 'compliance\_%' then 'compliance'
    when t like 'leasing\_%' then 'leasing'
    when t like 'inventory\_%' then 'inventory'
    when t like 'perm\_%' or t in ('profiles', 'module_access', 'signup_invites', 'modules', 'job_assignments', 'property_links') then 'admin'
    else 'insurance'
  end;
$$;
revoke all on function private.change_log_section(text) from public, anon;
grant execute on function private.change_log_section(text) to authenticated, service_role;

drop policy if exists change_log_read on public.change_log;
create policy change_log_read on public.change_log for select to authenticated using (
  case private.change_log_section(table_name)
    when 'payroll' then (select private.can('admin.changelog.payroll', 'view')) and (select private.sees_module('payroll'))
                        and (select private.sees_all_pay())
    when 'collections' then (select private.can('admin.changelog.collections', 'view')) and (select private.sees_module('collections'))
                        and (table_name <> 'collections_cases'
                             or ((select private.can('collections.cases.balances', 'view')) and (select private.can('collections.cases.identity', 'view'))))
    when 'compliance' then (select private.can('admin.changelog.compliance', 'view')) and (select private.sees_module('compliance'))
    when 'leasing' then (select private.can('admin.changelog.leasing', 'view')) and (select private.sees_module('leasing'))
    -- Purchase lines and runs hold costs: only someone who sees Inventory's money pages reads their changes.
    when 'inventory' then (select private.can('admin.changelog.inventory', 'view')) and (select private.sees_module('inventory'))
                        and (table_name not in ('inventory_purchase_lines', 'inventory_runs', 'inventory_run_bills')
                             or (select private.can('inventory.billing.runs', 'view')))
    when 'admin' then (select private.can('admin.changelog.admin', 'view')) and (select private.sees_module('admin', array['admin.changelog']))
    else (select private.can('admin.changelog.insurance', 'view')) and (select private.sees_module('insurance'))
         and (table_name <> all (array['claims', 'claim_communications'])
              or ((select private.can('insurance.claims.claims.adjuster_email', 'view')) and (select private.can('insurance.claims.claims.adjuster_phone', 'view'))))
  end);

/* ------------------------------------------------------------------ the catalog of permissions */
insert into public.perm_catalog (key, kind, module, area_key, record, label, description, sensitive, sort, limited_cap, needs, default_off)
values
  ('inventory.today', 'page', 'inventory', null, null, 'Inventory today',
   'What needs someone: uploads to review, appliances waiting, low stock, posts that stopped, the week’s run.', false, 500, null, null, false),
  ('inventory.today.queue', 'part', 'inventory', 'inventory.today', null, 'What needs someone',
   'Each item waiting, with the one thing that fixes it.', false, 501, null, null, false),
  ('inventory.purchases', 'page', 'inventory', null, null, 'Purchases',
   'Vendors’ documents uploaded and read, what each piece cost, and their Rent Manager purchase orders and bills.', false, 502, null, null, false),
  ('inventory.purchases.purchases', 'part', 'inventory', 'inventory.purchases', null, 'Purchases',
   'Each document, its lines, the extras spread over them, and the stock it added.', false, 503, null, null, false),
  ('inventory.stock', 'page', 'inventory', null, null, 'Stock',
   'On hand and its value for each item, reorder points and the monthly counts.', false, 504, null, null, false),
  ('inventory.stock.stock', 'part', 'inventory', 'inventory.stock', null, 'Stock and counts',
   'On hand, value, and opening and closing each month’s count.', false, 505, null, null, false),
  ('inventory.appliances', 'page', 'inventory', null, null, 'Appliances',
   'Every appliance by its serial number: where it is, its history, what it cost and was billed.', false, 506, null, null, false),
  ('inventory.appliances.appliances', 'part', 'inventory', 'inventory.appliances', null, 'Appliances',
   'Each appliance, its unit, status and cost.', false, 507, null, null, false),
  ('inventory.activity', 'page', 'inventory', null, null, 'Activity',
   'Every take, bring-back, install and move, by unit, property, person and week.', false, 508, null, null, false),
  ('inventory.activity.moves', 'part', 'inventory', 'inventory.activity', null, 'Activity',
   'Each movement, who made it and its photo; voiding one before it is billed.', false, 509, null, null, false),
  ('inventory.billing', 'page', 'inventory', null, null, 'Billing',
   'The weekly runs: what each portfolio is billed, the Rent Manager invoices and bills, and whether they are paid.', false, 510, null, null, false),
  ('inventory.billing.runs', 'part', 'inventory', 'inventory.billing', null, 'Weekly runs',
   'Each run’s bills and lines, credits and refunds, and the Rent Manager postings.', false, 511, null, null, false),
  ('inventory.post_rm', 'action', 'inventory', 'inventory.billing', null, 'Post to Rent Manager',
   'Posts purchases and weekly runs to Rent Manager: purchase orders, bills and invoices.', false, 512, null, 'edit', false),
  ('inventory.setup', 'page', 'inventory', null, null, 'Inventory setup',
   'The catalog and its prices, the Rent Manager accounts for each location, the cap per check and the switches.', false, 513, 'view', null, false),
  ('inventory.setup.catalog', 'part', 'inventory', 'inventory.setup', null, 'Catalog and prices',
   'Each item, its Spanish name, its Rent Manager item, price rule, photo rule and reorder point.', false, 514, null, null, false),
  ('inventory.setup.rm', 'part', 'inventory', 'inventory.setup', null, 'Rent Manager accounts',
   'For each location: the customer account, vendor, bank and expense accounts; and the units list.', false, 515, null, null, false),
  ('inventory.setup.general', 'part', 'inventory', 'inventory.setup', null, 'Billing switches',
   'The cap per check, posting by itself, and when an appliance waits too long.', false, 516, null, null, false),
  ('inventory.read_now', 'action', 'inventory', 'inventory.setup', null, 'Read Rent Manager now',
   'Reads the units, vendors and accounts from Rent Manager now (it never writes there).', false, 517, null, 'edit', false),
  ('inventory.field', 'page', 'inventory', null, null, 'Field (phone)',
   'The technicians’ phone pages in English or Spanish: take and bring back stock, appliances by their sticker, the count.', false, 518, null, null, false),
  ('inventory.field.entries', 'part', 'inventory', 'inventory.field', null, 'Field entries',
   'Takes, bring-backs, receiving and installing appliances, and counting. No costs.', false, 519, null, null, false),
  ('admin.changelog.inventory', 'part', 'admin', 'admin.changelog', null, 'Inventory changes',
   'Changes to Inventory’s catalog, purchases, appliances, entries and runs. Costs need Billing.', false, 520, null, null, false)
on conflict (key) do nothing;

-- The built-in roles, as lib/permissions/templates.ts has them. An editor works everything in Inventory and
-- reads Rent Manager; posting to Rent Manager is given to the Inventory lead by name (owner, Dec 9 2026).
-- Read-only sees it all. Field staff (new): the phone pages only, nothing with money.
insert into public.perm_templates (key, label, description, all_access, is_system, sort)
values ('field_staff', 'Field staff', 'The Inventory phone pages only: taking and bringing back stock, appliances and the count, in English or Spanish. No money.', false, true, 7)
on conflict (key) do nothing;

insert into public.perm_template_grants (template_key, perm_key, level)
values ('office_editor', 'inventory.today', 'edit'), ('office_editor', 'inventory.purchases', 'edit'),
       ('office_editor', 'inventory.stock', 'edit'), ('office_editor', 'inventory.appliances', 'edit'),
       ('office_editor', 'inventory.activity', 'edit'), ('office_editor', 'inventory.billing', 'edit'),
       ('office_editor', 'inventory.setup', 'edit'), ('office_editor', 'inventory.field', 'edit'),
       ('office_editor', 'inventory.read_now', 'allow'),
       ('read_only', 'inventory.today', 'view'), ('read_only', 'inventory.purchases', 'view'),
       ('read_only', 'inventory.stock', 'view'), ('read_only', 'inventory.appliances', 'view'),
       ('read_only', 'inventory.activity', 'view'), ('read_only', 'inventory.billing', 'view'),
       ('read_only', 'inventory.setup', 'view'), ('read_only', 'inventory.field', 'view'),
       ('field_staff', 'inventory.field', 'edit')
on conflict (template_key, perm_key) do nothing;

/* ------------------------------------------------------------------ the catalog, from Rent Manager's items */
-- Prices as the owner set them (Dec 9 2026): flooring 10% on actual cost, door locks $45 flat, smoke
-- detectors at cost, appliances + $25. Rent Manager's item numbers are filled in Setup, in the billing
-- location (they are that database's ids, never assumed here).
insert into public.inventory_items (category, tracked, name, name_es, unit_word, appliance_kind, size, price_rule, price_bp, price_cents, photo_required, sort)
select * from (values
  ('flooring', false, 'Flooring', 'Piso', 'case', null, null, 'percent', 1000, null::int, true, 10),
  ('door_locks', false, 'Door lock', 'Cerradura', 'piece', null, null, 'flat', null, 4500, true, 20),
  ('smoke_detectors', false, 'Smoke detector', 'Detector de humo', 'piece', null, null, 'none', null, null, true, 30),
  ('appliances', true, 'Range 20" electric', 'Estufa eléctrica 20"', 'piece', 'range_electric', '20', 'add', null, 2500, true, 40),
  ('appliances', true, 'Range 24" electric', 'Estufa eléctrica 24"', 'piece', 'range_electric', '24', 'add', null, 2500, true, 41),
  ('appliances', true, 'Range 30" electric', 'Estufa eléctrica 30"', 'piece', 'range_electric', '30', 'add', null, 2500, true, 42),
  ('appliances', true, 'Range 20" gas', 'Estufa de gas 20"', 'piece', 'range_gas', '20', 'add', null, 2500, true, 43),
  ('appliances', true, 'Range 24" gas', 'Estufa de gas 24"', 'piece', 'range_gas', '24', 'add', null, 2500, true, 44),
  ('appliances', true, 'Range 30" gas', 'Estufa de gas 30"', 'piece', 'range_gas', '30', 'add', null, 2500, true, 45),
  ('appliances', true, 'Fridge 9.8 CF', 'Refrigerador 9.8 pies', 'piece', 'fridge', '9.8', 'add', null, 2500, true, 50),
  ('appliances', true, 'Fridge 14 CF', 'Refrigerador 14 pies', 'piece', 'fridge', '14', 'add', null, 2500, true, 51),
  ('appliances', true, 'Fridge 16.6 CF', 'Refrigerador 16.6 pies', 'piece', 'fridge', '16.6', 'add', null, 2500, true, 52),
  ('appliances', true, 'Fridge 18 CF', 'Refrigerador 18 pies', 'piece', 'fridge', '18', 'add', null, 2500, true, 53)
) v(category, tracked, name, name_es, unit_word, appliance_kind, size, price_rule, price_bp, price_cents, photo_required, sort)
where not exists (select 1 from public.inventory_items);

/* ------------------------------------------------------------------ files */
insert into storage.buckets (id, name, public) values ('inventory-files', 'inventory-files', false)
on conflict (id) do nothing;

/* ------------------------------------------------------------------ the weekly run and the watch */
-- pg_cron's one way out: the fixed list as 2026-12-28-leasing-outcomes-phone-calendar.sql left it, with Inventory's two.
create or replace function public.cron_call(path text, timeout_ms int default 290000)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  token text;
  base constant text := 'https://nova-realty-portal.vercel.app';
  req bigint;
begin
  if cron_call.path is null or cron_call.path not in (
    '/api/cron/renewal-reminders',
    '/api/cron/fingercheck-pull',
    '/api/cron/payroll-watch',
    '/api/cron/collections',
    '/api/cron/collections-import',
    '/api/cron/collections-dashboard',
    '/api/cron/compliance',
    '/api/cron/rm-properties',
    '/api/cron/security-check',
    '/api/cron/leasing-inbox',
    '/api/cron/leasing-units',
    '/api/cron/leasing-sync',
    '/api/cron/inventory-weekly',
    '/api/cron/inventory-watch'
  ) then
    raise exception 'cron_call: not a scheduled job path';
  end if;

  update public.cron_calls c
     set status_code = r.status_code, error_msg = r.error_msg, settled_at = now()
    from net._http_response r
   where c.settled_at is null and c.request_id = r.id;

  update public.cron_calls set settled_at = now()
   where settled_at is null and called_at < now() - interval '1 hour';

  delete from public.cron_calls where called_at < now() - interval '30 days';

  select decrypted_secret into token from vault.decrypted_secrets where name = 'renewal_cron_secret';
  if token is null then raise exception 'renewal_cron_secret is not in the vault'; end if;
  select net.http_get(
    url := base || cron_call.path || '?source=postgres',
    headers := jsonb_build_object('Authorization', 'Bearer ' || token),
    timeout_milliseconds := timeout_ms
  ) into req;

  insert into public.cron_calls (path, request_id) values (cron_call.path, req);
end;
$$;
revoke execute on function public.cron_call(text, int) from public, anon, authenticated;

create or replace function public.trigger_inventory_weekly()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/inventory-weekly', 290000); end; $$;
revoke execute on function public.trigger_inventory_weekly() from public, anon, authenticated;

create or replace function public.trigger_inventory_watch()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/inventory-watch', 290000); end; $$;
revoke execute on function public.trigger_inventory_watch() from public, anon, authenticated;

-- The run: Mondays at 12:41 and 11:41 UTC; the route goes on only at 7:41 AM New York (winter and summer).
select cron.unschedule('inventory-weekly') where exists (select 1 from cron.job where jobname = 'inventory-weekly');
select cron.schedule('inventory-weekly', '41 11,12 * * 1', 'select public.trigger_inventory_weekly()');
-- The watch: every two hours in the day (units each morning, stopped posts, paid bills, Today's email).
select cron.unschedule('inventory-watch') where exists (select 1 from cron.job where jobname = 'inventory-watch');
select cron.schedule('inventory-watch', '17 10-23/2 * * *', 'select public.trigger_inventory_watch()');

commit;
