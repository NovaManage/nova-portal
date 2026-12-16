/*
 * Placing again after a change: the Compliance move-outs step keys on the table's own key.
 *
 * private.structure_place_again() (2027-01-30-shared-property-status.sql) joined compliance_move_outs on an
 * "id" column it does not have: a move-out is keyed by (location_id, lease_id), one row per lease in its
 * Rent Manager location. The function compiled, because PL/pgSQL checks a statement only when it first runs,
 * and nothing ran it until the owner's structure (2027-01-31-shared-property-structure-owner.sql) was tried on
 * the live database, where it stopped there. This replaces the function with the same steps, the move-outs
 * joined on (location_id, lease_id). Run it after 2027-01-30-shared-property-status.sql and before
 * 2027-01-31-shared-property-structure-owner.sql.
 */
begin;

create or replace function private.structure_place_again() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int; out jsonb := '{}'::jsonb;
begin
  update leasing_units u set property_id = x.pid
    from (select id, private.part_for_street(property_id, street) as pid from leasing_units where property_id is not null) x
   where u.id = x.id and u.property_id is distinct from x.pid;
  get diagnostics n = row_count; out := out || jsonb_build_object('leasing_units', n);
  if to_regprocedure('private.collections_place(integer, text, text, integer, text)') is null then
    raise exception 'private.collections_place is not here yet: apply 2027-01-26-collections-unit-parts.sql first.';
  end if;
  update collections_cases c set property_id = x.pid
    from (select id, private.collections_place(location_id, property_short, property_name, rm_unit_id, unit) as pid from collections_cases) x
   where c.id = x.id and c.property_id is distinct from x.pid;
  get diagnostics n = row_count; out := out || jsonb_build_object('collections_cases', n);
  update collections_reviews r set property_id = x.pid
    from (select id, private.collections_place(location_id, property_short, property_name, rm_unit_id, unit) as pid from collections_reviews) x
   where r.id = x.id and r.property_id is distinct from x.pid;
  get diagnostics n = row_count; out := out || jsonb_build_object('collections_reviews', n);
  -- A move-out is one lease in one location: (location_id, lease_id) is its key; there is no id column.
  update compliance_move_outs m set property_id = x.pid
    from (select location_id, lease_id,
                 coalesce(private.part_for_rm_unit(location_id, rm_property_id, rm_unit_id, unit), property_id) as pid
            from compliance_move_outs where rm_property_id is not null) x
   where m.location_id = x.location_id and m.lease_id = x.lease_id and m.property_id is distinct from x.pid;
  get diagnostics n = row_count; out := out || jsonb_build_object('compliance_move_outs', n);
  return out;
end $$;
revoke all on function private.structure_place_again() from public, anon, authenticated;

commit;
