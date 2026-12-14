-- Compliance › Violations and Section 8, after the first week of use (owner, Dec 14 2026).
--
-- 1. The tenant's phone and email from Rent Manager, filled when a Section 8 letter is checked: the unit's
--    current lease, read in the unit's own location only.
-- 2. What the work order says about each item. When an AppWork order is completed, the portal reads its
--    notes: an item the technician fixed is marked fixed; one the notes say was not done, or that the notes
--    do not settle, is left open with the order's word on it, and the person following the case is asked
--    to set it. order_word is that reading ('fixed', 'not_done', 'unclear'), order_note the technician's
--    words for it, order_id the order. order_checked_at on an item is when a person settled it.
-- 3. When the portal read a completed order's notes, so each order is read once.
--
-- The tables' grants are table-wide (2027-01-10), so the new columns need none; RLS is unchanged.

alter table public.compliance_vio_cases add column if not exists tenant_phone text;
alter table public.compliance_vio_cases add column if not exists tenant_email text;

alter table public.compliance_vio_items add column if not exists order_word text
  check (order_word is null or order_word in ('fixed', 'not_done', 'unclear'));
alter table public.compliance_vio_items add column if not exists order_note text;
alter table public.compliance_vio_items add column if not exists order_id bigint;
alter table public.compliance_vio_items add column if not exists order_checked_at timestamptz;

alter table public.compliance_vio_orders add column if not exists items_read_at timestamptz;
