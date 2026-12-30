-- Leasing: moving a lead's prospect to another Rent Manager location, taking a reservation off, and the link to the
-- prospect in Rent Manager (owner, Dec 30 2026).
--   leasing_rm_writes.action   also 'transfer' (the new prospect made in the unit's location), 'lost' (the old one marked
--                              lost, Rented Elsewhere), 'history' (its notes and files copied) and 'release' (a
--                              reservation taken off).
--   leasing_settings.rm_prospect_url  the address of a prospect in Rent Manager, with {prospectId} (and {displayId},
--                              {locationId}), for the lead page's "In Rent Manager" card. Leasing's own setting: no
--                              section takes its setup from another's (Collections keeps its own for tenants).
-- Applied once; never edited afterwards.
begin;

alter table public.leasing_rm_writes drop constraint if exists leasing_rm_writes_action_check;
alter table public.leasing_rm_writes add constraint leasing_rm_writes_action_check
  check (action in ('reserve', 'move_in', 'create_prospect', 'transfer', 'lost', 'history', 'release'));
comment on table public.leasing_rm_writes is 'Each reservation, move-in date, release and move to another location the portal wrote to Rent Manager, with what was sent and Rent Manager''s answer. Written by the server only.';

alter table public.leasing_settings add column if not exists rm_prospect_url text
  check (rm_prospect_url is null or (length(rm_prospect_url) <= 300 and rm_prospect_url ~ '^https://'));
comment on column public.leasing_settings.rm_prospect_url is 'The address of a prospect in Rent Manager: {prospectId}, {displayId} and {locationId} are filled in. Set on Leasing setup.';

commit;
