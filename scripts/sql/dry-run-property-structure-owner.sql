/*
  Dry run of 2027-01-31-shared-property-structure-owner.sql: what it would do to this database, made from the owner's sheet by
  scripts/property-structure-sql.mts (npm run property:structure -- --dry-run). Read-only: only SELECTs, in a
  read-only transaction, and it needs none of the new functions, so it runs on live as it is today.
  One result: section | item | detail. "missing", "blocked" and "needs a decision" stop the migration; read them first.
  The Collections and move-out counts are an estimate through each record's Rent Manager unit and that unit's street;
  the migration places them with the Collections session's private.collections_place. Counts here are the whole effect;
  the migration's own last line counts only its final placing, after deleted parts have already moved theirs up.
*/
begin transaction read only;

with recursive
sheet_keys(loc, rm, need) as (values
    (1, 11, 'status'),
    (3, 21, 'status'),
    (3, 18, 'status'),
    (3, 24, 'status'),
    (14, 20, 'status'),
    (14, 21, 'status'),
    (14, 22, 'status'),
    (14, 23, 'status'),
    (14, 24, 'status'),
    (15, 21, 'status'),
    (15, 22, 'status'),
    (15, 23, 'status'),
    (15, 24, 'status'),
    (16, 91, 'status'),
    (3, 9, 'portal'),
    (3, 19, 'rm'),
    (3, 25, 'rm'),
    (3, 26, 'rm'),
    (3, 27, 'rm'),
    (17, 92, 'rm'),
    (17, 93, 'status'),
    (17, 77, 'portal'),
    (17, 10, 'portal'),
    (17, 13, 'portal'),
    (17, 4, 'portal'),
    (17, 12, 'portal'),
    (17, 9, 'portal'),
    (3, 13, 'portal'),
    (3, 17, 'portal'),
    (3, 12, 'portal'),
    (3, 10, 'portal'),
    (12, 18, 'portal'),
    (17, 15, 'portal'),
    (17, 69, 'portal'),
    (17, 14, 'portal'),
    (17, 8, 'portal'),
    (17, 3, 'portal'),
    (17, 1, 'portal'),
    (17, 75, 'portal'),
    (17, 72, 'portal'),
    (17, 39, 'portal'),
    (17, 73, 'portal'),
    (17, 74, 'portal'),
    (17, 2, 'portal'),
    (17, 18, 'portal'),
    (17, 71, 'portal'),
    (17, 11, 'portal'),
    (17, 6, 'portal'),
    (17, 5, 'portal'),
    (17, 7, 'portal'),
    (17, 19, 'portal'),
    (17, 70, 'portal'),
    (17, 78, 'portal'),
    (17, 79, 'portal'),
    (17, 17, 'portal'),
    (17, 16, 'portal'),
    (3, 14, 'portal'),
    (3, 11, 'portal'),
    (3, 15, 'portal')),
sheet_status(loc, rm, kind, says) as (values
    (1, 11, 'status', 'insurance_only'),
    (3, 21, 'status', 'insurance_only'),
    (3, 18, 'status', 'insurance_only'),
    (3, 24, 'status', 'insurance_only'),
    (14, 20, 'status', 'not_managed'),
    (14, 21, 'status', 'not_managed'),
    (14, 22, 'status', 'not_managed'),
    (14, 23, 'status', 'not_managed'),
    (14, 24, 'status', 'not_managed'),
    (15, 21, 'status', 'not_managed'),
    (15, 22, 'status', 'not_managed'),
    (15, 23, 'status', 'not_managed'),
    (15, 24, 'status', 'not_managed'),
    (16, 91, 'status', 'not_managed'),
    (3, 9, 'own', 'own'),
    (3, 19, 'not_a_property', 'not_a_property'),
    (3, 25, 'not_a_property', 'not_a_property'),
    (3, 26, 'not_a_property', 'not_a_property'),
    (3, 27, 'not_a_property', 'not_a_property'),
    (17, 92, 'not_a_property', 'not_a_property'),
    (17, 93, 'counts_under', '77')),
sheet_parts(loc, rm, part, was, street) as (values
    (17, 10, '101 Vine Street', null, '101 Vine Street'),
    (17, 10, '107 Vine Street', null, '107 Vine Street'),
    (17, 13, '2445 Main Street', null, '2445 Main Street'),
    (17, 13, '24 Federal Street', null, '24 Federal Street'),
    (17, 13, '38-42 Federal Street', null, '38 Federal Street'),
    (17, 13, '38-42 Federal Street', null, '40 Federal Street'),
    (17, 13, '38-42 Federal Street', null, '42 Federal Street'),
    (17, 4, '37-39 Shultas Place', null, '37 Shultas Place'),
    (17, 4, '37-39 Shultas Place', null, '39 Shultas Place'),
    (17, 4, '41-43 Shultas Place', null, '41 Shultas Place'),
    (17, 4, '41-43 Shultas Place', null, '43 Shultas Place'),
    (17, 12, '858-860 Park Avenue', null, '858 Park Avenue'),
    (17, 12, '858-860 Park Avenue', null, '860 Park Avenue'),
    (17, 12, '866-872 Park Avenue', null, '866 Park Avenue'),
    (17, 12, '866-872 Park Avenue', null, '868 Park Avenue'),
    (17, 12, '866-872 Park Avenue', null, '870 Park Avenue'),
    (17, 12, '866-872 Park Avenue', null, '872 Park Avenue'),
    (17, 9, '9-15 Vine Street', null, '9 Vine Street'),
    (17, 9, '9-15 Vine Street', null, '11 Vine Street'),
    (17, 9, '9-15 Vine Street', null, '13 Vine Street'),
    (17, 9, '9-15 Vine Street', null, '15 Vine Street'),
    (17, 9, '25 Vine Street', null, '25 Vine Street'),
    (17, 9, '31 Vine Street', null, '31 Vine Street'),
    (3, 13, '11 Acton Street', null, '11 Acton Street'),
    (3, 13, '17 Acton Street', null, '17 Acton Street'),
    (3, 17, '47-49 Alden Street', null, '47 Alden Street'),
    (3, 17, '47-49 Alden Street', null, '49 Alden Street'),
    (3, 17, '51-53 Alden Street', null, '51 Alden Street'),
    (3, 17, '51-53 Alden Street', null, '53 Alden Street'),
    (3, 17, '57-59 Alden Street', null, '57 Alden Street'),
    (3, 17, '57-59 Alden Street', null, '59 Alden Street'),
    (3, 17, '46-48 Dean Street', null, '46 Dean Street'),
    (3, 17, '46-48 Dean Street', null, '48 Dean Street'),
    (3, 12, '426 West Main Street', '426 West Main St', '426 West Main Street'),
    (3, 12, '428 West Main Street', '428 West Main St', '428 West Main Street'),
    (3, 12, '430-436 West Main Street', '430-436 West Main St', '430 West Main Street'),
    (3, 12, '430-436 West Main Street', '430-436 West Main St', '432 West Main Street'),
    (3, 12, '430-436 West Main Street', '430-436 West Main St', '434 West Main Street'),
    (3, 12, '430-436 West Main Street', '430-436 West Main St', '436 West Main Street'),
    (3, 10, '183 Wethersfield Avenue', null, '183 Wethersfield Avenue'),
    (3, 10, '217 Wethersfield Avenue', null, '217 Wethersfield Avenue'),
    (3, 10, '149 Wethersfield Avenue', null, '149 Wethersfield Avenue'),
    (3, 10, '149 Wethersfield Avenue', null, '7 Alden Street'),
    (3, 10, '149 Wethersfield Avenue', null, '9 Alden Street'),
    (3, 10, '149 Wethersfield Avenue', null, '11 Alden Street'),
    (3, 10, '149 Wethersfield Avenue', null, '15 Alden Street'),
    (3, 10, '97-99 Wyllys Street', null, '97 Wyllys Street'),
    (3, 10, '97-99 Wyllys Street', null, '99 Wyllys Street'),
    (3, 10, '101-103 Wyllys Street', null, '101 Wyllys Street'),
    (3, 10, '101-103 Wyllys Street', null, '103 Wyllys Street'),
    (12, 18, 'Carriage Condo', 'Carriage Condo unit', ''),
    (12, 18, 'Forest & Hawthorne', null, ''),
    (12, 18, 'Woodland & Farmington', null, ''),
    (12, 18, 'Gillett', 'Gillette', ''),
    (12, 18, 'Willard Square', 'Willard Square Condominium', ''),
    (12, 18, '30 Forest Street', null, '30 Forest Street'),
    (12, 18, '34 Forest Street', null, '34 Forest Street'),
    (12, 18, '36 Forest Street', '36 Forest St. Hartford, CT 06105', '36 Forest Street'),
    (12, 18, '44 Forest Street', null, '44 Forest Street'),
    (12, 18, '48 Forest Street', null, '48 Forest Street'),
    (12, 18, '50 Forest Street', null, '50 Forest Street'),
    (12, 18, '140 Hawthorne Street', null, '140 Hawthorne Street'),
    (12, 18, '382-390 Farmington Avenue', null, '382 Farmington Avenue'),
    (12, 18, '382-390 Farmington Avenue', null, '384 Farmington Avenue'),
    (12, 18, '382-390 Farmington Avenue', null, '386 Farmington Avenue'),
    (12, 18, '382-390 Farmington Avenue', null, '388 Farmington Avenue'),
    (12, 18, '382-390 Farmington Avenue', null, '390 Farmington Avenue'),
    (12, 18, '1 Woodland Street', null, '1 Woodland Street'),
    (12, 18, '7 Woodland Street', null, '7 Woodland Street'),
    (12, 18, '69 Gillett Street', null, '69 Gillett Street'),
    (12, 18, '34-50 Willard Street', '34 Willard', '34 Willard Street'),
    (12, 18, '34-50 Willard Street', '34 Willard', '50 Willard Street')),
sheet_parent(loc, rm, part, up) as (values
    (17, 10, '101 Vine Street', null),
    (17, 10, '107 Vine Street', null),
    (17, 13, '2445 Main Street', null),
    (17, 13, '24 Federal Street', null),
    (17, 13, '38-42 Federal Street', null),
    (17, 4, '37-39 Shultas Place', null),
    (17, 4, '41-43 Shultas Place', null),
    (17, 12, '858-860 Park Avenue', null),
    (17, 12, '866-872 Park Avenue', null),
    (17, 9, '9-15 Vine Street', null),
    (17, 9, '25 Vine Street', null),
    (17, 9, '31 Vine Street', null),
    (3, 13, '11 Acton Street', null),
    (3, 13, '17 Acton Street', null),
    (3, 17, '47-49 Alden Street', null),
    (3, 17, '51-53 Alden Street', null),
    (3, 17, '57-59 Alden Street', null),
    (3, 17, '46-48 Dean Street', null),
    (3, 12, '426 West Main Street', null),
    (3, 12, '428 West Main Street', null),
    (3, 12, '430-436 West Main Street', null),
    (3, 10, '183 Wethersfield Avenue', null),
    (3, 10, '217 Wethersfield Avenue', null),
    (3, 10, '149 Wethersfield Avenue', null),
    (3, 10, '97-99 Wyllys Street', null),
    (3, 10, '101-103 Wyllys Street', null),
    (12, 18, 'Carriage Condo', null),
    (12, 18, 'Forest & Hawthorne', 'Carriage Condo'),
    (12, 18, 'Woodland & Farmington', 'Carriage Condo'),
    (12, 18, 'Gillett', 'Carriage Condo'),
    (12, 18, 'Willard Square', null),
    (12, 18, '30 Forest Street', 'Forest & Hawthorne'),
    (12, 18, '34 Forest Street', 'Forest & Hawthorne'),
    (12, 18, '36 Forest Street', 'Forest & Hawthorne'),
    (12, 18, '44 Forest Street', 'Forest & Hawthorne'),
    (12, 18, '48 Forest Street', 'Forest & Hawthorne'),
    (12, 18, '50 Forest Street', 'Forest & Hawthorne'),
    (12, 18, '140 Hawthorne Street', 'Forest & Hawthorne'),
    (12, 18, '382-390 Farmington Avenue', 'Woodland & Farmington'),
    (12, 18, '1 Woodland Street', 'Woodland & Farmington'),
    (12, 18, '7 Woodland Street', 'Woodland & Farmington'),
    (12, 18, '69 Gillett Street', 'Gillett'),
    (12, 18, '34-50 Willard Street', 'Willard Square')),
part_status(loc, rm, part, st) as (select null::int, null::int, null::text, null::text where false),
listed(loc, rm) as (values
    (17, 10),
    (17, 13),
    (17, 4),
    (17, 12),
    (17, 9),
    (3, 13),
    (3, 17),
    (3, 12),
    (3, 10),
    (12, 18)),
sheet_members(grp, loc, rm, part) as (values
    ('SBM Portfolio', 17, 15, null),
    ('SBM Portfolio', 17, 69, null),
    ('SBM Portfolio', 17, 10, null),
    ('SBM Portfolio', 17, 14, null),
    ('SBM Portfolio', 17, 8, null),
    ('SBM Portfolio', 17, 3, null),
    ('SBM Portfolio', 17, 1, null),
    ('SBM Portfolio', 17, 75, null),
    ('SBM Portfolio', 17, 72, null),
    ('SBM Portfolio', 17, 39, null),
    ('SBM Portfolio', 17, 73, null),
    ('SBM Portfolio', 17, 74, null),
    ('SBM Portfolio', 17, 2, null),
    ('SBM Portfolio', 17, 18, null),
    ('SBM Portfolio', 17, 71, null),
    ('SBM Portfolio', 17, 13, null),
    ('SBM Portfolio', 17, 11, null),
    ('SBM Portfolio', 17, 6, null),
    ('SBM Portfolio', 17, 77, null),
    ('SBM Portfolio', 17, 4, null),
    ('SBM Portfolio', 17, 5, null),
    ('SBM Portfolio', 17, 7, null),
    ('SBM Portfolio', 17, 19, null),
    ('SBM Portfolio', 17, 70, null),
    ('SBM Portfolio', 17, 78, null),
    ('SBM Portfolio', 17, 79, null),
    ('SBM Portfolio', 17, 12, null),
    ('SBM Portfolio', 17, 17, null),
    ('SBM Portfolio', 17, 9, null),
    ('SBM Portfolio', 17, 16, null),
    ('Carriage-Regency', 12, 18, null),
    ('BHNV CT', 3, 13, null),
    ('BHNV CT', 3, 14, null),
    ('BHNV CT', 3, 10, null),
    ('BHNV CT', 3, 11, null),
    ('Alden Dean', 3, 17, null),
    ('Silas Deane', 3, 15, null),
    ('West Main', 3, 12, null),
    ('Nova South', 3, 13, null),
    ('Nova South', 3, 14, null),
    ('Nova South', 3, 10, null),
    ('Nova South', 3, 11, null),
    ('Nova South', 3, 17, null),
    ('Nova South', 3, 15, null),
    ('Nova South', 3, 12, null)),
tree(id, top_id) as materialized (
  select id, id from properties where parent_property_id is null
  union all select p.id, t.top_id from properties p join tree t on p.parent_property_id = t.id),
tops as materialized (select p.id, p.name, p.rm_location_id loc, p.rm_property_id rm, p.active from properties p
  where p.parent_property_id is null and p.rm_property_id is not null),
parts_now as materialized (select p.id, p.name, t.top_id, tp.loc, tp.rm from properties p join tree t on t.id = p.id join tops tp on tp.id = t.top_id
  where p.parent_property_id is not null),
keep_names as materialized (select distinct loc, rm, part, was from sheet_parts),
-- Each sheet part's existing part: by its name, else by its "was" (renamed, keeping its id).
matched as materialized (select k.*, coalesce(
    (select n.id from parts_now n where n.loc = k.loc and n.rm = k.rm and lower(n.name) = lower(k.part) limit 1),
    (select n.id from parts_now n where n.loc = k.loc and n.rm = k.rm and lower(n.name) = lower(k.was) limit 1)) as id from keep_names k),
going as materialized (select n.* from parts_now n where n.id not in (select id from matched where id is not null)),
key_clean as materialized (select loc, rm, part, btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(street, '')), '[^a-z0-9 ]+', ' ', 'g'), '\mstreet\M', 'st', 'g'), '\mavenue\M', 'ave', 'g'), '\mroad\M', 'rd', 'g'), '\mboulevard\M', 'blvd', 'g'), '\mplace\M', 'pl', 'g'), '\mcourt\M', 'ct', 'g'), '\mdrive\M', 'dr', 'g'), '\mlane\M', 'ln', 'g'), '\s+', ' ', 'g')) k from sheet_parts),
units as materialized (select u.id, u.rm_location_id, u.rm_unit_id, u.name unit_name, u.property_id, tp.loc, tp.rm, tp.id top_id, btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(u.street, '')), '[^a-z0-9 ]+', ' ', 'g'), '\mstreet\M', 'st', 'g'), '\mavenue\M', 'ave', 'g'), '\mroad\M', 'rd', 'g'), '\mboulevard\M', 'blvd', 'g'), '\mplace\M', 'pl', 'g'), '\mcourt\M', 'ct', 'g'), '\mdrive\M', 'dr', 'g'), '\mlane\M', 'ln', 'g'), '\s+', ' ', 'g')) k
  from leasing_units u join tree t on t.id = u.property_id join tops tp on tp.id = t.top_id where u.property_id is not null),
placed as materialized (select u.*, (select c.part from key_clean c where c.loc = u.loc and c.rm = u.rm and c.k <> '' and (u.k = c.k or u.k like c.k || ' %')
  order by length(c.k) desc limit 1) as new_part from units u),
unit_moves as materialized (select p.*, coalesce(p.new_part, tp.name) as goes_to,
    case when p.new_part is not null then m.id is distinct from p.property_id
         else p.property_id <> p.top_id and (p.property_id in (select id from going)
           or not exists (select 1 from listed l where l.loc = p.loc and l.rm = p.rm)) end as moves
  from placed p join tops tp on tp.id = p.top_id
  left join matched m on m.loc = p.loc and m.rm = p.rm and lower(m.part) = lower(p.new_part)),
-- What the sheet makes insurance only (a property's status or a part's own), with everything under it: it leaves
-- every portfolio and group (owner, Dec 15 2026).
io_now as materialized (
  select t.id from tops t join sheet_status s on s.loc = t.loc and s.rm = t.rm and s.kind = 'status' and s.says = 'insurance_only'
  union select m.id from matched m join part_status ps on ps.loc = m.loc and ps.rm = m.rm and lower(ps.part) = lower(m.part)
   where ps.st = 'insurance_only' and m.id is not null),
io_under(id) as (select id from io_now
  union all select p.id from properties p join io_under u on p.parent_property_id = u.id),
insurance as materialized (select g.id, g.loc, g.rm, g.name,
    (select count(*) from policy_allocations x where x.property_id = g.id) a, (select count(*) from accrual_entries x where x.property_id = g.id) e,
    (select count(*) from claims x where x.property_id = g.id) c, (select count(*) from recommendations x where x.property_id = g.id) rc,
    (select count(*) from policy_notices x where x.property_id = g.id) n from going g),
out(section, item, detail, ord) as (
  select 'missing', format('location %s #%s', k.loc, k.rm),
    case when k.need = 'portal' then 'not in the portal: the migration stops here'
         else 'neither in the portal nor on Rent Manager''s list: the migration stops here' end, 1
    from sheet_keys k where not exists (select 1 from tops t where t.loc = k.loc and t.rm = k.rm)
      and (k.need = 'portal' or not exists (select 1 from rm_properties r where r.location_id = k.loc and r.property_id = k.rm and r.gone_at is null))
  union all select 'brought in', format('location %s #%s %s', k.loc, k.rm, r.name), 'not in the portal yet: made from Rent Manager''s list, tied to it', 2
    from sheet_keys k join rm_properties r on r.location_id = k.loc and r.property_id = k.rm and r.gone_at is null
   where k.need = 'status' and not exists (select 1 from tops t where t.loc = k.loc and t.rm = k.rm)
  union all select 'units placed', format('location %s #%s counts under #%s', s.loc, s.rm, s.says),
    format('%s units, %s cases, %s move-outs move to #%s', (select count(*) from leasing_units u where u.property_id = f.id),
      (select count(*) from collections_cases c where c.property_id = f.id), (select count(*) from compliance_move_outs c where c.property_id = f.id), s.says), 5
    from sheet_status s join tops f on f.loc = s.loc and f.rm = s.rm where s.kind = 'counts_under'
  union all select 'blocked', format('counts under: location %s #%s', s.loc, s.rm), 'the target is missing', 1
    from sheet_status s where s.kind = 'counts_under' and not exists (select 1 from tops t where t.loc = s.loc and t.rm = s.says::int)
  union all select 'blocked', format('location %s #%s %s', m.loc, m.rm, m.part), 'another property or part already has this name: rename one first', 1
    from matched m where exists (select 1 from properties o where lower(o.name) = lower(m.part) and o.id is distinct from m.id)
  union all select 'needs a decision', format('location %s #%s %s', i.loc, i.rm, i.name),
    format('would go, but has Insurance records: %s allocations, %s accruals, %s claims, %s recommendations, %s notices', i.a, i.e, i.c, i.rc, i.n), 1
    from insurance i where i.a + i.e + i.c + i.rc + i.n > 0
  union all select 'status', format('location %s #%s %s', s.loc, s.rm, coalesce(t.name, '(missing)')),
    format('%s → %s (now %s)', s.kind, s.says, case when t.active then 'managed' else 'switched off' end), 2
    from sheet_status s left join tops t on t.loc = s.loc and t.rm = s.rm
  union all select case when m.id is null then 'part new' when lower(n.name) = lower(m.part) then 'part reused' else 'part renamed' end,
    format('location %s #%s %s', m.loc, m.rm, m.part),
    case when m.id is null then 'made' when lower(n.name) = lower(m.part) then 'keeps its id' else format('from "%s", keeps its id', n.name) end
      || case when ps.st is null then '' else ', kept as ' || ps.st end, 3
    from matched m left join parts_now n on n.id = m.id left join part_status ps on ps.loc = m.loc and ps.rm = m.rm and lower(ps.part) = lower(m.part)
  -- An existing part the sheet puts under another level (or right under its property) is moved there, keeping its id.
  union all select 'part moved', format('location %s #%s %s', m.loc, m.rm, m.part),
    format('from under %s to under %s', coalesce(now_up.name, 'its property'), coalesce(sp.up, 'its property')), 3
    from matched m join parts_now n on n.id = m.id join properties cur on cur.id = n.id
    left join properties now_up on now_up.id = cur.parent_property_id and now_up.parent_property_id is not null
    join sheet_parent sp on sp.loc = m.loc and sp.rm = m.rm and lower(sp.part) = lower(m.part)
   where lower(coalesce(now_up.name, '')) is distinct from lower(coalesce(sp.up, ''))
     -- a level renamed by the sheet counts as the same level
     and not exists (select 1 from keep_names k where k.loc = m.loc and k.rm = m.rm and lower(k.part) = lower(sp.up) and lower(k.was) = lower(now_up.name))
  union all select 'part deleted', format('location %s #%s %s', i.loc, i.rm, i.name),
    format('%s units, %s cases, %s reviews, %s move-outs move up', (select count(*) from leasing_units x where x.property_id = i.id),
      (select count(*) from collections_cases x where x.property_id = i.id), (select count(*) from collections_reviews x where x.property_id = i.id),
      (select count(*) from compliance_move_outs x where x.property_id = i.id)), 4
    from insurance i where i.a + i.e + i.c + i.rc + i.n = 0
  union all select 'units placed', goes_to, format('%s units move here', count(*)), 5 from unit_moves where moves group by goes_to
  -- Cases and reviews by their unit's name within the same Rent Manager property (live has no rm_unit_id on them yet).
  union all select 'records follow', 'Collections cases (estimate)', count(*)::text, 6 from collections_cases c join tree t on t.id = c.property_id
    join unit_moves m on m.top_id = t.top_id and lower(btrim(m.unit_name)) = lower(btrim(c.unit)) and m.moves
  union all select 'records follow', 'Collections reviews (estimate)', count(*)::text, 6 from collections_reviews c join tree t on t.id = c.property_id
    join unit_moves m on m.top_id = t.top_id and lower(btrim(m.unit_name)) = lower(btrim(c.unit)) and m.moves
  union all select 'records follow', 'Compliance move-outs (estimate)', count(*)::text, 6 from compliance_move_outs mo
    join unit_moves m on m.rm_location_id = mo.location_id and m.rm_unit_id = mo.rm_unit_id and m.moves
  union all select 'records follow', 'Units with no street (stay on their property)', count(*)::text, 6 from units where k = ''
  union all select 'blocked', format('%s: location %s #%s%s', sm.grp, sm.loc, sm.rm, coalesce(' ' || sm.part, '')),
    'insurance only, so it can''t be in a portfolio or group', 1
    from sheet_members sm where exists (select 1 from sheet_status s where s.loc = sm.loc and s.rm = sm.rm and s.kind = 'status' and s.says = 'insurance_only')
      or exists (select 1 from part_status ps where ps.loc = sm.loc and ps.rm = sm.rm and lower(ps.part) = lower(sm.part) and ps.st = 'insurance_only')
  union all select 'left a group', format('%s: %s', g.name, p.name), 'becomes insurance only, so it leaves this portfolio or group', 7
    from property_group_members gm join property_groups g on g.id = gm.group_id join properties p on p.id = gm.property_id
   where gm.property_id in (select id from io_under)
  union all select 'group', x.grp, case when g.id is null and lower(x.grp) in (lower('Alden Dean'), lower('West Main')) then 'renamed (below)'
      when g.id is null then 'made' else format('now %s members, the sheet %s',
      (select count(*) from property_group_members m where m.group_id = g.id), x.n) end, 7
    from (select grp, count(*) n from sheet_members group by grp) x left join property_groups g on lower(g.name) = lower(x.grp)
  union all select 'group renamed', 'Alden-Dean → Alden Dean', format('%s: %s; %s: %s', 'Alden-Dean', case when exists (select 1 from property_groups where lower(name) = lower('Alden-Dean')) then 'exists' else 'absent' end, 'Alden Dean', case when exists (select 1 from property_groups where lower(name) = lower('Alden Dean')) then 'exists' else 'absent' end), 7
  union all select 'group renamed', 'West Main Street → West Main', format('%s: %s; %s: %s', 'West Main Street', case when exists (select 1 from property_groups where lower(name) = lower('West Main Street')) then 'exists' else 'absent' end, 'West Main', case when exists (select 1 from property_groups where lower(name) = lower('West Main')) then 'exists' else 'absent' end), 7
  union all select case when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = lower('Nova Realty'))
      then 'blocked' else 'group removed' end, 'Nova Realty',
    case when not exists (select 1 from property_groups where lower(name) = lower('Nova Realty')) then 'not there'
         when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = lower('Nova Realty'))
         then 'sets someone''s property limit: the migration stops' else 'removed' end, 7
  union all select case when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = lower('Forest & Hawthorne'))
      then 'blocked' else 'group removed' end, 'Forest & Hawthorne',
    case when not exists (select 1 from property_groups where lower(name) = lower('Forest & Hawthorne')) then 'not there'
         when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = lower('Forest & Hawthorne'))
         then 'sets someone''s property limit: the migration stops' else 'removed' end, 7
  union all select case when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = lower('Woodland & Farmington'))
      then 'blocked' else 'group removed' end, 'Woodland & Farmington',
    case when not exists (select 1 from property_groups where lower(name) = lower('Woodland & Farmington')) then 'not there'
         when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = lower('Woodland & Farmington'))
         then 'sets someone''s property limit: the migration stops' else 'removed' end, 7
  union all select case when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = lower('Willard Square'))
      then 'blocked' else 'group removed' end, 'Willard Square',
    case when not exists (select 1 from property_groups where lower(name) = lower('Willard Square')) then 'not there'
         when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = lower('Willard Square'))
         then 'sets someone''s property limit: the migration stops' else 'removed' end, 7
)
select section, item, detail from out order by ord, section, item;

rollback;
