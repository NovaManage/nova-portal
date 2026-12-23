-- Inventory: the check that paid a posted bill (owner, Dec 23 2026: "You can find the check number based on the
-- check that pays the bill you push to Rent Manager").
--
-- The daily read already marks a posted bill paid when Rent Manager shows it fully allocated. It now also keeps
-- the number of the check (or checks) that paid it, found through each check line's BillDetailID. When an
-- appliance billed to one unit went to another, the check that pays the new unit's bill is the refund (it is
-- swiped to the receiving owner's account), so that refund's reference is filled in with it.
begin;

alter table public.inventory_rm_postings add column if not exists paid_ref text;
comment on column public.inventory_rm_postings.paid_ref is
  'The Rent Manager reference (check number) of the check or checks that paid this bill, read with paid_at.';

commit;
