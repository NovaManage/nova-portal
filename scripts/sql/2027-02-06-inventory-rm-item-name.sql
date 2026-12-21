-- Inventory: each catalog item's Rent Manager item is picked from the billing location's own inventory items
-- (owner, Dec 21 2026: "linked through RM and not just a simple name that you can freely type"). Its name
-- there is kept next to its number, as the other Rent Manager picks keep theirs, so Setup reads it as words.
-- The table's grants and row level security already cover a new column.
alter table public.inventory_items add column if not exists rm_item_name text;
comment on column public.inventory_items.rm_item_name is 'The Rent Manager inventory item''s name in the billing location, read from Rent Manager when it was picked.';
