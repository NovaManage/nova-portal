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
