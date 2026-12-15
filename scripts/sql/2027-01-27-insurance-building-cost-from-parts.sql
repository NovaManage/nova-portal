-- Insurance: cost by building reads parts (owner, Dec 15 2026: buildings become parts). Run AFTER the building data
-- migration (written from the owner's final spreadsheet through the property-structure editor) has made the parts;
-- until then the view would show each property as one building.
--
-- A property's buildings are the parts under it that carry units and have no parts with units below them; a property
-- never split is one building. A part named "Property - building" shows as the building's own words. The same columns
-- as before, with the Rent Manager property's id last (for the shared property filter).

begin;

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
