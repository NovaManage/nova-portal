-- Leasing: a move-in special is one line however many properties and units it covers, and it can be changed
-- (owner, Dec 16 2026: "When adding a special it should be one line each special and include all properties and units
-- in that, instead of having separate lines for each property, and have the offer be able to edit to remove or add
-- properties/units"). The rows saved together keep one special_id; the page shows one line per special_id.

alter table public.leasing_offers add column if not exists special_id uuid;

-- The offers already saved: rows saved in one go share their terms, who saved them and the moment (one insert).
update public.leasing_offers o set special_id = g.special_id
from (
  select id, first_value(id) over (partition by kind, first_month_cents, move_in_from, starts_on, ends_on, note, created_by, created_at order by id) as special_id
  from public.leasing_offers
) g
where g.id = o.id and o.special_id is null;

alter table public.leasing_offers alter column special_id set default gen_random_uuid();
alter table public.leasing_offers alter column special_id set not null;
create index if not exists leasing_offers_special on public.leasing_offers (special_id);

comment on column public.leasing_offers.special_id is
  'The special this row belongs to: every row saved together (its properties and units) shares it; Units › Move-in offers shows one line per special and changes or removes it whole.';
