-- Inventory: Setup picks each location's Rent Manager accounts by name, from lists read from that location
-- (owner, Dec 2026: "simplify the Rent Manager setup"). The names picked are kept next to the numbers, so
-- the setup reads as words without asking Rent Manager each time the page opens. The numbers stay the
-- truth: they are what is posted, and each was checked against its own location when it was saved.
begin;

alter table public.inventory_rm_map add column if not exists labels jsonb not null default '{}'::jsonb;  -- { vendor: 'Name', 'gl:flooring': '5100 · Name', … }
alter table public.inventory_rm_customers add column if not exists customer_name text;

commit;
