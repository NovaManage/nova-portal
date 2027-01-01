# CLAUDE.md

Nova portal: one Next.js app with four modules (Insurance, Payroll, Collections, Compliance) for Nova Management. It computes money that is posted to Rent Manager and charged back to owners, and it holds payroll, tenant and owner data. Correctness and privacy come before speed.

This repository (`NovaManage/nova-portal`, public) started on Dec 2 2026 from the clean code of the private archive `NovaManage/Nova-Insurance-Tracker`, which keeps the history and the pull requests before then (the `#NN` numbers in docs refer to it). Work here; never push to the archive.

**Read `ARCHITECTURE.md` before changing anything.** It is the source of truth for modules, the security model, money rules, external writes, scheduling and database changes. This file covers how to work in the repo; it does not repeat the architecture.

## Stack

- Next.js 16 App Router, React 19, TypeScript (`strict` is off; don't turn it on as a side effect of other work).
- Supabase: Postgres, Auth, row level security. Clients in `lib/supabase/*`; the service-role client is `lib/supabase/admin.ts`.
- Hosted on Vercel (`vercel.json`, region `cle1`). Production URL comes from `portalUrl()`.
- Email through Nova's own SMTP via `lib/mailer.ts` only.
- AI through `lib/ai.ts` `ask()` only: it enforces the monthly cap, logs every call, and keeps answers inside a schema.
- Styling is plain CSS: tokens in `app/styles/tokens.css`, the design system in `app/styles/system.css` (`n-` classes) and `components/ui/` (React parts), documented in DESIGN.md and shown live at `/design`. There is no other stylesheet (the pre-system `legacy.css` is gone; `check:design` refuses any new one). **There is no Tailwind or shadcn.** Build pages from the system only; add anything missing to the system first. Don't add a CSS framework or component library without asking.
- Imports use `@/` from the repo root.

## Commands

```bash
npm run dev            # local dev server
npm run build          # production build; run before pushing UI or route changes
npx tsc --noEmit       # type check
```

Tests are plain Node scripts in `scripts/test-*.mts`, one npm script each. Run the ones covering what you touched; for any money logic, always run its suite:

| Area | Command |
|---|---|
| Insurance accruals | `npm run test:accrual` |
| Insurance renewals (steps, exclusions, binder check, package/split) | `npm run test:renewal` |
| Insurance cost by building (leaf parts, split by placed units, to the penny) | `scripts/sql/test-insurance-building-cost.sql` on the test database (rolled back; CI's `permissions` job runs it) |
| Insurance past policies (for the record; link and date rules) | `npm run test:past-policy` |
| Payroll engine / GL | `npm run test:engine`, `npm run test:gl` |
| Payroll approval page (pay types, time cards) | `npm run test:approval-paytypes` |
| Fingercheck | `npm run test:fingercheck` |
| Rent Manager posting | `npm run test:rm`, `npm run test:rm-batch`, `npm run test:rm-session` |
| CTSavings | `npm run test:ctsavings` |
| Payroll exceptions / demo / next run / wire | `npm run test:exceptions`, `npm run test:demo`, `npm run test:next-run`, `npm run test:wire` |
| Collections | `npm run test:collections`, `npm run test:dashboard` |
| Compliance / AppWork | `npm run test:compliance`, `npm run test:make-ready`, `npm run test:tubs` |
| Phone repairs and All PM voicemail (exact apartment, one order, one email) | `npm run test:phone-repairs` |
| What a resident asks the receptionist to send (one resident, email on file only, what goes to a person) | `npm run test:phone-sends` |
| What the receptionist may tell a caller on their own number (one tenant, Section 8 apart, texts) | `npm run test:phone-account` |
| Callers nobody got back to (who is listed, working days) | `npm run test:phone-unreturned` |
| Leasing (Zillow emails) | `npm run test:leasing` |
| Inventory (costs, reading, Spanish words, weekly run) | `npm run test:inventory` |
| Auth / scheduler | `npm run test:password`, `npm run test:register`, `npm run test:scheduler` |
| Find anything (header search) | `npm run test:search` |
| Property foundation (one base for every module, filters, the check) | `npm run test:property-foundation`, `npm run test:property-structure` (the structure editor's database rules and the spreadsheet-to-migration generator), `npm run check:properties`, `npm run test:check-properties` (and `scripts/sql/test-property-foundation.sql` on the test database) |
| One way for every module (dates, amounts, links, saving, whole lists, scheduled jobs) | `npm run check:consistency`, `npm run test:check-consistency` |
| Shared services (notices sent once, job recipients, email checks, switches, states, settings, Rent Manager paging, who manages a unit) | `npm run test:shared` |
| Permissions | `npm run check:permissions`, `npm run test:check-permissions` (each rule on a planted violation), `npm run access:snapshot`, `npm run test:permissions`, `npm run test:access`, `npm run test:security-check` (and `scripts/sql/test-permissions-access.sql`, `test-security-review.sql`, `test-security-check.sql` on the test database; CI runs them on its own local database) |
| CI's own database (the local Supabase each run starts) | `npm run test:ci-db`, `npm run check:db-snapshot` (the snapshot covers every dated change in `scripts/sql/` and the setup tables in `SETUP_TABLES`, `scripts/ci-db/lib.mjs`; changing either takes a new snapshot) |
| Design system / layout | `npm run check:design`, `npm run check:layout`, `npm run test:layout-rules` (the layout rules on planted pages), `npm run test:menu-place` (where a menu opens), `npm run test:layout-scope` (which pages CI checks for a PR), `npm run check:gates` / `npm run test:gates` (test data and a visual review for every page) (`-- --signed-in` with `PORTAL_TEST_EMAIL` / `PORTAL_TEST_PASSWORD` in `.env.local`) |

When you change a rule, add or update a case in its test script. Never skip or weaken a test to get green.

## Rules that are easy to break

- **No real people in the repository. It is public** (owner, Dec 2 2026). No real name of a staff member, employee, contractor, tenant, owner, broker or anyone else; no personal email; no real policy number; not in code, comments, tests, fixtures, SQL, docs or commit messages. Use invented ones (the seed's style: `scripts/test-data/`), roles in on-screen text ("the approver", "the operations lead"), and the name from settings or data where a person must be named. A real value the portal acts on is a server setting (Vercel environment variable) or a database row, never a literal. `npm run check:private` refuses names, emails and policy numbers that are not invented; it runs before every commit (git hook, turned on by `npm install`), before any `git commit`/`git push` and at the end of a turn in Claude Code (`.claude/settings.json`), and in CI. Add to `scripts/private-allowlist.json` only invented people and policies, or streets, firms and products, never a real one. Stored keys that kept an old first name (`tovi`, `tovi_*`, `toviChanges`) are data and stay as they are.

- **Money is integer cents.** Splits tie to the penny. Payments are computed, never typed. Zero is a value, not an absence.
- **Row level security is the gate.** A new table belongs to a part in `lib/permissions/pages.ts` and needs RLS: reads with View on any part that shows it (`private.can_any`), writes with Edit on the part that owns it (never View: `check-security.sql` rule 11), and matching grants for `authenticated` (a policy without its grant silently does nothing). Views are `security_invoker = on`. `anon` gets nothing. The old role (`profiles.role`) and `module_access` decide nothing.
- **A delete refused by RLS returns no error.** Check it took before writing replacements (see `removeRows` in `lib/actions.ts`).
- **A layout is not a guard.** Anything read with the service-role client must check role and module itself.
- **The reviewer sees no money.** Only `reviewerView()` output reaches reviewer pages; rules shown to them set `plain`.
- **Properties come from Rent Manager.** Every property in the portal is a Rent Manager property (location + PropertyID) or a part under one; a new table that names a property points at `properties`, never a list of its own (`check-security.sql` rule 9). Don't add a way to create a top-level property by hand.
- **One property foundation.** Every page that shows, filters or groups by property loads `loadPropertyFoundation()` and filters with `<PropertyFilter>` / `matchesPick`; a part counts under its property. Never read `properties` or the group members yourself, walk parts yourself, or hard-code a location or portfolio list (`npm run check:properties`). A property's status (Managed, Insurance only, No longer managed) is chosen on Administration › Properties; a property or unit one module leaves out is a `module_exclusions` row; either way a module asks `excludedFrom(f, module, propertyId, unitId)`, never a list of its own. A new table naming a property by a short code, name or another system's id also gets `property_id → properties` filled by trigger (`check-security.sql` rule 9). Plan and the rules for new modules: `docs/property-foundation-plan.md`.
- **One way for every module.** A job two modules share is done the shared way, never a private copy: `todayNY`, `fmtMoney`, `portalUrl()`, `readAll()` (Supabase stops at 1,000 rows whatever `.limit` asks), `Result` from `lib/actions.ts`, `useRun`, `cronRefusal`, `historyFiles`. If the foundation lacks something, add it there first. `npm run check:consistency` keeps it (its allowlist only shrinks). Plan and the full table: `docs/portal-consistency-plan.md`.
- **Rent Manager locations are separate databases.** Never carry an ID, code, GL account or rule from one location to another. Writes require `RM_ENABLE_POSTING=true` and go through the logged paths (`payroll_rm_jobs` / `postBatch`, `CaseWriter`).
- **Rent Manager's API: read `docs/rent-manager-api.md` first** before you use an endpoint the portal hasn't used yet, and add what you learn by trying (location, date, what happened). Rent Manager's own guides are copyrighted: never commit them here.
- **The whole SSN comes from `GET Contacts/{ContactID}/RetrieveUnmaskedSSN`** (Rent Manager API Support, ticket 2762642, Dec 14 2026; not in their API docs). `Contacts.FederalTaxID` is always masked to the last four and the report route encrypts it, so don't look for another way. Writing one is `POST Contacts/{ContactID}/UpdateSSN` (plain string body), which the portal doesn't do. Read on demand only, never stored or logged (ARCHITECTURE.md, "SSN and date of birth for the attorney").
- **A Rent Manager history note can hold several files.** `FileID`/`Attachment` is only its last one; list them with `embeds=HistoryAttachments.File` (each has its own DownloadURL). Read tenant files through `rmHistoryFiles`/`rmFileBytes(c, noteId, fileId)` in `lib/collections-emails.ts`, never by `FileID` alone (owner, Dec 14 2026: leases were missed this way).
- **Fingercheck is read-only**, except punches changed from the time card: only through `lib/fingercheck-write.ts` (AddPunch, EditPunch, DeletePunch), only with `FINGERCHECK_ENABLE_WRITES=true`, and every change logged in `payroll_punch_edits` (owner, Nov 23 2026).
- **Email links** are built from `portalUrl()`, never from the request.
- **Dates** are America/New_York business days, not the server's UTC clock. Times display 12-hour AM/PM.
- **Reports show the number, never N/A**; caveats go in a footnote.
- **No section takes setup details from another section's setup.** Collections never reads Payroll's manager assignments; a PM comes from Rent Manager (the unit's Property Manager field, else the property's manager).
- **Modules don't import each other's internals.** Shared shell files (`components/Rail.tsx`, `TopBar.tsx`, `Session.tsx`, `Shell.tsx`, `app/layout.tsx`, `app/globals.css`, `app/styles/*`, `components/ui/*`, `lib/modules.ts`) change for all modules at once.
- **Never commit secrets.** `.env.local` is ignored. Only the Supabase URL and publishable key are public by design (`next.config.js`).

## Database changes

Each change is a new dated file `scripts/sql/YYYY-MM-DD-<what>.sql`, applied once and never edited afterwards. After any schema change, run `scripts/sql/check-security.sql` against the database and resolve what it reports.

CI checks every pull request against its own database, built from a snapshot of the test project's (`supabase/ci/`), so a new dated file also needs a new snapshot, or the `Database snapshot` check fails: apply the file to the test project, then let that check run (it takes the snapshot read-only, commits it to the pull request's branch, and starts the Design and Permissions checks on that commit itself, since GitHub runs none for a commit CI makes: nothing to push, and never an empty commit). With `TEST_DATABASE_URL` you can run `node --experimental-strip-types scripts/ci-db/snapshot.mjs` yourself instead.

## The test project

Supabase project **Nova Portal Test** (`xyuivzejlpybxxnwtxic`) holds fake data only; use it for every browser check and every write you need to try. Never use the live project (`yxdyedbtbedeewjqigwb`) for testing.

- **Sign in with the shared test logins:** `admin@`, `editor@`, `viewer@` and `reviewer@test.novaportal.invalid`, one password, given to you as `PORTAL_TEST_PASSWORD` (with `PORTAL_TEST_EMAIL` for the admin) in the environment. Point the app at the project with `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and use the test project's own `SUPABASE_SERVICE_ROLE_KEY`.
- **Never change a test login's password, role or access.** Other sessions use the same logins at the same time. If a login doesn't work, or a variable above is missing, stop and ask the owner. Don't reset a password, back up password hashes, or make a login of your own.
- **It carries a standard seed:** invented data at live volume in every module (`scripts/test-data/`, which rebuilds it from scratch; `--remove` clears it). Don't change it; anything else you add, you still remove.
- **Leave it as you found it.** Delete anything you added to try something (rows, people, invitations), and put back anything you changed, before you finish. Say in your PR what you added and removed.
- The test project's properties (the original four and the seed's) are tied to made-up Rent Manager properties (location 900), so `check-security.sql` passes there too. Keep any property you add tied the same way.

## Working style

- **CI never uses the shared test project** (owner, Dec 16 2026). Each run starts its own throwaway Supabase on the runner (`supabase/config.toml`, `.github/actions/local-supabase`), loads the schema snapshot and setup rows from `supabase/ci/`, adds the test logins (every one at the test domain, with the test project's ids) with a password made for that run, and fills it with the standard seed (`scripts/ci-db/local.mjs`); the layout sweep's parts load the design job's filled copy. So pull requests check side by side, with no queue, and can't use up the test project's CPU. The only CI step that reads the test project is the `Database snapshot` check, read-only and only when a dated change isn't in the snapshot yet. The seeds run only against the test project or a local Supabase.
- **CI checks stay under about 20 minutes.** A check that needs longer is split (the layout sweep's parallel jobs) or moved to the manual full run (Actions > Design > Run workflow), never left to time out; nothing runs on a schedule, because Actions minutes are limited (2,000 a month on this plan); every job has a `timeout-minutes`, and `check:layout --budget-min` refuses an oversized run up front, naming its pages.
- **Never push to `main`.** Every change goes on a branch and through a pull request, so CI (`design`: design and layout checks, type check, build) runs before it merges. Merge only when that check is green. GitHub can't enforce this on this plan, so it is on you. Before pushing a branch, merge the latest `main` into it.
- **Hard rule for every new page, table, route or action:** add it to the catalog (`lib/permissions/pages.ts`) with its parts and guards: a page's `paths` (or `routes` for an API or file route), the part that owns each table and what each part `reads`, and a `refusal()`/`refusalAll()`/`refusalAny()` check before any data is read in every page, route handler and exported server action (and in any file that uses the service-role client). A table with hidden columns lists every column in `lib/permissions/columns.ts`. It must pass `npm run check:permissions` (its allowlist only shrinks) and the database checks (`check-security.sql`, the access tests, in the `permissions` CI job). If a built-in role's access changes, run `npm run access:snapshot -- --write` and say why in the PR on a line starting `Access change:`.
- **Hard rule for every new or changed page:** it has realistic test data at live volume in `scripts/test-data/` (a seed fills a table the page owns, on the test project) before it merges, and a visual review: screenshots at 1440, 2752 and a phone at 160% text, scored against the rubric in `docs/design-audit/VISUAL.md`, with a line naming the route in backticks and its score added in the same PR. `npm run check:gates` fails a page with no test data (`scripts/seed-coverage-allowlist.json` only shrinks) and a changed page route with no new VISUAL.md entry.
- **Hard rule for every UI change:** follow DESIGN.md; build only from `components/ui` and the `n-` classes, on one of the page templates (`<Page template="…">`, `AuthLayout` or `Standalone`); pass `npm run check:design` and `npm run check:layout`; and add any new component to the system and the `/design` gallery first. `scripts/design-allowlist.json` only shrinks.
- Commit messages are one plain sentence about what changed for the user, prefixed with the module when it applies (e.g. `Compliance: newest make-readies first; an empty one says so`).
- Comments explain *why*, in plain English, especially for business rules and past bugs.
- UI copy is plain and specific: say what happened and what to do next, no jargon.
- When a business rule is unclear, ask rather than guess. Rules here come from how Nova actually operates.
- Keep `ARCHITECTURE.md` current when a rule, module, table or external write changes.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
