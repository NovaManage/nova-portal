-- Leasing: who a unit is held for (owner, Dec 16 2026: "When a unit is reserved in RM for a prospect add the RM
-- prospect name to the unit in the portal"). Rent Manager's CurrentOccupancyStatus names the prospect on a
-- reservation (ProspectID); the unit read looks up their name in the same location. Both are cleared when the unit
-- is no longer held. The table's grants and row rules already cover new columns.

alter table public.leasing_units
  add column if not exists rm_prospect_id integer,
  add column if not exists held_for text;

comment on column public.leasing_units.rm_prospect_id is 'The Rent Manager prospect the unit is reserved for (same location as the unit), while it is held.';
comment on column public.leasing_units.held_for is 'That prospect''s name in Rent Manager, while the unit is held.';
