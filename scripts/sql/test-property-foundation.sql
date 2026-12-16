/*
 * The property foundation's resolver and fill trigger (2027-01-23-property-foundation.sql), on the test
 * project only (it reads the seed's location 900). Changes nothing: it ends by raising, which rolls back.
 * Passing reads "ALL OK (rolled back)"; anything else names the rule that broke.
 */
do $$
declare r rm_properties; r2 rm_properties; pid uuid; pid2 uuid; cid uuid; got uuid; part uuid;
begin
  select * into r from rm_properties where location_id = 900 and is_property and short_name is not null order by property_id limit 1;
  select * into r2 from rm_properties where location_id = 900 and is_property and short_name is not null
     and exists (select 1 from properties x join properties y on y.parent_property_id = x.id
                  where x.rm_location_id = 900 and x.rm_property_id = rm_properties.property_id)
   order by property_id limit 1;
  if r2.property_id is null then raise exception 'The test needs the seed (scripts/test-data/seed-insurance.mts): a location 900 property with a part.'; end if;
  select id into pid from properties where rm_location_id = 900 and rm_property_id = r.property_id;
  select id into pid2 from properties where rm_location_id = 900 and rm_property_id = r2.property_id;

  insert into collections_alloc_groups (month, location_id, tenant_id, property_short, property_name, payments, summary)
  values ('2026-12-01', 900, 999999, lower(r.short_name) || ' ', 'whatever', '[]', '{}') returning id, property_id into cid, got;
  if got is distinct from pid then raise exception 'A new row finds its property by short code, case and spaces aside: % vs %', got, pid; end if;

  update collections_alloc_groups set property_short = r2.short_name where id = cid returning property_id into got;
  if got is distinct from pid2 then raise exception 'A changed short code finds the property again: % vs %', got, pid2; end if;

  select id into part from properties where parent_property_id = pid2 limit 1;
  update collections_alloc_groups set property_id = part where id = cid returning property_id into got;
  if got is distinct from part then raise exception 'A part the writer sets stands'; end if;
  update collections_alloc_groups set unit = 'X1' where id = cid returning property_id into got;
  if got is distinct from part then raise exception 'A write that leaves the outside key alone keeps the part'; end if;

  update collections_alloc_groups set property_short = 'NOPE', property_name = 'nope' where id = cid returning property_id into got;
  if got is not null then raise exception 'An outside key that names no property leaves none'; end if;

  update collections_alloc_groups set location_id = 901, property_short = r.short_name, property_name = r.name where id = cid returning property_id into got;
  if got is not null then raise exception 'Never a property from another location: %', got; end if;

  update collections_alloc_groups set location_id = 900, property_short = null, property_name = upper(r.name) where id = cid returning property_id into got;
  if got is distinct from pid then raise exception 'With no short code, the name finds it: %', got; end if;

  if private.property_for_rm(900, r.property_id, null, null) is distinct from pid then raise exception 'Rent Manager''s PropertyID finds it'; end if;
  if private.property_for_rm(null, r.property_id, r.short_name, r.name) is not null then raise exception 'No location, no answer'; end if;

  -- Placing again after a structure change runs every step on every table it touches (2027-01-30-shared-
  -- structure-place-again.sql: the move-out step once joined on a column the table lacks, and PL/pgSQL only
  -- finds that when the statement runs). Each step returns how many rows it moved.
  declare placed jsonb := private.structure_place_again(); k text;
  begin
    foreach k in array array['leasing_units', 'collections_cases', 'collections_reviews', 'compliance_move_outs'] loop
      if jsonb_typeof(placed -> k) is distinct from 'number' then raise exception 'Placing again counts %: %', k, placed; end if;
    end loop;
  end;

  raise exception 'ALL OK (rolled back)';
end $$;
