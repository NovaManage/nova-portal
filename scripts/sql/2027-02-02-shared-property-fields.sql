-- Owner, Dec 16 2026: "make sure all other fields that are part of the properties and were affected by the
-- updates we made are filled in and have all the info it needed."
--
-- Data only, no new table or column. Every step fills only what is empty, so a value someone typed on
-- Insurance › Setup › Properties is never replaced, and running it again changes nothing.
--
--   1. Units go to their building. Leasing's Rent Manager read placed units by the old buildings list, which
--      names the condo or block above a building, so units sat on Forest & Hawthorne instead of 30 Forest Street.
--      The read now places by the parts' street addresses (lib/leasing-units-core.ts placeUnit, partForStreet);
--      private.structure_place_again() does the same here, and cases, reviews and move-outs follow.
--   2. Address (street, city, state, zip): a Rent Manager property's from Leasing's places (Rent Manager's own
--      address for it), else the town most of its units are in; a part's street is its first street address,
--      its town the one its units are in, else its Rent Manager property's; a property with parts under it (a
--      level) lists its buildings' streets; one with neither lists the streets its units are on.
--   3. Units (unit_count): homes and commercial units Rent Manager lists in it and everything under it (parking
--      and storage don't count, as in the building split); a Rent Manager property with none read yet takes
--      Rent Manager's own count.
--   4. Owning entity: a part's is the nearest one above it; a property that counts under another takes that one's.

begin;

select private.structure_place_again();

-- Each property with every property under it (itself included).
create temp table fill_under on commit drop as
with recursive d as (
  select p.id as anc, p.id from properties p
  union all
  select d.anc, c.id from d join properties c on c.parent_property_id = d.id
)
select * from d;

-- 2. Address of a Rent Manager property from Rent Manager's own (Leasing's places, one per property).
update properties p set
  street = coalesce(p.street, nullif(trim(lp.street), '')),
  city = coalesce(p.city, nullif(trim(lp.city), '')),
  state = coalesce(p.state, nullif(trim(lp.state), '')),
  zip = coalesce(p.zip, nullif(trim(lp.zip), ''))
from leasing_places lp
where p.parent_property_id is null and lp.is_property
  and lp.rm_location_id = p.rm_location_id and lp.rm_property_id = p.rm_property_id
  and (p.street is null or p.city is null or p.state is null or p.zip is null);

-- The town most of a property's units are in, for whatever is still empty (a part, or a property with no place).
update properties p set
  city = coalesce(p.city, t.city), state = coalesce(p.state, t.state), zip = coalesce(p.zip, t.zip)
from (
  select distinct on (fu.anc) fu.anc as id, nullif(trim(u.city), '') as city, nullif(trim(u.state), '') as state, nullif(trim(u.zip), '') as zip
    from fill_under fu join leasing_units u on u.property_id = fu.id
   where u.gone_at is null and nullif(trim(u.city), '') is not null
   group by fu.anc, 2, 3, 4
   order by fu.anc, count(*) desc, 2, 3, 4
) t
where t.id = p.id and (p.city is null or p.state is null or p.zip is null);

-- A part's street: its first street address as typed.
update properties p set street = s.street
from (select distinct on (property_id) property_id, street from property_streets order by property_id, street) s
where s.property_id = p.id and p.street is null and p.parent_property_id is not null;

-- A property with parts under it (a level, or a Rent Manager property Rent Manager gave no street): its buildings' streets, in order.
update properties p set street = s.streets
from (
  select fu.anc as id, string_agg(c.street, ', ' order by c.street) as streets
    from fill_under fu join properties c on c.id = fu.id
   where fu.id <> fu.anc and c.street is not null
     and not exists (select 1 from properties g where g.parent_property_id = c.id)
   group by fu.anc
) s
where s.id = p.id and p.street is null;

-- A Rent Manager property still without one: the streets its units are on, without the unit ("4 Main Street Unit 1N" is 4 Main Street).
update properties p set street = s.streets
from (
  select x.id, string_agg(x.street, ', ' order by x.street) as streets
    from (select distinct fu.anc as id,
                 trim(regexp_replace(u.street, '[\s,]+(unit|apt|apartment|suite|ste|#)(\M|\s|#|\d).*$', '', 'i')) as street
            from fill_under fu join leasing_units u on u.property_id = fu.id
           where u.gone_at is null and nullif(trim(u.street), '') is not null) x
   where x.street <> ''
   group by x.id
) s
where s.id = p.id and p.street is null and p.parent_property_id is null;

-- A part's town, still empty: its Rent Manager property's.
update properties p set
  city = coalesce(p.city, t.city), state = coalesce(p.state, t.state), zip = coalesce(p.zip, t.zip)
from properties t
where t.id = private.top_property(p.id) and p.parent_property_id is not null
  and (p.city is null or p.state is null or p.zip is null);

-- 3. Units: homes and commercial units under it; else, for a Rent Manager property, Rent Manager's count.
update properties p set unit_count = n.units
from (
  select fu.anc as id, count(*)::int as units
    from fill_under fu join leasing_units u on u.property_id = fu.id
   where u.gone_at is null and coalesce(u.kind, 'residential') in ('residential', 'commercial')
   group by fu.anc
) n
where n.id = p.id and p.unit_count is null and n.units > 0;

update properties p set unit_count = r.unit_count
from rm_properties r
where p.parent_property_id is null and p.unit_count is null and r.unit_count is not null
  and r.location_id = p.rm_location_id and r.property_id = p.rm_property_id;

-- 4. Owning entity: the nearest one above a part (repeated, so a building under a level under the property gets it).
do $$
declare n int;
begin
  loop
    update properties p set entity_id = up.entity_id
      from properties up
     where up.id = p.parent_property_id and p.entity_id is null and up.entity_id is not null;
    get diagnostics n = row_count;
    exit when n = 0;
  end loop;
end $$;

update properties p set entity_id = t.entity_id
from properties t
where t.id = p.counts_under_id and p.entity_id is null and t.entity_id is not null;

commit;
