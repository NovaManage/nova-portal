/*
 * A Collections case sits in the part its Rent Manager unit is in (2027-01-26-collections-unit-parts.sql),
 * on the test project only (it reads the seed's location 900). Changes nothing: it ends by raising, which
 * rolls back. Passing reads "ALL OK (rolled back)"; anything else names the rule that broke.
 */
do $$
declare r rm_properties; top uuid; part uuid; part2 uuid; cid uuid; rid uuid; got uuid; uid integer := 987654321;
begin
  select * into r from rm_properties where location_id = 900 and is_property and short_name is not null
     and exists (select 1 from properties x join properties y on y.parent_property_id = x.id
                  where x.rm_location_id = 900 and x.rm_property_id = rm_properties.property_id)
   order by property_id limit 1;
  if r.property_id is null then raise exception 'The test needs the seed: a location 900 property with a part.'; end if;
  select id into top from properties where rm_location_id = 900 and rm_property_id = r.property_id;
  select id into part from properties where parent_property_id = top order by name limit 1;
  select id into part2 from properties where parent_property_id = top and id <> part order by name limit 1;

  -- Leasing knows two units: one by its UnitID, in a part; one only by its name, in another part.
  insert into leasing_units (rm_location_id, rm_unit_id, rm_property_id, property_id, name, placed_by, status)
  values (900, uid, r.property_id, part, 'ZZ-UNIT-1', 'unit name', 'occupied'),
         (900, uid + 1, r.property_id, coalesce(part2, part), 'ZZ Unit 2', 'unit name', 'occupied');

  if private.part_for_rm_unit(900, r.property_id, uid, null) is distinct from part then raise exception 'The UnitID finds the part'; end if;
  if private.part_for_rm_unit(900, r.property_id, null, 'zz unit-2') is distinct from coalesce(part2, part) then raise exception 'The unit''s name finds the part, case and punctuation aside'; end if;
  if private.part_for_rm_unit(900, r.property_id, null, 'no such unit') is distinct from top then raise exception 'An unknown unit sits at the Rent Manager property'; end if;
  if private.part_for_rm_unit(901, r.property_id, uid, 'ZZ-UNIT-1') is not null then raise exception 'Never across locations'; end if;

  -- A new case: placed in the part by the trigger, from its short code and unit.
  insert into collections_cases (status, location_id, tenant_id, name, property_short, property_name, unit, rm_unit_id, approved_on)
  values ('open', 900, 999999, 'Test, Placing', r.short_name, r.name, 'ZZ-UNIT-1', uid, '2026-12-01') returning id, property_id into cid, got;
  if got is distinct from part then raise exception 'A new case sits in its unit''s part: % vs %', got, part; end if;

  -- Its unit changes (moved, or Rent Manager corrected): placed again.
  update collections_cases set rm_unit_id = null, unit = 'ZZ Unit 2' where id = cid returning property_id into got;
  if got is distinct from coalesce(part2, part) then raise exception 'A changed unit is placed again: %', got; end if;

  -- A case at the Rent Manager property is moved into its part on its next write, once Leasing knows the unit.
  update collections_cases set property_id = top where id = cid;
  update collections_cases set refreshed_at = now() where id = cid returning property_id into got;
  if got is distinct from coalesce(part2, part) then raise exception 'A case at the property itself is placed on its next write'; end if;

  -- A part the writer sets stands.
  update collections_cases set property_id = part where id = cid returning property_id into got;
  if got is distinct from part then raise exception 'A part the writer sets stands'; end if;

  -- A unit Leasing doesn't know: the Rent Manager property.
  update collections_cases set unit = 'NOWHERE', rm_unit_id = null where id = cid returning property_id into got;
  if got is distinct from top then raise exception 'An unknown unit sits at the property: %', got; end if;

  -- Reviews are placed the same way.
  insert into collections_reviews (cycle_id, location_id, tenant_id, name, property_short, property_name, unit, rm_unit_id)
  select id, 900, 999998, 'Test, Review', r.short_name, r.name, 'whatever', uid from collections_cycles limit 1
  returning id, property_id into rid, got;
  if rid is not null and got is distinct from part then raise exception 'A review sits in its unit''s part: %', got; end if;

  raise exception 'ALL OK (rolled back)';
end $$;
