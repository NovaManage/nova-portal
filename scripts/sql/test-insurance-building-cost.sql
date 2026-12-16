/*
 * Insurance's cost by building (v_building_cost, 2027-02-01-insurance-building-cost-by-units.sql), on the test
 * project or CI's own database (it uses the seed's location 900 and the test admin). Changes nothing: it ends by
 * raising, which rolls back. Passing reads "ALL OK (rolled back)"; anything else names the rule that broke.
 *
 * The fixture: a property with no parts gets a level holding two buildings and a building beside the level, with
 * one home placed in each building; parking in one and a storage-only building; then a home on the property itself; then Insurance leaving out a building,
 * then the whole property. A second property with no parts is one building.
 */
create or replace function pg_temp.as_admin() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from profiles where email = 'admin@test.novaportal.invalid'),
    'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create or replace function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- The rows the view gives for one property's allocations of one type and year, as the admin sees them.
create or replace function pg_temp.shares(p_top text, p_type text, p_year int)
returns table (building text, unit_count bigint, total_units numeric, premium_share numeric, property_id uuid)
language plpgsql as $$
begin
  perform pg_temp.as_admin();
  return query select v.building, v.unit_count, v.total_units, v.premium_share, v.property_id from v_building_cost v
                where v.written_on = p_top and v.policy_type = p_type and v.policy_year = p_year order by v.building;
  perform pg_temp.as_postgres();
end $$;

do $$
declare
  p properties; p2 properties; q policies; ty text; yr int; ent uuid;
  lvl uuid; ba uuid; bb uuid; bc uuid; bd uuid; alloc uuid;
  got text; n int; total numeric; r record;
begin
  -- Two location 900 properties with no parts and no premium on them yet.
  select * into p from properties x where x.rm_location_id = 900 and x.parent_property_id is null
     and not exists (select 1 from properties c where c.parent_property_id = x.id)
     and not exists (select 1 from policy_allocations a where a.property_id = x.id)
   order by x.name limit 1;
  select * into p2 from properties x where x.rm_location_id = 900 and x.parent_property_id is null and x.id <> p.id
     and not exists (select 1 from properties c where c.parent_property_id = x.id)
     and not exists (select 1 from policy_allocations a where a.property_id = x.id)
   order by x.name limit 1;
  if p2.id is null then raise exception 'The test needs the seed: two location 900 properties with no parts and no premium.'; end if;
  select * into q from policies where not is_draft order by id limit 1;
  select pt.code into ty from policy_types pt where pt.id = q.policy_type_id;
  yr := extract(year from q.effective_date)::int;
  select entity_id into ent from policy_allocations where policy_id = q.id limit 1;
  if ent is null then select id into ent from entities limit 1; end if;

  -- The structure: P > Zz Level > {Zz Building A, Zz Building B}, and P > Zz Building C.
  insert into properties (name, parent_property_id) values ('Zz Level', p.id) returning id into lvl;
  insert into properties (name, parent_property_id) values ('Zz Building A', lvl) returning id into ba;
  insert into properties (name, parent_property_id) values ('Zz Building B', lvl) returning id into bb;
  insert into properties (name, parent_property_id) values ('Zz Building C', p.id) returning id into bc;
  -- Only the fixture's units count: the property's own units are gone for this test.
  update leasing_units set gone_at = now() where leasing_units.property_id = p.id and gone_at is null;
  insert into leasing_units (rm_location_id, rm_unit_id, rm_property_id, property_id, placed_by, name, status) values
    (900, 990001, p.rm_property_id, ba, 'address', 'A1', 'occupied'),
    (900, 990002, p.rm_property_id, bb, 'address', 'B1', 'occupied'),
    (900, 990003, p.rm_property_id, bc, 'address', 'C1', 'occupied');
  insert into policy_allocations (policy_id, entity_id, property_id, premium) values (q.id, ent, p.id, 100.00) returning id into alloc;

  -- 1. Three buildings, one unit each, $100.00: the cent left over goes to the first by name; the level is no building.
  select count(*), sum(s.premium_share) into n, total from pg_temp.shares(p.name, ty, yr) s;
  if n <> 3 then raise exception '1. Three buildings, not the level: got % rows', n; end if;
  if total <> 100.00 then raise exception '1. The shares tie to the premium: got %', total; end if;
  select s.premium_share::text into got from pg_temp.shares(p.name, ty, yr) s where s.building = 'Zz Building A';
  if got <> '33.34' then raise exception '1. The leftover cent goes to the first by name: A got %', got; end if;
  select s.premium_share::text into got from pg_temp.shares(p.name, ty, yr) s where s.building = 'Zz Building C';
  if got <> '33.33' then raise exception '1. C gets the floor: got %', got; end if;
  if exists (select 1 from pg_temp.shares(p.name, ty, yr) s where s.property_id = lvl) then raise exception '1. A level is never a building'; end if;
  if not exists (select 1 from pg_temp.shares(p.name, ty, yr) s where s.property_id = ba) then
    raise exception '1. A row names its building, so the filter finds it under every level'; end if;

  -- 1b. Parking and storage never weigh the split (owner, Dec 16 2026): two parking spaces in B change nothing.
  insert into leasing_units (rm_location_id, rm_unit_id, rm_property_id, property_id, placed_by, name, status, kind) values
    (900, 990005, p.rm_property_id, bb, 'address', 'P1', 'occupied', 'parking'),
    (900, 990006, p.rm_property_id, bb, 'address', 'P2', 'occupied', 'parking');
  select string_agg(s.premium_share::text || '/' || s.unit_count, ',' order by s.building) into got from pg_temp.shares(p.name, ty, yr) s;
  if got <> '33.34/1,33.33/1,33.33/1' then raise exception '1b. Parking doesn''t weigh the split or count as units: got %', got; end if;

  -- 1c. A building with only storage keeps its row, at $0.00, and the others still tie to the penny.
  insert into properties (name, parent_property_id) values ('Zz Building D', p.id) returning id into bd;
  insert into leasing_units (rm_location_id, rm_unit_id, rm_property_id, property_id, placed_by, name, status, kind)
  values (900, 990007, p.rm_property_id, bd, 'address', 'S1', 'occupied', 'storage');
  select count(*), sum(s.premium_share) into n, total from pg_temp.shares(p.name, ty, yr) s;
  if n <> 4 or total <> 100.00 then raise exception '1c. Four buildings, tied to $100.00: got % rows, %', n, total; end if;
  select s.premium_share::text into got from pg_temp.shares(p.name, ty, yr) s where s.property_id = bd;
  if got is distinct from '0.00' then raise exception '1c. A storage-only building shows $0.00: got %', got; end if;

  -- 2. A unit placed on the property itself: a "Rest of the property" row, and every share is of four units.
  insert into leasing_units (rm_location_id, rm_unit_id, rm_property_id, property_id, placed_by, name, status)
  values (900, 990004, p.rm_property_id, p.id, 'property', 'R1', 'occupied');
  update policy_allocations set premium = 100.01 where id = alloc;
  select count(*), sum(s.premium_share) into n, total from pg_temp.shares(p.name, ty, yr) s;
  if n <> 5 or total <> 100.01 then raise exception '2. Four buildings and the rest, tied to $100.01: got % rows, %', n, total; end if;
  select s.premium_share::text into got from pg_temp.shares(p.name, ty, yr) s where s.building = 'Rest of the property';
  if got <> '25.00' then raise exception '2. The rest takes its units'' share, after the buildings on a tie: got %', got; end if;
  select s.premium_share::text into got from pg_temp.shares(p.name, ty, yr) s where s.building = 'Zz Building A';
  if got <> '25.01' then raise exception '2. The odd cent goes to the first building by name: got %', got; end if;
  if exists (select 1 from pg_temp.shares(p.name, ty, yr) s where s.total_units <> 4) then raise exception '2. Shares are of the four homes, not the parking or storage'; end if;
  select s.premium_share::text into got from pg_temp.shares(p.name, ty, yr) s where s.property_id = bd;
  if got is distinct from '0.00' then raise exception '2. The storage-only building stays at $0.00, after the others on the odd cent: got %', got; end if;

  -- 3. Insurance leaves out building C: it drops, and so do its units.
  insert into module_exclusions (module, property_id) values ('insurance', bc);
  select count(*), sum(s.premium_share) into n, total from pg_temp.shares(p.name, ty, yr) s;
  if n <> 4 or total <> 100.01 then raise exception '3. A building left out drops, the rest still tie: got % rows, %', n, total; end if;
  if exists (select 1 from pg_temp.shares(p.name, ty, yr) s where s.property_id = bc) then raise exception '3. The left-out building shows'; end if;
  select string_agg(s.premium_share::text, ',' order by s.building) into got from pg_temp.shares(p.name, ty, yr) s;
  if got <> '33.33,33.34,33.34,0.00' then raise exception '3. 10001 cents over three homes: two leftover cents to the buildings, D at $0.00: got %', got; end if;

  -- 4. Insurance leaves out the whole property: nothing of it shows.
  insert into module_exclusions (module, property_id) values ('insurance', p.id);
  if exists (select 1 from pg_temp.shares(p.name, ty, yr)) then raise exception '4. A property left out shows'; end if;

  -- 5. A property with no parts is one building with the whole premium.
  insert into policy_allocations (policy_id, entity_id, property_id, premium) values (q.id, ent, p2.id, 50.00);
  select count(*), max(s.premium_share), max(s.property_id::text) into n, total, got from pg_temp.shares(p2.name, ty, yr) s;
  if n <> 1 or total <> 50.00 or got <> p2.id::text then raise exception '5. No parts: one row, the whole premium, the property itself: got % rows, %', n, total; end if;

  -- 6. A property whose units are all parking: still one row with the whole premium, at 0 units (nothing to split it by).
  update leasing_units set gone_at = now() where leasing_units.property_id = p2.id and gone_at is null;
  insert into leasing_units (rm_location_id, rm_unit_id, rm_property_id, property_id, placed_by, name, status, kind)
  values (900, 990008, p2.rm_property_id, p2.id, 'property', 'G1', 'occupied', 'parking');
  select count(*), max(s.premium_share), max(s.unit_count) into n, total, got from pg_temp.shares(p2.name, ty, yr) s;
  if n <> 1 or total <> 50.00 or got <> '0' then raise exception '6. All parking: one row, the whole premium, 0 units: got % rows, %, % units', n, total, got; end if;

  raise exception 'ALL OK (rolled back)';
end $$;
