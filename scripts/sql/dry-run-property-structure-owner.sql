/*
  Dry run of 2027-01-31-shared-property-structure-owner.sql: what it would do to this database. Read-only (only
  SELECTs, in a read-only transaction), and it needs none of the new functions, so it runs on live as it is today.
  Made from scripts/data/property-structure-owner.csv by the same rules as the migration. One result:
  section | item | detail. Read "missing" and "blocked" first: any row there stops or changes the migration.
  The Collections and move-out counts are an estimate through each record's Rent Manager unit and that unit's
  street; the migration places them with the Collections session's private.collections_place.
*/
begin transaction read only;

with recursive
sheet_keys(loc, rm) as (values
    (1, 11),
    (3, 9),
    (3, 10),
    (3, 11),
    (3, 12),
    (3, 13),
    (3, 14),
    (3, 15),
    (3, 17),
    (3, 18),
    (3, 19),
    (3, 21),
    (3, 24),
    (3, 25),
    (3, 26),
    (3, 27),
    (12, 18),
    (14, 20),
    (14, 21),
    (14, 22),
    (14, 23),
    (14, 24),
    (15, 21),
    (15, 22),
    (15, 23),
    (15, 24),
    (16, 91),
    (17, 1),
    (17, 2),
    (17, 3),
    (17, 4),
    (17, 5),
    (17, 6),
    (17, 7),
    (17, 8),
    (17, 9),
    (17, 10),
    (17, 11),
    (17, 12),
    (17, 13),
    (17, 14),
    (17, 15),
    (17, 16),
    (17, 17),
    (17, 18),
    (17, 19),
    (17, 39),
    (17, 69),
    (17, 70),
    (17, 71),
    (17, 72),
    (17, 73),
    (17, 74),
    (17, 75),
    (17, 77),
    (17, 78),
    (17, 79),
    (17, 92),
    (17, 93)),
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
sheet_parts(loc, rm, part, street) as (values
    (17, 10, '101 Vine Street', '101 Vine Street'),
    (17, 10, '107 Vine Street', '107 Vine Street'),
    (17, 13, '2445 Main Street', '2445 Main Street'),
    (17, 13, '24 Federal Street', '24 Federal Street'),
    (17, 13, '38-42 Federal Street', '38 Federal Street'),
    (17, 13, '38-42 Federal Street', '40 Federal Street'),
    (17, 13, '38-42 Federal Street', '42 Federal Street'),
    (17, 4, '37-39 Shultas Place', '37 Shultas Place'),
    (17, 4, '37-39 Shultas Place', '39 Shultas Place'),
    (17, 4, '41-43 Shultas Place', '41 Shultas Place'),
    (17, 4, '41-43 Shultas Place', '43 Shultas Place'),
    (17, 12, '858-860 Park Avenue', '858 Park Avenue'),
    (17, 12, '858-860 Park Avenue', '860 Park Avenue'),
    (17, 12, '866-872 Park Avenue', '866 Park Avenue'),
    (17, 12, '866-872 Park Avenue', '868 Park Avenue'),
    (17, 12, '866-872 Park Avenue', '870 Park Avenue'),
    (17, 12, '866-872 Park Avenue', '872 Park Avenue'),
    (17, 9, '9-15 Vine Street', '9 Vine Street'),
    (17, 9, '9-15 Vine Street', '11 Vine Street'),
    (17, 9, '9-15 Vine Street', '13 Vine Street'),
    (17, 9, '9-15 Vine Street', '15 Vine Street'),
    (17, 9, '25 Vine Street', '25 Vine Street'),
    (17, 9, '31 Vine Street', '31 Vine Street'),
    (3, 13, '11 Acton Street', '11 Acton Street'),
    (3, 13, '17 Acton Street', '17 Acton Street'),
    (3, 17, '47-49 Alden Street', '47 Alden Street'),
    (3, 17, '47-49 Alden Street', '49 Alden Street'),
    (3, 17, '51-53 Alden Street', '51 Alden Street'),
    (3, 17, '51-53 Alden Street', '53 Alden Street'),
    (3, 17, '57-59 Alden Street', '57 Alden Street'),
    (3, 17, '57-59 Alden Street', '59 Alden Street'),
    (3, 17, '46-48 Dean Street', '46 Dean Street'),
    (3, 17, '46-48 Dean Street', '48 Dean Street'),
    (3, 12, '426 West Main Street', '426 West Main Street'),
    (3, 12, '428 West Main Street', '428 West Main Street'),
    (3, 12, '430-436 West Main Street', '430 West Main Street'),
    (3, 12, '430-436 West Main Street', '432 West Main Street'),
    (3, 12, '430-436 West Main Street', '434 West Main Street'),
    (3, 12, '430-436 West Main Street', '436 West Main Street'),
    (3, 10, '183 Wethersfield Avenue', '183 Wethersfield Avenue'),
    (3, 10, '217 Wethersfield Avenue', '217 Wethersfield Avenue'),
    (3, 10, '149 Wethersfield Avenue', '149 Wethersfield Avenue'),
    (3, 10, '149 Wethersfield Avenue', '7 Alden Street'),
    (3, 10, '149 Wethersfield Avenue', '9 Alden Street'),
    (3, 10, '149 Wethersfield Avenue', '11 Alden Street'),
    (3, 10, '149 Wethersfield Avenue', '15 Alden Street'),
    (3, 10, '97-99 Wyllys Street', '97 Wyllys Street'),
    (3, 10, '97-99 Wyllys Street', '99 Wyllys Street'),
    (3, 10, '101-103 Wyllys Street', '101 Wyllys Street'),
    (3, 10, '101-103 Wyllys Street', '103 Wyllys Street'),
    (12, 18, '382-390 Farmington Avenue', '382 Farmington Avenue'),
    (12, 18, '382-390 Farmington Avenue', '384 Farmington Avenue'),
    (12, 18, '382-390 Farmington Avenue', '386 Farmington Avenue'),
    (12, 18, '382-390 Farmington Avenue', '388 Farmington Avenue'),
    (12, 18, '382-390 Farmington Avenue', '390 Farmington Avenue'),
    (12, 18, '30 Forest Street', '30 Forest Street'),
    (12, 18, '34 Forest Street', '34 Forest Street'),
    (12, 18, '36 Forest Street', '36 Forest Street'),
    (12, 18, '44 Forest Street', '44 Forest Street'),
    (12, 18, '48 Forest Street', '48 Forest Street'),
    (12, 18, '50 Forest Street', '50 Forest Street'),
    (12, 18, '69 Gillett Street', '69 Gillett Street'),
    (12, 18, '140 Hawthorne Street', '140 Hawthorne Street'),
    (12, 18, '34-50 Willard Street', '34 Willard Street'),
    (12, 18, '34-50 Willard Street', '50 Willard Street'),
    (12, 18, '1 Woodland Street', '1 Woodland Street'),
    (12, 18, '7 Woodland Street', '7 Woodland Street')),
listed(loc, rm) as (values
    (3, 10),
    (3, 12),
    (3, 13),
    (3, 17),
    (12, 18),
    (17, 4),
    (17, 9),
    (17, 10),
    (17, 12),
    (17, 13)),
sheet_members(grp, kind, loc, rm, part) as (values
    ('SBM Portfolio', 'portfolio', 17, 15, null),
    ('SBM Portfolio', 'portfolio', 17, 69, null),
    ('SBM Portfolio', 'portfolio', 17, 10, null),
    ('SBM Portfolio', 'portfolio', 17, 14, null),
    ('SBM Portfolio', 'portfolio', 17, 8, null),
    ('SBM Portfolio', 'portfolio', 17, 3, null),
    ('SBM Portfolio', 'portfolio', 17, 1, null),
    ('SBM Portfolio', 'portfolio', 17, 75, null),
    ('SBM Portfolio', 'portfolio', 17, 72, null),
    ('SBM Portfolio', 'portfolio', 17, 39, null),
    ('SBM Portfolio', 'portfolio', 17, 73, null),
    ('SBM Portfolio', 'portfolio', 17, 74, null),
    ('SBM Portfolio', 'portfolio', 17, 2, null),
    ('SBM Portfolio', 'portfolio', 17, 18, null),
    ('SBM Portfolio', 'portfolio', 17, 71, null),
    ('SBM Portfolio', 'portfolio', 17, 13, null),
    ('SBM Portfolio', 'portfolio', 17, 11, null),
    ('SBM Portfolio', 'portfolio', 17, 6, null),
    ('SBM Portfolio', 'portfolio', 17, 77, null),
    ('SBM Portfolio', 'portfolio', 17, 4, null),
    ('SBM Portfolio', 'portfolio', 17, 5, null),
    ('SBM Portfolio', 'portfolio', 17, 7, null),
    ('SBM Portfolio', 'portfolio', 17, 19, null),
    ('SBM Portfolio', 'portfolio', 17, 70, null),
    ('SBM Portfolio', 'portfolio', 17, 78, null),
    ('SBM Portfolio', 'portfolio', 17, 79, null),
    ('SBM Portfolio', 'portfolio', 17, 12, null),
    ('SBM Portfolio', 'portfolio', 17, 17, null),
    ('SBM Portfolio', 'portfolio', 17, 9, null),
    ('SBM Portfolio', 'portfolio', 17, 16, null),
    ('Carriage-Regency', 'portfolio', 12, 18, null),
    ('BHNV CT', 'portfolio', 3, 13, null),
    ('BHNV CT', 'portfolio', 3, 14, null),
    ('BHNV CT', 'portfolio', 3, 10, null),
    ('BHNV CT', 'portfolio', 3, 11, null),
    ('Alden Dean', 'portfolio', 3, 17, null),
    ('Silas Deane', 'portfolio', 3, 15, null),
    ('West Main', 'portfolio', 3, 12, null),
    ('Forest & Hawthorne', 'group', 12, 18, '30 Forest Street'),
    ('Forest & Hawthorne', 'group', 12, 18, '34 Forest Street'),
    ('Forest & Hawthorne', 'group', 12, 18, '36 Forest Street'),
    ('Forest & Hawthorne', 'group', 12, 18, '44 Forest Street'),
    ('Forest & Hawthorne', 'group', 12, 18, '48 Forest Street'),
    ('Forest & Hawthorne', 'group', 12, 18, '50 Forest Street'),
    ('Forest & Hawthorne', 'group', 12, 18, '140 Hawthorne Street'),
    ('Woodland & Farmington', 'group', 12, 18, '382-390 Farmington Avenue'),
    ('Woodland & Farmington', 'group', 12, 18, '1 Woodland Street'),
    ('Woodland & Farmington', 'group', 12, 18, '7 Woodland Street'),
    ('Willard Square', 'group', 12, 18, '34-50 Willard Street'),
    ('Nova South', 'group', 3, 13, null),
    ('Nova South', 'group', 3, 14, null),
    ('Nova South', 'group', 3, 10, null),
    ('Nova South', 'group', 3, 11, null),
    ('Nova South', 'group', 3, 17, null),
    ('Nova South', 'group', 3, 15, null),
    ('Nova South', 'group', 3, 12, null)),

tree(id, top_id) as materialized (
  select id, id from properties where parent_property_id is null
  union all
  select p.id, t.top_id from properties p join tree t on p.parent_property_id = t.id),
tops as materialized (select p.id, p.name, p.rm_location_id loc, p.rm_property_id rm, p.active from properties p
          where p.parent_property_id is null and p.rm_property_id is not null),
parts_now as materialized (select p.id, p.name, t.top_id, tp.loc, tp.rm from properties p join tree t on t.id = p.id join tops tp on tp.id = t.top_id
               where p.parent_property_id is not null),
keep_names as (select distinct loc, rm, part from sheet_parts),
going as materialized (select n.* from parts_now n where not exists (select 1 from keep_names k where k.loc = n.loc and k.rm = n.rm and lower(k.part) = lower(n.name))),
insured as materialized (select property_id from policy_allocations union select property_id from accrual_entries union select property_id from claims
            union select property_id from recommendations union select property_id from policy_notices),
key_of as materialized (select s.loc, s.rm, s.part, s.street, lower(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
             regexp_replace(regexp_replace(regexp_replace(lower(s.street), '[^a-z0-9 ]+', ' ', 'g'), '\mstreet\M', 'st', 'g'), '\mavenue\M', 'ave', 'g'),
             '\mroad\M', 'rd', 'g'), '\mboulevard\M', 'blvd', 'g'), '\mplace\M', 'pl', 'g'), '\mcourt\M', 'ct', 'g'), '\mdrive\M', 'dr', 'g'),
             '\mlane\M', 'ln', 'g')) k from sheet_parts s),
key_clean as materialized (select loc, rm, part, btrim(regexp_replace(k, '\s+', ' ', 'g')) k from key_of),
units as materialized (select u.id, u.rm_location_id, u.rm_unit_id, u.property_id, u.street, tp.loc, tp.rm, tp.id top_id,
                 btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
                   regexp_replace(regexp_replace(lower(coalesce(u.street, '')), '[^a-z0-9 ]+', ' ', 'g'), '\mstreet\M', 'st', 'g'), '\mavenue\M', 'ave', 'g'),
                   '\mroad\M', 'rd', 'g'), '\mboulevard\M', 'blvd', 'g'), '\mplace\M', 'pl', 'g'), '\mcourt\M', 'ct', 'g'), '\mdrive\M', 'dr', 'g'),
                   '\mlane\M', 'ln', 'g'), '\s+', ' ', 'g')) k
            from leasing_units u join tree t on t.id = u.property_id join tops tp on tp.id = t.top_id where u.property_id is not null),
placed as materialized (select u.*, (select c.part from key_clean c where c.loc = u.loc and c.rm = u.rm and c.k <> '' and (u.k = c.k or u.k like c.k || ' %')
                        order by length(c.k) desc limit 1) as new_part from units u),
unit_moves as materialized (select p.*, coalesce(np.name, p.new_part, tp.name) as goes_to,
                 (p.new_part is null and p.property_id <> p.top_id and (not exists (select 1 from listed l where l.loc = p.loc and l.rm = p.rm)
                    or p.property_id in (select id from going))) or (p.new_part is not null and coalesce(np.id::text, '?') <> p.property_id::text) as moves
                 from placed p join tops tp on tp.id = p.top_id
                 left join parts_now np on np.top_id = p.top_id and lower(np.name) = lower(p.new_part)),
out(section, item, detail, ord) as (
  -- 1. Every Rent Manager property the sheet names must be in the portal, or the whole migration stops.
  select 'missing', format('location %s #%s', k.loc, k.rm), 'not in the portal: the migration stops here', 1
    from sheet_keys k where not exists (select 1 from tops t where t.loc = k.loc and t.rm = k.rm)
  -- 2. Statuses, our own, not a property, counts under: what each is now.
  union all select 'status', format('location %s #%s %s', s.loc, s.rm, coalesce(t.name, '(missing)')),
    format('%s → %s (now %s)', s.kind, s.says, case when t.active then 'managed' else 'switched off' end), 2
    from sheet_status s left join tops t on t.loc = s.loc and t.rm = s.rm
  union all select 'blocked', format('counts under: location %s #%s', s.loc, s.rm), 'the target is missing or in another location', 1
    from sheet_status s where s.kind = 'counts_under' and not exists (select 1 from tops t where t.loc = s.loc and t.rm = s.says::int)
  -- 3. Each part in the sheet: reused (keeps its id) or new; a name another property has stops the migration.
  union all select case when n.id is not null then 'part reused' when o.id is not null then 'blocked' else 'part new' end,
    format('location %s #%s %s', k.loc, k.rm, k.part),
    case when n.id is not null then 'keeps its id' when o.id is not null then 'the name is another property''s: rename one first' else 'made' end, 3
    from keep_names k left join parts_now n on n.loc = k.loc and n.rm = k.rm and lower(n.name) = lower(k.part)
    left join properties o on lower(o.name) = lower(k.part) and n.id is null
  -- 4. Parts that go: what points at them moves up to their property. Insurance's are kept.
  union all select case when g.id in (select property_id from insured) then 'part kept (Insurance records)' else 'part deleted' end,
    format('location %s #%s %s', g.loc, g.rm, g.name),
    format('%s units, %s cases, %s reviews, %s move-outs point at it', (select count(*) from leasing_units x where x.property_id = g.id),
      (select count(*) from collections_cases x where x.property_id = g.id), (select count(*) from collections_reviews x where x.property_id = g.id),
      (select count(*) from compliance_move_outs x where x.property_id = g.id)), 4
    from going g
  -- 5. Units placed again by street (and records that follow their unit), per part they go to.
  union all select 'units placed', goes_to, format('%s units move here', count(*)), 5 from unit_moves where moves group by goes_to
  union all select 'records follow', 'Collections cases (estimate)', count(*)::text, 6 from collections_cases c join unit_moves m
    on m.rm_location_id = c.location_id and m.rm_unit_id = c.rm_unit_id and m.moves
  union all select 'records follow', 'Collections reviews (estimate)', count(*)::text, 6 from collections_reviews c join unit_moves m
    on m.rm_location_id = c.location_id and m.rm_unit_id = c.rm_unit_id and m.moves
  union all select 'records follow', 'Compliance move-outs (estimate)', count(*)::text, 6 from compliance_move_outs c join unit_moves m
    on m.rm_location_id = c.location_id and m.rm_unit_id = c.rm_unit_id and m.moves
  union all select 'records follow', 'Units with no street (stay on their property)', count(*)::text, 6 from units where k = ''
  -- 6. Portfolios and groups.
  union all select 'group', x.grp, case when g.id is null then 'made' else format('now %s members, the sheet %s', 
      (select count(*) from property_group_members m where m.group_id = g.id), x.n) end, 7
    from (select grp, count(*) n from sheet_members group by grp) x left join property_groups g on lower(g.name) = lower(x.grp)
  union all select 'group renamed', 'Alden-Dean → Alden Dean', format('Alden-Dean %s, Alden Dean %s',
      case when exists (select 1 from property_groups where lower(name) = 'alden-dean') then 'exists' else 'absent' end,
      case when exists (select 1 from property_groups where lower(name) = 'alden dean') then 'exists (no rename)' else 'absent' end), 7
  union all select 'group renamed', 'West Main Street → West Main', format('West Main Street %s, West Main %s',
      case when exists (select 1 from property_groups where lower(name) = 'west main street') then 'exists' else 'absent' end,
      case when exists (select 1 from property_groups where lower(name) = 'west main') then 'exists (no rename)' else 'absent' end), 7
  union all select case when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = 'nova realty')
      then 'blocked' else 'group removed' end, 'Nova Realty',
    case when not exists (select 1 from property_groups where lower(name) = 'nova realty') then 'not there'
         when exists (select 1 from perm_scope s join property_groups g on s.kind = 'group' and s.ref = g.id::text where lower(g.name) = 'nova realty')
         then 'sets someone''s property limit: the migration stops' else 'removed' end, 7
)
select section, item, detail from out order by ord, section, item;

rollback;
