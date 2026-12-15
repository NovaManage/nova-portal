-- Insurance (B1 of the consistency sweep): buildings become parts (owner, Dec 15 2026; docs/property-foundation-plan.md,
-- phase 4). One way to split a property: a part (`properties.parent_property_id`), never a building row.
--
-- Run the dry run first (scripts/sql/plan-2027-01-26-insurance-buildings-to-parts.sql, read only) and have the
-- owner check its list. This file repeats that query's `plan` word for word.
--
--   1. Each building that is a real sub-building becomes a part under its property, named "Property - building"
--      (property names are unique), with the building's units (and those folded into it), its city, and the
--      property's owner, state and zip. The part keeps the building's id, so anything that still names the
--      building (leasing_units.building_id) points at the part by the same id.
--   2. No part (the rule is lib/building-parts.ts): a building whose name only repeats its property's name or
--      street (or, on a part "Parent - X", X); a property's only active building, which is the property; a
--      one-unit catch-all with no street number of its own, dropped when nothing points at it and otherwise left
--      for the owner. Hidden and folded buildings make no part of their own.
--   3. Each Leasing place (a street address) that sits in a new part points at it. Leasing's place sync must keep
--      that placement (Leasing session; see the PR).
--   4. Insurance's cost by building reads parts: each property's "buildings" are the parts under it that carry
--      units and have no parts with units of their own; a property never split is one building.
--
-- `buildings` itself stays until every reader has moved (Leasing's unit placement, Payroll's count, the test-data
-- seed). Dropping it is a separate, later migration.

begin;

-- 0. The plan (the dry run's query, word for word).
create temp table building_plan on commit drop as
with recursive
b as (
  select b.id, b.name, b.city, b.unit_count, b.active, b.part_of_id, b.property_id,
         p.name as property_name, p.street as property_street, p.parent_property_id is not null as on_part,
         -- The property's active buildings (not folded into another): one is the property itself.
         (select count(*) from buildings s where s.property_id = b.property_id and s.active and s.part_of_id is null) as standing,
         -- What points at the building: Leasing units placed in it, buildings folded into it.
         (select count(*) from leasing_units u where u.building_id = b.id)
           + (select count(*) from buildings f where f.part_of_id = b.id) as refs
    from buildings b join properties p on p.id = b.property_id
),
-- Words compared without case, punctuation or the usual street abbreviations.
k as (
  select b.*,
    (select trim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
       regexp_replace(lower(x), '[^a-z0-9]+', ' ', 'g'),
       '\mst\M', 'street', 'g'), '\mave\M', 'avenue', 'g'), '\mrd\M', 'road', 'g'), '\mblvd\M', 'boulevard', 'g'),
       '\mdr\M', 'drive', 'g'), '\s+', ' ', 'g')) from (values (b.name)) v(x)) as bn,
    (select trim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
       regexp_replace(lower(x), '[^a-z0-9]+', ' ', 'g'),
       '\mst\M', 'street', 'g'), '\mave\M', 'avenue', 'g'), '\mrd\M', 'road', 'g'), '\mblvd\M', 'boulevard', 'g'),
       '\mdr\M', 'drive', 'g'), '\s+', ' ', 'g')) from (values (b.property_name)) v(x)) as pn,
    (select trim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
       regexp_replace(lower(x), '[^a-z0-9]+', ' ', 'g'),
       '\mst\M', 'street', 'g'), '\mave\M', 'avenue', 'g'), '\mrd\M', 'road', 'g'), '\mblvd\M', 'boulevard', 'g'),
       '\mdr\M', 'drive', 'g'), '\s+', ' ', 'g')) from (values (regexp_replace(b.property_name, '^.* - ', ''))) v(x)) as ptail,
    (select trim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
       regexp_replace(lower(x), '[^a-z0-9]+', ' ', 'g'),
       '\mst\M', 'street', 'g'), '\mave\M', 'avenue', 'g'), '\mrd\M', 'road', 'g'), '\mblvd\M', 'boulevard', 'g'),
       '\mdr\M', 'drive', 'g'), '\s+', ' ', 'g')) from (values (b.property_street)) v(x)) as sn
  from b
),
folded as (
  select part_of_id as id, sum(coalesce(unit_count, 0)) as units from buildings where active and part_of_id is not null group by part_of_id
),
plan as (
  select k.id as building_id, k.name as building, k.property_id, k.property_name as property, k.city, k.active,
         k.property_name || ' - ' || k.name as part_name,
         coalesce(k.unit_count, 0) + coalesce(f.units, 0) as part_units,
         k.bn,
         case
           when not k.active then 'left as is: hidden'
           when k.part_of_id is not null then 'folded into ' || coalesce((select name from buildings where id = k.part_of_id), 'another building')
           -- A part's own words after "Parent - " count only on a part: "117 Pine Street - 120 Hillside Avenue" is one name.
           when k.bn = k.pn or (k.on_part and k.bn = k.ptail) or (k.sn is not null and k.sn <> '' and k.bn = k.sn) then 'dropped as a duplicate'
           when k.standing = 1 then 'dropped: the property''s only building, so the property is the building'
           -- A bucket, not a building: one unit or none, and no street number of its own (or a number range).
           when coalesce(k.unit_count, 0) + coalesce(f.units, 0) <= 1 and (k.name !~ '^\s*\d' or k.name ~ '^\s*\d+\s*-\s*\d+')
             then case when k.refs = 0 then 'dropped: a catch-all with nothing pointing at it'
                       else 'left for the owner: catch-all, ' || (coalesce(k.unit_count, 0) + coalesce(f.units, 0)) || ' unit(s), '
                            || k.refs || ' Leasing unit(s) or folded building(s) point at it' end
           when exists (select 1 from properties x where x.name = k.property_name || ' - ' || k.name and x.parent_property_id = k.property_id) then 'already a part'
           when exists (select 1 from properties x where x.name = k.property_name || ' - ' || k.name) then 'name taken'
           else 'becomes part'
         end as action
    from k left join folded f on f.id = k.id
)
select * from plan;

-- Leasing places that sit in each new part: same Rent Manager property (the part's property, or the one it
-- rolls up to), and the street is the building's, or its number falls in the building's range ("15-17 Evergreen").
create temp table place_plan on commit drop as
with recursive plan as (select * from building_plan),
root as (select r.id, r.root_id from v_property_root r),
places as (
  select lp.id, lp.street, lp.property_id, lp.is_property,
    (select trim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
       regexp_replace(lower(x), '[^a-z0-9]+', ' ', 'g'),
       '\mst\M', 'street', 'g'), '\mave\M', 'avenue', 'g'), '\mrd\M', 'road', 'g'), '\mblvd\M', 'boulevard', 'g'),
       '\mdr\M', 'drive', 'g'), '\s+', ' ', 'g')) from (values (lp.street)) v(x)) as ln
  from leasing_places lp
),
place as (
  select lp.id as place_id, lp.street, pl.building_id, pl.part_name
    from places lp
    join plan pl on pl.action = 'becomes part'
    join root r on r.id = pl.property_id
   where not lp.is_property
     and lp.property_id in (pl.property_id, r.root_id)
     and (lp.ln = pl.bn
       or (pl.bn ~ '^\d+ \d+ ' and lp.ln ~ '^\d+ '
           and substring(lp.ln from '^(\d+)')::bigint between substring(pl.bn from '^(\d+)')::bigint and substring(pl.bn from '^\d+ (\d+)')::bigint
           and regexp_replace(lp.ln, '^\d+ ', '') = regexp_replace(pl.bn, '^\d+ \d+ ', '')))
),
-- A place that would match two parts is left where it is.
place_one as (select place_id from place group by place_id having count(*) = 1)
select p.place_id, p.building_id from place p join place_one o using (place_id);

-- 1. The parts.
insert into properties (id, name, parent_property_id, entity_id, city, state, zip, unit_count, active, in_rent_manager)
select pl.building_id, pl.part_name, pl.property_id, pr.entity_id, coalesce(pl.city, pr.city), pr.state, pr.zip,
       nullif(pl.part_units, 0), pr.active, false
  from building_plan pl join properties pr on pr.id = pl.property_id
 where pl.action = 'becomes part';

-- 3. Leasing's street addresses sit in their part.
update leasing_places lp set property_id = pp.building_id, updated_at = now()
  from place_plan pp where lp.id = pp.place_id and lp.property_id is distinct from pp.building_id;

-- 4. Cost by building, from parts. The same columns as before (and the Rent Manager property's id after them,
-- for the shared property filter). A "building" is a property or part with units and no part with units under
-- it; a part named "Property - building" shows as the building's own words.
create or replace view public.v_building_cost with (security_invoker = on) as
with recursive tree as (
  select properties.id as root_id, properties.id from properties
  union all
  select t_1.root_id, p.id from properties p join tree t_1 on p.parent_property_id = t_1.id
), leaves as (
  select p.id, p.name, p.city, p.unit_count, p.parent_property_id
    from properties p
   where coalesce(p.unit_count, 0) > 0
     and not exists (select 1 from properties c where c.parent_property_id = p.id and coalesce(c.unit_count, 0) > 0)
), scope as (
  select t_1.root_id as property_id, l.id as building_id, l.name, l.city, l.unit_count, l.parent_property_id
    from tree t_1 join leaves l on l.id = t_1.id
), alloc as (
  select extract(year from pol.effective_date)::integer as policy_year,
         pa.property_id,
         (private.hidden_policy_allocations(pa.id)).premium as premium,
         pt.code as policy_type,
         pt.category::text as category
    from policy_allocations pa
    join policies pol on pol.id = pa.policy_id
    join policy_types pt on pt.id = pol.policy_type_id
   where pol.is_draft = false and (private.hidden_policy_allocations(pa.id)).premium is not null
), totals as (
  select scope.property_id, sum(scope.unit_count) as total_units from scope group by scope.property_id
)
select a.policy_year,
       wp.name as written_on,
       root.name as property,
       case when par.name is not null and s.name like par.name || ' - %' then substr(s.name, length(par.name) + 4) else s.name end as building,
       s.city,
       s.unit_count::bigint as unit_count,
       t.total_units::numeric as total_units,
       round(100.0 * s.unit_count::numeric / nullif(t.total_units, 0::numeric), 1) as pct_of_property,
       a.category,
       a.policy_type,
       round(a.premium * s.unit_count::numeric / nullif(t.total_units, 0::numeric), 2) as premium_share,
       root.id as property_id
  from alloc a
  join scope s on s.property_id = a.property_id
  join totals t on t.property_id = a.property_id
  join properties wp on wp.id = a.property_id
  join v_property_root r on r.id = wp.id
  join properties root on root.id = r.root_id
  left join properties par on par.id = s.parent_property_id;

commit;
