# One portal: the consistency plan

Owner's request (Dec 15 2026): the portal was built in phases, and each phase grew its own rules and structures. Properties were the first example (`docs/property-foundation-plan.md`). This plan covers everything else: every place where two modules do the same job in two ways.

It comes from a read-only sweep of every module, page and function, done in five parts:

1. Dates and money.
2. Rent Manager and the other systems.
3. People, settings, email and jobs, and statuses.
4. Lists, filters, exports, saving and data loading.
5. Units, tenants, files, history, notes, search and Home.

Each finding below is either a **bug** (something wrong today) or a **split** (two ways of doing one job). For each job, the plan names the **one way** and the **check that keeps it**.

## 1. The rule for every module, now and future

A module builds on the shared foundation and adds only what is its own. When a module needs something the foundation lacks, it adds it to the foundation first, for everyone. It never makes a private copy.

| Job | The one way | Kept by |
|---|---|---|
| Properties, parts, groups, locations, property filters | `loadPropertyFoundation`, `<PropertyFilter>`, `matchesPick`, `propertyForRm` (`docs/property-foundation-plan.md`) | `check:properties` (including `own-filter`, a property drop-down built by hand); `check-security.sql` rule 9 |
| Today, business days, dates in words | `todayNY`, `dayWords`, `fmtDate` (`lib/dates.ts`, `components/ui/format.ts`) | `check:consistency` `utc-today` |
| Money | integer cents, shown with `fmtMoney` (brackets for negatives; zero is `$0`, never a dash) | `check:consistency` `own-money` |
| Links in emails and messages | `portalUrl()` (`lib/portal-url.ts`), never the request's address | `check:consistency` `own-portal-url` |
| A list longer than 1,000 rows | `readAll()` (`lib/supabase/read-all.ts`). Supabase stops at 1,000 rows whatever `.limit` asks for | `check:consistency` `row-cap` |
| A server action's answer | `Result` from `lib/actions.ts`: `{ ok: true, message? }` or `{ ok: false, error, field? }`. A guard returns it too; nothing throws across the action boundary | `check:consistency` `own-result` |
| Running an action from a page | `useRun` (`lib/useRun.ts`): toast, plain-English error, refresh, field errors, optimistic updates | `check:consistency` `module-hook` |
| A scheduled job's door | `cronRefusal(req)` (`lib/cron-auth.ts`), constant-time | `check:consistency` `own-cron-check` |
| Files on a Rent Manager history note | `historyFiles` / `historyFileBytes` (`lib/rm-history-files.ts`): every file of every note | `test:collections` |
| A new table | RLS, grants, a part in `lib/permissions/pages.ts`, `property_id` when it names a property, a change-log trigger | `check-security.sql`, `check:permissions` |

Each check's allowlist (`scripts/consistency-allowlist.json`, `scripts/property-allowlist.json`) holds what is left from before. It can only shrink. A new module starts with nothing on it.

## 2. What was found, and the fix for each

### A. Bugs fixed first (done on this branch)

**Leasing**
- Leasing read only the last file of a multi-file prospect note, so signed papers could be missed. It now uses the shared history-files reader.

**Email links**
- Renewal and notice emails, and the Collections morning email, built their links from whatever address called the job.
- Two Collections actions fell back to `https://` with an empty host.
- All of them now use `portalUrl()`.

**Payroll date**
- Payroll's "today" (`todayISO`) used the server's UTC clock, so after about 7 PM New York time the payroll page judged against tomorrow.

**Scheduled jobs**
- Each of the 16 scheduled job routes compared the secret by hand, and not in constant time. They now share `cronRefusal`.

**Property foundation (phase 1)**
- Collections, Compliance and Leasing now use the one property foundation.
- Hartford Towers and its four sister properties are tied to their Rent Manager properties and marked not managed.

### B. Workstreams

Each workstream is its own branch and pull request. They are split by module so they don't edit the same files. Each one applies every standard in section 1 to its own module and shrinks the allowlists.

**B1. Insurance (policies, claims, renewals, recommendations, analytics, manage)**

Bugs:
- Reads with `.limit(20000)` or `.limit(5000)` stop silently at 1,000 rows. That affects `policy_allocations_seen`, `v_history`, `v_building_cost`, `policies_seen`, `policy_links` and `buildings`, so property filters can lose policies. Move them to `readAll`.

Splits:
- Policy, claim, recommendation, worklist and analytics property drop-downs become `<PropertyFilter>`.
- 13 hand-written tables on the policy and renewal pages become `DataTable`.
- Hand-made empty blocks become `<Empty>`.
- Recommendations' "assigned to" is typed text; it becomes a person picker.
- `revalidatePath('/history' | '/worklist')`, both redirects, become the pages they lead to.
- Claims history moves onto `Timeline`.

Security:
- Claim files sit in the `policy-documents` bucket under policy permissions. Split the read and upload policy by path: `claims/` needs Claims, `recs/` needs Recommendations.
- `signedDocumentUrl` checks the path against a document row.

**B2. Payroll**

Bugs:
- The reviewer and approver emails go to `payroll_settings.review_email` and `tovi_email`. They should go to whoever holds the job on Permissions › Jobs.
- `firstName` turns "Last, First" into the last name.
- The Exceptions location drop-down becomes `<PropertyFilter>`.

Splits:
- Local money formatters, about 15 of them, become `fmtMoney`.
- A zero amount shown as a dash shows `$0` (`TimeCard`, `RunGuide`).
- `payroll_settings` holds AppWork painters and the tub tech, which are Compliance's setup, plus Rent Manager bank caches. Each moves to the module that owns it.

Done on `claude/sweep-payroll`: the reviewer and approver emails go to the job holders (`payroll_job_holders()`, `lib/payroll-jobs.ts`; the old setting answers only while a job has nobody), one `firstName`, the `own-money` and `own-result` findings, `<Empty>`, Insights' filters remembered. Left: the Exceptions location drop-down (Payroll billing locations, not properties, until phase 3 of the property plan) and the notice list (`notify_email`, several addresses; whether the Run preparer job joins it is the owner's call). The Overseer's "copied when a step stalls" is built here too (owner, Dec 15 2026): `lib/payroll-stalls.ts`, sent once per stall by the payroll watcher.

The move of what `payroll_settings` holds for others (plan only; nothing moves until Compliance's and the shared session's work has merged, since both touch these keys):

| Keys today | Read and written by | Moves to | How |
|---|---|---|---|
| `appwork_paint_painters`, `appwork_paint_since`, `appwork_paint_run_until` | `lib/appwork-paint.ts` (Compliance's AppWork paint; Payroll reads the paint pay off it) | `compliance_settings` (or one `appwork_settings` row owned by Compliance in `lib/permissions/pages.ts`) | 1. a dated migration creates the table with RLS (read: View on any part that shows paint; write: Edit on Compliance's AppWork setup) and copies the three rows; 2. `appwork-paint.ts` reads the new table first, `payroll_settings` second, for one release; 3. a second migration deletes the old rows once live has read the new ones. |
| `appwork_tub_tech`, `appwork_tub_since`, `appwork_tub_pull`, `appwork_tub_history` | `lib/appwork-tubs.ts` | the same table | as above. `appwork_tub_pull` and `appwork_tub_history` are a job's run log, not setup: they go to the shared run log (B6, "one run log shape") rather than the settings table. |
| `rm_bank:<location>` | `app/api/cron/payroll-watch` writes; `lib/payroll-guide.ts` reads | a Rent Manager cache owned by the shared Rent Manager service (B6), keyed by location and payee, with `checked_at` | Each location's row is a cache of Rent Manager's own answer, so nothing is copied: the new table starts empty and the watcher fills it within a week (it refreshes a row older than 7 days). Until then `payroll-guide` reads either. Kept per location, never carried across (each location is its own database). |

After the move, `payroll_settings` holds only Payroll's own keys, and a line in `check:consistency` refuses a `payroll_settings` read of a key outside Payroll's list.

**B3. Collections**

Bugs:
- The case keeps Rent Manager's `UnitID` (`rm_unit_id`), which the morning run used to throw away. This is needed to place cases in parts.
- The morning digest counts with `casesToday`, the same rule as Collections Today, Home and the menu. Today it can say fewer.
- The open-cases load is copied in `module-status` and `home-queue`; both use one loader.
- `once()` sends before it records. It should claim first, like Payroll's `payroll_notifications_sent`, so an email can't go twice.

Splits:
- Payments, Performance, Review, Court and the case list's location drop-downs become `<PropertyFilter>`.
- "All …" becomes "Every …".
- `useAct` becomes `useRun`.
- Raw JSON refusals on the letters and files routes become `downloadRefused`.
- The letters file name uses New York's date.

Storage:
- `collections-docs` gets a delete policy, so a wrong tenant's NTQ can be removed, plus a size and type limit.

**B4. Compliance (move-outs, make-ready, violations, technicians, AppWork)**

Splits:
- Compliance imports Collections' `useAct` in 8 places. That breaks the module rule; it moves to `useRun`.
- Make-ready and move-out portfolio, property and group drop-downs become `<PropertyFilter>`.
- "Clear" becomes "Clear filters".
- The "Show" tabs become `Pills`.
- Violations keeps notes in two places (the `notes` column and `note` events); they become one.

Bugs:
- `compliance_mr_cards` and `appwork_rm_units` are read with no paging and grow past 1,000 rows. Move them to `readAll`.
- One run at a time: Compliance checks then inserts, so two runs can start together. Guard it with a unique index.

**B5. Leasing and Inventory**

Bugs:
- Home counts Leasing leads differently from Leasing Today. Both should use `leadTodo`.
- `leasing_leads`, `leasing_showings` and `leasing_units` reads with `.limit` over 1,000 move to `readAll`.
- The Leasing inbox runs every 5 minutes with no one-run guard.
- The Inventory weekly email: one failed address stops the rest. Its subject shows a raw date, and its footer says "portal".

Splits:
- `components/leasing/useAct` becomes `useRun`.
- Raw `r.error` shown in an `<Alert>` passes through `plainError`.
- Delete dialogs become `<Confirm>`.
- Leasing and Inventory get menu status panels and a place on Home.
- Filters that are not remembered get `useSticky` (Appliances, Renters told, Activity).

**B6. Shared services (no module's pages)**

Notify:
- One `recipients(jobKey)` from `job_assignments`.
- One email `shell(module)` that names every module (Inventory and Leasing included).
- One `sendOnce`, which claims and then sends.
- One run log shape with a one-run guard.

Jobs:
- The Overseer's "copied when a step stalls" and the Inventory lead's "morning email" either get built or are taken off the Jobs screen.

Change log:
- Each change is filed under its section by the permission catalog's table owner, not by name prefix. Today `appwork_*`, `rm_properties`, `properties` and `buildings` land under Insurance.
- A change-log trigger goes on every table people edit. Today some have none: `rm_properties.is_property`, `leasing_unit_types`, `leasing_lead_rm`, `compliance_vio_docs`, `inventory_documents`, tub and paint pay.
- A `check-security.sql` rule keeps this.

Rent Manager:
- One list of locations, with "not managed".
- One property manager lookup, from the unit's field or else the property's.
- Paging and retry live in `rm-client`, not in Collections' dashboard.
- Kill switches for Telebroad SMS and Gmail sending, like `RM_ENABLE_POSTING`.
- One AppWork HTTP client.

States:
- `lib/states.ts`: one set of meanings (open, in progress, waiting, needs you, blocked, done, cancelled, failed), each with its colour. Every module maps its own words onto it.
- "mute" becomes "neutral".
- One spelling: "cancelled".

#### B6: what was built, and each module's follow-up

Built on `claude/sweep-shared` (shared `lib/`, Administration and the database only; no module's pages were changed). Each module adopts these in its own branch.

**1. No longer managed** (owner, Dec 15 2026: "we no longer manage that property so it will be dead anyways and will need the option to exclude it from everything").
- Administration › Properties has a card *Status*: one choice per Rent Manager property, Managed, Insurance only or No longer managed (`properties.status`, 2027-01-30). It needs Edit on the property list (`insurance.lists.properties`), asks before leaving Managed, and the change log records it. The same card sets *Counts under* (another Rent Manager property in the same location; permissions managers only).
- The foundation says it everywhere: `PropertyNode.status` and `managed` (true only for Managed, for the property and every part under it), `statusOf`, `managed(f, id)`, `onlyManaged(f, rows, idOf)`, and `pickerChoices` leaves the others and their parts out. `excludedFrom` leaves Insurance only and No longer managed out of every module but Insurance; Insurance keeps any property it insures (owner, Dec 15 2026), and its picker offers Insurance only and the company's own. Every location in `f.locations` says `managed` (false when every property in it is no longer managed); `locationsOf(f, { managedOnly })` is the one list of locations.
- The four older exclusions, and how each moves:
  - **Collections setup's excluded properties** (`collections_settings.excluded_properties` and `performance_excluded_properties`, picked from Rent Manager read live in `app/collections/setup/page.tsx`): a property that is simply no longer managed is switched off on Administration › Properties instead, and the morning run, the digest, Performance and the dashboard leave out `!managed(f, property_id)`. What stays in Collections setup is only what is Collections' own choice about a managed property (none known today: **question for the owner**). Setup stops reading Rent Manager live and uses the foundation's list. *Collections session.*
  - **Compliance**: `exclude` on Technicians setup is a list of people, not properties, and stays. The property exclusion is `EXCLUDE_PROPS` in `lib/compliance-core.ts` (the management company's own properties, matched by name). Those are Rent Manager entries marked *not a real property* (`rm_properties.is_property = false`) or switched to no longer managed; the move-out and make-ready runs leave out `!managed(...)` and drop the name list. *Compliance session.*
  - **Inventory's `inventory_excluded`** (location, property or unit): a whole location or property that Nova no longer manages becomes the switch; a single unit, or a property Nova manages but does not stock appliances for, stays as Inventory's own list. `lib/inventory-scope.ts` checks `managed` first. *Leasing and Inventory session.*
  - **Payroll's `not_a_property` links** (`property_links.status`): these say an AppWork or Payroll *name* is not a property at all, which is a different fact; they stay. A link confirmed to a property that is no longer managed is left out of Payroll's per-property bills by `managed`. *Payroll session.*

**2. The change log.**
- Sections come from the permission catalog's owner of each table (`changeLogSection`, `changeLogSectionSql` in `lib/change-log.ts`), and the database's `private.change_log_section` is generated from it (`scripts/sql/2027-01-26-shared-change-log.sql`; `npm run test:permissions` checks the newest migration holds it word for word). Tub and paint pay are Payroll's; properties, Rent Manager's property list, buildings and groups are Administration's. A table given to another part needs a new migration with the regenerated function.
- New change-log triggers (`private.log_keyed_changes`, which also records the row's key on an update): `rm_properties` (`is_property`), `property_group_members`, `property_links`, `job_assignments`, `appwork_tub_jobs`, `appwork_paint_jobs`, `payroll_settings`, `payroll_rm_mappings`, `payroll_rm_gl_overrides`, `leasing_unit_types`, `leasing_lead_rm`, `compliance_vio_docs`, `inventory_documents`, `inventory_rm_postings` (not its amounts), `ai_settings`, `rec_settings`, `coverage_standards`, `exclusions`, `sublimits`, `notice_conditions`, `policy_coverage_terms`, `finance_agreement_policies`. They log only what a person changed, never the syncs' and readers' progress columns.
- The rule: `check-security.sql` rule 15 and the weekly check's rule 13 fail any table signed-in people can write that has no change-log trigger and no line on `private.change_log_exempt` saying why. Its group `to_review` is what was there before and only shrinks: Insurance (`broker_emails`, `claim_documents`, the `quote_*` tables, `rec_submissions`, `rec_submission_items`, `recommendation_documents`, `renewal_learnings`, `renewal_tasks`), Collections (`collections_cycles`), Leasing (`leasing_research_threads`), Payroll (`payroll_approvals`, the `payroll_ctsavings_*` tables, `payroll_exception_reviews`, `payroll_review_confirmations`, `payroll_review_rows`, `payroll_run_inputs`). Each module gives each a trigger or moves it to a reasoned group, in a migration.

**3. One way to send** (`lib/notify/`).
- `recipients(db, jobKey)`: whoever holds the job on Permissions › Jobs. `sendOnce(db, key, to, send)`: claims each address in `notify_sent` first, gives the claim back when its send fails (`scripts/sql/2027-01-26-shared-notify.sql`). `mailModuleLabel`: every email's footer names its module, Leasing, Inventory and Administration included.
- Adopted in the weekly security check and the Collections Dashboard's morning email. Follow-ups:
  - *Collections*: `once()` in the morning run moves to `sendOnce` (claim first).
  - *Leasing and Inventory*: the Inventory weekly email uses `recipients(db, 'inventory_lead')` and `sendOnce` (one failed address no longer stops the rest), and `public.inventory_lead_recipients` can go. `public.security_check_recipients` goes once nothing calls it.
  - *Payroll*: the reviewer and approver emails read `recipients` instead of `payroll_settings.review_email` and `tovi_email` (B2). `recipientsOf` (`lib/payroll-notify.ts`) drops a bad address without a word; it moves to `emailList` and says which it refused. `payroll_notifications_sent` can stay (it is per run) or move to `notify_sent`.
- Email checks: `isEmail` and `emailList` (`lib/notify/address.ts`) replace the pattern typed again in `lib/actions.ts` (invitations, reset), `lib/payroll-review-actions.ts`, `lib/payroll-approval-actions.ts`, `lib/collections-actions.ts`, `lib/leasing-core.ts`, `lib/leasing-zillow.ts` and `lib/compliance-violations-core.ts`.
- Permissions › Jobs now says what really happens: the Overseer gets the weekly security check and the Collections Dashboard's email; the Inventory lead gets the Monday email. The two promises that had no code are questions for the owner (below).

**4. Rent Manager and other systems.**
- One list of locations: `f.locations` / `locationsOf(f, { managedOnly: true })` from `rm_properties`. The hand-kept lists to replace: `LOCATIONS` (`lib/compliance-core.ts`), `RM_LOCATIONS` (`lib/collections.ts`), `DASH_LOCATIONS` (`lib/collections-dashboard.ts`), `DEAD_LOCATIONS` (`lib/payroll-exceptions.ts`), the live `Locations` reads in `app/collections/setup/page.tsx` and `lib/inventory-watch.ts`, and the location lists built from properties in `lib/leasing-sync.ts` and `lib/leasing-inbox.ts`. The dashboard's three locations with their report names stay a Collections setting.
- One property manager lookup: `rmManagers(rm, loc, unitIds?)` and `pmOf` (`lib/rm-managers.ts`): the unit's Property Manager field, else the property's manager; Rent Manager's "not a valid …" placeholder is nobody. Callers to move: `managersFor` / `unitManagers` / `propertyManagers` (`lib/collections-rm.ts`), `unitManager` (`lib/collections-dashboard.ts`), and the move-out run's unit read (`lib/compliance-run.ts`).
- Paging and retry: `rmGetWithRetry` and `rmReadAllById` (`lib/rm-client.ts`). The dashboard's `getWithRetry` and `keyed` become imports of these (*Collections*).
- Switches (`lib/env-flags.ts` `flagOn`): `TELEBROAD_ENABLE_SMS` and `GMAIL_ENABLE_SEND` are new and **on unless set to `false`**, so nothing that sends today stops without the owner deciding. `RM_ENABLE_POSTING`, `FINGERCHECK_ENABLE_WRITES` and `APPWORK_ENABLE_ORDERS` are listed there too and keep their own checks (off unless `true`).
- AppWork's two clients were not merged: `lib/appwork.ts` is AppWork's API (two tokens), `lib/appwork-board.ts` signs in to AppWork's own web app with a session to read the make-ready board, which the API doesn't have. Different host, sign-in and answers; one would not replace the other.

**5. States** (`lib/states.ts`, DESIGN.md, `/design`): eight meanings, each one tone; `stateOf(map, key)`; Badge takes `mute` as `neutral`; "cancelled" in shared text. Each module maps its keys: Insurance (renewal steps, recommendations' `not_started`/`in_progress`/`info_requested`/`completed`, notices), Payroll (run steps, the reviewer's marks), Collections (case stages; the reinstatement letter and call guide say "canceled", which changes with the module's text), Compliance (make-ready, violations' stages, move-outs), Leasing (lead stages, showings), Inventory (documents, runs, postings), and the menu status panels.

**6. Settings** (`lib/settings.ts`): `readSettings(sb, table, defaults)` and `saveSettings(sb, table, patch)` for the eight one-row tables, each keyed its own way once (`SETTINGS_TABLES`). Reads to move: `lib/inventory-rm.ts`, `lib/inventory-run.ts` and the `inventory-weekly` job (no row named), and each module's settings page and actions.

**The owner's answers (Dec 15 2026).**
1. *No longer managed* is on Administration › Properties, over a live read of **every** Rent Manager location and all its properties (the morning read asks Rent Manager for its locations; nothing is kept by hand). Done here.
2. **Leaving one property or one unit out of one module**: one shared table and one helper, in the property foundation. Done here (below); each module adopts it in a follow-up.
3. Email and texting stay on: `TELEBROAD_ENABLE_SMS` and `GMAIL_ENABLE_SEND` stay on unless set to `false`.
4. No daily email for the Inventory lead (Inventory isn't finished).
5. The Overseer being copied when a step stalls is Payroll's to build (B2).
6. Collections doesn't need its own excluded-properties list once `module_exclusions` exists: Collections (B3) moves onto it after this merges, and each other module's allowlisted list goes the same way, one by one.

**Leaving a property or unit out of one module** (`module_exclusions`, `scripts/sql/2027-01-27-shared-module-exclusions.sql`).
- One row per module and property (with its parts), or per module and Rent Manager unit (UnitID in that property's own location). Modules: Insurance, Payroll, Collections, Compliance, Leasing, Inventory. A property left out of everything is *No longer managed* (or *Insurance only*, which Insurance still shows) instead.
- Read with the foundation (`loadPropertyFoundation` fills `f.exclusions`) and asked one way: `excludedFrom(f, module, propertyId, rmUnitId?)` (true too for a property not managed, in every module but Insurance), `keepFor(...)` for a list, `pickerChoices(f, { module })`, `exclusionsOf(f, module)` for a setup page.
- Written with `setModuleExclusion` (`lib/module-exclusion-actions.ts`): Edit on the property list, or on the module's own setup part (`MODULE_EXCLUSION_WRITER`: Payroll setup › Properties, Collections setup › Timeline, Compliance setup › Move-outs, Leasing setup › Inbox and targets, Inventory setup › Rent Manager). Logged under Administration; follows property limits.
- `check:properties` rule `own-exclusion` keeps each module's own list from growing: Collections' `excluded_properties` and `performance_excluded_properties`, Inventory's `inventory_excluded`, Payroll's `DEAD_LOCATIONS`, and `excludedProperty(...)` (Collections Dashboard, Compliance). Each module's follow-up moves its rows into `module_exclusions` (a migration), reads `excludedFrom`, and takes its files off the allowlist. A whole location Inventory leaves out becomes each of its properties.

**The property structure, edited in one place** (owner, Dec 15 2026; `scripts/sql/2027-01-28-shared-property-structure.sql`).
- Administration › Properties edits **portfolios and groups** (two kinds now: `portfolio` or `group`; `location` and the rest became `group`, and "Nova South" is a group) and **building breakdowns**: parts under a Rent Manager property or a part of one, each with its street addresses (`property_streets`). Nothing top-level is made there.
- A unit is placed in a part by its street (`partForStreet(f, propertyId, street)`, `streetKey`; the database's `private.street_key` is word for word the same, and both are Leasing's `normStreet`). A street belongs to one part of its Rent Manager property. *Leasing and Inventory follow-up:* `placeUnit` (`lib/leasing-units-core.ts`) moves from `buildings` names to `partForStreet`, and `leasing_units.property_id` is then the part.
- Deleting a part (`public.delete_property_part`, managers only) moves every record that points at it, in every table, up to its parent; its streets, group memberships of its own and module exclusions go with it.
- The owner's approved sheet becomes a migration with `npm run property:structure -- sheet.csv YYYY-MM-DD` (`scripts/property-structure-sql.mts`, tested in `npm run test:property-structure`): each row names its Rent Manager location and PropertyID, parts by their name path, groups with exactly their members, through `private.structure_part` and `private.structure_group`. A property not in the portal stops the whole migration.
- **Insurance's own properties** (agreed with B1 and the parent, Dec 15 2026; `scripts/sql/2027-01-29-shared-insurance-properties.sql`): `properties.source` is `rent_manager`, `part` or `insurance`, worked out by the `properties_source` trigger. Something bound on a building, lot or garage of a Rent Manager property is a part; something Rent Manager doesn't have yet is a top-level Insurance-only property, made only through `createInsuranceProperty` (`lib/property-structure-actions.ts`, Edit on Insurance's property list), with its Rent Manager location optional. It is refused when Rent Manager has that name in that location ("tie it instead"), and tied later on the same row, which then becomes `rent_manager`. It doesn't hold up the morning's additions, rule 9 doesn't count it as untied, and `pickerChoices(f, { rmOnly })` can leave it out. A part that Insurance records point at (allocations, accruals, claims, recommendations, notices) can't be deleted, only hidden: each part's premium is its own posted line. Property and part names are unique across the portal, so the owner's sheet names a part with its property ("Maple Court - Building A").
- **The owner's final structure** (Dec 15 2026) is `scripts/data/property-structure-owner.csv` (statuses, the company's own, not-a-property entries, one counts-under, 38 parts with their streets, 10 portfolios and groups, two renames and one removal), made into `scripts/sql/2027-01-31-shared-property-structure-owner.sql`. It is data only and replaces B1's earlier structure migration. A property with parts in the sheet keeps exactly those (`private.structure_only_parts`, same-named parts keep their ids; a part Insurance records point at is kept); every other Rent Manager property keeps none. A part row's `was` names the existing part it is, which is renamed and moved and keeps its id (`private.structure_rename_part`; West Main's "…St" parts become "…Street"). A part's name in the sheet is its whole path ("Carriage Condo > Forest & Hawthorne > 30 Forest Street"), any number of levels deep, so a property is "an umbrella within an umbrella" (owner, Dec 15 2026: Carriage owns everything; under it the Carriage condo and Willard Square; under those the Forest & Hawthorne, Woodland & Farmington and Gillett levels; under them the buildings; under the buildings the units; "the same structure for all others if applicable"). Carriage-Regency is: Carriage Condo (was "Carriage Condo unit") > Forest & Hawthorne (30, 34, 36, 44, 48, 50 Forest Street; 140 Hawthorne Street; 36 was "36 Forest St. Hartford, CT 06105"), Woodland & Farmington (382-390 Farmington Avenue; 1 and 7 Woodland Street) and Gillett (was "Gillette"; 69 Gillett Street); and Willard Square (was "Willard Square Condominium") > 34-50 Willard Street (was "34 Willard"; "50 Willard" goes and its units follow their street). The levels carry no streets; the buildings do, so every unit sits in its building, and one with no street stays on its property. The Forest & Hawthorne, Woodland & Farmington and Willard Square groups are removed: the levels replace them. Every other property is property > buildings > units. Picking any level, in any module, shows everything beneath it, and the property picker indents each level under the one above (`PickOption.depth`, `MultiSelect`). A part with Insurance records that would go stops the whole migration and names it with its record counts, for the owner to decide (none does in the owner's sheet: the levels with policies are kept); a part row may also carry its own `status` (`private.structure_part_status`), such as a part kept only for the policies bound on it as insurance only. Insurance only is in no portfolio or group (owner: "Insurance-only properties follow the same rules as the others, just not part of the portfolios and groups"): the database refuses the membership and takes whatever becomes insurance only out of its groups, the sheet refuses such a member row, the dry run lists the memberships that go, and the foundation gives it no groups. The database's property limit is left as it is (parent, Dec 15 2026): someone limited to a portfolio or group still sees the insurance-only parts of the properties in it (`private.scoped_property_ids_for` gives a member's parts), which is harmless because everyone with Insurance access sees the insurance-only properties anyway (owner). A status or counts-under row brings in a Rent Manager property the portal doesn't have yet from Rent Manager's list (`private.structure_bring_in`: Memphis, and 30 Evergreen Basement, which counts under #77). Then every unit is placed again by street, and Collections cases and reviews and Compliance move-outs follow their unit (`private.structure_place_again`, which needs the Collections session's `2027-01-26-collections-unit-parts.sql`). **Order:** `2027-01-27-shared-module-exclusions`, `2027-01-28-shared-property-structure`, `2027-01-29-shared-insurance-properties`, `2027-01-30-shared-property-status`, `2027-01-30-shared-structure-place-again` (the move-out step keyed on the table's own key, location and lease), the Collections session's `2027-01-26-collections-unit-parts`, then `2027-01-31-shared-property-structure-owner`; `check-security.sql` after. Before applying, `scripts/sql/dry-run-property-structure-owner.sql` (`npm run property:structure -- --dry-run`; SELECTs only, in a read-only transaction, needing none of the new functions) lists what is missing, blocked or needs a decision, each part reused, made or deleted with what points at it, and the units, cases, reviews and move-outs that would move.
- *Insurance follow-up (B1):* `/manage`'s group editor (`GroupManager`, `saveGroup` / `setGroupMembers` in `lib/actions.ts`) and its parts and buildings duplicate this; they move here or call `lib/property-structure-actions.ts`. How a property Insurance creates from what is bound ties back to Rent Manager is agreed with B1 (asked Dec 15 2026); the `properties_source` rule is unchanged.
- **The company's own** (owner: "assign on the permissions"): Administration › Permissions › The company's own marks a property or one unit as the company's own: a `module_exclusions` row with module `all`, written only with Edit on Property ties, and `excludedFrom` is true for it in every module. Nothing is seeded; the owner sets it on live.

### C. Foundations still to build (after B)

- **Units and tenants.** One `rm_units` mirror plus `unit_links` (AppWork unit, Payroll code), and `rm_tenants`. It replaces the separate unit syncs of Leasing and Inventory and `appwork_rm_units`. Violations stops reading Leasing's table.
- **Documents.** One `documents` table and one storage policy that resolves to the record's permission and property scope. One uploader and one signed-link lifetime.
- **Record history and notes.** One `v_record_history` (change log plus the module's events) drawn by `<RecordHistory>` on `Timeline`. A note is a history event, translated through `lib/translate.ts`.
- **Search.** Each module registers what it can be found by: leads, units, violations, appliances, employees, renewals.

## 3. Properties: the owner's four answers (Dec 15 2026)

1. **Hartford Towers.** Its five properties were added as Rent Manager properties, marked *not managed* (`active = false`). One switch, *No longer managed*, hides a property from every picker, filter, count, run and email in every module. It replaces the four separate exclusion lists.
2. **Collections email portfolios come from property groups.** Three changes:
   - 231 Farmington Avenue moves from "Nova South" to its group, SBM Portfolio.
   - "Alden-Dean" becomes "Alden Dean", and "West Main Street" becomes "West Main".
   - The "Nova South" line goes; its other members were already left out.
3. **Buildings become parts.** A building row that only repeats its property's name is dropped. A real sub-building becomes a part under its property (101-107 Vine Street → 101 Vine Street, 107 Vine Street). Leasing's street addresses point at the part they sit in.
4. **Collections cases sit in parts.** Each case is placed by its Rent Manager unit. Carriage-Regency's 219 cases split into Forest & Hawthorne, 50 Willard, 34 Willard, Gillette, Woodland & Farmington and 36 Forest St. The Willard Square portfolio then shows its 77 cases. They still count under Carriage-Regency, because a group holding a property holds its parts.
