-- Insurance (B1 of the consistency sweep): the report views carry property ids, so Reports filters with the one
-- property filter every module shares (location, portfolio, group, property; a part counts under its property)
-- instead of matching names. Each view keeps its columns as they were and gains its ids after them.
--
--   v_history          allocation_id (one row per allocation per group, so a page counts each allocation once)
--                      and property_id (the property or part the line is written on)
--   v_monthly_accrual  property_id (the accrual's property or part); names are unique, so no row splits
--   v_renewal_change   property_id (the renewing line's property or part)
--   v_building_cost    property_id (the Rent Manager property the premium is written under), for By building's
--                      filter; still read from `buildings` (buildings become parts later, with the owner's data)
--   v_claims           property_ids (the claim's property, else every property on its policy, as its
--                      `property` words already say), for the Claims register's property filter

begin;

create or replace view public.v_history with (security_invoker = on) as
select extract(year from pol.effective_date)::integer as policy_year,
       pol.effective_date,
       pol.expiration_date,
       pol.id as policy_id,
       pol.policy_number,
       pol.status,
       pol.pay_type::text as pay_type,
       ent.name as entity,
       root.name as property,
       p.name as written_on,
       g.name as group_name,
       root.unit_count,
       pt.code as policy_type,
       pt.name as policy_type_name,
       pt.category::text as category,
       c.name as carrier,
       br.name as brokerage,
       bc.name as broker_contact,
       (private.hidden_policy_allocations(pa.id)).premium as premium,
       pa.id as allocation_id,
       pa.property_id
  from policy_allocations pa
  join policies pol on pol.id = pa.policy_id
  join policy_types pt on pt.id = pol.policy_type_id
  join entities ent on ent.id = pa.entity_id
  left join carriers c on c.id = pol.carrier_id
  left join brokerages br on br.id = pol.brokerage_id
  left join broker_contacts bc on bc.id = pol.broker_contact_id
  left join properties p on p.id = pa.property_id
  left join v_property_root r on r.id = p.id
  left join properties root on root.id = r.root_id
  left join property_group_members gm on gm.property_id = coalesce(root.id, p.id)
  left join property_groups g on g.id = gm.group_id and g.active
 where pol.is_draft = false and (private.hidden_policy_allocations(pa.id)).premium is not null;

create or replace view public.v_monthly_accrual with (security_invoker = on) as
select a.period_month,
       e.name as entity,
       p.name as property,
       coalesce(parent.name, p.name) as rollup_property,
       pt.code as policy_type,
       a.category,
       sum(a.amount) as amount,
       a.property_id
  from accrual_entries a
  join entities e on e.id = a.entity_id
  left join properties p on p.id = a.property_id
  left join properties parent on parent.id = p.parent_property_id
  join policy_types pt on pt.id = a.policy_type_id
 group by a.period_month, e.name, p.name, (coalesce(parent.name, p.name)), pt.code, a.category, a.property_id
having sum(a.amount) <> 0::numeric;

create or replace view public.v_renewal_change with (security_invoker = on) as
select coalesce(parent.name, p.name) as property,
       pt.code as policy_type,
       l.kind as link_kind,
       prior.policy_number as prior_policy,
       prior.effective_date as prior_effective,
       (private.hidden_policy_allocations(prior_alloc.id)).premium as prior_premium,
       cur.policy_number as current_policy,
       cur.effective_date as current_effective,
       (private.hidden_policy_allocations(cur_alloc.id)).premium as current_premium,
       (private.hidden_policy_allocations(cur_alloc.id)).premium - (private.hidden_policy_allocations(prior_alloc.id)).premium as change_amount,
       round(100.0 * ((private.hidden_policy_allocations(cur_alloc.id)).premium - (private.hidden_policy_allocations(prior_alloc.id)).premium)
             / nullif((private.hidden_policy_allocations(prior_alloc.id)).premium, 0::numeric), 1) as change_pct,
       prior_carrier.name as prior_carrier,
       cur_carrier.name as current_carrier,
       prior.carrier_id is distinct from cur.carrier_id as carrier_changed,
       cur_alloc.property_id
  from policy_links l
  join policies cur on cur.id = l.successor_id
  join policies prior on prior.id = l.predecessor_id
  join policy_types pt on pt.id = cur.policy_type_id
  left join carriers cur_carrier on cur_carrier.id = cur.carrier_id
  left join carriers prior_carrier on prior_carrier.id = prior.carrier_id
  join policy_allocations cur_alloc on cur_alloc.policy_id = cur.id
  join policy_allocations prior_alloc on prior_alloc.policy_id = prior.id and not prior_alloc.property_id is distinct from cur_alloc.property_id
  left join properties p on p.id = cur_alloc.property_id
  left join properties parent on parent.id = p.parent_property_id
 where cur.is_draft = false and prior.is_draft = false;

create or replace view public.v_claims with (security_invoker = on) as
select c.id,
       c.policy_id,
       p.policy_number,
       pt.code as policy_type,
       coalesce(cr.name, pc.name) as carrier,
       coalesce(pr.name, (select string_agg(distinct pr2.name, ', '::text)
                            from policy_allocations pa left join properties pr2 on pr2.id = pa.property_id
                           where pa.policy_id = c.policy_id)) as property,
       c.claim_number,
       c.date_of_loss,
       c.reported_date,
       c.status,
       c.cause,
       c.description,
       (private.hidden_claims(c.id)).reserve_amount as reserve_amount,
       (private.hidden_claims(c.id)).paid_amount as paid_amount,
       (private.hidden_claims(c.id)).deductible as deductible,
       c.adjuster_name,
       c.closed_date,
       c.outcome,
       c.status <> 'closed'::claim_status as is_open,
       (select count(*) from claim_communications cc where cc.claim_id = c.id) as comms,
       (select max(cc.occurred_on) from claim_communications cc where cc.claim_id = c.id) as last_contact,
       case when c.property_id is not null then array[c.property_id]
            else coalesce((select array_agg(distinct pa.property_id) from policy_allocations pa
                            where pa.policy_id = c.policy_id and pa.property_id is not null), '{}'::uuid[]) end as property_ids
  from claims c
  join policies p on p.id = c.policy_id
  join policy_types pt on pt.id = p.policy_type_id
  left join carriers cr on cr.id = c.carrier_id
  left join carriers pc on pc.id = p.carrier_id
  left join properties pr on pr.id = c.property_id;

create or replace view public.v_building_cost with (security_invoker = on) as
with recursive tree as (
  select properties.id as root_id, properties.id from properties
  union all
  select t_1.root_id, p.id from properties p join tree t_1 on p.parent_property_id = t_1.id
), folded as (
  select coalesce(b.part_of_id, b.id) as building_id, b.unit_count from buildings b where b.active
), building_units as (
  select b.id as building_id, b.name, b.city, b.property_id, sum(f.unit_count) as unit_count
    from buildings b join folded f on f.building_id = b.id
   where b.active and b.part_of_id is null
   group by b.id, b.name, b.city, b.property_id
), scope as (
  select t_1.root_id as property_id, bu.building_id, bu.name, bu.city, bu.unit_count
    from tree t_1 join building_units bu on bu.property_id = t_1.id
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
       s.name as building,
       s.city,
       s.unit_count,
       t.total_units,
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
  join properties root on root.id = r.root_id;

commit;
