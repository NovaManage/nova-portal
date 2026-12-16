-- Leasing: a second kind of move-in offer, no prorated rent (owner, Dec 16 2026, passing on the leasing manager's note
-- to the agents: prospects may move in as early as Dec 28 with no prorated rent charged, provided the unit is move-in
-- ready and they pay the security deposit in full with January's rent; December only, then prorated rent as usual).
--
--   leasing_offers.kind          'first_month' (a lower first month, the Dec 8 offer) or 'no_proration' (move in from
--                                a day with no rent charged for the rest of that month).
--   leasing_offers.move_in_from  for 'no_proration': the first move-in day it covers. The offer's own dates
--                                (starts_on, ends_on) are when it is on.
--   first_month_cents            only for 'first_month' now.
-- The table's grants and row rules already cover the new columns.

alter table public.leasing_offers
  add column if not exists kind text not null default 'first_month',
  add column if not exists move_in_from date;
alter table public.leasing_offers drop constraint if exists leasing_offers_kind_check;
alter table public.leasing_offers add constraint leasing_offers_kind_check check (kind in ('first_month', 'no_proration'));
alter table public.leasing_offers alter column first_month_cents drop not null;
alter table public.leasing_offers alter column first_month_cents drop default;
alter table public.leasing_offers drop constraint if exists leasing_offers_kind_amount_check;
alter table public.leasing_offers add constraint leasing_offers_kind_amount_check
  check ((kind = 'first_month') = (first_month_cents is not null) and (kind = 'no_proration') = (move_in_from is not null));

comment on column public.leasing_offers.kind is 'first_month: a lower first month (first_month_cents). no_proration: move in from move_in_from with no rent for the rest of that month.';
comment on column public.leasing_offers.move_in_from is 'For no_proration: the first move-in day the offer covers.';
comment on table public.leasing_offers is
  'A move-in offer on a property or one of its units, until its end date: a lower first month, or no prorated rent. Shown on Units and Leads; the first-month kind is used by the Payments received step.';
