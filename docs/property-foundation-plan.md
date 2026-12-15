# One property foundation for every module

Owner's request (Dec 15 2026): every module gets the same base for properties. That base is the properties in Rent Manager and nothing else. A module can add its own groups, or split a property into smaller parts, but everything ties back to a Rent Manager property. Filters, groups and pickers work the same way in every module.

This file has four parts:

- the inventory of how each module handles properties today;
- the target model and the rules it sets;
- the plan, in phases, with what is done in this pull request;
- the rules every future module must follow, and how they are enforced.

ARCHITECTURE.md, section 2 ("Property scope"), still describes the scope model. This file is the plan for making every module use it the same way.

## 1. Inventory: how each module handles properties today

The database is in better shape than the code: 43 Rent Manager properties, all tied, plus 11 parts. Insurance, Leasing, Inventory and Violations already point at `properties.id`. The other tables reach a property in five different ways, and the code repeats the same work over and over.

### What each table stores (live, Dec 15 2026)

| Module | Table(s) | How the property is recorded | Ties to `properties` |
|---|---|---|---|
| Insurance | `policy_allocations`, `accrual_entries`, `claims`, `recommendations`, `policy_notices` | `property_id` → `properties` | all rows |
| Leasing | `leasing_units`, `leasing_leads`, `leasing_listings`, `leasing_offers`, `leasing_places` | `property_id` → `properties`. A unit is placed in a part. | units all; leads 135 of 273 (the rest came in with no property) |
| Inventory | `inventory_units`, `inventory_moves`, `inventory_run_lines` | `property_id` → `properties`. Always the Rent Manager property, never a part. | all rows |
| Compliance, violations | `compliance_vio_cases` | `property_id` → `properties` (not null) | all rows |
| Compliance, make-ready | `compliance_mr_cards`, `compliance_make_readies` | `property_id`, but set only by the full board read. Scope still goes by the AppWork id. | 1,038 of 1,154 cards |
| Compliance, AppWork | `compliance_work_orders`, `compliance_inspections`, `compliance_tech_inspections`, `appwork_tub_orders` | `property_id` **bigint = AppWork's id** (the same column name with a different meaning), plus the name as text | resolved only at read time, through `property_links` |
| Compliance, move-outs | `compliance_move_outs` | location + Rent Manager **name** as text. Portfolio is text from a hard-coded list. The Rent Manager PropertyID is read and then thrown away. | by name at read time |
| Collections | `collections_cases`, `collections_reviews`, `collections_alloc_groups` | location + **short code** + name, as text snapshots. The Rent Manager PropertyID is worked out and then dropped. | by short code (scope) or by name (filters) at read time |
| Collections | `collections_settings.excluded_properties` | `"location:PropertyID"` strings | none |
| Payroll | `payroll_properties`, `payroll_units`, `payroll_manager_assignments`, `payroll_invoice_targets` | its own **short name** list, imported from the Payroll Listing spreadsheet. Portfolio, building and Rent Manager name are free text. | `payroll_properties.property_id` is empty on all 49 rows. The mapping lives in `property_links` and again in `payroll_rm_mappings`. |

One property can have four identities in Payroll: `property_links`, `payroll_rm_mappings`, the unused `payroll_properties.property_id`, and the unused `properties.payroll_short_name`.

### Groups, portfolios and locations

| Where | What "portfolio" means |
|---|---|
| Insurance, Make-ready, Violations, Leasing, NTQ register, permissions | `property_groups` with kind `portfolio` (8 groups) |
| Compliance move-outs, Collections performance | A hard-coded list of codes and name rules (`portfolioOf` in `lib/compliance-core.ts`, copied into `lib/collections-dashboard.ts`) |
| Payroll setup, insights, commission | `payroll_properties.portfolio` free text (10 values) |
| Payroll approval page | Payroll location labels, plus a hard-coded department → portfolio map |
| Inventory billing | "a portfolio inside a location" (`inventory_rm_customers`), unrelated to the others |

A part sits in its parent's groups, but five different pieces of code work that out:

| Code | Keyed by | Levels |
|---|---|---|
| Insurance Policies | name | one level |
| Insurance Analytics | name | one level |
| Compliance (`unitScope`) | id | one level |
| Leasing | id | up to 10 levels |
| Collections (`groupingOf`) | (location, lower-cased name) | parts never inherit |

The database scope (`scoped_property_ids_for`) goes down through every level.

Locations are hard-coded in four places: Compliance `LOCATIONS` (17/12/3), the Collections import, the dashboard and performance. Collections stores `location_name` as text in two spellings, so its location filter shows Carriage twice.

### Filters and pickers

No module shares a property loader, a property filter or a group resolver with another. The repo has about 25 separate `from('properties')` loaders. Group membership is read in 8 places. Around 20 property filters come in six styles:

- a single select with optgroups;
- a segmented control plus a select;
- plain selects;
- MultiSelect with counts, which the NTQ register already does well;
- a checkbox list;
- URL selects.

The keys differ too: the property name (Insurance, Claims, Worklist, move-outs, Violations, the Collections filters), the id (Recommendations, Make-ready, Leasing), or the short code (Payments, Legal). "Name under its parent" is written three ways. The words for "no filter" vary between "All properties", "Every property" and "Everything".

### Sub-property concepts

There are four ways to describe part of a property:

- parts (`properties.parent_property_id`);
- `buildings` (100 rows, 17 of them under parts, with no editing screen);
- `leasing_places` (a street address);
- `payroll_units.building` (free text).

A Leasing unit can carry a `building_id` and a `place_id` that disagree.

### Units

Rent Manager units are copied twice:

- **`leasing_units`**: every two hours, full detail, placed in a part.
- **`inventory_units`**: every morning, names only, always the top property.

Compliance borrows `leasing_units`. Payroll keeps its own `payroll_units`, which holds Fingercheck job codes with Rent Manager unit names as text. Make-ready and move-outs read units from Rent Manager again.

### Leaving properties out

Four separate ways:

- Collections `excluded_properties` and `performance_excluded_properties`, plus a hard-coded `EXCLUDE_PROPS` substring list;
- Leasing `hidden_property_ids`, a uuid array with no foreign key;
- the `inventory_excluded` table;
- Compliance `EXCLUDE_PROPS`.

Most of them repeat what `rm_properties.is_property` already says.

### Bugs found on the way

- Leasing auto-replies ignore a hidden property's parts (`lib/leasing-autoreply.ts`). A unit in a part of a hidden property can be suggested.
- A lead whose property is a part gets no agent: agent coverage is matched on the exact id in four places.
- Collections' NTQ register can never put a case in a group that holds a part. A Rent Manager rename breaks its grouping until the case is refreshed, and cases are never refreshed.
- Compliance move-outs scope goes by name: a rename in Rent Manager hides older rows from people limited to that property.
- Inventory reads properties without checking `active`. Units at a location left out are never marked gone.
- `refreshCard` adds a make-ready card with no `property_id` until the next full read.

## 2. The target model

### The foundation (owned by no module)

1. **Rent Manager properties are the base.** `rm_properties` mirrors Rent Manager: location + PropertyID, never mixed across locations. Each real one is exactly one top-level row in `properties` (already enforced by `properties_source` and rule 9).
2. **Parts split a property.** A part is a `properties` row with `parent_property_id`, at any depth, always under one Rent Manager property. A part may also be tied to a Rent Manager property of its own. `buildings`, `leasing_places` and Payroll's building text become parts, or point at one (phase 4).
3. **Groups gather properties.** `property_groups` (kind `portfolio`, `location`, or the module's own kinds) with `property_group_members`. A group that holds a property holds all its parts, at every level. This is the same rule the scope already uses, so filters and permissions agree.
4. **Every record names its property by `property_id → properties`.** That is the Rent Manager property, or the part when the record is known to sit in one. An outside system's own key (an AppWork id, a Payroll short name, a Rent Manager short code or name) can be kept beside it as `aw_property_id`, `payroll_short`, `property_short` and so on, but it never decides scope, filters or grouping.
5. **One resolver turns outside keys into a property**, in the database and in code:
   - `private.property_for_rm(location, rm_property_id | short code | name)`, matching the location first;
   - AppWork and Payroll keys go through confirmed `property_links`.
   
   A trigger on each table fills `property_id` from the row's outside key, so no write path can miss it.
6. **One reader and one filter in code.**
   - `lib/property-foundation.ts` (pure, `npm run test:property-foundation`) builds the tree: each property's Rent Manager property, its parts, its path, its label, its location, its short code, and its groups including inherited ones. It also holds the matching and option rules.
   - `lib/property-foundation-load.ts` reads it once per request, with the person's own session.
   - `components/ui/PropertyFilter.tsx` is the one filter bar: location, portfolio, group, property. It is a MultiSelect with counts, and each list offers only what has rows under the other filters (the NTQ register's rule).
   - Picking a property includes its parts.
   - Every page's property filter, picker and group-by uses these pieces.
7. **Scope stays one rule:** `property_ok(property_id)`. The six key types in `my_property_scope` (ids, locations, Rent Manager codes, Rent Manager names, AppWork ids, Payroll short names) shrink to one as each table moves over.
8. **Leaving properties out is one model** (phase 4): `property_exclusions (module, location_id | property_id | unit_id, reason)`, applied downward through parts, with `rm_properties.is_property` as the portal-wide "not a building".

## 3. The plan

### Phase 1: the foundation and the first modules on it (this pull request)

- **Database.** `scripts/sql/2027-01-23-property-foundation.sql`, tried first on the test project:
  - `private.property_for_rm(loc, rm_property_id, short, name)` and `private.property_for_appwork(aw_id)`;
  - `property_id → properties` with a trigger that fills it, and a backfill, on:
    - `collections_cases`, `collections_reviews`, `collections_alloc_groups`;
    - `compliance_move_outs` (also gains `rm_property_id`, `rm_unit_id`);
  - a trigger that keeps make-ready cards' `property_id` filled on every write, not only on the full read;
  - when a link or tie changes, the rows it covers are stamped again.
- **Code.**
  - `lib/property-foundation.ts` and its loader, with tests;
  - `components/ui/PropertyFilter.tsx` in the design system and the `/design` gallery;
  - the NTQ register, the list beside a case and Compliance's Make-ready and Violations filters move onto it;
  - Collections' `groupingOf` keys on `property_id`, and parts inherit their parent's groups at every level;
  - the Leasing bugs are fixed: hidden parts in auto-replies, and agents on parts.
- **Enforcement.**
  - `npm run check:properties` (in CI) refuses a new hand-written property loader, group-membership reader, part-tree walk, or hard-coded location or portfolio list outside the foundation. Its allowlist only shrinks.
  - `check-security.sql` rule 9 also refuses a table that names a property by text or by another system's id with no `property_id` beside it. The tables still to move are listed with their phase.

### Phase 2: scope and the remaining text-keyed reads (next session)

- Collections and move-outs scope moves from `rm_code_ok` / `rm_name_ok` to `property_ok(property_id)`, in two steps: the writers and backfill (done in phase 1), then the policies. Performance's part moves from names to ids.
- The AppWork tables:
  - rename the bigint `property_id` to `aw_property_id`;
  - add `property_id uuid` filled by the trigger;
  - move scope to `property_ok`;
  - drop rule 9's AppWork exemptions;
  - the readers change in the same pull request.
- Every remaining filter moves onto `PropertyFilter`, keyed by id: Insurance Policies, Analytics, Claims, Worklist, Buildings and Recommendations; Collections Review, Payments, Legal and Performance; Compliance Move-outs; Leasing Units, Offers and lead pickers; Inventory Activity.
- Every property picker in a form shows parts the same way ("Part — under Property").
- Hard-coded location and portfolio lists are replaced by `rm_properties` locations and `property_groups`. Move-outs' and Performance's hard-coded portfolios change what the morning email groups by, so this needs the owner's sign-off (see questions).

### Phase 3: Payroll on the foundation (money; its own pull request, with replayed runs)

- `payroll_properties.property_id` filled from the confirmed links. A Payroll short name becomes an alias of a portal property; the four mappings shrink to one (`property_links`).
- `payroll_rm_mappings` kind `property` is read from `properties.rm_property_id`.
- Portfolio text becomes `property_groups` membership. Building text becomes parts.
- `payroll_invoice_targets.short_names` becomes property ids.
- Old runs, postings and cached results keep their short names. A run must still read as posted, so it is never posted twice: replay every stored run before and after, and the totals must tie to the cent (`npm run test:replay`).
- Hartford Towers: see the questions below.

### Phase 4: one unit list, one exclusion model, one sub-property model

- One Rent Manager unit mirror. `leasing_units` becomes the shared `rm_units` (one placement rule, a stored top property), and `inventory_units` and the extra Rent Manager reads in make-ready and move-outs go.
- `property_exclusions` replaces the four ways of leaving properties out.
- `buildings` and `leasing_places` become parts, or point at one. The group editor moves out of Insurance › Setup to Administration › Properties, beside the ties, since every module and every permission limit uses the groups.
  - **Buildings: done for Insurance** (owner's answer, Dec 15 2026; `scripts/sql/2027-01-26-insurance-buildings-to-parts.sql`, dry run `scripts/sql/plan-2027-01-26-insurance-buildings-to-parts.sql`). A building whose name only repeats its property's (or the part's own words, or the property's street) is dropped: the property is the building. Every other building is a part named "Property - building", with its units and city, keeping the building's id. Insurance's cost by building reads parts (`v_building_cost`: the parts under a property that carry units and have none below them; a property never split is one building), and Setup lists parts, not buildings.
  - **Leasing places: moved by the same migration.** A place whose street is a new part's building (or sits in its number range) at the same Rent Manager property points at the part. Leasing's place sync still writes the unit's property back (`lib/leasing-places.ts`), so Leasing must place units by part before the next sync keeps it.
  - **Still reading `buildings`:** Leasing's unit placement (`lib/leasing-units.ts`, `leasing_units.building_id`; a building's part has the building's id), Payroll's overview count (`app/payroll/page.tsx`) and the Leasing seed. When they have moved, a later migration drops `buildings`.

## 4. Rules for every future module (enforced)

A new module, page, table or import that touches a property:

1. **Names the property by `property_id → properties`.** Never a property list of its own. An outside key may sit beside `property_id`, filled by the shared resolver trigger. *Enforced by* `check-security.sql` rule 9.
2. **Never creates a top-level property.** Rent Manager does that, and Administration › Properties ties it. A module that needs finer pieces adds **parts** under the Rent Manager property. *Enforced by* the `properties_source` trigger.
3. **Groups with `property_groups`**, using its own `kind` if it needs one. Never a text portfolio column or a hard-coded list. *Enforced by* `check:properties`.
4. **Reads properties, parts and groups through `loadPropertyFoundation`.** Filters with `PropertyFilter` and `matchesPick`. Labels with `propertyLabel`. *Enforced by* `check:properties`, whose allowlist only shrinks.
5. **Follows the property limit with `property_ok(property_id)`**, in a restrictive `<table>_scope` policy. *Enforced by* rule 8.
6. **Reads Rent Manager locations from `rm_properties`**, never a hard-coded id list, and never carries an id across locations. *Enforced by* `check:properties`.
7. **Leaves properties out through the shared exclusion model** once phase 4 lands. Until then, reuse `rm_properties.is_property` and add nothing new.

## 5. Questions for the owner

These don't block phase 1.

1. **Hartford Towers (Rent Manager location 14).** Payroll bills five of its properties: HT, OT, TT, 296 and 749, about 500 units. In Administration › Properties they are marked "not a property", and AppWork's Hartford Towers and Tov Towers are too, which covers 252 work orders. Should they become portal properties? Until they are, nothing at them can be filtered or limited by property.
2. **Portfolios in the morning collections email and on move-outs.** Today they come from a hard-coded list. Moving them onto the portal's portfolio groups changes how the figures are grouped. OK to switch, and are the groups right as they stand?
3. **Buildings vs parts.** May every `buildings` row become a part, so there is one way to split a property? Insurance's building cost report would then read parts. *Answered Dec 15 2026: yes; a building that repeats its property's name is dropped. Done for Insurance (phase 4 above).*
4. **Collections in a part.** Carriage-Regency is one Rent Manager property split into parts. Should Collections place each tenant in its part by the unit's address, the way Leasing does, so a portfolio holding only a part shows its cases?
