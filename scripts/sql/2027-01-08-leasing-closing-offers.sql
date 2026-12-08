-- Leasing: from approval to the keys, and the first-month offer (owner, Dec 8 2026: "Add three more steps to
-- a lead after Application Approved: Sent a lease ... Lease signed ... Payments were received"; "a feature that
-- we can turn on that we offer sometimes that the first month that the prospect moves in we only charge $99",
-- per property or unit, with an end date).
--
--   leasing_leads.stage     three new stages between approved and moved: lease_sent, lease_signed, paid.
--   leasing_lead_rm.closing what Rent Manager showed at the last read: the lease's signing packet (sent, signed)
--                           and the deposit and first month's rent (charged, paid, expected), in cents.
--                           Written by the outcomes read with the service client, like the rest of the row.
--   leasing_offers          a first-month offer on a property or one of its units, until its end date.
--                           Units (leasing.units.units) owns it: View on Units, Leads or Reports reads it,
--                           Edit on Units writes it, within a person's properties.

alter table public.leasing_leads drop constraint if exists leasing_leads_stage_check;
alter table public.leasing_leads add constraint leasing_leads_stage_check
  check (stage in ('new', 'contacted', 'booked', 'showed', 'applied', 'approved', 'lease_sent', 'lease_signed', 'paid', 'moved', 'lost'));

alter table public.leasing_lead_rm add column if not exists closing jsonb;
comment on column public.leasing_lead_rm.closing is
  'Rent Manager at the last read: {lease: {sent_at, signed_at, packet_id}, pay: {deposit_cents, deposit_paid_cents, rent_cents, rent_expected_cents, rent_paid_cents, deposit_ok, rent_ok}, offer_cents, read_at}.';

create table if not exists public.leasing_offers (
  id                uuid primary key default gen_random_uuid(),
  property_id       uuid not null references public.properties (id) on delete cascade,
  unit_id           uuid references public.leasing_units (id) on delete cascade,
  first_month_cents int not null default 9900 check (first_month_cents >= 0 and first_month_cents <= 1000000),
  starts_on         date,
  ends_on           date not null,
  note              text check (note is null or length(note) <= 300),
  created_at        timestamptz not null default now(),
  created_by        uuid references auth.users (id) on delete set null,
  check (starts_on is null or starts_on <= ends_on)
);
create index if not exists leasing_offers_property on public.leasing_offers (property_id, ends_on);
comment on table public.leasing_offers is
  'A first-month offer ($99 first month) on a property or one of its units, until its end date. Shown on Units and used by the Payments received step.';

alter table public.leasing_offers enable row level security;
drop policy if exists leasing_offers_read on public.leasing_offers;
create policy leasing_offers_read on public.leasing_offers for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'leasing.leads.leads', 'leasing.reports.reports'], 'view')));
drop policy if exists leasing_offers_insert on public.leasing_offers;
create policy leasing_offers_insert on public.leasing_offers for insert to authenticated
  with check ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_offers_update on public.leasing_offers;
create policy leasing_offers_update on public.leasing_offers for update to authenticated
  using ((select private.can('leasing.units.units', 'edit'))) with check ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_offers_delete on public.leasing_offers;
create policy leasing_offers_delete on public.leasing_offers for delete to authenticated
  using ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_offers_scope on public.leasing_offers;
create policy leasing_offers_scope on public.leasing_offers as restrictive for all to authenticated
  using ((select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check ((select private.scope_all()) or property_id in (select private.scoped_property_ids()));
grant select, insert, update, delete on public.leasing_offers to authenticated;
revoke all on public.leasing_offers from anon;
grant select, insert, update, delete on public.leasing_offers to service_role;

drop trigger if exists leasing_offers_log on public.leasing_offers;
create trigger leasing_offers_log after insert or update or delete on public.leasing_offers
  for each row execute function private.log_changes();
