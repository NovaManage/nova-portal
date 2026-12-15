-- Dry run for 2027-01-26-insurance-buildings-to-parts.sql (read only; changes nothing). Run it on live first
-- and send the list to the owner to check before the migration runs there.
--
-- One row per building and what happens to it (owner, Dec 15 2026: buildings become parts):
--   dropped as a duplicate    its name only repeats its property's name or street, or, on a part named
--                             "Parent - X", X. It is not a part; the property is the building.
--   dropped: the only building  the property's one active building is the property, whatever it is called.
--   catch-all                 one unit or none and no street number of its own (or a number range): dropped
--                             when nothing points at it, else left for the owner with what points at it.
-- The rule is lib/building-parts.ts (tested in npm run test:property-foundation); keep the two the same.
--   becomes part X under Y    a real sub-building: a new part, named "Y - building", with the building's
--                             units (and those of any building folded into it), city and active flag.
--   already a part            a part under the same property already has that name.
--   name taken                another property already has that name; left for the owner.
--   folded into Z             it was counted as part of building Z; its units go to Z's part.
--   left as is: hidden        the building was hidden; nothing moves.
-- And the Leasing places that will point at each new part (street matches the building, or sits in its
-- number range, at the same Rent Manager property).
--
-- The migration repeats this query word for word (the `plan` CTE); change both together.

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
),
-- Leasing places that sit in each new part: same Rent Manager property (the part's property, or the one it
-- rolls up to), and the street is the building's, or its number falls in the building's range ("15-17 Evergreen").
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
select pl.property, pl.building,
       case pl.action when 'becomes part' then 'becomes part "' || pl.part_name || '" under ' || pl.property || ' (' || pl.part_units || ' units)'
                      else pl.action end as what_happens,
       (select string_agg(p.street, ', ' order by p.street) from place p join place_one o on o.place_id = p.place_id
         where p.building_id = pl.building_id) as leasing_places_moved_in
  from plan pl
 order by pl.property, pl.action, pl.building;
