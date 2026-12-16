-- Read only. Policies written at entity level: a breakdown line with an owning entity and no property
-- (owner, Dec 15 2026: Insurance may now make its own property for what it binds, so these may want one).
-- Nothing moves on its own; this is the list for the owner to decide each.
select pol.policy_number,
       pt.code as policy_type,
       pol.effective_date,
       pol.expiration_date,
       pol.status,
       pol.is_draft,
       e.name as entity,
       pa.premium,
       pa.endorsement_note,
       (select string_agg(p2.name, ', ' order by p2.name) from policy_allocations pa2
          join properties p2 on p2.id = pa2.property_id where pa2.policy_id = pol.id) as also_covers
  from policy_allocations pa
  join policies pol on pol.id = pa.policy_id
  join policy_types pt on pt.id = pol.policy_type_id
  join entities e on e.id = pa.entity_id
 where pa.property_id is null
 order by pol.expiration_date desc, pol.policy_number;
