-- Every insurance property's owning entity and unit count come from Rent Manager (owner, Nov 26 2026).
--
-- The morning Rent Manager read (lib/rm-properties.ts) keeps, for each Rent Manager property, its
-- Billing Name 1, its primary owner's name and how many units it has. The owning entity is Billing
-- Name 1, unless that is empty or one of Nova's own management companies (Nova Realty Management
-- LLC, Nova Management LLC, which most locations carry there), and then the primary owner (owner,
-- Nov 26 2026; lib/property-links entityNameFor).
--
-- Reviewed once, then automatic: a property's differences are listed on Insurance › Setup until
-- someone applies them (properties.rm_synced_at). After that the morning read keeps its entity and
-- unit count in step by itself. Parts built on a Rent Manager property keep their own entity and
-- unit count. A changed entity applies to new policy lines and accruals; what is already posted
-- keeps the entity it was posted under.
--
-- rm_properties is written only by the server's own client, as before; properties keeps its rules.

alter table public.rm_properties
  add column if not exists billing_name text,
  add column if not exists owner_name text,
  add column if not exists unit_count integer;

alter table public.properties
  add column if not exists rm_synced_at timestamptz;

comment on column public.rm_properties.billing_name is 'Rent Manager Billing Name 1, as read each morning.';
comment on column public.rm_properties.owner_name is 'The Rent Manager primary owner''s name, as read each morning.';
comment on column public.rm_properties.unit_count is 'How many units Rent Manager has on the property, as read each morning.';
comment on column public.properties.rm_synced_at is
  'When the owning entity and unit count were first taken from Rent Manager; from then on the morning read keeps them in step. Null: still to review on Insurance › Setup.';
