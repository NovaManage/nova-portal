/*
  Insurance: cost by building reads the parts (owner, Dec 15 2026: "buildings become parts"; the owner's
  structure is 2027-01-31-shared-property-structure-owner.sql) and splits each premium by the units placed in
  them (2027-01-30-shared-property-status.sql, structure_place_again). Replaces the buildings-table view of
  2027-01-26-insurance-report-property-ids.sql; the buildings table stays (Leasing still reads it).

  For each allocation, the property it is written on and everything beneath it:
  - A building is a part with no parts beneath it (a leaf). A level that holds buildings (Carriage Condo, a
    group of streets) is never a building itself, but its buildings count under it: property_id is the
    building, so the shared filter (matchesPick, by path) finds it under every level above it.
  - A building's units are the units Rent Manager still lists (gone_at null) placed in it.
  - Units placed above the buildings (on the property or a level, not matched to a building by street) make
    one more row, "Rest of the property", only when there are some, so the shares still add up to the premium.
  - A property with no parts is one building. A property with no units placed at all is one row with the
    whole premium and its Rent Manager unit count.
  - Left out the way the foundation leaves them out for Insurance (excludedFrom): a module_exclusions row for
    'insurance' on the property or one above it (allocation and building), or on the unit. A property's
    status never leaves it out of Insurance, which keeps whatever it insures.
  - Money is worked in whole cents: each share is the floor of premium x units / total, and the cents left
    over go one each to the largest remainders, ties by name, then id, so the shares tie to the premium to
    the penny (owner rule: splits tie to the penny).

  Insurance readers may not read leasing_units (Leasing's table), so the unit counts come from
  private.insurance_placed_units(), which returns only a count per property, and only to someone who sees
  Insurance › Reports › Premium history.

  Apply on the test project, then live; run check-security.sql after.
*/
begin;

create or replace function private.insurance_placed_units()
returns table (property_id uuid, units bigint)
language sql stable security definer set search_path = public as $$
  with recursive up as (
    -- every property with itself and each property above it
    select p.id, p.id as anc from properties p
    union all
    select up.id, p.parent_property_id from up join properties p on p.id = up.anc where p.parent_property_id is not null
  )
  select u.property_id, count(*)::bigint
    from leasing_units u
   where u.gone_at is null
     and (select private.can('insurance.analytics.history', 'view'))
     and not exists (select 1 from module_exclusions e join up on up.anc = e.property_id
                      where up.id = u.property_id and e.module = 'insurance'
                        and (e.rm_unit_id is null or e.rm_unit_id = u.rm_unit_id))
   group by u.property_id;
$$;
revoke all on function private.insurance_placed_units() from public, anon;
grant execute on function private.insurance_placed_units() to authenticated, service_role;

create or replace view public.v_building_cost with (security_invoker = on) as
with recursive
up as (
  select p.id, p.id as anc from properties p
  union all
  select up.id, p.parent_property_id from up join properties p on p.id = up.anc where p.parent_property_id is not null
),
left_out as (
  -- what Insurance leaves out: a whole property (and so everything beneath it)
  select distinct up.id from up join module_exclusions e on e.property_id = up.anc
   where e.module = 'insurance' and e.rm_unit_id is null
),
alloc as (
  select pa.id as allocation_id,
         extract(year from pol.effective_date)::integer as policy_year,
         pa.property_id,
         round(h.premium * 100)::bigint as cents,
         pt.code as policy_type,
         pt.category::text as category
    from policy_allocations pa
    join policies pol on pol.id = pa.policy_id
    join policy_types pt on pt.id = pol.policy_type_id
    cross join lateral (select (private.hidden_policy_allocations(pa.id)).premium) h(premium)
   where pol.is_draft = false and pa.property_id is not null and h.premium is not null
     and pa.property_id not in (select id from left_out)
),
below as (
  -- each property an allocation is written on, with itself and everything beneath it
  select t.id as top, t.id from (select distinct property_id as id from alloc) t
  union all
  select b.top, p.id from below b join properties p on p.parent_property_id = b.id
),
placed as (select property_id, units from private.insurance_placed_units()),
nodes as (
  select b.top, b.id,
         not exists (select 1 from properties c where c.parent_property_id = b.id) as leaf,
         coalesce(pl.units, 0) as units
    from below b left join placed pl on pl.property_id = b.id
   where b.id not in (select id from left_out)
),
tot as (
  select top, sum(units) as all_units, coalesce(sum(units) filter (where not leaf), 0) as rest
    from nodes group by top
),
pieces as (
  -- the buildings, when any unit is placed
  select n.top, n.id as piece_id, false as rest, n.units
    from nodes n join tot t on t.top = n.top
   where n.leaf and t.all_units > 0
  union all
  -- the units placed above the buildings
  select t.top, t.top, true, t.rest from tot t where t.all_units > 0 and t.rest > 0
  union all
  -- no unit placed: the property is one row, at its Rent Manager unit count
  select t.top, t.top, false, coalesce(p.unit_count, 0)::bigint
    from tot t join properties p on p.id = t.top where t.all_units = 0
),
weighed as (
  select pc.*, sum(pc.units) over (partition by pc.top) as weight, count(*) over (partition by pc.top) as n
    from pieces pc
),
split as (
  select a.*, w.piece_id, w.rest, w.units, w.weight, bp.name as piece_name, bp.city, bp.parent_property_id,
         -- with no units to weigh by, the one row takes it all
         case when w.weight > 0 then floor(a.cents::numeric * w.units / w.weight)::bigint
              else case when w.n = 1 then a.cents else 0 end end as base,
         case when w.weight > 0 then a.cents::numeric * w.units - floor(a.cents::numeric * w.units / w.weight) * w.weight
              else 0 end as remainder
    from alloc a
    join weighed w on w.top = a.property_id
    join properties bp on bp.id = w.piece_id
),
ranked as (
  select s.*,
         s.cents - sum(s.base) over (partition by s.allocation_id) as leftover,
         row_number() over (partition by s.allocation_id
                            order by s.remainder desc, s.rest, s.piece_name, s.piece_id) as rnk
    from split s
)
select r.policy_year,
       wp.name as written_on,
       root.name as property,
       case when r.rest then 'Rest of the property'
            when par.name is not null and r.piece_name like par.name || ' - %' then substr(r.piece_name, length(par.name) + 4)
            else r.piece_name end as building,
       case when r.rest then null else r.city end as city,
       r.units::bigint as unit_count,
       r.weight::numeric as total_units,
       case when r.weight > 0 then round(100.0 * r.units / r.weight, 1) else 100.0 end as pct_of_property,
       r.category,
       r.policy_type,
       round((r.base + case when r.rnk <= r.leftover then 1 else 0 end)::numeric / 100, 2) as premium_share,
       r.piece_id as property_id
  from ranked r
  join properties wp on wp.id = r.property_id
  join v_property_root vr on vr.id = wp.id
  join properties root on root.id = vr.root_id
  left join properties par on par.id = r.parent_property_id;

commit;
