-- Compliance: move-outs take their locations and exclusions from Administration › Properties
-- (owner, Dec 15 2026; consistency sweep, Compliance workstream).
--
-- The move-out read kept its own list of three Rent Manager locations (sbm, carriage, nova), so the
-- stored loc could only be one of those. It now reads every location with a managed Rent Manager
-- property on Administration › Properties, and keeps the location's name in loc. Rows read before keep
-- their old key until they are read again; nothing reads loc to decide anything (location_id does).

alter table public.compliance_move_outs drop constraint if exists compliance_move_outs_loc_check;

comment on column public.compliance_move_outs.loc is
  'The Rent Manager location''s name as the move-out read found it (location_id is the key). Before Jan 2027: sbm, carriage or nova.';
comment on column public.compliance_move_outs.portfolio is
  'The portfolio group (property_groups) its property was in when read; empty when none.';
