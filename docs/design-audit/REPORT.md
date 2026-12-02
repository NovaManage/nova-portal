# Design, UI and UX audit: report

**Nov 16–17, 2026.** Every page and component of the Nova portal was audited and fixed against DESIGN.md, then locked in with automatic checks. The work is in nine stacked pull requests; nothing has been merged.

Ledger of every row: `docs/design-audit/LEDGER.md` (242 rows, all done; 36 of them were first audited from code only and later opened on the test project). An independent design review of this work (`docs/design-review/REPORT.md`, PR #77) found that some figures and claims below were better than the facts; they are corrected here, and what was fixed after the review is in "Independent review and its fixes" at the end. Accessibility: `docs/design-audit/ACCESSIBILITY.md`. Numbers: `baseline/` (before) and `after/`.

## The pull requests (merge in this order)

| # | PR | What |
|---|---|---|
| 1 | NovaManage/Nova-Insurance-Tracker#67 | Foundation: page templates at every width, the ledger, `check:design`, `check:layout`, CI, Stop hook, PR template |
| 2 | NovaManage/Nova-Insurance-Tracker#68 | Home and the shell, and every part in `components/ui` |
| 3 | NovaManage/Nova-Insurance-Tracker#69 | Collections (NTQ and Legal details, review, setup, shared pages) |
| 4 | NovaManage/Nova-Insurance-Tracker#70 | Insurance |
| 5 | NovaManage/Nova-Insurance-Tracker#71 | Payroll (runs, time-card review, reviewer pages, approval link) |
| 6 | NovaManage/Nova-Insurance-Tracker#72 | Compliance |
| 7 | NovaManage/Nova-Insurance-Tracker#73 | Administration and account |
| 8 | NovaManage/Nova-Insurance-Tracker#74 | Signed-out pages |
| 9 | the final pass (this branch) | Cross-portal consistency, `legacy.css` deleted, accessibility and copy pass, this report |

Each branch already contains the one before it, with the shared files (allowlist, `/design` gallery, `TextButton`, `Chip`) resolved, so each PR shows only its own section and they merge without conflicts in this order.

## Before and after

| Measure | Before (Nov 16) | After |
|---|---|---|
| `legacy.css` | 1,149 lines | **deleted** (0) |
| Classes only legacy.css defined, still used | 65, in 19 files | 0 |
| Inline `style={{}}` that sets a style | 42 | **0** (19 left set only a data-driven custom property, e.g. a meter's `--w`; 22 before the review fixes) |
| Hard-coded colours outside tokens.css | 91 | **1**: the browser's own bar colour in the page `<meta>` (`themeColor`, `app/layout.tsx`), which can't read a CSS token. This report first said 0 |
| px font sizes outside tokens.css | 128 | **0** |
| Files rendering UI without `components/ui` | 34 | 21 (thin wrappers and the shell's own files; all use system classes) |
| Raw `<button>` outside components/ui | 394 | 11 (the shell's own parts, a photo thumbnail and a tree table's controls; 18 before the review fixes) |
| Raw `<table>` outside components/ui | 29 | 13 (grids of typed fields and side-by-side comparisons, kept on purpose; listed in the ledger). This report first said 13 while there were 14: `check:design` could not see the one on Recommendations (review VER-01), which is now a `DataTable` |
| Hand-made dialogs | 2 | 2 (Find anything and the phone's More sheet, both on `useDialog`) |
| Distinct button styles | 34 | 10 |
| Distinct dialog / badge patterns | 5 / 2 | 4 / 1 (no legacy `.modal` or `.chip` left) |
| Pages with no page template | 52 | **0** |
| `check:design` findings (allowlist) | 936 on main with today's script (the 996 first given came from an earlier version of the script and can't be reproduced) | **26** (45 before the review fixes) |
| Pages that scroll sideways at any width | 1 (`/payroll/setup/codes` at 768) | **0** |
| Working pages under 60% of the window at 1920+ | 48 (45% at 2560, 34% at 3440) | **0** |
| Pages with something spilling out of the window | 2 | **0** |
| Records squeezed under 560px from 1280 up (NTQ, Legal, a renewal) | yes | **0** |
| WCAG A/AA violations (axe, 66 pages × 2 widths) | not measured | **0 under the WCAG 2.0/2.1 A and AA rules**; axe's best-practice rules were not run then. They found a second `<main>` on every signed-out page and duplicate landmarks on `/design`, both fixed after the review |
| Layout checks (60 signed-in pages + 8 public, × 7 widths) | 115 failing | **0 failing** when first claimed, but on one machine and never re-run by CI, which checked 7 signed-out pages only (review VER-05). The check was also blind to error pages and stretched rows; see the end for the re-run with the stricter check |
| Tests (26 suites), tsc, build | all pass | **all pass, identical output** |

The pattern count was re-run on the before tree with the corrected counter (it had taken `n-modal` for a legacy `.modal`): `baseline/metrics-before-recount.json`.

## Screenshots

`npm run check:layout -- --signed-in --out <dir>` takes every page at 390, 768, 1280, 1440, 1920, 2560 and 3440; `npm run design:contact-sheet -- <dir>` lays them side by side, one row per width, at `docs/design-audit/contact-sheet.html`. The screenshots show live tenant, payroll and owner data, so they stay on the machine that takes them (`docs/design-audit/shots/` and `.layout-shots/` are ignored by git) and are not in this repository. CI was meant to upload the signed-out pages and the invented-data template pages, but uploaded nothing (the folder is hidden; review VER-04). It now uploads them, built against the test project. The before and after sets from this audit were compared screen by screen: at desk widths every change traced to a fix; at phone and tablet widths, the 44px touch rule makes fields and switches taller.

## What changed, in short

- **The screen is used at every width.** The frame grows to 2560px and then sits centred; side columns grow a step at 1600 and 2200. Each page declares one of seven templates (`list`, `detail`, `beside`, `dashboard`, `flow`, `form`, `reading`), each defined at every width in DESIGN.md and drawn at `/design/templates/<name>`.
- **NTQ and Legal details (and every record beside its register)** give the record the width. As first built, the register folded to a rotated bar below 1600px, which cost a click at the office's laptop widths (review INS-04, COL-10, ADM-02); it is now open from 1440 with the record and its side column beside it, and below that folds to a "Policies · 8" button with the side column beside the record. **A renewal** (a record inside a flow) keeps its Brokers and Actions under the step map on a desk.
- **Wide screens:** Home's modules sit three across; forms two across; the time-card review two or three across, each card reading at full width.
- **Phones:** everything pressed is 44px; tables become cards; nothing scrolls sideways.
- **One system:** legacy.css and its token names are gone; every colour and size is a token; three copies of `TextButton` and two of `Chip` are one each; every part is on `/design`.
- **Words:** one term per thing (DESIGN.md "Words"), buttons that name their action. As first claimed, "people described without assuming a gender", "money with cents and brackets" and "New York dates" were not yet true on every screen (review VER-09: PAY-01, INS-02, PAY-03, CMP-03, COL-02, PAY-05); they are now, apart from the wording that comes from `lib/` (see the logic follow-ups at the end).

## Simplified or removed (and where each function now lives)

| Section | What | Now |
|---|---|---|
| Shell | Five unused components on legacy classes (BackLink, old DialogSteps, LinkedRow, Sortable, Time) | Deleted; the system's Crumbs, DialogSteps, DataTable sorting and fmtDateTime do these jobs |
| Shell | A second file-drop area on legacy classes | A thin wrapper over the system `FileDrop` |
| Shell | The phone More sheet's own focus and Escape code | `useDialog` |
| Shell | Home's single long queue card | A card per module, three across on a wide screen |
| Shell | `legacy.css` (all of it) and the legacy token names | The design system (`system.css`, tokens) |
| Collections | Three Undo controls on an open case | The step card and the activity timeline (Actions keeps Undo for a closed case) |
| Collections | A status line repeating the badge and figure | The page head's badge and the Status figure |
| Collections | Property and unit repeated under each tenant in Legal | The Property column |
| Collections | Five filters over an empty Online payments tab | Shown when the tab has rows or a filter is on |
| Collections | Multi-sentence page introductions | One sentence; the review's rules on the preview page |
| Insurance | The premium shown twice on a renewal | The page head only |
| Insurance | Whole-dollar money with minus signs in renewal tables and prose | `fmtMoney` (cents, brackets); whole dollars only on headline figures and quote tiles |
| Insurance | Hand-built tables on a policy and its notices, journal, write-off, documents, standards, reminders | `DataTable` |
| Payroll | Edit, Hide and Delete on every setup row | Edit, and a "⋯" menu for the rest |
| Payroll | Rent Manager environment wording written on two pages | One shared piece of wording |
| Compliance | Hand-built chips and sparkline | `Chip`, `CountSpark` |
| Compliance | The "work orders and inspections" explanation said three times | Said once |
| Administration | A "1,000 of 1,000" counter always beside the title's count | Shown only while a filter narrows the list |
| Administration | "Import" on rows with no person | "Automatic", explained in the footnote |
| Administration | A duplicate "People" card head | Removed |
| Administration | Two names for the same templates (invitation vs list) | One set of names |
| Administration | The kept-out Rent Manager entries before the names to confirm | Folded after them |
| Signed out | Two red messages for one password mismatch | One message |
| Signed out | Duplicated loading and checking markup | One component each |

No capability was removed. This report first said each was reachable in the same number of clicks or fewer; that was not true at 1280–1599, where the folded register added a click and a renewal's Brokers fell below the fold (review INS-04, INS-07). Both are fixed.

## Needs logic: fixed in a separate pull request

The audit itself changed no logic. The ten items it found are fixed afterwards in their own pull request (the tenth branch, `claude/nifty-davinci-pzdscy-logic`), each with a test, so they can be reviewed apart from the design work.

| Page | Problem | Cause | Now |
|---|---|---|---|
| /changelog | Only 1,000 changes ever showed, though the page asked for 4,000 | The database hands back at most 1,000 rows per request | Read 1,000 at a time, up to 10,000, newest first; the footnote says when the cap is reached |
| /changelog | "Last sign in" updates crowd out real edits | Every sign-in writes a row on `profiles` (about a fifth of the log, not most of it) | Left out unless "Show sign-in times" is ticked; the choice is remembered |
| /users/permissions | The job list was kept in two places | The screen and the server check each had their own copy | One list, `lib/permissions/jobs.ts`, used by both |
| /login, /auth/complete | An error message containing "%" crashed the page | The text was decoded twice | `linkErrorText` decodes once and never throws |
| /reset | A failed session check left "One moment…" up for good | Nothing caught the failure | The form shows, with "We couldn't check your link just now…" |
| /payroll | Past 400 runs, an open run could be missing | `.limit(400)` with no order took any 400 rows | Newest 400 first; an open run drops out only if 400 newer runs exist after it |
| Payroll menu | "11/8–11/21", and not always the next run | Its own date format; took the first open run found | "Nov 8 – Nov 21", the open run starting soonest |
| /collections/court | "Judgement" here, "Judgment" elsewhere | A computed status label (never stored) | "Judgment" everywhere |
| /collections/cases/[id] | No balance at the NTQ on imported cases | The Eviction Status sheet has no balance column (423 of 424 cases were imported from it) | Filled from Rent Manager's ledger for the 173 cases with an NTQ date (owner, Nov 17): the balance at the start of the NTQ day, before that day's NTQ fee, less any Section 8 rent then open; each case's history says so. The 250 with no NTQ date still say "Not recorded" |
| /home | "Next processing" showed a date already past | It took the earliest processing date, past or not | The next date still to come; runs past their date are counted beside it |
| Collections and Payroll | Some dates read 11/18/26, 10/26 or 12/01/2025 | Each module had its own helper | Fixed (owner, Nov 17: "Nov 18 everywhere"): one helper, `dayWords`, for screens, emails, new history and Rent Manager notes; formats other systems read (Fingercheck, Rent Manager bill comments, the MyCTSavings file) are unchanged, and history already written keeps its words |

All 26 test suites, `tsc` and the build pass on that branch, and the design checks are unchanged.

## Blocked rows

None, and none pending. The 36 rows first audited from code only (states that need a write, the service key or a moment mid-load) were opened on Nova Portal Test, the test project with fake data, as its admin, a property-limited editor, a viewer with pay figures withheld and the time-card reviewer: 30 states at all seven widths, 210 screenshots, all passing the layout rules. It found three things, fixed on the final design branch: Batch served's misaligned page column, the NTQ letter's placeholder making the drawer jump, and a run sign-off that said "every employee is answered" when no one was on the time cards yet. Details in the ledger ("Pending states, checked on the test project").

## Proof that nothing else changed

- `git diff --stat main -- lib app/api middleware.ts scripts/sql` across the nine design PRs is **empty** (the logic PR is the only one that touches `lib/`). (Display formatting stayed in components: `fmtDate`, `fmtTime`, `fmtMoney` from `components/ui/format.ts`.)
- All 26 test suites, `tsc` and `npm run build`: the same results before and after (`baseline/tests-before.txt`, and every stacked step was re-run).
- The time-card reviewer's pages changed in presentation only; they receive the same `reviewerView()` data.

## The enforcement now in place

1. **`npm run check:design`** (`scripts/check-design.mts`): fails on inline styles (other than data-driven custom properties) and style objects held in a variable, `<style>` blocks, colours (a quoted `"#ff0000"` included) or font sizes that are not tokens (px, rem, em) outside tokens.css, fixed widths, any stylesheet anywhere in the repository other than the system's, legacy classes, raw `<button>`/`<table>`/`<select>`/`<dialog>` where a system part exists, `window.alert/confirm/prompt`, uppercase letter-spaced labels, a `components/ui` part missing from `/design`, and a page without a template. Comments are found by the TypeScript parser, so a string such as `accept="image/*"` no longer hides the code after it (review VER-01, VER-02). What is left is in `scripts/design-allowlist.json` (26 entries), which may only shrink: the check compares it with `DESIGN_BASE_REF` (and fails if that can't be read) or the point the branch left `origin/main`, never with itself (VER-03).
2. **`npm run check:layout`** (`scripts/check-layout.mts`, Playwright): the template pages and every reachable page at all seven widths; fails on sideways scroll, a working page under 60% of the window at 1920+, a side column wider than the main, a record column under 560px from 1280 (Detail, Split and Flow records), a short table's or a queue's row stretched past 1,400px, a fixed element covering more than half the window, an error or not-found page, a status of 400 or more, or a redirect away from the page asked for (VER-05 to VER-07); saves screenshots. It goes through the proxy when there is one.
3. **CI** (`.github/workflows/design.yml`) on every pull request: `check:design`, the type check, the build **against the Supabase test project** (`next.config.js` takes the URL and key from the environment; a step fails the job if the live project reaches the build, review VER-12), `check:layout` on the signed-out pages, and on every page behind sign-in when the test login is set as repository secrets; it uploads the screenshots.
4. **A Stop hook** in `.claude/settings.json` runs `check:design` before any Claude session in this repo finishes, and says so when it can't (no `node_modules`) instead of passing silently (VER-13).
5. **`.github/pull_request_template.md`** with the design checklist.
6. **CLAUDE.md** "Working style": the hard rule.
7. **DESIGN.md**: the templates at every width, everything added, the words, and "How to add a new page".

## Next steps for a person

- Add `PORTAL_TEST_EMAIL` and `PORTAL_TEST_PASSWORD` as repository secrets, for a login on the **test** project (Nova Portal Test) only, and `TEST_SUPABASE_SERVICE_ROLE_KEY` for that project, so CI checks every signed-in page. CI builds against the test project, so these never sign in to the live portal.
- A screen-reader pass (VoiceOver/NVDA) on the pay run, an NTQ case and Permissions (see ACCESSIBILITY.md).
- Review the logic pull request.
- Decide whether the 250 imported cases with no NTQ date take their NTQ date (and so their balance) from the NTQ fee in Rent Manager.

## Independent review and its fixes (Nov 17, 2026)

An independent review of this work (`docs/design-review/REPORT.md`, PR #77) listed what had to be fixed before merging. Every item on its BEFORE MERGE list is fixed on `claude/relaxed-cannon-57kmff`, together with the confirmations before Rent Manager writes and outside email (COL-01, COL-19), CI on the Supabase test project (VER-12) and no property typed in by hand (PAY-02). The ledger has a row for each ("Independent review fixes").

Re-run with the stricter checks, on a production build against the Supabase test project (Nova Portal Test, invented data):

| Check | Result |
|---|---|
| `check:layout`, signed out | 7 pages × 7 widths = 49 checks, 0 failing |
| `check:layout`, signed in as the test admin | 58 pages × 7 widths = 406 checks, 0 failing. It found one problem, which was fixed: the new main action on Payroll's Properties & codes ran out of a 390px window. The claim and legal records were not opened: the test project has none |
| `check:design` | passes; 26 allowlisted findings (45 before) |
| Planted violations | 15 for `check:design` and 2 for `check:layout`, each failing with its own rule |
| Tests (26 suites), `tsc`, build | all pass |
