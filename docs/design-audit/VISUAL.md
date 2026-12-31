# Visual sweep, by eye, at real volume

Started Nov 18, 2026, after the owner opened the time-card review on live and found it broken at real volume. The automated
checks (`check:design`, `check:layout`) catch broken things, not ugly ones; this file is where each page is **looked at**
and scored. Read it with CLAUDE.md, DESIGN.md and LEDGER.md, and continue from the first page not `good`.

**Data:** the test project's standard seed (`scripts/test-data/`), at live volume: 53 people on a pull and about 100
time-card items, 475 collections cases, 435 move-outs, 11,047 work orders, 83 policies, 56 properties.
**Screens:** `node scripts/test-data/shoot.mjs <dir> <path…> --phone` at 1440, 1920 and 2560, and an iPhone 14 at 390
with every type token at 160%. Main states where they exist: empty, a few items, full volume, long text.

## The rubric

Each page gets a score per line and overall: **good** (nothing to fix), **fair** (works, but something reads badly),
**poor** (looks broken or hides the work). Everything under good is fixed: the design system first, then the page.

1. No ragged grids or empty holes.
2. No repeated text.
3. One clear main action.
4. Comfortable reading size at every width.
5. Clear hierarchy.
6. Consistent with the rest of the portal.
7. Nothing stretched or stranded.
8. Lists and tables, not card walls, for anything with more than a few items.

## Pages

Scores: overall, then rubric lines 1–8 as g/f/p. **Before** is the first look at real volume (Nov 18; Payroll, Insurance,
Collections and Home/Compliance/Admin judged by four reviewers reading every screenshot, the time-card review by me).
**Fixed** is what this branch changed. **Open** is what still keeps a page under good, for the next pass.

### System fixes (every page)

- Panels side by side end together (`.n-pair-wide`, `.n-wide-cols`, `.n-form-cols`, `.n-grid.n-top` stretch): the holes on Home, Analytics, the Overview, Payroll setup (employees, diagnostics), Collections and Compliance setup, Account.
- A short table's card ends with the table, at a reading width of 1,360px from 1600: the empty right half of the card on Renewals, Claims, History, Lists, Changelog, Pay runs, Payroll insights, the sign-off, Court, Payments, Letters, Move-outs, People.
- Badges in desk tables on one line; policy numbers never split ("Renewe / d", "FLOO / D", "GL-7047514- / 03").
- Phone at 160% text: filters take their own row (no "Every dep", "All propertie"); figures never break a value ("$1,148,77 / 9").
- Reading sizes step up at wide and ultra; the way back sits in the crumbs row; Alert actions under the words on a phone.
- `check:layout` now fails a ragged row of cards and a grid of more than 12 cards (proved on planted pages).

### Pages

| Page | Before | Fixed | Open (below good) |
|---|---|---|---|
| Time-card review (exceptions, Step 2, View as the reviewer, /review) | poor p p p f p f p p | Rebuilt as the approved work list; see LEDGER | Step 2 repeats the whole list and the 53-row sign-off from the review page (a decision for the owner: summary and link, or the full list as now); as the reviewer, the sign-off comes before her list once it opens (designed with the owner; confirm) |
| Home | fair p f g f g g p g | Queue cards in a row end together; phone figures | At 2560 the queue and figures end at about 70% of the width; a count chip repeats the number in its title; "Open Today" says little |
| Insurance overview | fair f g g g g g p f | Panels end together; table cards end with their tables | Coverage check (30 rows) beside Renewals (12 rows); 2560 keeps a reading width with the right third empty; phone 16,000px |
| Policies | poor→fair p g g g g g f g | Badges and numbers on one line; card ends with the table | Phone cards half a screen each (21,000px); search placeholder cut |
| Policy | fair | — | Tabs wrap ("Activity" alone at 1440, 3 rows on a phone); money cells sit 8px low in the breakdown; mono on words in its footer |
| Renewals | fair g p f g g g p g | Card ends with the table | 13 identical "Open" buttons (make the row the link); step dots have no key |
| Renewal | fair | — | Steps 1–3 all drawn dark on step 1; "Step 1 of 6" said three times |
| Claims | fair g g p g g f p g | "Record a claim" is the page head's action (no second create); card ends with the table | Reserve and Paid headers sit higher; a denied claim shows "—" for Reserve |
| Claim | fair | — | Reserved shown three times; log text past the measure at 2560; Edit · Attach · Remove under every entry |
| Recommendations | poor f f p p g f g g | Requirements shown whole (no "…") | "New items go to …" one letter per line on a phone; status select cut at 1440; "Add a recommendation" beside "New policy" |
| History, Lists, Worklist, Analytics, Changelog | fair | Cards end with their tables; Analytics panels end together | Mono on words ("Not recorded"); "Edit"/"tied" ×56; Worklist counts disagree (48 vs 49); Analytics months disagree with the Overview (13 vs 12); Changelog's ~200 identical automatic rows |
| Payroll today | fair f p f g f g p g | — | The Sep 27 run said four times; two links to the same run |
| Pay runs | fair | Card ends with the table | — |
| A pay run (Step 1) | fair | — | Step text keeps a reading width in a wide card; main action's words differ from the step's title |
| Run sub-pages: compare, packet, position audit, Rent Manager, tubs | fair–poor | Back links in the crumbs row; cards end with their tables | Rent Manager: blank Account cells, the same sentence on 14 rows, "check(s)"; position audit: three empty states claim facts when Fingercheck did not answer; tubs: environment names in an alert, gold button when AppWork is off; packet: ISO dates in the email text |
| Payroll setup: employees, diagnostics, codes, MyCTSavings, Rent Manager | poor–fair | Panels end together; back links | Employees: four Save buttons; MyCTSavings fields 1,500px wide at 2560 (should keep form width); Rent Manager setup shows environment names |
| Collections today | poor f g p g f g p p | Each queue group shows 8 and folds the rest | "Where the open cases are" sits under the queue; per-row explanations repeated; "read —" |
| NTQ cases, Court cases, Letters, Payments | fair | Cards end with their tables | "Test location" on every row when there is one location; "Next step" ×44; Letters' Made column all "—"; full-sentence pills on Payments |
| A case (NTQ, legal) | fair | — | The register beside the record stops early; disabled gold main action when posting is off; status said several times |
| Monthly review, preview, setup, performance | fair | Setup panels end together | Category colours on pills (NTQ red, Wait amber); "No preview yet" twice; empty states stretched at 2560 |
| Compliance today, Move-outs, Technicians | fair–poor | Move-outs' card ends with its table | The read-failure block (with a typo) on all four pages, half the phone's first screen; move-outs repeats "Eviction" three times a row and doubles quote marks; the open-work summary said three times |
| Compliance setup | fair | Reads table on a row of its own; panels end together | The failure message twice |
| People | fair | The full stop no longer falls to its own line; card ends with the table | — |
| Permissions, Properties | fair | — | Owned by the permissions session |
| My account | good | Panels end together | — |

The reviewer's own login could not open `/review/[id]` on the test project during this pass (it lands on My account with
no sections: a permissions question for the session working on permissions). Her page was judged through the office's
"View as the reviewer", which renders the same screen with her buttons switched off.

## Very large screens (Nov 18, 2026)

The owner works on a 3440 × 1440 ultrawide at 125% (a 2752px window). Pages are now also judged at 2560, 3440, 3840
and 5120, and `check:layout` measures every page at those widths with two more rules: the content fills the window
(no empty band at the right wider than the gutter, counting only what is seen) and text renders larger above 1920.

| Where | What changed |
|---|---|
| Every page | The frame has no maximum width; the interface scales ×1.15 from 2560, ×1.3 from 3200, ×1.5 from 3840, ×2 from 5120 (the owner judges the steps on the preview) |
| Policies, Claims, Renewals, NTQ and legal cases, Pay runs, Move-outs, Lists, the reviewer's list | The chosen row's details in a panel beside the list (from 2200; from 1920 for a short table, whose rows keep their reading width while the panel takes the rest) |
| Home, Payroll today, Collections today, the dashboards | Home's queues three across; where the work keeps a reading width, the figures column takes the rest |
| My account, Collections and Compliance setup | Form cards two across from a desk, three from a 1,500px form; fewer cards share the row |
| Not found, errors, reading pages | The reading card takes the width; its text runs in columns at the measure |

Every page passes `check:layout` at every width, except the policy and claim record pages, which show "This page
isn't here" to the shared test admin (also on `main`; a test-project access question for the owner).

## Design rules pass (Nov 19, 2026)

After the make-ready board reached main looking unfinished, `check:layout` gained four rules: a column repeating a
placeholder on most rows, more than a fifth of the rows tinted, a column far wider than its content beside a wrapping
one, and a focus ring after a mouse click. `check:design` now refuses hand-made tabs. Before a page merges it needs
test data (`npm run check:gates`) and a line here. The rules were run on every page at 1440 and 1920 on the seed,
which now includes the make-ready board at live volume (`seed-make-ready.mts`). Screens: 1440, 2752 and a phone at
160% text; before/after in `docs/design-audit/visual/rules/`.

| Page | Score (before → after) | What changed |
|---|---|---|
| Make-ready board `/compliance/make-ready` | poor → good | Units: no row tint (a third of the rows were pink; the Needs attention column says it); Status, Items, Crew, Next day, Inspected and Needs attention blank when empty instead of "Not started", "No items yet", "Nobody yet", "None planned", "Not recorded", "Nothing". Week plan: only planned days, an empty day blank (was "None" in nearly every cell); Behind and No day yet are their own lists under the week |
| Time-card review `/payroll/runs/[id]/exceptions` and as the reviewer | fair → good | Zero counts and an empty job are blank; the sign-off shows SBM properties only when someone has one (it was "—" on all 53 rows) |
| Legal cases `/collections/court`, NTQ cases `/collections/cases`, Move-outs `/compliance/move-outs` | fair → good | No row tint when more than a fifth of the rows are late (a third to two thirds were): each row's own badge says it (system: `DataTable` tints only the exceptions) |
| Insurance overview `/insurance` | fair → good | Coverage check: no "None" badge on the 20 properties with no cover (the list is of those); the unfinished cover stands out alone |
| Lists `/manage` | fair → good | "Rolls up to" and Buildings' "Part of" blank when empty, each shown only when some row has one. The Rent Manager column is gone: every property is tied now, so it was blank on nearly every row (by design, not a fault); a property not tied yet says so beside its name, and a part's tie is its "Rolls up to" |

## The time card in the portal (Nov 23, 2026)

The reviewer reads one person's time card from the review instead of finding them in Fingercheck (which has no address
that opens one person's card). It opens from the person's row (Open time card) or under a name in the by-rule view, in a
full-width drawer laid out as Fingercheck's Time Card. Looked at on the seed's run (53 people) as the reviewer and as the
office at 1440, 2752 and an iPhone at 160% text; opens in about 1.4 s from the pull.

| Page | Score | What it shows |
|---|---|---|
| Time card from `/review/[id]` and `/payroll/runs/[id]/exceptions` | good (g g g g g g g g) | A column per day (gold-washed today), In and Out (green and blue as on Fingercheck, "Missing" in amber), Total time, Scheduled time, Punch errors (the portal's exceptions for the day, cut short with an ellipsis, in full in their window), Total hours and each earning, Department, Job positions, Job, Absence, Deductions and Notes; empty cells blank. The day's labels stay still while the days scroll sideways. A punch, the schedule, the exceptions, the hours, an absence or a note opens its window. The period's three totals under the grid. At 2752 the drawer stops at the page's 1,600px; on a phone the labels narrow so a day and a half shows, and the days scroll. |

## Payroll flow fixes (Nov 23, 2026)

Reminders on every run, the wire to Fingercheck as Step 9, the defaults sign-off and a steadier time-card review. Looked at
on the payroll seed (`seed-payroll.mts`, now with two standing reminders beside Pay Arrive Taxi) at 1440, 2752 and a phone
at 160% text.

| Page | Score | What changed |
|---|---|---|
| Payroll overview `/payroll` | good (g g g g g g g g) | No visible change: the Properties count in Reference comes from the property foundation instead of reading the property list by hand. |
| Payroll setup `/payroll/setup` | good | A "Reminders on every run" list under the checklist: each reminder, the step it is ticked on, On or Paused; Add, Change and Remove for whoever has Edit on Emails and notices |
| A pay run `/payroll/runs/[id]` | good | Thirteen steps: Send the wire to Fingercheck is Step 9, locked until processing, then the wire and any reminders set on it to tick. Payroll Entry opens with "Every payroll", the standing reminders. Step 2's links open the review page instead of Step 2 again; "To accept" says the reviewer said "not an error" |
| Time-card review `/payroll/runs/[id]/exceptions` | good | A "To accept" figure for the office; figures, rules, departments and locations offered only when the list has something for them; people keep their place while their items are answered, and an answered item stays in view with its new state. The sign-off shows each person's defaults (gets gas, usual position and department, the SBM properties their department covers), with Not answered and Needs change offered only when they have someone; the people needing a change are listed by name with the reviewer's note at the top, instead of an "Open the sign-off" jump |
| Payroll overview `/payroll` | good | Thirteen steps listed; the bills are posted from Step 10 |

## Payroll setup on one page, and the owner's second round (Nov 23, 2026)

Payroll setup is one long page in sections with the list beside it (`Sections` in the design system); the run's tubs open
on their own page like the time-card review; reminders can be added from a run and put on chosen runs; the wire step shows
from the start. Looked at on the payroll seed at 1440, 2752 and a phone at 160% text.

| Page | Score | What changed |
|---|---|---|
| Payroll setup `/payroll/setup` | good | One page in five groups (before each payroll, employees, properties and billing, pay, connections) with the sections listed on the left, each with its count, marking the one on screen; on a phone the list is a row of links above. The old pages (employees, MyCTSavings, codes and its eight tabs, Rent Manager, diagnostics) land on their section. "Left out of the early/late check" is said once, in the employees' table, instead of a card of its own as well |
| A pay run `/payroll/runs/[id]` | good | Step 3 sums up the tubs and opens their page, as Step 2 does the time-card review; Payroll Entry and the wire have Add a reminder and Manage reminders; the wire step can be ticked before processing |
| Time-card review `/payroll/runs/[id]/exceptions` | good | Opened from a rule's line on Step 2 it shows that rule's open items; from a figure, just what it counts; from the sign-off line, who is not answered or needs a change |
| Design system `/design` | good | `Sections` and `PageSection`, shown with two short sections |
| Payroll overview `/payroll` | good | Links to the rates and the scheduler's calls go to their sections of Payroll setup |
| Old setup addresses `/payroll/setup/employees`, `/payroll/setup/myctsavings`, `/payroll/setup/codes`, `/payroll/setup/rent-manager`, `/payroll/setup/diagnostics` | good | No page of their own any more: each lands on its section of Payroll setup (codes' `?tab=` on that tab's section), keeping the way back |
| The tubs `/payroll/runs/[id]/tubs`, Rent Manager documents `/payroll/runs/[id]/rent-manager`, the reviewer's view `/payroll/runs/[id]/as-reviewer` | good | Unchanged on screen: the tubs page is now where Step 3 sends you (its comment says so); the other two link to Payroll setup's section and to People under Administration |

## The owner's third round (Nov 23, 2026)

| Page | Score | What changed |
|---|---|---|
| A pay run `/payroll/runs/[id]` | good | Add a reminder and Manage reminders sit in the run's head at every step; the wire is Step 12, the last before closing (a commission run's Step 9) |
| Payroll setup `/payroll/setup` | good | The group headings of the section list are bold ink over a hairline with their links set in under them; one Email addresses card holds the reviewer, the approver and the notice list; Locations and Accounts & invoices are one Billing section; the listing upload is the Properties section's main action, at its head |
| Reminders on any step `/payroll/runs/[id]`, `/payroll/setup` | good | A reminder's step is chosen from all thirteen (a list, starting on the step in hand); on that step it is a Reminders checklist under the step's own work, and the step is not done until it is ticked. Setup's list says each reminder's step by name and number |

### Changing punches from the time card (Nov 23, 2026)

| Page | Score | What it shows |
|---|---|---|
| Punch window on the time card from `/review/[id]` and `/payroll/runs/[id]/exceptions` | good (g g g g g g g g) | For someone who may change punches, a punch opens as Fingercheck's Clock Punch window: day (the period's days only), time, type, department, job position, job (each with the run's names), task, the punch's source and a note; Delete (asks first), Cancel, Save in Fingercheck. A Missing in or out is a link that opens Add a punch on that day and type; Add a punch sits at the card's foot. A refusal says what and that nothing changed, once. A punch from the last pull (no Fingercheck id) says it can't be changed and its Save is off. Read only, with a plain note, while the server's switch is off; viewers see the card as before. Looked at as the reviewer and the admin at 1440 on the seed's run. |
| Punch and paid-hours windows on the time card from `/review/[id]` | good (g g g g g g g g) | A punch opens read first (time, type, department, position, job, source, note) with Close and Edit; Edit shows the form, Cancel returns to the details (owner, Nov 23 2026). Total hours opens the day's paid hours as a short table in a wider window (type, pay type, hours, department, job position, job, note, and the total), hours only. Looked at as the reviewer at 1440. |

## Payroll sign-off and run steps (Nov 23, 2026)

Looked at on the seed's run (Sep 27 – Oct 10) at 1440, 2752 and an iPhone 14 at 160% text, as the office and as the reviewer.

| Page | Score | What changed |
|---|---|---|
| Time-card review `/payroll/runs/[id]/exceptions` and as the reviewer | good → good | The sign-off's Needs change names its fields ("Needs change: Department, Position"), says "With the office to fix" or "Done by …", and filters to Needs change; the office's Fix… drawer lists each field with where it is fixed, the gas and always-bill-as settings and Fingercheck's link, and every change first says what it will do. Rubric 1–8: g g g g g g g g |
| Run steps `/payroll/runs/[id]` | fair → good | A step's own work (the review, the tubs) loads in its place under a named placeholder instead of a button that vanished and pushed the page down; the guide streams first. Rubric 1–8: g g g g g g g g |
| Run steps, Load the Preview register `/payroll/runs/[id]` | fair → good | Each contractor the register does not match opens to their working: every punch as hours × rate = pay, the totals beside the register's, and the gap said as what it looks like and where to look; a sign-off change newer than the register asks for a new one. Looked at at 1440 on the seed run with a register paying one contractor 7.5 h more. Rubric 1–8: g g g g g g g g |

## The approver's approval: pay types, time cards and one register (Nov 24, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text (no sideways scroll at any), the approval page on the seed run with a person opened and Expand all / Collapse all tried, the run page's register step signed in as the admin.

| Page | Score | What changed |
|---|---|---|
| Payroll approval `/approve/[token]` | good (g g g g g g g g) | The Regular payroll card opens on Time cards & pay types: everyone by pay type, then a row per person (hours, not on the time card, gross, employer tax, cost) that opens to their pay types beside their time-card hours and their time card day by day; Expand all and Collapse all above the list; who is paid differently from their time card is listed first, from the register's own lines when loaded |
| Run steps, Load the Preview register `/payroll/runs/[id]` | good (g g g g g g g g) | One report: the drop takes the Payroll Preview Register PDF, which is the whole register (every check and each person's pay types); the .xls still reads. The checklist says to download the PDF |
| The tubs `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | Each job has Decline beside Leave for the next run and Paid already, and a Declined tab lists them with Undo; a unit with two work orders says so in its heading ("2 work orders") and a banner, and numbers each ("Work order 1 of 2"). Looked at 1440, 2752 and a phone at 160% text on the test project with four temporary orders, removed afterwards |
| The tubs, decided jobs and billed by hand `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | Every row on In this run, Left out, Declined and Paid before opens the whole job in a drawer (photos, notes, flags, who decided and why) with Details for the keyboard; a job billed in Rent Manager by hand already has one button, Pay only, and any other job Pay and bill, and once paid only it says "Not billed again" with a bill of $0.00 and the figures say how many. Looked at on the test project with temporary orders, removed afterwards |
| Run steps, Get the payroll approved, and the approval packet `/payroll/runs/[id]`, `/payroll/runs/[id]/packet` | good (g g g g g g g g) | The step is the link alone: no Weekly Time Card to tick, no own-email button, no email text to copy; the packet is the summary and the audit workbook. A contractor whose register gap is the register's own on-call shows it as such, with nothing to mark |
| The tubs, accepting concerns `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | Each concerning alert (a tub within the year, another order in the unit, finished before the period, missing photos) has its own Accept: pay anyway link, then says who accepted it and when with Take back; the pay button stays off with a line saying how many are left; the button reads Pay and bill. Looked at on the test project with temporary orders, removed afterwards |
| Run steps, the step map and the wire `/payroll/runs/[id]` | good (g g g g g g g g) | The step in view is marked in the map with a gold outline, wash and bar and bold words, and stays marked while its details are open; the wire step stays locked with one line until the payroll is processed. Looked at at 1440 and a phone on the seed run |
| The tubs, his note against the rate `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | When his note's amount is not the rate (or his notes give different amounts) it is a yellow warning at the top of the job, under the order line, and "His note says" carries a Not the rate badge; it stays a warning, nothing to accept. Looked at on the test project with a temporary order, removed afterwards |
| Every press shows it worked `/design` | good (g g g g g g g g) | Buttons and links shows "While the server answers": a primary and a plain button with their spinner and a dimmed link (`PressFeedback`). In the portal, whatever is pressed is marked from the moment it asks the server until the answer and the refresh after it are back; a link from the click until its page is open. Nothing else on the page moves (a bar across the top was taken out as a distraction, owner Nov 24 2026). Looked at 1440, 2752 and a phone at 160% text on the test project, and in use with the network slowed by 1.5 s: a menu link and a step button showed at once and cleared when the answer was back |
| A pay run, the Rent Manager documents and the make-ready board, asking the server again `/payroll/runs/[id]`, `/payroll/runs/[id]/rent-manager`, `/compliance/make-ready` | good (g g g g g g g g) | Nothing on screen changed: each page now asks the server for news one question at a time, not while its tab is hidden, and more slowly while the server is slow (lib/usePoll); the menu's status line fills in beside the page instead of holding it up. Looked at 1440, 2752 and a phone at 160% text on the seed run and board |
| Technicians, move-outs, home and the time-card review, faster `/compliance/technicians`, `/compliance/move-outs`, `/home`, `/payroll/runs/[id]/exceptions` | good (g g g g g g g g) | Nothing on screen changed: New York days are worked out with one reused date formatter (lib/dates `dtf`) instead of a new one per row, so Technicians shows its content in about 0.6 s instead of 3.4 s on the test project. Looked at 1440, 2752 and a phone at 160% text on the seed |
| A collections case, faster `/collections/cases/[id]` | good (g g g g g g g g) | Nothing on screen changed: the typical timeline's dates are read with the rest of the case, from the table, instead of after it through the view (about 0.8 s instead of 2.1 s). The journey still reads "A typical case closes around day 134" on the seed case. Looked at 1440, 2752 and a phone at 160% text |

## Payroll run close-out, second look (Nov 24, 2026)

Looked at on the seed run at 1440, 2752 and a phone at 160% text on the test project.

| Page | Score | What changed |
|---|---|---|
| Run steps `/payroll/runs/[id]` | good → good | The selected step in the rail now has the hover grey through it as well as the gold bar (its background never showed: the step button's own `background: none` outranked it); the wire step leaves the list when it is off, so the run has 12 steps; Step 8 puts the MyCTSavings contribution file before the box to tick, and lays the final figures out as the approver's approval email (total payroll, each back-charge with its bills indented, total back-charged, Nova's remainder) with the approver approved, Final and Change. Rubric 1–8: g g g g g g g g |

## Payroll run close-out (Nov 24, 2026)

Looked at on the seed run at 1440 on the test project.

| Page | Score | What changed |
|---|---|---|
| Run steps `/payroll/runs/[id]` | good → good | The selected step in the rail is a faint wash and a thin gold bar in the same weight as the rest (it was bold with a ring); Step 8 offers the MyCTSavings contribution file and shows each portfolio's final figure against what the approver approved; Step 11 has Read Rent Manager now; a skipped wire step says why once; the close step says when a run closed by itself. Rubric 1–8: g g g g g g g g |
| Payroll setup `/payroll/setup` | good → good | Reminders on pay runs leads with the wire to Fingercheck, Off or On with a confirmation that says what changes; a reminder on the wire says Off with the wire while it is off. Rubric 1–8: g g g g g g g g |

## Collections: the case record, the quit-day review and legal steps (Nov 24, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text: Test Tenant Three at the quit-day review (owing, and for one shot with the balance set to $0.00, put back after), Fatima Rivera with the attorney, the Legal cases list, NTQ cases and Setup.

| Page | Score | What changed |
|---|---|---|
| NTQ case `/collections/cases/[id]` | good (g g g g g g g g) | The journey is the first tab (Journey, Activity, Notes, Phone calls, Dates & balance, Rent Manager: one row at 1440) and the Actions card is an Actions menu in the head, as on the policy record. "Nothing owed now" and "No signed NTQ on file" are slim one-line alerts that open on a click; the upload is a button inside the flag, and the paid-up step ("Don’t send: back on Dec 11", or "Close as paid" when the NTQ runs out first) is a real button in the step's row. Every PDF upload takes a dragged file |
| Legal case (same record) `/collections/cases/[id]` | fair (g g g g g g g g; tabs wrap to two rows) | The same record with the attorney: nine tabs wrap to two rows inside the side-by-side layout, as the system's `.n-beside .n-tabs` rule does on purpose; the step card offers re-filing an execution, an appearance after judgment and a promise-to-pay hold |
| Legal cases `/collections/court` | good (g g g g g g g g) | A broken stipulation reads Non-compliance and is off the Stipulations tab; a stipulation held on a promise shows "Promised by" and is not overdue |
| NTQ cases `/collections/cases` | good (g g g g g g g g) | Upload served NTQs takes the PDF dropped on its button |
| Collections setup `/collections/setup` | good (g g g g g g g g) | The right-to-counsel PDF upload takes a dropped file |

## Insurance renewals, the owner's changes (Nov 25, 2026)

Looked at on the test project's seed renewals (UMB-7395950-07 at step 4, BOP-7285084-01 bound) at 1440, 2752 and an iPhone 14 at 160% text (no sideways scroll at any), signed in as the admin; an email recorded as sent outside, exclusions confirmed, a binder checked by hand and the BOP entered as two policies, all removed afterwards.

| Page | Score | What changed |
|---|---|---|
| A renewal `/renewals/[id]` | good (g g g g g g g g) | Six steps in the owner's order (ask the current broker; their quotes with the loss runs filed and other brokers asked; other quotes; their chance to beat a cheaper quote; choose; bind and finish). Steps 2, 3 and 5 put the quotes beside the expiring policy, with each quote's exclusions and whether the broker confirmed them; a quote not confirmed says "Exclusions to confirm". Step 6 adds the binder checked against the quote and entering the new policy as it is, as one package, or as separate policies. Every email can be copied, opened in one's own email or recorded as sent outside; a Sent emails tab lists them with Follow up. The comparison table's second lines sit under their figures |
| Renewals `/renewals` | good (g g g g g g g g) | A Sent emails tab: every email to a broker in the last four months, its renewal as a link, who sent it and how, and a count of those waiting more than three working days |
| A policy `/policies/[id]` | good (g g g g g g g g) | History lists every quote offered at each renewal of the coverage with the chosen one and why, and Linked policies both ways (renewed, rewritten, combined, split, a property moved); a policy that continued elsewhere says so beside the record. Actions add Renew as one package and Renew as separate policies; a rewrite can enter its new policy; adding a property can say which policy it moved from |

## Insurance renewals, the owner's second round (Nov 25, 2026)

Looked at on the seed's BOP renewal (BOP-7285084-01) at 1440 with a temporary quote offered as separate policies, removed afterwards.

| Page | Score | What changed |
|---|---|---|
| A renewal `/renewals/[id]` | good (g g g g g g g g) | The renewal's actions are one Actions button above the steps, as on a policy. Each quote says how it is offered (as today, one package, separate policies) and is compared fairly; a quote has a Review it window listing everything to check, exclusions first, with an email asking the broker every point. A sent email can be marked Got a reply, and shows Answered with the date |
| Renewals `/renewals` | good (g g g g g g g g) | Sent emails: Got a reply on each email; an answered one no longer counts as waiting |

## Collections: Today, the registers and the case, owner's changes (Nov 25, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text (and the stage list open on the iPhone): Today, the NTQ register filtered to two stages, Test Tenant Three's case on its Documents tab, and Legal cases.

| Page | Score | What changed |
|---|---|---|
| Collections today `/collections` | good (g g g g g g g g) | No "Paid: close it" rows and no SSN or date-of-birth list; a held case is not due until its hold ends; opening it reads Rent Manager again when the figures are over 15 minutes old (a reading, read or not-read message under the head) |
| NTQ cases `/collections/cases` | good (g g g g g g g g) | The stage filter takes any number of stages (`MultiSelect`, "2 stages"); the step for many cases shows only with one stage chosen |
| NTQ case `/collections/cases/[id]` | good (g g g g g g g g) | A Documents tab on every case (the NTQ, the served NTQ, the reinstatement letter, then the lease and anything else); Actions offers "Change the NTQ dates" and "This is an attorney intake"; "Too low for the attorney: close" on a low balance; the case reads Rent Manager again when opened stale |
| Legal cases `/collections/court` | good (g g g g g g g g) | The status filter takes any number of statuses |

## Collections: an intake through the NTQ stages (Nov 26, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, on a seeded intake (Olusegun Haddad); `check:layout --signed-in` on it finds nothing.

| Page | Score | What changed |
|---|---|---|
| NTQ case, an intake `/collections/cases/[id]` | good (g g g g g g g g) | The intake step card adds a fourth step, "The attorney’s NTQ goes out", with its date once the intake is sent; after that the case follows the NTQ stages, with the served date entered from the attorney instead of an upload. The tabs take two rows at 1440 inside the side-by-side layout, as the system's `.n-beside .n-tabs` rule does |

## Administration: the change log moves here and records every section (Nov 26, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, as admin@ (every section) and viewer@ (no Pay and rates, no Administration page), with a year of seeded history (`scripts/test-data/seed-change-log.mts`): the list on 30 days and on a year, the Collections section, a case's change open in the drawer, and a payroll employee's rate change as the viewer.

| Page | Score | What changed |
|---|---|---|
| Change log `/changelog` | good (g g g g g g g g) | In Administration's menu and tab (no longer Insurance's). A Section filter (Every section, then only the sections the person may see; none when they see one) beside the table filter, which then lists that section's tables; each row names its section under the table once more than one shows. The title says "in the last year" (it said "the last a year"). The footnote says rows are kept 12 months and deleted every night, and what Collections and Compliance record. The viewer sees no Administration section, and a rate change says Hidden before and after. At 1440 the filters take two lines; at 2752 the filters fit one line with "Show sign-in times" under them; on the phone each filter is a full-width row. |

## Insurance: the premium change on every renewal, new carrier or not (Nov 30, 2026)

Looked at on the test project's seed at 1440, 2752 and an iPhone 14 at 160% text, signed in as the admin; `check:layout` passes on both at every width.

| Page | Score | What changed |
|---|---|---|
| Renewals `/renewals` | good (g g g g g g g g) | Finished shows each renewal's premium change against last term (the new policy's premium, else the chosen quote's), whoever the carrier; a renewal whose current carrier gave no figure is measured against last term's premium |
| A renewal `/renewals/[id]` | good (g g g g g g g g) | The last step says last term's premium and carrier, the new ones, and the change. A renewal can be closed as received only once the new policy is entered, and "another policy carries this cover" offers only policies that run past this one |

## Insurance: every month's expense, and renewals estimated from recent renewals (Nov 27, 2026)

Looked at on the test project's seed at 1440, 2752 and an iPhone 14 at 160% text, signed in as the admin; `check:layout` passes on both at every width.

| Page | Score | What changed |
|---|---|---|
| Insurance today `/insurance` | good (g g g g g g g g) | Cash only, plainly (owner: Today is cash; anything more goes to Reports): the cash going out each month for twelve months, each month's amount on its bar, scheduled payments plus renewals at their estimate, with a link to the month by month report |
| Insurance reports `/analytics` | good (g g g g g g g g) | (Revised Nov 27) A month opens in place when its row is clicked, with every payment or journal line and what it is for (the properties and entities, or the pick); Expense by month carries renewals at their estimate, marked; What it costs drops the cash card (Cash by month has it) and sets funding and financing beside what it buys. Opens on Cash by month: pick a property, group or entity and see each month's scheduled payments and estimated renewals; open a month for every payment, its share for the pick and its part, and how each renewal was estimated. Expense by month: the journals' spread, escrowed policies included, with each month's lines by property and kind. Then What it costs, By property over time, By building |

## Insurance: Reports that read, filters that stay put, return premiums (Nov 26, 2026)

Looked at on the test project's seed at 1440, 2752 and an iPhone 14 at 160% text, signed in as the admin; `check:layout` passes on each at every width. A property was taken off a seed policy, a refund check recorded against it and both undone from Activity, which put the policy back as it was.

| Page | Score | What changed |
|---|---|---|
| Insurance reports `/analytics` | good (g g g g g g g g) | What it costs opens with the year in a sentence (what Nova pays, the change on last year, the largest kind of cover, the busiest cash month), then the key figures with the change and the cost per unit, then sections that each answer one question: how much and what it buys, when the cash goes out, who we buy from, which properties cost the most, what changed at renewal, how it is paid. Every card's line under its title says what it shows; boxes with nothing in them move to the footnote. By property over time marks a rise of more than a tenth and a fall |
| Policies `/policies` | good (g g g g g g g g) | Its filters are shared with the list beside each policy, and go back to the default on leaving Policies, clicking Policies in the menu, a refresh or signing out |
| A policy `/policies/[id]` | good (g g g g g g g g) | The list beside it has every filter the list page has (search, property or group, Current / Drafts / Ended / All) and leaves the open policy out when it doesn't match. Activity shows its actions again (the query named two links to people and read nothing). New: record the return premium, say where a cancelled policy's properties went, link a policy this one replaced from Actions; the renewal card's button sits a step below its text |
| Insurance today `/insurance` | good (g g g g g g g g) | Needs action lists each policy whose payments after a property came off, or after a cancellation, are not decided yet; the journal check no longer counts a write-off as the journals falling short |
| A claim `/claims/[id]` | good (g g g g g g g g) | Unchanged on screen: a file over 50 MB is turned away before uploading, with what to do, instead of storage's error |
| A renewal `/renewals/[id]` | good (g g g g g g g g) | Entering the new policy lists the properties that renew (untick one to leave it off) and takes the payment plan, showing each payment and the total before it is saved. Actions offers renewing together (drafts too) with another policy as one (any two on the same property, not only property and liability) and closing the renewal because another policy carries the cover |

## Insurance rebuilt: Today, Reports, Setup (Nov 26, 2026)

Looked at on the test project's seed at 1440, 2752 and an iPhone 14 at 160% text, signed in as the admin; `check:layout` passes on each at every width. The Rent Manager review was tried with invented owner names on two seed properties, put back afterwards.

| Page | Score | What changed |
|---|---|---|
| Insurance today `/insurance` | good (g g g g g g g g) | The Overview and the Worklist as one page: Needs action with the key figures beside it, then the drafts and live policies with a field still empty (the Worklist's figures, filters and table), then the expense months, renewals, the coverage check and refunds. The drafts row opens the list below |
| Old Worklist `/worklist` | good (g g g g g g g g) | Lands on Today's drafts |
| Insurance reports `/analytics` | good (g g g g g g g g) | Analytics and History as one page in three tabs: What it costs, By property over time, By building; nothing of either lost |
| Old History `/history` | good (g g g g g g g g) | Lands on Reports' By property over time |
| Insurance setup `/manage` | good (g g g g g g g g) | Lists renamed Setup and laid out like the other sections' Setup: every list and setting in sections with the list beside them, each with its own Add. Properties show their buildings in their row (no Buildings tab) and their owner and units from Rent Manager; Our standards and the reminders moved here from Renewals; who new recommendations go to moved here. Empty columns are left out and short cells stay on one line |
| Renewals `/renewals` | good (g g g g g g g g) | Unchanged: the reminder settings panel lives in this folder (`app/renewals/RemindersPanel.tsx`), but it is drawn only on Insurance setup, above. Nothing on Renewals itself moved. |
| Renewals `/renewals` | good (g g g g g g g g) | Only renewals: Our standards and Reminders moved to Setup |
| A renewal `/renewals/[id]` | good (g g g g g g g g) | Actions is one button as wide as the Brokers card, on top of it, moving with it on a narrow window; the Brokers card keeps only what isn't in Actions. The checklist follows the six steps, under each step's name |
| Recommendations `/recs` | good (g g g g g g g g) | Who new items go to is a link to Setup, where it is set |

## Collections: intake NTQs never run out (Nov 26, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, on a seeded intake (Olusegun Haddad); `check:layout --signed-in` on it and on Today finds nothing.

| Page | Score | What changed |
|---|---|---|
| NTQ case, an intake `/collections/cases/[id]` | good (g g g g g g g g) | An intake shows no "NTQ good until", no "runs out" warning and no deadline from it: the attorney handles its NTQ. Nothing else on the page moved |
| Policies `/policies` | good (g g g g g g g g) | Unchanged on screen for the office; someone limited to certain properties sees “Insurance today” as the title of their overview |
| A policy `/policies/[id]` | good (g g g g g g g g) | A carrier installment plan can cover other policies (“+ The plan also covers other policies”, then the same picker a finance note uses, listing only carrier-installment policies); the fee on each invoice is shared across them. Journal lines with no account say “Set on Setup”. Looked at on PKG-7118785-08 at 1440 with the picker open; nothing saved |

## Collections: Today without the "Open cases" heading (Nov 26, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text.

| Page | Score | What changed |
|---|---|---|
| Collections today `/collections` | good (g g g g g g g g) | The "Open cases" heading over the right-hand figures is gone; the figures (owed, this month's review, where the open cases are) start at the top of the column, level with the queue |
| Technicians lists everyone `/compliance/technicians` | good (g g g g g g g g) | Technicians with nothing done in the period are listed by default, below those who did work (0 jobs, "No finished jobs", their open work and flags); the button under the list now hides them. Looked at 1440, 2752 and a phone at 160% text on the seed (week of Nov 16: 31 listed, 10 with nothing done), no sideways scroll |
| Make-ready board: portfolio, property and group; priority on its own; assign while adding `/compliance/make-ready` | good (g g g g g g g g) | Portfolio, property and group selects above the board narrow everything on it (figures, list, week plan, crews), with Clear; each on its own row on a phone. Priority has its own column, so a unit not started no longer shows its priority where its status goes (183-A9). Adding a task has an Assign to field from AppWork's assign list. Looked at 1440, 2752 and a phone at 160% text on the seed board, Calloway Square picked |

## Collections: an eviction soon on a low balance, on Today (Nov 30, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, with a seeded legal case (DeShawn Torres, owes $94) given an eviction date two business days out for the look, then put back; `check:layout --signed-in` on Today finds nothing.

| Page | Score | What changed |
|---|---|---|
| Collections today `/collections` | good (g g g g g g g g) | A new group, "Eviction soon, low balance", after the missed stipulation payments: one row per case, the balance and "Call the tenant before the eviction goes ahead", an Eviction date badge, and one line under the band saying why it is listed |

## Collections: download Who still owes as PDF or Excel (Nov 30, 2026)

Looked at on the test project with the new Performance seed (Nov 18: 797 tenants with a balance, 224 with open subsidy) at 1440, 2752 and an iPhone 14 at 160% text; `check:layout --signed-in` on it finds nothing at any width.

| Page | Score | What changed |
|---|---|---|
| Collections performance `/collections/performance` | good (g g g g g g g g) | Each tenant list has a Download menu (PDF, Excel) at the end of its filters: on Collections beside “Take out subsidy”, on Subsidy after the agency picker; on a phone it sits under the filters, no sideways scroll. The file holds the rows as shown (filters, sort, subsidy taken out or not) with the as-of day, what was filtered and the totals. The day picker (‹ day ›) now stays inside a 360 window at 160% text instead of running off it. The Share button and its drawer are gone (sharing outside the portal was removed); the head keeps only Refresh now |

## Collections: the day picker is a calendar, beside Refresh now (Nov 30, 2026)

Looked at on the test project (the Performance seed: Nov 12–18 kept) at 1440, 2752 and an iPhone 14 at 160% text, the calendar open; `check:layout --signed-in` on it and on `/design` finds nothing at any width.

| Page | Score | What changed |
|---|---|---|
| Collections performance `/collections/performance` | good (g g g g g g g g) | The day shown moved from the tab row up into the header, right beside Refresh now: ‹ [calendar] › then Refresh now. The day is picked from a calendar (the new system `DatePicker`): only the days kept can be picked, the rest show faint and disabled, the month arrows skip months with nothing kept. Picked by click or keyboard (arrows, Enter). On a phone the calendar takes the screen's width with 44px days and nothing spills out. The tabs now have their row to themselves |

## Collections: NTQ register filters (Nov 30, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, on the register filtered to On hold (3 cases) with the stage and property lists open; `check:layout --signed-in` on it finds nothing.

| Page | Score | What changed |
|---|---|---|
| NTQ cases `/collections/cases` | good (g g g g g g g g) | Portfolio and Property filters beside Stage; each list offers only what has cases, with how many (PM calls, with none, is not offered). The lists float over the page: the 11-stage list over a 3-row table runs past the card's edge and stays whole; on a phone near the bottom bar it opens upward. A refresh resets every filter |

## Collections: dropdown choices in the theme, property groups, full names (Nov 30, 2026)

Looked at on the test project at 1440 (2x) and an iPhone 14 at 160% text, the Stage, Portfolio, Property group and Property lists open; `check:layout --signed-in` on the register and on `/design` finds nothing.

| Page | Score | What changed |
|---|---|---|
| NTQ cases `/collections/cases` | good (g g g g g g g g) | Every dropdown list (`MultiSelect`, here and on Legal cases) drops its checkboxes: a chosen line has the gold wash, gold-on-tint words and a small gold check; the count sits at the right. A Property group filter joins Portfolio and Property; portfolios and groups are the portal's own, by full name (on the test project: Calloway Square, Elm Hill Holdings, Northgate Portfolio; group Central Valley), and properties by full name (15 Acton Place, Oak Ridge Apartments) |
| Technicians `/compliance/technicians` | fair → good | Dec 1 2026, at 1440, 2752 and an iPhone at 160% text, on the 1st of the month (no jobs done yet in the period, all 31 technicians listed): Jobs done, Tenant waited, Job took and Hours worked are blank when there is nothing (they said "0", "No finished jobs" twice and "0.0 h" on every row); the summary figures above still say it once. Every row's "Flagged" badge is the test data's open work orders over the limit, not the layout |

## Collections: the stipulation's close-out invoice; paid in full closes a stipulation case (Dec 1, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, on a seeded stipulation case (Emmanuel Lindqvist), its step card and the schedule drawer open (nothing saved); `check:layout --signed-in` on the case finds nothing.

| Page | Score | What changed |
|---|---|---|
| A legal case `/collections/court/[id]` | good (g g g g g g g g) | The stipulation drawer has a "Close-out invoice" amount beside the date, final stay and end (four across; stacked on a phone), with "Charged to the ledger on the end date" under it. The step card's fourth choice reads "Paid in full — close the case" (closes as paid; the close-out invoice stays) instead of "keep the judgment". Under the payments the close-out invoice shows with its date and whether it is on the ledger |

## Payroll: reopen a "not an error" with a note for the reviewer (Dec 1, 2026)

Looked at on the test project at 1440, 2752 and a 390px phone at 160% text, on the seed's run: the office reopened one missing-punch "not an error" with a note, then the reviewer's page was opened, answered and undone; the row was put back afterwards.

| Page | Score | What changed |
|---|---|---|
| Time-card review `/payroll/runs/[id]/exceptions` | good (g g g g g g g g) | "Reopen…" on an answer to accept opens a drawer: the item, the reviewer's reason quoted, and an optional "Note for the reviewer" that says the reviewer sees it as written. Once reopened, the Notes column (was "Reviewer's note") shows the reviewer's note and under it "Office: …"; the status says who reopened it and when |
| The reviewer's review `/review/[id]` | good (g g g g g g g g) | A reopened item is back in To answer with "Reopened by the office" and the date under its status, and the office's note under the reviewer's own in Notes; dollar amounts in the note show as Hidden. On a phone the note stacks in the item's card without overflow |

## Insurance: renewals end to end, and what our renewals show (Dec 2, 2026)

Looked at on the test project at 1440, 2752 and a 390px phone at 160% text, on the seed's renewals (GL-7095028-02 at step 6, UMB-7079190-05 at the chance to beat, UMB-7395950-07's review). Answers were recorded, shown, taken back and removed again; the learning run's row was removed afterwards.

| Page | Score | What changed |
|---|---|---|
| A renewal `/renewals/[id]` | good (g g g g g g g g) | The review answers each point on its own (the broker's answer, what they said, and the corrected fact when they corrected it), lists answers whose point the correction removed, and shows what was answered on the same point before. Step 6 lists the binder and its check, the new policy entered and live, the issued policy and its own check, and the other brokers told; one Check it is primary at a time. The chance to beat shows when they were asked and takes "They can't beat it". Quotes not chosen say so |
| Renewals `/renewals` | good (g g g g g g g g) | A quote's answers count as on its own page; the chance to beat waits once asked; follow-ups include questions on a quote and binder corrections |
| Insurance setup `/manage` | good (g g g g g g g g) | A new section, What our renewals show: when it last looked and from how many renewals, five figures on how we choose, Claude's summary (or a note that only the rules looked), the suggestions to apply or dismiss with a reason, where quotes fall short, and what was decided |
| Insurance today `/insurance` | good (g g g g g g g g) | Renewals lists each one whose issued policy is on file but not checked against the quote, opening its step 6 |
| A policy `/policies/[id]` | good (g g g g g g g g) | History shows "Agreed at renewal" when the term was renewed through the steps: the chosen quote's exclusions, sub-limits, additional insured and the broker's answers. Not yet seen filled in: no term on the test project has been renewed through the steps since; look again after the first one |

## Insurance: a renewal can end by adding its properties to a policy already in force (Dec 2, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, on the seed's renewal of GL-7047514-03 (expired Nov 22, Burnside Avenue Apartments) and on GL-7095028-02, each drawer filled in; saved once from each side at 1440 to see the result, and everything put back afterwards. `check:layout --signed-in` on `/renewals` and `/policies` finds nothing.

| Page | Score | What changed |
|---|---|---|
| A renewal `/renewals/[id]` | good (g g g g g g g g) | Actions has "Added to a policy already in force" under "Ends in another policy", and the Choose step shows "Or the carrier added it to a policy you already have" beside the quotes (with or without quotes in hand). The drawer names the expired policy, offers only policies of the same kind (or a package) in force past its end, nothing picked for you, then the date (the expiry), the endorsement premium per property with what it carried a year, a blue line setting the added premium beside the expiring one as a yearly rate, and how a financed policy's lender handled it. "Add it and close the renewal" saves both at once. The "another policy carries this cover" drawer points to it. On a phone everything stacks and the buttons stay in reach at 160%. |
| Renewals `/renewals` | good (g g g g g g g g) | Not changed to look at: the one-step drawer (`app/renewals/OntoPolicyForm.tsx`) sits beside the list's files so the renewal and the policy share it. Looked at again at 1440, 2752 and the phone at 160%: as before. |
| A policy `/policies/[id]` | good (g g g g g g g g) | Actions › Change the cover has "Add an expired policy’s properties and close its renewal" when a policy of its kind ended in its term with its renewal open; the same drawer, the policy fixed. Add a property mid-term, when the property's old policy has ended with its renewal open, shows an info box with "Do it in one step" that opens it. |

## Every module: real people taken out of the code; role words on screen (Dec 2, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, every page below as the shared admin login sees it. Only words changed: where a page named a staff member it now says the role ("the approver", "the operations lead", "the maintenance lead", "the broker"), and example placeholders use invented names. No layout, control or figure changed.

| Page | Score | What changed |
|---|---|---|
| A pay run `/payroll/runs/[id]` | good (g g g g g g g g) | Steps, statuses and history say "the approver" ("Waiting on the approver", "Send the approver the summary") where they named a person. |
| The packet `/payroll/runs/[id]/packet` | good (g g g g g g g g) | The approval email begins "Hello," and the page says "the approver". |
| Tubs `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | Only comments; the page reads as before. |
| Payroll setup `/payroll/setup` | good (g g g g g g g g) | The notifications note says "the approver". |
| MyCTSavings `/payroll/setup/myctsavings` | good (g g g g g g g g) | Still only sends people on to Payroll setup's MyCTSavings section. The deduction code there is now a Setup card, read as words until Edit, with Cancel and Save; the roster and "Record a change" are unchanged. Screenshots of the section at 1440, 2752 and the phone are those of Payroll setup above. |
| Employees `/payroll/setup/employees` | good (g g g g g g g g) | Still only sends people on to Payroll setup's Email addresses and Employee defaults sections. The reviewer, the approver and the run notices are now Setup cards, and the employees table's choices change after Edit and save with Save. Screenshots of those sections at 1440, 2752 and the phone are those of Payroll setup above. |
| Employee defaults `/payroll/setup/employees` | good (g g g g g g g g) | The approver's name and email fields read as before (the names behind them are internal). |
| Make-ready `/compliance/make-ready` | good (g g g g g g g g) | "Who the operations lead and the maintenance lead give a unit's turnover to"; "the operations lead's sheet". |
| Insurance today `/insurance` | good (g g g g g g g g) | Only a comment. |
| Insurance setup `/manage` | good (g g g g g g g g) | The default assignee's placeholder is "A name". |
| A policy `/policies/[id]` | good (g g g g g g g g) | Only comments (policy numbers in them invented). |
| Recommendations `/recs` | good (g g g g g g g g) | Placeholders use invented names. |
| Renewals `/renewals` | good (g g g g g g g g) | Not changed to look at (shared drawer text). |
| A renewal `/renewals/[id]` | good (g g g g g g g g) | Placeholders say "The broker's email of Dec 2…", "The broker called…". |
| People `/users` | good (g g g g g g g g) | Only a comment. |
| The approval link `/approve/[token]` | good (g g g g g g g g) | Only comments. Looked at in its "link no longer works" state (no real link was made on the test project). |
| An NTQ case `/collections/cases/[id]` | good (g g g g g g g g) | Only comments (the tenants named in them are invented). |

## Collections: a final stay with no payments; an intake whose attorney is ahead (Dec 2, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text: a seeded intake (Olusegun Haddad) with its Actions menu and the new dialog open, and a seeded stipulation (Emmanuel Lindqvist) with the drawer set to a final stay and every payment removed; nothing saved. `check:layout --signed-in` on both finds nothing.

| Page | Score | What changed |
|---|---|---|
| NTQ case, an intake `/collections/cases/[id]` | good (g g g g g g g g) | Actions › Change course has "The attorney already filed the summons" on an intake not yet with the attorney: a dialog with the summons date and a reason; the case goes on to Legal at the return date |
| A legal case `/collections/court/[id]` | good (g g g g g g g g) | The stipulation drawer, on a final stay with no payments, says so in one line ("the tenant moves out by the end date") and can be saved with its end date; the summary then shows "Final stay · No payments · Moves out by …" |

## Undo puts Rent Manager back too (Dec 2, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text: a seeded closed legal case with one temporary "Closed: Evicted" step added so Actions › Undo the last step opens its dialog; the step was deleted afterwards and nothing was saved.

| Page | Score | What changed |
|---|---|---|
| NTQ case, closed `/collections/cases/[id]` | fair (g g g g g g f g) | The Undo dialog says the portal reverses the step in Rent Manager itself and reports afterwards what it changed and what is left by hand. The dialog is good at every width (on the phone its text scrolls under the title, buttons in reach). Fair, not from this change: on a phone the head's Actions menu opens past the left edge of the screen, so its items are cut off (rubric 7) |

## Every module: a menu always opens on screen (Dec 2, 2026)

Found in a visual review: on a phone a Collections case's **Actions** button wraps to the left under the balance, and its menu, which always kept its right edge on the button's, ran off the left of the screen ("Read Rent Manager now", "Undo the last step" cut off; rubric line 7 fair). Fixed in the system, `<Menu>` (`components/ui/Menu.tsx`, `place.ts`): under the button, right edges together; from the button's left edge where that would run off the left; above with no room below; over the button when neither side has room, so every item shows; only a menu taller than the window scrolls in itself. `check:layout` now opens the first few menus on every page on the phones and fails one partly off the screen (rule 15, proved on planted pages).

Looked at on the test project at 1440, 2752 and an iPhone 14 at 100% and 160% text, the first menu on each page opened; nothing chosen or saved. On a desk every menu opens where it did before.

| Page | Score | What changed |
|---|---|---|
| An NTQ case `/collections/cases/[id]` | good (g g g g g g g g) | Phone: Actions opens from the button's left edge, every item on screen; at 160% text it slides over the button so Close the case still shows. Was fair on line 7. |
| A policy `/policies/[id]` | good (g g g g g g g g) | Actions opens under its button at the right, as before; on screen at every size. |
| A claim `/claims/[id]` | good (g g g g g g g g) | As before; on screen at every size. |
| A renewal `/renewals/[id]` | good (g g g g g g g g) | The column's Actions: at 160% text on a phone its eleven items fill the window, all showing. |
| People `/users` | good (g g g g g g g g) | A person's "⋯": on screen at every size. |
| Payroll setup `/payroll/setup` | good (g g g g g g g g) | A row's "⋯": on screen at every size. |
| Collections performance `/collections/performance` | good (g g g g g g g g) | A row's "⋯": on screen at every size. |
| Design system `/design` | good (g g g g g g g g) | The Menu example says where a menu opens; the examples open on screen at every size. |
| Insurance overview `/insurance` | good (g g g g g g g g) | Reads the property list with the whole tree kept (`loadPropertyFoundation(sb, { tree: true })`), so a condo level is still a property here, as Insurance insures it; no visible change. Checked at 1440, 2752 and a phone at 160% text: 200, no sideways scroll. |
| Policies `/policies` | good (g g g g g g g g) | Reads the property list with the whole tree kept (`loadPropertyFoundation(sb, { tree: true })`), so a condo level is still a property here, as Insurance insures it; no visible change. Checked at 1440, 2752 and a phone at 160% text: 200, no sideways scroll. |
| Policy `/policies/[id]` | good (g g g g g g g g) | Reads the property list with the whole tree kept (`loadPropertyFoundation(sb, { tree: true })`), so a condo level is still a property here, as Insurance insures it; no visible change. Checked at 1440, 2752 and a phone at 160% text: 200, no sideways scroll. |
| Claims `/claims` | good (g g g g g g g g) | Reads the property list with the whole tree kept (`loadPropertyFoundation(sb, { tree: true })`), so a condo level is still a property here, as Insurance insures it; no visible change. Checked at 1440, 2752 and a phone at 160% text: 200, no sideways scroll. |
| Claim `/claims/[id]` | good (g g g g g g g g) | Reads the property list with the whole tree kept (`loadPropertyFoundation(sb, { tree: true })`), so a condo level is still a property here, as Insurance insures it; no visible change. Checked at 1440, 2752 and a phone at 160% text: 200, no sideways scroll. |
| Recommendations `/recs` | good (g g g g g g g g) | Reads the property list with the whole tree kept (`loadPropertyFoundation(sb, { tree: true })`), so a condo level is still a property here, as Insurance insures it; no visible change. Checked at 1440, 2752 and a phone at 160% text: 200, no sideways scroll. |
| Insurance setup `/manage` | good (g g g g g g g g) | Reads the property list with the whole tree kept (`loadPropertyFoundation(sb, { tree: true })`), so a condo level is still a property here, as Insurance insures it; no visible change. Checked at 1440, 2752 and a phone at 160% text: 200, no sideways scroll. |
| Reports (old link) `/history` | good (g g g g g g g g) | Redirects to Reports as before. |
| Permissions `/users/permissions` | good (g g g g g g g g) | Keeps the whole property tree (the structure editor and the company's own still offer every part and level); no visible change. Checked at 1440, 2752 and a phone at 160% text: 200, no sideways scroll. |
| Administration properties `/users/properties` | good (g g g g g g g g) | Keeps the whole property tree (the structure editor and the company's own still offer every part and level); no visible change. Checked at 1440, 2752 and a phone at 160% text: 200, no sideways scroll. |
| Make-ready board: this week's units `/compliance/make-ready` | good (g g g g g g g g) | Dec 3 2026: the list opens on the units planned for this week ("32 units being turned this week"); "Every vacant unit" holds the rest. Plan the week (beside Add a unit) opens a wide panel: this week or next, a search, and every vacant unit with a tick box, the week's ones first by inspection day; Save the week. Until a week is planned, last week's units still open carry over, said in a note. A unit's record has Turn it this week / Take off this week. Looked at 1440, 2752 and a phone at 160% text on the seed board with 30 and 32 units planned; saved one change through the page |
| Technicians: hours on jobs not finished `/compliance/technicians` | good (g g g g g g g g) | Dec 3 2026: Hours worked includes the time a technician's timers ran on work orders not finished yet, with "x h on jobs not finished" under the figure on the row, in the summary and in their record; the record's open list has a Worked column. On a day with nothing completed, every technician who timed open work now shows hours. Looked at 1440, 2752 and a phone at 160% text on the seed with timers on 175 open orders |
| Make-ready board: the week planned on its tab `/compliance/make-ready` | good (g g g g g g g g) | Dec 3 2026: Plan the week left the header; the Week plan tab is the one place for a week: the week's units (picked, or From last week, not finished), each with Show the work opening its scope (the AppWork tasks with who and which day, moved out and days vacant, the inspection with a link to AppWork, unit type, renovation, crew, notes), Pick the week's units, then the crews' days for those units. The picker ticks last week's unfinished units already and opens each unit's scope in place. Portfolio, property and group sit in each tab's own toolbar. Looked at 1440, 2752 and an iPhone 14 at 160% text on the seed board with 30 units last week and 15 this week; took one carried unit off and saved |
| Technicians: hours by day `/compliance/technicians` | good (g g g g g g g g) | Dec 3 2026: Hours worked are when the timers ran, day by day, on any job; a technician's record lists every day of the period with its hours ("Nothing timed" on a day with none), and the jobs done show Timed that week beside Start to complete. Looked at 1440, 2752 and an iPhone 14 at 160% text on the seed's week of Nov 9 with timers on 120 finished and 175 open orders |

## Time-card review notes in English (Dec 3, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on the seed's run filtered to To accept, By rule; the seed now has three Spanish notes with their kept English. Nothing was clicked or saved.

| Page | Score | What changed |
|---|---|---|
| Time-card review `/payroll/runs/[id]/exceptions` | good (g g g g g g g g) | A note in Spanish reads in English in the Notes column, with "As written: “…”" beneath it in the muted small type; an English note is unchanged. The Reopen drawer quotes the English with the original under it, as the tubs do. At 2752 the original sits on two lines under the English; on the phone it wraps in the stacked row with no overflow. |
| A pay run, Step 2 `/payroll/runs/[id]` | good (g g g g g g g g) | Nothing on screen changed: the Step 2 summary of the time-card review shows no notes, so it is not given their English (`reviewPanel` skips it in a step). Looked at on the seed's run at 1440, 2752 and an iPhone 14 at 160% text. |
| A pay run, Steps 5 and 6: the guided audit `/payroll/runs/[id]` | good (g g g g g g g g) | Who to check lists each contractor still out on Review the back-charges, one line each with Walk me through it. The audit opens in the standard Drawer with its step progress: one step per screen, a sentence or two, one Check this yourself box, only that step's rows, Back and Next in the footer, the fix and its buttons on the last step. The progress line uses short labels (The flag, Earlier punches, Register-only pay, This period, The fix), so it is not the same words as each step's heading, and on a phone at 160% it stays four lines and leaves room for the step. Looked at on the drawer itself with invented data at 1440, 2752 and an iPhone 14 at 160% text (this session had no test-project login for the signed-in page). |
| A pay run, Step 6: what needs you apart from what is only worth knowing `/payroll/runs/[id]` | fair (g g g g g g g g) | Review the back-charges now lists under Needs you only the red checks that hold the figures, and folds the rest under a closed For your information disclosure with neutral marks, so nothing that needs no action is red or mixed in. Built only from the existing Todo list and Disclosure. Scored fair until it is looked at signed in on the seed run: this session had no test-project login, so it was checked in code and on the live run as text, not in screenshots. |

## Compliance: typed time accepted as worked; the make-ready filters in one row (Dec 3, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin, with timer stretches put on the seed's completed orders for the week of Nov 9 (taken off afterwards).

| Page | Score | What changed |
|---|---|---|
| Technicians: typed time accepted `/compliance/technicians` | good (g g g g g g g g) | A technician's record has "Time typed in by hand, over 8 hours · N": where, when it was typed, the time typed, and whether it counts (a green "Accepted, counted" or "Not counted"); a person with Edit has Accept as worked / Stop counting it on each. Accepting raises the day's hours and the record reloads at once (10.7 h to 20.7 h on the test week). On the phone each entry stacks with its button under Change; no overflow at any size. |
| Make-ready board: filters in one row `/compliance/make-ready` | good (g g g g g g g g) | On the Units tab the search, the crew and the portfolio, property and group dropdowns share the first row, with the unit count at its end; the status pills have the second row to themselves. At 2752 the row ends well short of the edge; on the phone the controls stack, full width. |

## Leasing: a new module, with a lead added by hand (Dec 4, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on the leasing seed (3,494 leads over a year, 66 Zillow listings, 6 agents). Nothing was saved.

| Page | Score | What changed |
|---|---|---|
| Leasing today `/leasing` | good (g g g g g g g g) | New. Who is waiting, oldest first: new leads to answer, renters who wrote again in Zillow, leads to follow up (12 shown, the rest behind a link), and Zillow emails the portal couldn't read; the figures (median first answer, within target, leads in 30 days, reached a showing) on the right. "Add a lead" is the one main action. At 2752 the page keeps its width; on the phone the figures follow the queue. |
| Leads `/leasing/leads` | good (g g g g g g g g) | New. Figures, then search, stage and period pills, then the table (50 at a time); a row opens the lead. "Add a lead" opens a drawer: where it came from (phone call, text, email, walk-in, another site, referral, other), name, phone, email, property, agent and when it came in; a likely duplicate by phone or email warns and links to the lead already there. On the phone each lead is a card; the stage pills wrap to five rows. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | New. What they asked and the timeline (log a call, text, email, visit or note) on the left; what needs attention, the stage (Lost asks a reason), the agent and the details on the right. A lead added by hand from a call or a walk-in doesn't claim "first answered after 0 min". |
| Leasing setup `/leasing/setup` | fair (g g g g g g g f) | New. The inbox address and label, answer targets, lost reasons, Zillow listings tied to properties, agents and the properties they cover, and the inbox reads. Open: the 66 listings are a long table (50, then "Show 16 more"), and on the phone each is a card with its property select, about 75,000px in all; a filter for untied listings would shorten it. |
| Home `/home` | fair (f g g g g g g g) | Leasing joins the queue with its own card (new leads to answer, renters who wrote again), opening Leasing today; nothing else changed. Open: with five modules the queue's grid at 2752 leaves Leasing alone in its row beside an empty half (the same hole any odd count leaves); Leasing has no figure under "December so far" yet. |
| Permissions `/users/permissions` | good (g g g g g g g g) | Leasing is a module like the others: "Leasing 3 of 3" in a person's summary, and its three pages (Leasing today, Leads, Leasing setup) with their parts and the action Read the leasing inbox now under "Pages they can open". Nothing else changed. |

## Leasing: Units, from Rent Manager (Dec 7, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on the leasing seed (1,444 units at the seed's Rent Manager properties: 62 vacant, 38 on notice, 16 held for an applicant). Nothing was saved. Rent Manager isn't connected on a local server, so its warning shows above the figures; on the live portal it doesn't.

| Page | Score | What changed |
|---|---|---|
| Units `/leasing/units` | good (g g g g g g g g) | New. Figures (vacant with the median days empty, on notice, held for an applicant, held back by the team), then search, property and bedroom selects and status pills (vacant or on notice first), then the table, 50 at a time: unit and address, property and building, type (beds and baths over square feet and Rent Manager's type), asking rent, status with when it can be offered (now, empty N days; or the move-out date), and the team's floor and access notes. A row opens a drawer with Rent Manager's details and, for someone with Edit, the floor, elevator, step-free access, a note and "Offer this unit". "Read units now" is the one main action. On the phone each unit is a card and the four figures sit two by two. |
| Units `/leasing/units` (types, filters, offer switch) | good (g g g g g g g g) | Re-checked Dec 7 2026 at 1440, 2752 and the phone. The toolbar adds portfolio, group, kind of unit and a Clear filters button; each select lists only what the list narrowed by the others holds, and a status pill with nothing in it is gone. The type column reads the worked-out size ("1 bd + den · 1 ba", "Store or office") over Rent Manager's own type name. A new Offered column has a switch per row (it doesn't open the drawer). Off the market shows the Rent Manager unit status and why, with a note on how to bring a unit back; a unit in Make Ready reads vacant, being made ready. The drawer's floor is a list (basement, ground, 1 to 15) and adds parking and its kind. |
| Leasing setup `/leasing/setup` (kinds of parking) | fair (g g g g g g g f) | Re-checked Dec 7 2026 at 1440, 2752 and the phone. A "Kinds of parking" card under the lost reasons: the kinds as chips (each removable with Edit) and a field with "Add the kind", the same pattern as the lost reasons; a unit's drawer offers these. Open, as before: the 66 listings make a long table. |

## Leasing: outcomes, phone, showings and reports (Dec 7, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on the leasing seed (3,453 leads over a year, 1,542 showings, 4,257 calls, 487 leads matched to a Rent Manager prospect). Nothing was saved. Google, Telebroad and Rent Manager aren't connected on a local server, so a few seeded showings say the calendar couldn't be written.

| Page | Score | What changed |
|---|---|---|
| Leasing reports `/leasing/reports` | good (g g g g g g g g) | New. Period pills (90 days, 12 months, everything); figures (leads, typical first answer and the share within the target, shown a unit, moved in, lost); "What stands out", each insight an alert with its numbers; the funnel from lead to move-in as a ranked bar list with each step's share; showings and calls figures; then sortable tables by month, source, property (15 at a time) and agent, and lost reasons as a bar list. On the phone each table row is a labelled card, so the page is long but reads in order. |
| Leasing today `/leasing` | good (g g g g g g g g) | Adds "Showings today" (each with its lead, unit and agent, and Shown / Didn't come once its time has come), the numbers that called the leasing line and aren't a lead yet (Make a lead or Set aside), and a "Calls and Rent Manager" card with when each was last read. The waiting card now also counts a missed call on a lead being worked. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | Adds a Showings card (Book a showing opens a drawer with day, time, length, agent, unit, note and that day's busy times; Move and Cancel it on a booked one) and, once matched, an "In Rent Manager" card with the prospect's stage. Calls read from Telebroad and Rent Manager's stage changes sit in the timeline with where they came from. |
| Leasing setup `/leasing/setup` | fair (g g g g g g g f) | Adds a Showings card (the leasing calendar's address, defaulting to the inbox, and how long a showing usually takes), "The old inquiries sheet" (paste its link, then a property per tab and Bring in, each tab's result on its line) and a table of the Telebroad and Rent Manager reads. Open, as before: the 66 listings make a long table. |

## Leasing: unit types, the showings calendar and contact details (Dec 7, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on the leasing seed (1,444 units in 11 unit types, one set by the team; 1,502 showings). Nothing was saved. Gmail and Telebroad aren't connected on a local server, so "Show the whole email" says the inbox isn't connected, and calls show their Telebroad id because no link is set.

| Page | Score | What changed |
|---|---|---|
| Showings calendar `/leasing/calendar` | good (g g g g g g g g) | New. Previous, this and next week; figures (showings, still booked, came, didn't come); "Did they come?" lists past showings still marked booked, each opening its lead; then a day grid of agents by day (Monday to Sunday), each showing its time and renter, linking to the lead, with a badge once marked. On the phone the grid keeps the agent names still and scrolls the days sideways. |
| Units `/leasing/units` | good (g g g g g g g g) | Adds a "Unit types" card under the list: each Rent Manager type with its note, what the portal reads it as and from what (or "Set by the team"), its units and where; a row opens a drawer to set the kind, bedrooms, bathrooms and den, or "each unit's own", or go back to what the type says. An off-market unit's status line carries the office's comment; a held-back unit shows the team's reason under its switch, and the unit's drawer asks for it when Offer is unticked. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | A Zillow email on the timeline has "Show the whole email" (from, subject and the whole text, read from the inbox when opened); a call from Telebroad links to it ("Listen in Telebroad" on a voicemail) once the link is set on Setup, else shows its Telebroad id. |
| Leasing setup `/leasing/setup` | fair (g g g g g g g f) | The Showings card adds "Open a call in Telebroad", the link with {id}. Open, as before: the 66 listings make a long table. |

## Leasing: every email, texts, voicemails, agents' hours and the next step (Dec 7, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on the leasing seed (3,453 leads with emails both ways, texts and voicemail transcripts on their timelines; six agents with working hours). Nothing was saved. Gmail, Google Calendar and Telebroad aren't connected on a local server, so the calendar's busy times are left out (an info alert says so) and the webhook reads as waiting to be set up.

| Page | Score | What changed |
|---|---|---|
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | A "What's next" card at the top: the day count since the lead came in, the step in hand and a journey from Came in to Moved in (reached steps dated, the next one marked with what to do), with that step's buttons (Call and Text on the phone, Answer in Zillow, Book a showing, They came / didn't come, Move the showing, Text them the application, Mark lost). Every email with the lead, both ways, and texts and voicemail transcripts sit in the timeline; each email has "Show the whole email" (with To), stored when it was read. |
| Showings calendar `/leasing/calendar` | good (g g g g g g g g) | Week or "Month, one agent", an agent select and "Showings / Only free times". The month is one agent's weeks, Monday to Sunday, each day with its showings (and "Free at N times" under them) or, with free times, the free ranges (their hours less their showings and the calendar's busy times), "Off" or "Fully booked". "Did they come?" follows the chosen agent and sits in two columns, so its rows stay under 1,400px at 2752. On the phone the grid keeps the week labels still and scrolls the days. |
| Showings calendar, month `/leasing/calendar?view=month` | good (g g g g g g g g) | The month view on its own address, checked like the week. |
| Units `/leasing/units` | good (g g g g g g g g) | An Offered select (all, offered only, not offered only) in the toolbar, kept between visits; the "Held back" figure opens the not-offered list. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | Rebuilt in sections like Payroll and Insurance setup: a section list on the left (Leads coming in, Working the leads, Units, Reads and history) beside the inbox, Zillow listings (10 at a time, with Show more, which closes the long-table note), phone, texts and voicemail (each reader's state, the voicemail mailbox and the Telebroad link), targets, agents and their hours (a column, and an hour range per weekday in the agent's drawer), showings, lost reasons, kinds of parking, what the portal read (8 at a time) and the old sheet. |

## Leasing: the calendar's showings, every agent's month, setup behind Change (Dec 7, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on the leasing seed (now with leads and showings from the leasing calendar, emails from agents' own mailboxes and calendar reads). Nothing was saved.

| Page | Score | What changed |
|---|---|---|
| Showings calendar, month `/leasing/calendar?view=month` | good (g g g g g g g g) | The month now opens for every agent: each day lists its showings with the renter and the agent's first name (kept on one line with the name before it), or with "Only free times" each working agent's free ranges; the agent select still narrows it to one. "Month, one agent" is now "Month". |
| Showings calendar `/leasing/calendar` | good (g g g g g g g g) | The agent select offers "Every agent" in both views. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | Every section with fields is read-only until its Change; then Cancel and Save, one section at a time (the save bar is gone). Zillow listings show the property as text (Not tied yet as a badge) until Change, then the selects, and Done. "Read everything now" replaces "Read the inbox now". The reads table adds the calendar's. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | The Stage card is gone: the stage moves by itself (contacts, showings, Rent Manager); Mark lost and, on a lost lead, Bring it back sit on What's next. An email from an agent's mailbox says whose. |
| Units `/leasing/units` | good (g g g g g g g g) | Offered only by default; "Offered or not" shows every unit. |

## Leasing: summaries on the timeline, the calendar's other events, agents paused or removed (Dec 7, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on the leasing seed (now with Telebroad AI summaries on most calls someone spoke on, one-sentence summaries on most emails, a paused agent and one taken off the team). Nothing was saved. The calendar's other events come live from Google, which the test project has no access to: the page was looked at without them, and with them on the live preview.

| Page | Score | What changed |
|---|---|---|
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | A call shows Telebroad's AI summary under a badge, with its key points, above the link that opens it in Telebroad. An email shows a one-line summary only; "Show the whole email" opens it without quoted replies, the signature, the phone footer or legal notices. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | Each section's Change sits in its card's own header, next to what it changes (on a phone it had fallen under the section's text, away from the card). Settings read as plain values until Change, no greyed boxes. Agents show Taking leads or Paused; an agent's drawer pauses them, has them take leads again, or removes them (asked first). |
| Showings calendar `/leasing/calendar` | good (g g g g g g g g) | The leasing calendar's other events (meetings, days off) show as grey lines under each agent's showings, and events for nobody in particular in a row of their own; an agent's free times leave out their events. A calendar Google refuses shows why above the grid. |
| Showings calendar, month `/leasing/calendar?view=month` | good (g g g g g g g g) | The month lists the calendar's other events in each day, with the agents they are for. |

## Leasing: a calendar that reads like one, what is waiting on Today and each lead (Dec 7, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin, on the leasing seed (leads new, waiting, quiet and booked, showings gone past still booked, showings this week and next). Nothing was saved. Moving between weeks and changing the agent or what is shown was checked to keep the page where it was.

| Page | Score | What changed |
|---|---|---|
| Leasing today `/leasing` | good (g g g g g g g g) | One card, "What is waiting", fits on one screen at 1440: a row per kind of work (new leads to answer, wrote or called again, showings gone past, showings to book, to follow up, came with no application), each with its count, how many are late or overdue, and "See them", which opens Leads filtered to those leads; then today's showings (the next one named, opening the calendar), calls from numbers that aren't leads and unreadable Zillow emails, which open below on the same page. The figures and the reads sit beside it. The long lists are gone. |
| Leads `/leasing/leads` | good (g g g g g g g g) | A To do column says what is waiting on each lead in a few words (Answer them · waiting 2 h, Did they come? Showing Sat, Dec 5, Follow up · quiet 4 days, Showing Tue, Dec 8, 3:00 PM), with Overdue, Late or To do on the ones waiting on the team; the list opens sorted by it. A "To do now" figure and a To do pill, with a second row of pills by kind; open leads of any age are included. |
| Leads, filtered from Today `/leasing/leads?todo=result` | good (g g g g g g g g) | Opens on To do and the kind chosen on Today. |
| Showings calendar `/leasing/calendar` | good (g g g g g g g g) | A desk calendar: the days side by side, the hours down the side (72px an hour), each showing a block in its agent's colour (named in badges above) with the renter, the time, the agent and the unit; the leasing calendar's other events in grey, all-day ones in a strip above; a red line at the time now. "Did they come?" is gone from this page (it is on Today and Leads). On a phone the days scroll sideways inside the grid. |
| Showings calendar, month `/leasing/calendar?view=month` | good (g g g g g g g g) | A square per day with its date in the corner (today in a dark circle, other months' days on paper), up to five showings and events as coloured chips, then "+N more", which opens that week. |
| Showings calendar, free times `/leasing/calendar?free=1` | good (g g g g g g g g) | Free times are green dashed blocks on the same grid, a day off is in the strip above. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | Each section's button says what it does: Add when nothing is set yet, Change for a setting swapped for another (the inbox, the targets, the calendar), Edit for a list (Telebroad's settings, the lost reasons, the kinds of parking, an agent), "Add properties" while a Zillow listing has none. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | A call shows Telebroad's own summary (it had shown the opening of the transcript). "Show the whole email" lays the email out: headings, paragraphs joined where the sender's mail broke them, and lists, without stars, image placeholders or the signature. |
| Design system `/design` | good (g g g g g g g g) | Calendar: a week by the hour and a month by the day, on invented showings. |

## Leasing: Spanish read in English on a lead (Dec 8, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin, on a seed lead with a text in Spanish added for the look (its English kept beside it) and removed afterwards.

| Page | Score | What changed |
|---|---|---|
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | A text, note, Zillow message or the lead's own message written in Spanish reads in English, with "As written:" and the original beneath in the quiet style, as the time-card review's notes do. "Show the whole email" opens an email in Spanish in English, the email as written below it. |

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on seed legal cases past the summons with no docket. The "Add docket" dialog was opened and cancelled; nothing was saved.

| Page | Score | What changed |
|---|---|---|
| Legal cases `/collections/court` | good (g g g g g g g g) | A case past the summons with no docket shows "Add docket" in the Docket column (it asks for the number there, without opening the case); before the summons it still says "Not yet" |
| A legal case `/collections/court/[id]` | good (g g g g g g g g) | From the return date on, a case with no docket shows "Add docket" in the head line, where the docket shows once saved; it opens the same dialog as Actions › Add the docket number |
| A case `/collections/cases/[id]` | good (g g g g g g g g) | The same case screen: a legal case from the return date on with no docket shows "Add docket" in the head line, at 1440, 2752 and on a phone at 160% text; an NTQ case is unchanged |

## Leasing: calls on Today with what was said, a text that reads as one, the calendar's buttons on the calendar (Dec 8, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin, on the leasing seed, with a summary put on one seed call to the leasing line and a text written like an email added to a seed lead for the look; both were taken off afterwards.

| Page | Score | What changed |
|---|---|---|
| Leasing today `/leasing` | good (g g g g g g g g) | Every call to the leasing line from a number that isn't a lead is listed under What is waiting, always, not behind a link: answered or not, Telebroad's summary of what was said with its key points (or that nobody spoke, or that the summary isn't in yet), when, how many calls, and the call in Telebroad. The Setup button is gone from The reads. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | A text written like an email shows without its signature, and says under it that it is a text, from which of our lines, and that the signature is left out; it opens the conversation in Telebroad once the link is set on Leasing setup (until then, its Telebroad id). |
| Showings calendar `/leasing/calendar` | good (g g g g g g g g) | Previous week, This week and Next week sit on the calendar's own header beside its dates. Days off of people who aren't agents no longer take every agent's free time. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | The inbox, the targets and the calendar say Edit; a Zillow listing says "Assign a property". Telebroad has a field for where a text conversation opens. |

## Payroll: unit paints from the make-ready board (Dec 8, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on the open November run with the paint seed (`seed-paint.mts`: two invented painters, 26 Paint tasks in every case). "Include the 13 ready" and the unit type drawer were tried; the seed was run again afterwards and the history line removed.

| Page | Score | What changed |
|---|---|---|
| Unit paints `/payroll/runs/[id]/paint` | good (g g g g g g g g) | New: where the paints stand and the painters, the figures, each painter's pay For Payroll Entry, then the paints by what is left to do. The ready ones are one list with a total, Pay and bill on each row and Include the ready in one go; only a paint with something to look at is a card, with what was written, Rent Manager's type, the Cost, the pay and the bill side by side. Decided paints are lists that open whole. |
| The tubs `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | Says the unit paints are part of the step and opens them. |
| Run guide, Step 3 `/payroll/runs/[id]` | good (g g g g g g g g) | The step is called Decide the tub jobs and unit paints; a row gives the paints in the run, left to decide and billed to the owners, and the unit paints have their own button beside the tub jobs (the one with work left is the main one). Looked at on the test project with the paint seed at 1440, 2752 and a phone at 160% text. |
| Unit paints, photos `/payroll/runs/[id]/paint` | good (g g g g g g g g) | Each paint shows its make-ready task's photos as thumbnails (the system's new Thumbs, shared with the tubs) that open full size, with a Photos count on the ready list; photos come through the portal, fetched fresh from AppWork. |
| Design gallery `/design` | good (g g g g g g g g) | Adds Thumbs, the photo strip used by the tubs and the unit paints. |

## Leasing: a call's points at full width, folded (Dec 8, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin, on the leasing seed's lead with a summarized call.

| Page | Score | What changed |
|---|---|---|
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | A call's key points read across the whole event, not squeezed into the date's width (the timeline's row layout no longer reaches a list inside an event), and sit folded under "The call point by point" beneath Telebroad's summary. |
| Leasing today `/leasing` | good (g g g g g g g g) | Each call to the leasing line shows Telebroad's summary; its points are folded under "The call point by point". |

## Payroll: unit paints laid out as the tubs; the way back (Dec 8, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on the open November run with the paint seed. Step 3's paint button, the head's and the foot's Back to Step 3, and the tubs' link to the paints were each followed and land on Step 3 of the run.

| Page | Score | Notes |
|---|---|---|
| Unit paints `/payroll/runs/[id]/paint` | good (g g g g g g g g) | Each paint to decide is a card as a tub job is: the unit and what it bills to across the top; the task, a Cost that is not the rate as a warning, the photos (or a warning that there are none) and what was written on the left; what it is priced as, paid and billed, its alerts and what to do with it on the right. A decided paint shows the reason it was given (paid outside the portal, left out, declined). The foot opens the tub jobs or goes back to Step 3. |
| The tubs `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | Back to Step 3 keeps the address it was handed. Nothing else changes. |
| Run guide, Step 3 `/payroll/runs/[id]` | good (g g g g g g g g) | The paints' line also says how many were paid outside the portal already. |

## Leasing: contact from the portal, agents' several times a day, properties not shown (Dec 8, 2026)

Screenshots at 1440, 2752 and an iPhone at 160% text, on the test project.

| Page | Score | Notes |
|---|---|---|
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | Call, Text them and Email them sit under the lead's road whatever the step; Text and Email open a dialog that sends through Telebroad or the leasing inbox, saying where the answer comes back. Without a phone or email a quiet line says what to add. The timeline writes only a visit or a note. On a phone the buttons wrap to two lines. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | An agent's day holds several times, each with Remove when there is more than one and "Add another time on Monday" under them. Showings has "Properties not shown", a list of checkboxes behind Add/Edit; Telebroad has the line texts go from. |
| Units `/leasing/units` | good (g g g g g g g g) | Units at properties left out of showings aren't listed; the lede says how many properties are left out. |
| Showings calendar `/leasing/calendar` | good (g g g g g g g g) | Showings booked on the agents' own calendars appear with the others; an agent's hours with a break show the whole span of the day. |

## Payroll: posting to Rent Manager says what stops it, and greys out while it runs (Dec 8, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin, on the seed's open run at Step 9, with a posting job added to it for the look (first running, then stopped) and taken off afterwards.

| Page | Score | What changed |
|---|---|---|
| A pay run `/payroll/runs/[id]` | good (g g g g g g g g) | Step 9 lists what stops posting (a row on the run that still needs a decision, a failing tie-out) in a stop notice above the button, and the button is greyed out until it is put right. While a job runs the button stays greyed out and reads "Posting 5 of 16" beside the progress bar. A try that stopped says why on the step, not only in the run's history. |

## Payroll: Step 9 names each failing check (Dec 8, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin, on the seed's open run at Step 9. The seed has no run with processed checks, so the blocked list itself was read in code: it is the step's existing to-do lines (the same ones Step 6 shows for a failing check), under the stop notice the earlier entry scored.

| Page | Score | What changed |
|---|---|---|
| A pay run `/payroll/runs/[id]` | good (g g g g g g g g) | "What stops posting" on Step 9 lists each failing check by name with its gap and what to do, not "2 tie-out check(s) fail on the run". A tub man's or painter's pay check says what Fingercheck pays against the included jobs and that it has to match to the penny. |

## Leasing: from approval to the keys, and first-month offers (Dec 8, 2026)

Screenshots at 1440, 2752 and an iPhone 13 at 160% text, on the test project, signed in as the test admin, on the seed's leads at Lease sent and Lease signed and the seed's two offers.

| Page | Score | Notes |
|---|---|---|
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | The road runs Approved, Lease sent, Lease signed, Payments received, Moved in. Each new step has its own button beside Mark lost ("Sent another way", "Signed outside Rent Manager: find it there", "Paid by an agency: read its letter") and a line saying what is still to collect. "In Rent Manager" adds the lease, the deposit and the first month paid against what is due. A first-month offer shows in Details and in the text and email dialogs. On a phone the buttons wrap. |
| Units `/leasing/units` | good (g g g g g g g g) | A "First-month offers" card under the units: on every unit of a property or one unit, the amount, until when and a note, with Add an offer and Remove. The rent column says the offer under the rent. |
| Leasing today `/leasing` | good (g g g g g g g g) | Unchanged to look at; leads at the new steps count as having reached Approved. |

## Leasing: showings side by side, agents' switches, first-month offers up top (Dec 8, 2026)

Screenshots at 1440, 2752 and an iPhone 13 at 160% text, on the test project, signed in as the test admin.

| Page | Score | Notes |
|---|---|---|
| Showings calendar `/leasing/calendar` | good (g g g g g g g g) | Showings whose words need more than their time (a half-hour showing with a name, a time and an agent) sit side by side with the next one instead of on top of it; a long name counts as the lines it wraps to. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | An agent's days and properties are switches (the system's Switch in a setting row), each day's times under its switch. Telebroad says whether texting a lead from the portal works, from the hourly check. |
| Units `/leasing/units` | good (g g g g g g g g) | "Add a first-month offer" beside Read units now; the offers card sits above the units, saying nothing is posted to Rent Manager. A unit's drawer shows its offer and "Give this unit a first-month offer", which opens the offer drawer on that unit. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | Layout unchanged. The first-month offer it shows now comes from the unit of the last showing first (that unit's own offer, then its building's, then the property's), so a unit filed under a building gets the property's offer. Road, buttons and Details read the same at 1440, 2752 and on a phone. |

## Leasing: tiles in their agent's colour, offers folded, several properties and units in one offer (Dec 8, 2026)

Screenshots at 1440, 2752 and an iPhone 13 at 160% text, on the test project, signed in as the test admin.

| Page | Score | Notes |
|---|---|---|
| Showings calendar `/leasing/calendar` | good (g g g g g g g g) | Every showing is in its agent's colour, a renter who didn't come too (crossed out and saying so); a showing with no agent is slate and says "No agent yet", with a key chip for it. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | An agent's drawer lists only the properties Leasing covers; the ones left out in "Properties not shown" aren't offered as switches. |
| Units `/leasing/units` | good (g g g g g g g g) | First-month offers fold to one line under the figures ("1 on now: …"), the list and the note that nothing is posted to Rent Manager open under it; with none, a padded line and the add button. The offer drawer chooses properties and units from lists with a gold check, several at once; on a phone the folded line wraps. |
| Design system `/design` | good (g g g g g g g g) | The multi-select shown in a form too: as wide as the field, no "Every …" line. |

## Payroll: runs by run date; empty tabs open (Dec 8, 2026)

Looked at on the test project at 1440, signed in as the test admin; every tab on the tubs and the unit paints was clicked in turn.

| Page | Score | Notes |
|---|---|---|
| Pay runs `/payroll/runs` | good (g g g g g g g g) | Sorted by the process date, newest first, by default, rather than by the period's start. A sort chosen by hand is still remembered. |
| The tubs `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | An empty tab opens and says there is nothing in it; the page moves to the next tab with work only when the one you are on empties as its last job is decided. |
| Unit paints `/payroll/runs/[id]/paint` | good (g g g g g g g g) | The same as the tubs: an empty tab opens and says so. |

## Leasing: every lead on Leads, a moved-in lead is closed (Dec 8, 2026)

Screenshots at 1440, 2752 and an iPhone 13 at 160% text, on the test project, signed in as the test admin.

| Page | Score | Notes |
|---|---|---|
| Leads `/leasing/leads` | good (g g g g g g g g) | Always every lead, newest first (3,409 on the seed); the 30 days / 90 days / A year choice is gone, so the search sits alone on the toolbar and the figures and stage counts are for every lead. A lead past a stage no longer shows that stage's to-do. Shown 50 at a time as before. |
| Showings calendar `/leasing/calendar` | good (g g g g g g g g) | Layout unchanged; a past showing whose lead already showed, applied or moved on is no longer marked late. |

## Payroll: every problem says what is wrong and how to fix it (Dec 8, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin, on the seed's open runs (Steps 2 to 12), their Rent Manager posting page and packet, the Payroll overview and the `/design` gallery. One `job_failed` record was added to the seed's run for the look (the reviewer's email not sent) and taken off afterwards. The seed has no run with processed checks and an approval, so Steps 8 and 9 were seen in their waiting states; their blocked states are the same list and were checked in code and by `test:issues`. Screenshots are in `docs/design-audit/shots/payroll-issues/`.

| Page | Score | What changed |
|---|---|---|
| A pay run `/payroll/runs/[id]` | good (g g g g g g g g) | Each step's "Still open" marks are now "What stops this step": one line per problem, what it concerns under it, and one button to where it is fixed (another step, a setup section, or the part of this card). Waits use a lock and have no button. The step's skip is said once under the list. What the portal could not do on its own (a pull refused, an email that did not go, a post that stopped answering) is listed above the steps. The duplicate notices it replaces are gone (Step 9's blocked alert and list, the last-try alert, Step 5's new-register alert, the wire's late alert, Step 10's not-tying line and imported-twice alert, Step 13's to-do list). On a phone each button sits under its words. |
| Rent Manager posting `/payroll/runs/[id]/rent-manager` | good (g g g g g g g g) | "Nothing in this run can be posted yet" is the same list, each reason with its fix; failing checks are named, never "2 tie-out check(s)". A post that stopped answering says so with Post again instead of spinning. Rent Manager's own refusal shows on bills and invoices; a bill's blockers all show. |
| Payroll `/payroll` | good (g g g g g g g g) | When the pay calendar has run out it says so, with Add the next periods, instead of "The next one opens by itself". |
| Payroll setup `/payroll/setup` | good (g g g g g g g g) | A checklist that cannot be read says so instead of "0 of 0 ready" in green. |
| Compare `/payroll/runs/[id]/compare` | good (g g g g g g g g) | The pull log has a "What went wrong" column; a refused pull reads "Not kept". |
| Design system `/design` | good (g g g g g g g g) | New section "A problem and its fix" (`Issues`, `Issue`). |

## Payroll: past runs' blocks played back; plain errors; less on the error screens (Dec 8, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin, on a run of its own that `npm run test:replay -- --keep` builds from a copy of the seed's time cards with invented processed checks (so Steps 8 and 9 show their blocked states), with a stalled post, a refused pull and a failed wire reminder on it; all of it was removed afterwards (`npm run test:replay -- --remove`). Screenshots in `docs/design-audit/shots/payroll-replay/`.

| Page | Score | What changed |
|---|---|---|
| A pay run `/payroll/runs/[id]` | good (g g g g g g g g) | Less on each step: the rows that need a decision are one line ("25 lines on the run still need a decision", each under Show the figures); the failing checks are named in one line on Steps 7 to 9 and listed one by one only on Step 6; Step 2 says who has the items (the reviewer, the office, you to accept), not one line per rule; Close names the steps in its way in one line; a locked step says only what it waits for; a list longer than five shows four and Show all. Step 8 says a failing check and the register differences together. A refused download comes back here as one line with Close. The "run itself is at" line is gone when "On you" says it. |
| Rent Manager posting `/payroll/runs/[id]/rent-manager` | good (g g g g g g g g) | A reason every bill shares is said once over the bills, not under each. |
| Pay runs `/payroll/runs` | good (g g g g g g g g) | A list that cannot be read says so instead of "No runs here". |
| Payroll `/payroll` | good (g g g g g g g g) | A run's background failures are listed in its card. |
| Approval link `/approve/[token]` | good (g g g g g g g g) | An expired link says it is too old (not "a newer link has replaced this one"); a server without its key says the link is fine and the portal is at fault. |
| Time-card review `/payroll/runs/[id]/exceptions` | good (g g g g g g g g) | With no reviewer address set, the page says the list can't be sent and links to Payroll setup, not only a tooltip on the greyed-out button; with nothing pulled, the notice links to the pull. Otherwise unchanged. |
| Approval packet `/payroll/runs/[id]/packet` | good (g g g g g g g g) | "Not ready to send" names each check that doesn't match (Find the gap) and how many rows need a decision (See each row), instead of one sentence naming neither. |
| Unit paints `/payroll/runs/[id]/paint` | good (g g g g g g g g) | When the make-ready board's last read failed, the notice has a title and Open the board. |
| The tubs `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | AppWork's failed read is said in plain words with what happens next, under a title, not its raw text. |
| Rent Manager mapping `/payroll/setup/rent-manager` | good (g g g g g g g g) | Opens Payroll setup at its Rent Manager section, unchanged to look at. A diagnostic lookup that fails now says what happened in plain words, with Rent Manager's own text on hover; the test project has no failing lookup, so only the unchanged state was seen. |

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin. The test project has no Rent Manager, so the drawer was fed invented transactions for the look (in the working copy only, never committed); its refusal state was seen as served.

| Page | Score | What changed |
|---|---|---|
| A case `/collections/cases/[id]` | good (g g g g g g g g) | The Ledger drawer shows the tenant's whole Rent Manager ledger as Rent Manager prints it: Date, Reference #, Description, Comment, Amount, Balance, newest first, credits included, with Balance now and the number of transactions; no "Balance brought forward" row. A ledger that doesn't add to Rent Manager's balance says so in a warning. On a phone each line is a card |
| A legal case `/collections/court/[id]` | good (g g g g g g g g) | The same Ledger drawer |

## Tubs and unit paints from both of AppWork's places (Dec 9 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin, with a make-ready tub task and a paint work order added for the look and removed after.

| Page | Score | What changed |
|---|---|---|
| The tubs `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | A tub from the make-ready board shows beside the work orders, named "Make-ready task N"; two jobs in one unit say "jobs", naming each by where it came from. |
| Unit paints `/payroll/runs/[id]/paint` | good (g g g g g g g g) | A painter's paint work order shows beside the board's tasks, named "Order N", its photos from the order. Each job has a **Not a unit paint** button (the reason is optional) that takes it off the list into its own tab, Not unit paints, where Undo brings it back. |

## Inventory: a new module for flooring, appliances, smoke detectors and door locks (Dec 9 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, on the inventory seed (`scripts/test-data/seed-inventory.mts`: invented vendors, about 32 purchases, 12 weekly runs, documents to check, flags and a month's count). The seed's day is Nov 18, so pages that follow the real clock (Activity, What I did this month) were also seen on a seeded week; the current week is empty there, and says so.

| Page | Score | What changed |
|---|---|---|
| Inventory today `/inventory` | good (g g g g g g g g) | New. One queue of what needs someone, in bands (Billing, Rent Manager, Documents, Appliances, Waiting more than 14 days, Running low), each row with its fix; stock at cost, the week's run, appliances waiting and the month's count on the side. A field-only login goes straight to the field pages. |
| Activity `/inventory/activity` | good (g g g g g g g g) | New. A week of takes, bring-backs, installs, moves and receipts, filtered by property, person, item and kind; a unit is named with its property; a billed entry says so. On a phone each entry is a card. |
| Appliances `/inventory/appliances` | good (g g g g g g g g) | New. One row per appliance by serial, with status, unit (property · unit, or Planned: …), days waiting and cost; the field's flags sit above with a box to say what was done. |
| An appliance `/inventory/appliances/[id]` | good (g g g g g g g g) | New. Its serial, cost, where it is and its history, with plan, install, move and damage. |
| Weekly runs `/inventory/billing` | good (g g g g g g g g) | New. One row per week with its status and total; a stopped run says what to do. |
| A weekly run `/inventory/billing/[id]` | good (g g g g g g g g) | New. One card per check (location or property, item type, at most $5,000) with its Rent Manager postings and its lines by unit; credits, refunds and over-cap amounts as cards to do by hand; Post while it is prepared. |
| Field pages `/inventory/field` | good (g g g g g g g g) | New. Big buttons for the techs, in English or Spanish: Take, Find an appliance, Count, What I did. |
| Count `/inventory/field/count` | good (g g g g g g g g) | New. One item at a time, a number box and Next; the month's count shows who counted what. |
| Find an appliance `/inventory/field/find` | good (g g g g g g g g) | New. Photograph the serial sticker or type it; the match opens with what can be done with it. |
| What I did `/inventory/field/mine` | good (g g g g g g g g) | New. The month's own entries, newest first, each with its unit (property · unit) and day; none says "Nothing yet this month." |
| Take `/inventory/field/take` | good (g g g g g g g g) | New. Item, how many, the unit, why and a photo, one step per screen on a phone. |
| Purchases `/inventory/purchases` | good (g g g g g g g g) | New. Every purchase with vendor, document, total and where it stands in Rent Manager; Upload a document at the top. |
| A purchase `/inventory/purchases/[id]` | good (g g g g g g g g) | New. Its lines with tax and extras spread to the penny, its serials, and its postings; Post when the location is set up, or "Look for it in Rent Manager from Billing" while an answer was lost. |
| Check a document `/inventory/purchases/review/[doc]` | good (g g g g g g g g) | New. What was read, in a two-up form; each line can be fixed, each extra removed; a failed read says why and how to enter it by hand. |
| Setup `/inventory/setup` | good (g g g g g g g g) | New. Tabs for the catalog, billing and each location's Rent Manager numbers, grouped under headings (accounts, expense, Nova's purchases, invoices). |
| Stock `/inventory/stock` | good (g g g g g g g g) | New. What is on the shelf by item with cost, low marks and the month's count. |
| Home `/home` | good (g g g g g g g g) | The Inventory module appears with the others for a login that can see it; otherwise unchanged. |
| Permissions `/users/permissions` | good (g g g g g g g g) | Inventory's parts (Today, Purchases, Stock, Appliances, Activity, Billing, Field pages, Setup, and the Post and Read now permissions) listed with the other modules; otherwise unchanged. |

## Collections setup on the setup layout, and who is copied on each email (Dec 9 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin. A CC address was added, saved, read back and removed again.

| Page | Score | What changed |
|---|---|---|
| Collections setup `/collections/setup` | good (g g g g g g g g) | On the layout every setup page uses: the sections on the left (How collections runs, People and emails, Letters and connections, Testing and data) and a card per subject, each read as plain words until its Edit (or Add) is pressed, one card at a time, with Cancel and Save on the card. The tabs are gone: Testing and emails and the sheet import are sections at the foot. New card under Who gets what: Copied on each email, a list per email (the attorney's, the PM call list before the quit date, the review, the daily to-do, the marshal's, the PM's), with who it already goes to as the hint |

## Compliance: violations and Section 8 cases (Dec 9 2026)

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, signed in as the test admin, with the violations seed (`scripts/test-data/seed-violations.mts`: 236 cases, 745 items, 207 work orders, a file of three letters waiting and one the reader could not read). The layout sweep passes on each page at every width.

| Page | Score | What changed |
|---|---|---|
| Violations and Section 8 `/compliance/violations` | good (g g g g g g g g) | New. Two tabs, City violations and Section 8, each with the old sheet's columns: Inspector (or Caseworker), Created, Due by, Address, Assigned to (the AppWork technician, the work order and who follows it), Description, and Fine (city) or Payment lost (Section 8, only when one is abated). Open cases first, the most late on top; the figures above filter the list (Open, Late, Due within the days set, Needs a work order, Closed or Payment abated). Add letters is the one gold button; letters waiting to be checked show in a notice above. Fixed after the first look: an unrecorded re-inspection showed "Late 0 days"; it now counts from the re-inspection day |
| A case `/compliance/violations/[id]` | good (g g g g g g g g) | New, on the detail template: What's next with the stage's one action (make or link the work order, re-inspection asked for, its date, the result, close), the items with their state, and the timeline with a note; the side holds what needs attention, the work orders, the letters, the housing payment (Section 8) and the details. Making a work order is confirmed with the text AppWork will get |
| Letters to check `/compliance/violations/letters` | good (g g g g g g g g) | New. Drop several scanned letters at once; each is uploaded, then read, with its progress listed. Each file lists the letters found in it with Check and file, or Set aside (a rental license is offered as set aside) |
| Check a letter `/compliance/violations/letters/[id]` | good (g g g g g g g g) | New, on the form template: which case (new, or the open case it follows, found by number or unit), then the case, where (the Rent Manager unit found by address), who and when, and the items with their due days. Fixed after the first look: the items were squeezed into a narrow numbered column; each is now a fieldset of its own |
| Compliance today `/compliance` | good (g g g g g g g g) | A card of violation cases that need someone (late, due soon, waiting for a work order), and a figure for Section 8 payments abated when there are any |
| Compliance setup `/compliance/setup` | good (g g g g g g g g) | Two new cards: Violations and Section 8 (the morning email, off by default, to and copied; due-soon and default days to comply; the work order priority; Connect AppWork's updates) and Who sends the letters. Fixed after the first look: an "In use" column said Yes on every row; only one no longer in use is marked now |

## Leasing: every email that didn't become a lead, Zillow's or not (Dec 9, 2026)

Screenshots at 1440, 2752 and an iPhone 13 at 160% text, on the test project, signed in as the test admin, with one invented non-Zillow email planted and removed afterwards.

| Page | Score | Notes |
|---|---|---|
| Leasing today `/leasing` | good (g g g g g g g g) | "Emails that didn't become a lead" is always a row of What is waiting (a tick and "Nothing waiting" when empty). Its list shows Zillow's the portal couldn't read and other emails that may be a renter, each with a badge saying which, the start of what it says, and Add as a lead beside Set aside; on a phone the buttons wrap under the text. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | Layout unchanged. The leasing inbox's line says other emails that may be a renter are listed on Leasing today, and a read's line counts them ("N not from Zillow to look at"). Same at 1440, 2752 and on a phone. |
| Leasing today `/leasing` | good (g g g g g g g g) | An email not from Zillow has a third button, "Never list <domain>" (or the address, for a free mail service), beside Add as a lead and Set aside; the list's note says tenants and listed senders are left off. On a phone the buttons wrap under the text. Checked at 1440, 2752 and on a phone at 160%. |
| Leasing today `/leasing` | good (g g g g g g g g) | Calls and emails that aren't leads are one row of What is waiting ("Sort them") and one card, "To sort", with a Calls and an Emails tab, each with its count; only one list shows at a time, and the tab with something in it opens first. An email row shows who it is from, the start of what it says (the rest folded under "All of it"), and a badge saying where it came from (Website form, Email, a rental site, or "Zillow, not read"). Checked at 1440, 2752 and on a phone at 160%. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | A new "Not renters" section under Leads coming in: the senders as chips, Edit to add or remove one, and a plain line when there are none. The inbox line says website-form renters become leads. Same at 1440, 2752 and on a phone. |
| A case `/collections/cases/[id]` | good (g g g g g g g g) | An open legal case at its return date, for someone with Tenant identity, has one line under the alerts: "For the attorney", SSN and Date of birth masked, Show on the right (Copy both appears beside Hide only once shown); shown, a line under it says when they hide again and, when Rent Manager gave only the last 4 digits, says Rent Manager's API gives out only the last 4 digits. On a phone the line wraps: the values, then the buttons. Other stages and people without the switch see nothing. Checked at 1440, 2752 and on a phone at 160% text |
| A legal case `/collections/court/[id]` | good (g g g g g g g g) | The same SSN and date of birth line at the return date |
| A case `/collections/cases/[id]` | good (g g g g g g g g) | Dec 14 2026: the SSN line now shows the whole number, read from Rent Manager's unmasked route; the layout is unchanged from the review above. Only when that read fails does the note under it say "Only the last 4 digits — Rent Manager didn’t give the whole SSN this time. Reload the page to try again, or see it in Rent Manager.", which wraps under the line on a phone at 160% text like the old note |
| A legal case `/collections/court/[id]` | good (g g g g g g g g) | Dec 14 2026: the same whole SSN at the return date |
| A legal case `/collections/court/[id]` | good (g g g g g g g g) | Dec 14 2026: "Behind, but promised to pay — hold off" asks "Hold through Dec 14" and says the case comes back the day after; the same dialog as before, only its words changed. Saving a stipulation now also says whether it went into the tenant's history in Rent Manager, in the same saved message |

## Compliance: open tasks on the make-ready board; a date range on move-outs (Dec 10, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin. The filters were changed on screen; nothing was saved.

| Page | Score | What changed |
|---|---|---|
| Make-ready board: open tasks `/compliance/make-ready` | good (g g g g g g g g) | The Units tab's first row has an Open tasks multi-select beside the crew, the same drop-down as Collections' filters at the full size of the selects beside it: "Any open task" at the top, then each task still open on some unit being turned with how many units have it, most first. Choosing Re-caulk the tub on the seed's vacant units took 122 units to 7; the address carries `?task=`. At 1440 the unit count wraps under the row; on the phone the drop-down stacks full width like the others. |
| Move-out inspections: date range `/compliance/move-outs` | good (g g g g g g g g) | Moved out has a sixth choice, Date range, which shows From and To day fields beside it, starting from the range that was shown. Sep 1 to Sep 30 on the seed: the intro reads "From Sep 1, 2026 to Sep 30, 2026: …", the toolbar "Moved out Sep 1, 2026 to Sep 30, 2026", and the figures and list follow. On the phone the choices wrap and the two day fields sit under them; no overflow at any size. |
| Design system `/design` | good (g g g g g g g g) | The multi-select shows its full size (`size="md"`) beside a full-size select. |
| Make-ready board: units waiting for the inspection `/compliance/make-ready` | good (g g g g g g g g) | Dec 10 2026: every vacant unit is on the board. One whose move-out inspection isn't done has an amber "Waiting for the inspection" badge in the list and the week's lists, its own pill (Waiting for the inspection · 6 on the test project, with six such units put on for the check and taken off after), and on its record an amber note saying where the inspection stands in AppWork, with See the move-outs; Inspection done reads "Not yet". At 1440 the pills wrap to a second line; on the phone the record's note wraps under its title. No overflow at any size. |

## Compliance: Rent Manager says which make-ready units are vacant (Dec 10, 2026)

Looked at on the test project at 1440, 2752 and an iPhone 13 at 160% text, signed in as the test admin, with four units from Rent Manager and one card Rent Manager has lived in put on for the check and taken off after (the seed has them too).

| Page | Score | What changed |
|---|---|---|
| Make-ready board: units from Rent Manager `/compliance/make-ready` | good (g g g g g g g g) | A home Rent Manager has vacant with no card on AppWork's board is on the board waiting for its inspection: in the list it shows its portal property and "Not looked up yet" for the unit type; its record has the Not on AppWork's board and Waiting for the inspection badges, an amber note saying Rent Manager has it vacant and AppWork has no card yet, an In Rent Manager line (Vacant, or Vacant, held for an applicant) and "On the board since …, vacant in Rent Manager"; the unit type row is left off until its card is read. A card AppWork kept vacant that Rent Manager has lived in leaves the working list. No overflow at any size; on the phone the note wraps under its title. |
| Make-ready board: assign the move-out inspection `/compliance/make-ready` | good (g g g g g g g g) | A waiting unit whose card has an open inspection says who it was last assigned to from the portal, if anyone, in its amber note, whose action becomes Assign the inspection for someone who can change tasks in AppWork. It opens a dialog, "Who does Greenwood Court 148's move-out inspection?", with AppWork's technicians and office users and Assign in AppWork, which stays off until someone is picked. Looked at at 1440 with a test card given an open inspection for the check and put back after; the dialog is the system's own and stacks full width on the phone. |

## Tubs and unit paints: a link to each job in AppWork; the painters' notes in English (Dec 10 2026)

Looked at on the test project at 1440, signed in as the test admin, with a make-ready tub, a work order and a painter's Spanish note added for the look and put back after.

| Page | Score | What changed |
|---|---|---|
| The tubs `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | Each job has a link beside its number: a work order opens in AppWork, a make-ready task opens its unit's make-ready list in AppWork (`/make_ready/{card}`). iPhone photos (HEIC) show as JPEG in every browser. |
| Unit paints `/payroll/runs/[id]/paint` | good (g g g g g g g g) | The same links; the painters' notes ("En proceso 2 cuartos") read in English with the Spanish beneath, as the tubs' do, and a note the translator could not reach says so. |

## Insurance: a package offered as separate policies, each with its own carrier (Dec 10, 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, with the quote drawer and the separate-policies form open (one seeded quote edited and put back afterwards).

| Page | Score | Notes |
|---|---|---|
| Renewals `/renewals` | good (g g g g g g g g) | Not changed to look at (the quote drawer it shares with a renewal). |
| A renewal `/renewals/[id]` | good (g g g g g g g g) | The quote drawer's "As separate policies" shows each policy as a group (Kind, Carrier, Premium), Remove under each once there are three, and "Add another policy to the offer" up to four. The total is read-only, added up from the policies ("Added up once each policy below has its premium" until then). A split quote's title names both carriers. On a phone each field takes its own row. |
| A policy `/policies/[id]` | good (g g g g g g g g) | More › Renew as separate policies (each with its own carrier): two to four "New policy" groups, each with kind, number, premium and carrier; "Add another policy"; the button says how many it enters. Same at 1440, 2752 and on a phone. |

## Insurance: anyone with an Insurance page sees the money, claim amounts included (Dec 10, 2026)

Screens at 1440, 2752 and an iPhone 14 at 160% text, signed in on the test project; a Read-only person with Policies and Claims opened under Fine-tune. `check:layout --signed-in --only /users/permissions` passes.

| Page | Score | Notes |
|---|---|---|
| Permissions `/users/permissions` | good (g g g g g g g g) | Under Policies, Money and accruals, and under Claims, Amounts, offer View or Edit only while the person has any Insurance page: None is greyed, like a part's Edit above its page, and says why. Who can see what names "Seen by anyone with an Insurance page". Nothing else moved; the phone is view-only as before. |

## Inventory: places left out, and locations by their display name (Dec 10, 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, with a property's units open (one seeded unit switched off, saved and put back afterwards).

| Page | Score | Notes |
|---|---|---|
| Take `/inventory/field/take` | good (g g g g g g g g) | Looks the same at 1440, 2752 and on a phone. A unit or common area left out of Inventory is no longer offered, and a take there is refused with "That place isn't in Inventory. Ask the office." (in Spanish for a Spanish phone).
| Setup `/inventory/setup` | good (g g g g g g g g) | A new Places tab: one card per Rent Manager location with a switch, then its properties, each with Units and a switch; a property left out says so, one with units out says how many. Units opens a dialog with a switch per unit (and Find a unit past twelve). Changes wait in the save bar (Save changes / Undo). On a phone Units and the switch stay together under a long name. The Rent Manager tab leaves out a location left out of Inventory and names it in a footnote; its count no longer counts it. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | Two new sections under Working the leads. Automatic replies: a card saying what happens now (off, drafts only, or sent by themselves), which leads are answered, since when and what holds a draft; Edit opens two switches and the sources as checkboxes, and a warning says when the inbox or Claude isn't connected. Signature: the preview as it ends every email, with an agent's name, and Edit opens the five fields above it. Same at 1440, 2752 and on a phone at 160%, the preview wrapping. |
| Units `/leasing/units` | good (g g g g g g g g) | A new card under the units, "Where the buildings are": each address from Rent Manager with its city and ZIP, its property, the team's neighbourhood, whether it is on the map (a link to it, or "Not placed" with the geocoder's reason, marked for attention) and its units; busiest first, ten a page. A row opens a drawer to name the neighbourhood or place it by hand. On a phone the table folds to cards. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | An "Automatic reply" card under What's next: its state as a badge (Ready to send, Check before sending, Sent, Set aside, Not sent), the reasons it is held, "What it was made from" folded (the unit asked about, the units offered instead, the showing times), then the subject and the email to change, the signature it will carry, and Send it / Set it aside. A sent one shows what went and when; a lead with no draft has "Draft a reply". The email dialog says it ends with the signature. Same at 1440, 2752 and on a phone at 160%. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | A new "Learn from the inbox" section under Reads and history: the reading's state as a badge (Reading, Done, Stopped), Start reading / Read again or Stop, and what it has read so far (the months, where it is now, conversations looked at, read and found to be renters, Claude spent of $15, the last read); a warning when it stopped. Before a first reading, one line says what it does and costs. Same at 1440, 2752 and on a phone at 160%. |

## Inventory: measured by the layout check, and its findings fixed (Dec 10 2026)

The signed-in layout check had no Inventory page, so none was ever measured. Run on the test project at every width and phone size (1440, 2752 and an iPhone 14 at 160% text looked at), signed in as the test admin, on the inventory seed. Nothing was added to the test project.

| Page | Score | What changed |
|---|---|---|
| Purchases `/inventory/purchases` | good (g g g g g g g g) | The vendor is a link to the purchase (the row still opens it). The documents to check keep the reading width, centred with the register under it: at 1920 and wider a row's title and its "Check it" sat 1,560px apart. |
| Appliances `/inventory/appliances` | good (g g g g g g g g) | The appliance is a link. A unit ("property · unit") and a flag's line keep each dot with the word before it, so no line on a phone starts with "·". |
| An appliance `/inventory/appliances/[id]` | good (g g g g g g g g) | The title's "· serial" and the history's dots stay with the word before them at 160% text. |
| Weekly runs `/inventory/billing` | good (g g g g g g g g) | "By hand" and "Held back" are blank when there is nothing, not "None" on every row. |
| A weekly run `/inventory/billing/[id]` | good (g g g g g g g g) | A line's unit and the cards' titles keep their dots; on a phone at 160% "· 2-R" no longer starts a line. |
| Setup `/inventory/setup` | good (g g g g g g g g) | A Rent Manager item or reorder mark not set is a blank cell; the stocked items without a Rent Manager item are said once above the table, since what is taken of them is held back from billing. |
| Activity `/inventory/activity` | good (g g g g g g g g) | Unit and note separators glued; no other change. |
| Stock `/inventory/stock` | good (g g g g g g g g) | Separators glued; no other change. |
| A purchase `/inventory/purchases/[id]` | good (g g g g g g g g) | Separators glued; no other change. |
| What I did `/inventory/field/mine` | good (g g g g g g g g) | Separators glued; no other change. |
| Take `/inventory/field/take` | good (g g g g g g g g) | Separators glued in the summary; no other change. |
| Find an appliance `/inventory/field/find` | good (g g g g g g g g) | Separators glued in the matches; no other change. |

## Inventory setup on the form template (Dec 11 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin; one billing switch was changed, saved and put back, and a location's Edit opened and cancelled.

| Page | Score | Notes |
|---|---|---|
| Setup `/inventory/setup` | good (g g g g g g g g) | Now one page of sections like the other setups (form template, section list on the left) instead of tabs: Catalog and prices, Billing switches, Rent Manager accounts, Billed to their own account, Places Inventory serves. Every card reads as words until its Edit (Add, Change) is pressed, one card at a time, then Cancel and Save. Each location's Rent Manager accounts read as names (an account's number and name) with a Ready or Not ready badge and what it still needs; Edit reads that location's own vendors, banks, accounts, charge types and properties from Rent Manager to pick from (number boxes where Rent Manager can't be read, as on the test project). The billing location has its own card. Places lists inactive properties with a badge, and folds the Rent Manager entries marked “not a real building”, with the way to bring one in. Same at 1440 and 2752; on a phone the catalog folds to cards and each card's button sits under its title. |

## Insurance: a past policy, for the record (Dec 14 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the insurance seed (which now carries four past policies and a lawsuit claim on one). A past policy was created, linked and given a claim through the pages, then removed.

| Page | Score | Notes |
|---|---|---|
| A policy `/policies/[id]` | good (g g g g g g g g) | A past policy has a neutral "Past policy, for the record" badge; its figures are Term, Claims, Properties and Documents (no accrual, pay type or schedule); "Premium not recorded" when none was entered; no Schedule or Journal tab and no go-live card. A card says what it is and the date it has to end by, with "Link the policy that came after it", a drawer that lists the later policies with their terms and greys out, with the reason, any that start before it ends. A live policy's link list marks past policies. In a scrolling pick list the rows no longer shrink and overlap when the list overflows (a system fix). Same at 2752; on a phone the figures go two by two. |
| Policies `/policies` | good (g g g g g g g g) | New policy asks first what is being entered: a policy to track or a past policy, for the record. For a past policy the pay type goes, the premium is optional and the end date can't pass today. Past policies sit under Ended with a neutral "past" status and are not counted as drafts. |
| Claims `/claims` | good (g g g g g g g g) | The policy picker shows each policy's term and marks a past policy; the hint says how to add one. |
| Insurance today `/insurance` | good (g g g g g g g g) | No visible change: the drafts to finish leave past policies out (25 drafts, as before the seed added four past policies). Same at 2752 and on a phone at 160%. |
| A renewal `/renewals/[id]` | good (g g g g g g g g) | No visible change: the policies around a renewal leave past policies out, so a past term is never offered as a renewal's neighbour. Same at 2752 and on a phone at 160%. |
## Leasing: replies by text, the team's signature, what renters are told (Dec 14 2026)

Screenshots at 1440, 2752 and a Pixel 7 at 160% text, on the test project, signed in as the test admin, on the leasing seed (now with a text reply, agents' titles and extensions, and what renters are told about the seed's buildings). The layout check passed on all four at every width and phone size.

| Page | Score | What changed |
|---|---|---|
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | The reply card says Email reply or Text reply with its state. "What it was made from" adds what the team confirmed (how to apply, the fee, a building's heat) and, for a Zillow community listing, "Available now" in its sizes; rents now read as dollars ($1,530, not $153,000.00) and alike units show "3 like it". An email draft shows the signature below it as the renter will see it (a short frame); a text draft says it goes through Telebroad, how it ends, and how many of 640 characters it uses. A lead with no draft, a sent reply or one set aside has "Draft by email" / "Draft by text" for the ways we can reach them. A new draft shows at once, without reloading. |
| Units `/leasing/units` | good (g g g g g g g g) | A new card above Where the buildings are, "What renters are told": confirmed and waiting counts, To confirm / Confirmed / All, and a table of building (or Every building), what it is about, what renters are told (with what was said differently before), how often and when the team said it, and its state; one with a conflict is marked for attention, one set aside is dimmed. "Confirm the N said the same way twice or more" and "Add a fact" in the head; a row opens a drawer with the sentence to confirm or rewrite, the team's statements by month, and Set it aside. On a phone the table folds to cards. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | Signature: the preview is the email as the renter gets it, laid out like the team's own (a gold rule, the Nova mark, the name in gold, title and company, address, phone with extension and fax, email and website) in a short frame; Edit adds the office address and fax. Agents: the drawer adds Title and Extension. Automatic replies list texts and calls as sources. Learn from the inbox says it learns what each building comes with, links to Units once it has, and counts this reading's Claude against $20. |

## Violations and Section 8, after the first week of use (Dec 14 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the violations seed (which now carries tenants' phones and emails, finished work orders read item by item, and a few repairs a work order left unsettled).

| Page | Score | Notes |
|---|---|---|
| Violations and Section 8 `/compliance/violations` | good (g g g g g g g g) | New filters: Every portfolio, Every group and Every inspector beside the property and follower, with Clear. A notice says when repairs need someone's word after a work order, and opens those cases. Needs a work order is amber when there are any; Section 8 cases waiting for one now show as such, even with a re-inspection day. The Section 8 caseworker column also names the inspector. |
| A case `/compliance/violations/[id]` | good (g g g g g g g g) | Items are rows, not a table: what is wrong and where, whose, when due, and what the work order said, with the state as a switch (Open, Fixed, Accepted, Not fixed) under each item, always in full (it was a select cut off in a narrow column). A repair the work order left unclear or not done has a notice on its row and in Needs attention. Delete this case is in the page head, in red (it was a quiet button at the foot of the side column). Link an order made in AppWork is in the Work orders card on any open case. Details say Agency, the inspector, and the tenant's phone and email. The re-inspection result and the fine use switches, not checkboxes. |
| Letters to check `/compliance/violations/letters` | good (g g g g g g g g) | Every letter row has the same two buttons on the right, Check and file (or File it anyway) and Set it aside, in the same style (they sat under one letter and beside the next, in two styles). After an upload is read, its first letter opens for checking. |
| Check a letter `/compliance/violations/letters/[id]` | good (g g g g g g g g) | Now on the detail template: short cards in the order the letter reads (which case, the letter, where and the tenant, deadlines, people, items), and beside them what the reader was unsure of and one card that files the letter, sets it aside or opens it. Items are one line each until Change opens them; adding to a case, each item and each change has a switch (Add it or Skip; Apply or Leave as is) instead of a checkbox. Time to comply counts from sits before the re-inspection. A Section 8 letter finds the tenant in Rent Manager once the unit is chosen, and fills in their phone and email when the name matches. After filing, the next letter waiting opens. On a phone the cards stack, the switches wrap and nothing is cut off at 160%. |
| A case `/collections/cases/[id]` | good (g g g g g g g g) | Dec 14 2026: the list beside an NTQ case is the NTQ register only, with its filters (Stage, Portfolio, Property group, Property, the search), shared with the NTQ cases page; no NTQ / Legal pills. Checked at 1440 and 2752 on the test project: the four selects stack in the rail's head, the list scrolls under them; on a phone the list stays folded as before. Back from an 11th recheck and still paid, the quit-day review offers "Wait for the next 11th: back on Jan 11" beside "Close as paid…" |
| A legal case `/collections/court/[id]` | good (g g g g g g g g) | Dec 14 2026: the list beside a legal case is the Legal register only, with its filters (the search, Location, Status, Closed too, Overdue / Due today, With the attorney / Stipulations), shared with the Legal cases page. At the return date the SSN and date of birth card lists everyone on the tenant in Rent Manager, one line each, with "Copy all" while shown |
| NTQ cases `/collections/cases` | good (g g g g g g g g) | Dec 14 2026: no visible change. The filters' logic moved to `useNtqFilters` and the rows to `lib/collections-registers.ts`, shared with the list beside an NTQ case. Checked at 1440, 2752 and a phone at 160% text on the test project: the same toolbar (search, Stage, Portfolio, Property group, Property) and 75 rows as before |
| Legal cases `/collections/court` | good (g g g g g g g g) | Dec 14 2026: no visible change. The filters' logic moved to `legalFilters.ts`, shared with the list beside a legal case. Checked at 1440, 2752 and a phone at 160% text: the same tabs, toolbar (search, Location, Status, Closed too, Overdue / Due today) and 44 rows |

## Insurance: every shape a renewal offer comes in (Dec 14 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the insurance seed (which now carries one quote of each new shape: two policies combined, one property of another policy brought in, a policy divided by property, and an offer onto a policy in force).

| Page | Score | Notes |
|---|---|---|
| A renewal `/renewals/[id]` | good (g g g g g g g g) | Add a quote: How it is offered reads "As the policy is today", "Combined with other policies into one", "Divided into separate policies (by kind or by property)" and "Added to a policy already in force, instead of renewing". Combined lists up to three policies, each All of it or Some of its properties (checkboxes), and the kind of the one policy; divided gives each policy its properties; onto picks the policy. A quote's badge says Combined, Separate policies or Onto a policy in force, and the comparison says what it takes in and what it is compared as. A renewal whose policy another renewal's quote takes in shows a notice linking to it, amber once chosen. The bind drawer adds the chosen offer's policies and properties, and an onto choice opens Add them to that policy. Same at 2752; on a phone the checkboxes wrap and nothing is cut off at 160%. |
| Renewals `/renewals` | good (g g g g g g g g) | No visible change: the list is unchanged; only the forms shared with a renewal's page (`app/renewals/PackageForms.tsx`, `shared.tsx`) changed. Same at 2752 and on a phone at 160%. |
| A policy `/policies/[id]` | good (g g g g g g g g) | Renew together lists any policy in force when this one ends, sharing a property or not, with the properties to take from it; Renew as separate policies (by kind or by property) divides a policy with two or more properties. |
## Violations: checking a letter before it is filed, and setting an item's state (Dec 14 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the violations seed (which now has a failed re-inspection waiting on an open Section 8 case, with two things the reader was unsure of). The layout check passed on both.

| Page | Score | What changed |
|---|---|---|
| Check a letter `/compliance/violations/letters/[id]` | good (g g g g g g g g) | Each thing the reader was unsure of has "Fixed or checked on the form" under it in Needs attention; the file button stays off and Still needed says how many are left until each is checked off (Show them again brings them back). A letter that follows a case starts on Add to an open case, and the case picker is red with "Required" until one is chosen. On a failed re-inspection every open item of the case asks what the inspector found: one the letter repeats starts as Not fixed, the rest are red and required. Each item on the letter shows where, whose, what it is, due (with what the letter said), code and what to do, in words, so a wrong one is seen without opening it. Time to comply counts from the letter's date unless the letter says otherwise. On a phone the switches wrap and the details stack one per line; Needs attention follows the form, as the detail template does. |
| A case `/compliance/violations/[id]` | good (g g g g g g g g) | Each item's state is a badge with "Set the state" beside it (gold when a work order left it unsettled). The button opens a dialog with the item, its state now, the other states to choose from with what each means, the day for fixed or accepted, and "Mark it fixed" (or the state chosen), so a state takes three presses, not one. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | Book or move a showing: the agent and the unit are required (no "Nobody yet" or "Not chosen"; the button stays off until both and a time are set). "Add another unit" adds a unit list in the order they are seen, each with Remove beside it on one line (a phone too). "How long" says the units, the time at each and the drive between them (3 units, 45 min each and 1 h between them: 3 h 15 min), and the agent's free times are for that length. Units far apart show a warn alert "Not recommended: these units are far apart" with the miles and the drive, an agent who covers the far unit and is free that day with a "Leave it out, book it with them next" button, and other days the agent is free. The Showings card lists every unit, grouped by property. Checked at 1440, 2752 and on a phone at 160%. |
| Showings calendar `/leasing/calendar` | good (g g g g g g g g) | A showing of several units says all of them in its hover, grouped by property, and "124-3D and 1 more" in its block when one agent is shown. Nothing else changes. Checked at 1440, 2752 and on a phone at 160%. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | Book or move a showing with more than one unit: "Time between units" (None, 5, 10, 15, 20, 30, 45 minutes, 1 hour; None by default) sits under the unit list, full width, with its hint. "How long" reads "2 units, 45 min each and 5 min between units: 1 h 35 min." or "back to back", and when the time chosen is less than the drive it adds "Getting from 136-2E to 124-1G takes about 10 min." The Showings card says when the leasing calendar does not match yet and is tried again. Checked at 1440; the layout check covers the other widths. |

## Violations: calling for the re-inspection, Telebroad calls, appeals (Dec 14 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the violations seed (which now has calls for the re-inspection, cited cases in each appeal state, and Hartford's records link).

| Page | Score | What changed |
|---|---|---|
| Violations `/compliance/violations` | good (g g g g g g g g) | A sixth figure, To call for re-inspection, opens the cases to call. A red notice above the figures counts the citations to appeal while the work isn't finished, with the first last day, and opens those cases. Where it stands says "Call the inspector", "Call again" or "Appeal by" under the stage. The figures wrap to two rows on a phone, nothing cut off at 160%. |
| A case `/compliance/violations/[id]` | good (g g g g g g g g) | What's next has "Called the inspector" (or the agency, or "Called again") as the main button once the work is complete, with the number to dial and its calls. Needs attention says to call, or to file the appeal by its last day. An Appeal card on a cited city case shows the citation, the last day, filed, hearing and the decision, with "Filed it" or "Update". Phone numbers in Details dial on a phone and have "Calls" beside them, which opens the calls with that number from Telebroad. Their records opens the sender's own search for the address. |
| Compliance today `/compliance` | good (g g g g g g g g) | The violations card lists citations to appeal first, then late, due soon, waiting for a work order and to call, each saying what to do. |
| Compliance setup `/compliance/setup` | good (g g g g g g g g) | Violations and Section 8 has Call again after, Days to appeal a citation, and the two Telebroad links; a sender has Link to their records. |

## One property filter for every module (Dec 15, 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the standard seed. The property filters are now the shared `PropertyFilter` (Location, Portfolio, Property group, Property, from the one property foundation; a property includes its parts). Each list counts what the other filters leave and hides itself when it has nothing to offer (one location here, so no Location list).

| Page | Score | What changed |
|---|---|---|
| NTQ cases `/collections/cases` | good (g g g g g g g g) | Portfolio, Property group and Property are the shared filter; portfolios come from the portal's groups with counts, and a group holding a part now finds that part's cases. On a phone the filters stack full width as before. |
| A case `/collections/cases/[id]` | good (g g g g g g g g) | The list beside the case uses the same filter and remembers the same choice. |
| Violations `/compliance/violations` | good (g g g g g g g g) | Portfolio, Property group and Property are the shared filter, as multi-selects with counts; Property lists properties and their parts by id, not by name. The bar still wraps Followed by onto a second row at 1440, as it did before with the same number of controls. |
| Make-ready `/compliance/make-ready` | good (g g g g g g g g) | No visible change: groups now come from the foundation, so a part of a part sits in its top property's groups. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | No visible change: an agent who covers a property now covers its parts, so a lead in a part shows its agent. |
| Properties `/users/properties` | good (g g g g g g g g) | New card *No longer managed* (Dec 15 2026): one switch per Rent Manager property, with Pills for the ones switched off, managed and all (opening on the ones switched off when there are any). Looked at with one property switched off on test, at 1440, 2752 and a phone at 160% text: the switch is the state, so there is no separate state column; at 2752 the card holds its short table to reading width, as every short table's card does. The new State meanings row in `/design` › Badges reads as one line of eight badges. |
| Properties `/users/properties` (every location) | good (g g g g g g g g) | The *No longer managed* card now names every Rent Manager location the morning read found, with how many of its properties Nova still manages, and lists properties by location. Looked at on test (one location, 48 properties) at 1440, 2752 and a phone at 160% text: the location line wraps as one joined line, and on a phone each row is the system's stacked row with its switch. |
| Properties `/users/properties` (structure editor) | fair (g g g g g g g f) | New cards *Portfolios and groups* (5 on test) and *Building breakdowns* (88 parts), each a table with Edit and Delete, adding and editing in a drawer, deleting through a confirm that says what moves. Looked at on test at 1440, 2752 and a phone at 160% text; `check:layout` passes (a part with no street shows an empty cell, not a repeated "None"). Open: on a phone the page is very long, since 48 properties and 88 parts stack as rows; next, fold each property's parts under it, or open the editor as its own tab. |
| Properties `/users/properties` (status, folded parts, indented picker) | good (g g g g g g g g) | Re-shot after the shared-services sweep (Dec 16 2026), on test (48 properties, 88 parts, 5 portfolios and groups) at 1440, 2752 and a phone at 160% text; screens in `docs/design-audit/visual/properties-status/`. The *Status* card is one table: each property's status (Managed, Insurance only, No longer managed) and what it counts under are selects in its row, with Pills by status. Each building's parts fold under it (Show parts), which answers the structure editor's open item: the parts no longer stack the page. The property picker indents parts under their property. Fixed here: on a phone the *Counts under* select had half the card and was cut to "Its own prop"; the column is now `phoneWide` (a new `DataTable` column option, in DESIGN.md and `/design`) and takes the card's width. At 2752 the table keeps its reading width, as every short table's card does. The phone page stays long (48 properties as the system's stacked rows), narrowed with the status Pills. |
| Permissions `/users/permissions` (The company's own) | good (g g g g g g g g) | New tab: a short form (property, then its Rent Manager units loaded for it, and why) and the list of what is marked, each with Remove behind a confirm. Empty on test, as the owner sets it on live. Looked at at 1440, 2752 and a phone at 160% text. |

## Payroll: emails to the job holders, and the portal's one way for money, names and empty lists (Dec 15, 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the standard seed (no one holds a job there, so the old addresses stand in; a temporary Approver job was added to check the held state, then removed). `check:layout` passes on every page below.

| Page | Score | What changed |
|---|---|---|
| Payroll setup `/payroll/setup` | good (g g g g g g g g) | Email addresses says, above each address, who holds the Exception reviewer and Approver jobs on Permissions › Jobs (an info notice naming them), or that nobody does and the address below stands in (a warning), each with a link to Jobs. The fields read "…’s address, while nobody holds the job". On a phone the notices wrap with the link under the words. The Properties count comes from the property foundation. Run notices has one more box: a step has waited past its due time, with the Overseer copied. |
| Setup › Employees `/payroll/setup/employees` | good (g g g g g g g g) | Opens Payroll setup (as before); the change is the one above. |
| Setup › MyCTSavings `/payroll/setup/myctsavings` | good (g g g g g g g g) | Opens Payroll setup (as before). A flat contribution reads in the portal's money format ("$1,250.00"). |
| Insights `/payroll/insights` | good (g g g g g g g g) | Which runs, what to look at and the search are remembered for the visit. Every amount is the portal's money format. |
| Pay runs `/payroll/runs` | good (g g g g g g g g) | The list shows 50 runs, then "Show more". |
| A run `/payroll/runs/[id]` | good (g g g g g g g g) | A bill whose register and checks agree shows a difference of $0.00, not a dash. Without an exception reviewer or approver, the step says "Nobody is the …" and its button goes to Permissions › Jobs. Empty states use the shared empty block. |
| Time-card review `/payroll/runs/[id]/exceptions` | good (g g g g g g g g) | "Answered by" and "Done by" show the first name for a "Last, First" name too. With nobody to send to, the line says nobody is the exception reviewer, with a link to Jobs. |
| As the reviewer `/payroll/runs/[id]/as-reviewer` | good (g g g g g g g g) | The email preview's address is the exception reviewer's, from the job. |

## Leasing and Inventory: one way with every module (Dec 15 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the standard seed. Saving now goes through the shared `useRun` (its toast says a refusal in plain words), so the drawers no longer repeat the error inside them; the one exception is a lead or showing that looks like one already there, still said in the drawer with its "anyway" button.

| Page | Score | What changed |
|---|---|---|
| Leasing today `/leasing` | good (g g g g g g g g) | The counts come from one function shared with Home and the menu: Home's five Leasing rows add up to the 53 the lede and the new menu status ("53 leads waiting on the team, 12 late") say. No layout change. |
| Leads `/leasing/leads` | good (g g g g g g g g) | The last stage pill says "Every lead" instead of "All". |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | Writing a text or email no longer shows the error twice; an unreadable email says so in plain words. |
| Units `/leasing/units` | good (g g g g g g g g) | Portfolio, Property group and Property are the shared property filter (a portfolio holding a part finds its units); "Every unit" replaces "All"; the offer's Remove is the shared confirm. What renters are told remembers its Show choice and says "Every fact". Empty lists say so in the shared empty block. The filters wrap to two rows at 1440, as before. |
| Leasing reports `/leasing/reports` | good (g g g g g g g g) | No visible change: every unit is read, past 1,000. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | Removing an agent is the shared confirm; listings, agents and reads say "No … yet" in the shared empty block; a read's failure is said in plain words. |
| Inventory today `/inventory` | good (g g g g g g g g) | Counts what needs someone with the function Home and the new menu status use, and only the kinds the person can open. |
| Activity `/inventory/activity` | good (g g g g g g g g) | The week is filtered on the page: the shared property filter, then Every person, Every item and Every kind of entry, each remembered, with Clear filters. Fits on one row at 1440; stacks on a phone. |
| Appliances `/inventory/appliances` | good (g g g g g g g g) | The Show choice is remembered and its first pill reads "Every appliance (43)". |
| An appliance `/inventory/appliances/[id]` | good (g g g g g g g g) | A refusal is said in plain words. No layout change. |
| Billing `/inventory/billing` | good (g g g g g g g g) | A refusal is said in plain words. No layout change. |
| A weekly run `/inventory/billing/[id]` | good (g g g g g g g g) | A refusal is said in plain words. No layout change. |
| Purchases `/inventory/purchases` | good (g g g g g g g g) | An upload that fails says why in plain words. No layout change. |
| Check a document `/inventory/purchases/review/[doc]` | good (g g g g g g g g) | A refusal is said in plain words. No layout change. |
| Stock `/inventory/stock` | good (g g g g g g g g) | A refusal is said in plain words. No layout change. |
| Inventory setup `/inventory/setup` | good (g g g g g g g g) | Places reads the properties from the one property foundation; same list. A refusal is said in plain words. |
| Count (phone) `/inventory/field/count` | good (g g g g g g g g) | A failure is said in plain words (in English) after the page’s own Spanish or English words for it. No layout change. |
| Find (phone) `/inventory/field/find` | good (g g g g g g g g) | As Count. |
| Take (phone) `/inventory/field/take` | good (g g g g g g g g) | As Count. |

## Compliance on the shared foundation (consistency sweep, Dec 15, 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the standard seed. Buttons run through the shared `useRun` (the same toast, spinner and refresh as every module); property filters are the shared `PropertyFilter`; "Clear filters" and "Every …" everywhere; a choice that narrows a list is `Pills`; date ranges are the shared `DatePicker`.

| Page | Score | What changed |
|---|---|---|
| Compliance today `/compliance` | good (g g g g g g g g) | "All technicians" reads "Every technician". |
| Make-ready `/compliance/make-ready` | good (g g g g g g g g) | Portfolio, property group and property are the shared filter (multi-selects with counts; a part counts under its property), on the one row with search, crew and open tasks at 1440; still kept in the address by name (several joined by "\|", and ?location= added). "All" pill reads "Every unit"; "Clear" reads "Clear filters". |
| Move-outs `/compliance/move-outs` | good (g g g g g g g g) | The shared filter replaces the portfolio and property drop-downs; a move-out's portfolio is the portfolio group its property is in (the hard-coded codes are gone from the page). "All" reads "Every move-out" (range and pill). The date range is two calendars. At 1440 the filters wrap to a second row beside the date line, as Violations' do. |
| Compliance setup `/compliance/setup` | good (g g g g g g g g) | No visible change: Save runs through `useRun`. |
| Technicians `/compliance/technicians` | good (g g g g g g g g) | "Go to" and the date range are calendar buttons ("Go to a day", "From …", "To …") at the toolbar's end, not browser date fields. |
| Violations `/compliance/violations` | good (g g g g g g g g) | City violations / Section 8 are pills (they narrow the list); "Clear" reads "Clear filters". |
| A case `/compliance/violations/[id]` | good (g g g g g g g g) | Notes are the timeline's notes only: The case's details no longer has a Notes box, and what the old field held shows in the timeline under whoever filed the case. |
| Letters `/compliance/violations/letters` | good (g g g g g g g g) | No visible change: Read, Set aside and Remove run through `useRun`. |
| A letter `/compliance/violations/letters/[id]` | good (g g g g g g g g) | No visible change: a property's units now include those of every part under it, at any depth. |
| Unit paints `/payroll/runs/[id]/paint` | good (g g g g g g g g) | "Paints by what is left to do" is pills, not tabs: it narrows the list. |
| Tubs `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | "Jobs by what is left to do" is pills, not tabs. |
| Compliance setup `/compliance/setup` (properties left out, Dec 15, 2026) | good (g g g g g g g g) | Move-out inspections has "Properties left out": chips with a picker of the managed Rent Manager properties by location, the same shape as "Leave out of the ranking" below it. Move-outs are otherwise read wherever Administration › Properties says. |

## Collections on the shared foundation (Dec 15, 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the standard seed (workstream B3 of `docs/portal-consistency-plan.md`). Every page loaded with no console errors and no sideways scroll at any size. Actions now run through the shared `useRun` (a toast for each answer, "Saved." when the action names nothing else).

| Page | Score | What changed |
|---|---|---|
| Collections today `/collections` | good (g g g g g g g g) | No visible change: the open cases come from the one loader, and a property no longer managed is left out of the counts. |
| NTQ cases `/collections/cases` | good (g g g g g g g g) | Shows 100 cases, then "Show 100 more"; the open cases come from the one loader. |
| A case `/collections/cases/[id]` | good (g g g g g g g g) | A file or letter that could not be opened brings the person back here with the reason in a red alert, instead of raw JSON in a tab. The legal list beside a legal case has the shared property filter, kept with Legal cases'. |
| Legal cases `/collections/court` | good (g g g g g g g g) | "Cases with the attorney" and "Stipulations" are pills, as the other lists that narrow; the Location drop-down is the shared property filter (Portfolio, Property group, Property; Location when there is more than one); 100 rows, then more. On a phone the filters stack full width; at 2752 the pills sit with the heading, the card centred as before. |
| Letters `/collections/letters` | good (g g g g g g g g) | Letters that could not be opened come back here with the reason; the file name carries New York's date. |
| Online payments `/collections/payments` | good (g g g g g g g g) | The Show tabs are pills with counts; Location and Property are the shared property filter; "Every payment type", "Every PM", "Every day fixed"; 100 rows, then more. Before and after narrows by location with the shared filter. |
| Performance `/collections/performance` | good (g g g g g g g g) | Portfolio and Property are the shared property filter; "Every manager", "Every agency". Collections and Subsidy stay tabs: they switch between two views, they don't narrow a list. A day worked out from now names each portfolio by its property group; the seeded days keep their old codes, shown in words. |
| Monthly review `/collections/review` | good (g g g g g g g g) | The Show tabs are pills; Location and Property are the shared property filter; "Every PM", "Every flag", "Every amount"; 100 rows, then more. The filters wrap to three rows at 1440, as the four selects did before. |
| Review preview `/collections/review/preview` | good (g g g g g g g g) | The same list and filters as the review; a preview row finds its property the way the database does. |
| Setup `/collections/setup` | good (g g g g g g g g) | No visible change: amounts use the portal's money format. |

## Collections setup on the shared Setup card (Dec 15 2026)

Screenshots at 1440, 2752 and a Pixel 7 at 160% text, on the test project, on the standard seed, signed in as the test admin and again as the test viewer.

| Page | Score | What changed |
|---|---|---|
| Collections setup `/collections/setup` | good (g g g g g g g g) | Built on the shared Setup page and card (`SetupPage`, `SetupCard`). It looks as before, and the lede drops "Pick a section on the left".<br>• It has 10 cards, and only one opens at a time.<br>• Each card is changed by its section's part, as before.<br>• Save shows "Saved." and closes the card. Checked on the test project: Wait after reinstatement 14 → 15 → 14.<br>• The test viewer sees "View only" on every card, and the line under the head. The old line about changing only some cards is gone, because each card now says so itself. |

## Compliance setup on the shared Setup card (Dec 15 2026)

## Payroll setup on the shared Setup page (Dec 15 2026)

Screenshots at 1440, 2752 and a Pixel 7 at 160% text, on the test project, on the standard seed, signed in as the test admin and again as the test viewer. `npm run check:layout` passed at every width and phone size.

| Page | Score | What changed |
|---|---|---|
| Compliance setup `/compliance/setup` | good (g g g g g g g g) | Before, loose cards with one save bar; now the shared Setup page.<br>• The section list is on the left (Rules: move-out inspections, technicians, violations and Section 8; Reads).<br>• Each subject is a card read as words until Edit, one open at a time, with Cancel and Save on the card. Violations' "Save these" and Undo are gone.<br>• Move-out inspections and technicians are each changed by their own part, the parts the save and the database already checked.<br>• The test viewer sees "View only" on the four cards with settings, and the line under the head.<br>• Checked on the test project: Open too long 7 → 8 → 7, saved each time. |

## Every Setup page the same: Leasing and Inventory on the shared Setup card (Dec 15 2026)

Screenshots at 1440, 2752 and a Pixel 7 at 160% text, on the test project, on the standard seed: signed in as the test admin, and again as the test viewer for what someone with View only sees. `npm run check:layout` passed on both pages at every width and phone size, and on `/design/templates/setup`. The look is the one these pages already had: what changed is that it is now one part of the system (`SetupPage`, `SetupCard`, DESIGN.md "Setup pages"), so the other modules' Setup pages can't drift from it.

| Page | Score | What changed |
|---|---|---|
| Setup template `/design/templates/setup` | good (g g g g g g g g) | New: the Setup page drawn with invented settings. There are two sections of cards with Edit, Cancel and Save, and a third card marked View only. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | Built on the shared Setup page and card:<br>• Each card has a line under its title saying what it sets.<br>• "Pick a section on the left" is gone from the lede.<br>• Only one card opens at a time: while one is open, the others' buttons wait. The page has 12 cards.<br>• Save shows "Saved." and closes the card.<br>• A Zillow listing's property is now chosen while "Assign a property" is open and saved with Save. It no longer saves the moment its select changes.<br>• The test viewer sees the words with "View only" on every card, and the line under the head. |
| Inventory setup `/inventory/setup` | good (g g g g g g g g) | Same as Leasing:<br>• The catalog, the billing switches, the billing location, each location's Rent Manager accounts (Ready / Not ready beside its button), the properties billed to their own account, and each place are shared Setup cards.<br>• A place's whole-location switch sits in its card's head while the card is open.<br>• Saving goes through `useRun`. No layout change. |

| Payroll setup `/payroll/setup` | good (g g g g g g g g) | Built on the shared Setup page: the lede drops "Pick a section on the left", and the way back to a run stays in the head.<br>• **Email addresses** has three Setup cards (the exception reviewer, the approver, the run notices), each read as words until Edit, with Cancel and Save. Each still says who holds the job.<br>• **Run notices:** a ticked box no longer saves at once; boxes and addresses save together. Closed, it says "All 10" or counts and names the notices that are off.<br>• **MyCTSavings:** the deduction code is a Setup card.<br>• **Employee defaults:** "Always bill as" and "Gas eligible" change only after the card's Edit and are saved with its Save. They used to save as each select changed.<br>• The drawer and list panels are unchanged.<br>• The test viewer sees "View only" on the five cards, and the line under the head.<br>• Checked on the test project: one employee's gas eligibility set and cleared, saved each time. |

| Units `/leasing/units` | good (g g g g g g g g) | Opens on "At a glance" (a Seg beside "Every unit"): the search and the shared property filter, a figure for each size (how many, the rent from and to, how many held), and "What we have to offer": one row per property under its portfolio and town, a column per size, each unit its name (opens its drawer), rent, and when it is free or that it is held, with a first-month offer when there is one. Every unit is the list as before. Checked at 1440, 2752 and a phone at 160% text; on a phone the figures go two across and the table folds to cards. |

## Insurance on the shared foundation (Dec 15, 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the standard seed. Each property filter is the shared `PropertyFilter` (Portfolio, Property group, Property; a property includes its parts), the hand-written tables are `DataTable`, and the empty blocks are `Empty`.

| Page | Score | What changed |
|---|---|---|
| Policies `/policies` | good (g g g g g g g g) | Portfolio, Property group and Property replace the one "All properties" select, with counts; long lists show 50 at a time with Show more. On a phone the three filters stack full width above the state pills. |
| A policy `/policies/[id]` | good (g g g g g g g g) | The list beside the policy has the same filter and remembers the same pick. The note, schedule-check and add-policies tables are `DataTable`; a missing down payment or fee reads $0.00, not a dash. |
| Claims `/claims` | good (g g g g g g g g) | The shared filter beside Open; a claim with no property of its own is found under its policy's properties. Shows 50 at a time. |
| A claim `/claims/[id]` | good (g g g g g g g g) | What was said is the shared `Timeline`; an entry's files sit above who logged it. The property picker labels a part "Part — under Property". |
| Recommendations `/recs` | good (g g g g g g g g) | The shared filter between Outstanding and Anyone; a link from a policy still opens on its property. Shows 100 at a time. |
| Insurance reports `/analytics` | good (g g g g g g g g) | Every tab shares one pick: the shared filter plus Every entity, instead of "Look at" and one select; By building has the same filter. |
| Reports (old link) `/history` | good (g g g g g g g g) | Redirects to Reports as before; By property over time shows $0.00 where a year had nothing, not a dash. |
| Insurance today `/insurance` | good (g g g g g g g g) | The worklist's property select is the shared filter; it shows 50 at a time. |
| Worklist (old link) `/worklist` | good (g g g g g g g g) | Redirects to Today's worklist as before, with the shared filter. |
| Insurance setup `/manage` | good (g g g g g g g g) | The units total counts each Rent Manager property once (a part's units are inside its property's); the Buildings column reads every building, not the first thousand. |
| Renewals `/renewals` | good (g g g g g g g g) | Our standards: each empty list is an `Empty` and each table has one. |
| A renewal `/renewals/[id]` | good (g g g g g g g g) | The quote comparison and the differences are `DataTable`; headers read on one line ("Today, Carrier"). The renewal's history is the shared `Timeline`. |

## Payroll: run notices also go to the Run preparer (Dec 16, 2026)

Screenshots at 1440, 2752 and an iPhone 13 at 160% text, on the test project, signed in as the admin test login, with and without a Run preparer job holder.

| Page | Score | What changed |
|---|---|---|
| Payroll setup `/payroll/setup` | good (g g g g g g g g) | Run notices: "Sent to" shows the Run preparer job's holder beside the list's addresses, with a line saying whoever holds the job gets every notice (or that nobody does yet); checked at 1440, 2752 and a phone at 160% with and without a holder, no sideways scroll. |
| Payroll setup, people (old link) `/payroll/setup/employees` | good (g g g g g g g g) | Lands on Payroll setup's people section, which shows the Run preparer with the notice list as above. |

## Insurance setup on the shared Setup page (Dec 15 2026)

Screenshots at 1440, 2752 and a Pixel 7 at 160% text, on the test project, on the standard seed, signed in as the test admin and again as the test viewer. `npm run check:layout` passed at every width and phone size.

| Page | Score | What changed |
|---|---|---|
| Insurance setup `/manage` | good (g g g g g g g g) | Built on the shared Setup page; the lede drops "Pick a section on the left".<br>• **Reminder emails:** a Setup card, words until Edit, then the same form with Cancel and Save on the card. Its on/off badge sits beside the button.<br>• **Test it:** a card in the same system.<br>• **Who new recommendations go to:** a Setup card, the default person read as words until Change.<br>• The lists, properties, groups and Our standards are unchanged.<br>• The test viewer sees "View only" on the three cards, and the line under the head.<br>• Checked on the test project: the default person changed and put back, saved each time. |

## Insurance: properties Insurance covers that Rent Manager doesn't have (Dec 16, 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the standard seed. Every page loaded with no console errors and no sideways scroll at any size. Every Insurance property picker now offers what Insurance may cover, whatever its status (managed, insured but not managed, the company's own), from the shared foundation.

| Page | Score | What changed |
|---|---|---|
| Policies `/policies` | good (g g g g g g g g) | New policy can add a property Rent Manager doesn't have yet, inline under the property list (name, street, city, state, zip, Rent Manager location if known, owning entity, units); the new property is ticked for the policy. On a phone the form stacks full width above Create draft. |
| A policy `/policies/[id]` | good (g g g g g g g g) | Its property pickers offer the same choices, and keep any property already on the policy even if it is no longer managed. |
| Claims `/claims` | good (g g g g g g g g) | The new-claim property picker offers what Insurance covers; no visible change otherwise. |
| A claim `/claims/[id]` | good (g g g g g g g g) | The property picker offers the same choices and keeps the claim's own property. |
| Recommendations `/recs` | good (g g g g g g g g) | The property picker offers what Insurance covers; no visible change otherwise. |
| Insurance reports `/analytics` | good (g g g g g g g g) | By property over time: each allocation counts once, and the Group view puts a row in the groups the shared foundation gives it, so an Insurance-only part is not counted in its parent's groups. Figures unchanged on the seed. |
| Reports (old link) `/history` | good (g g g g g g g g) | Redirects to Reports as before. |
| Insurance setup `/manage` | good (g g g g g g g g) | "Add a property Insurance covers" beside Show hidden opens a drawer with the same form; a property Insurance added says "Insurance only, not in Rent Manager" beside its name, one Rent Manager marks insured-only says "Insurance only". At 2752 the link sits at the toolbar's end; on a phone the drawer's fields stack full width. |

## Collections performance: every location, who still owes this month (Dec 16, 2026)

Screenshots at 1440, 2752 and a Pixel 7 at 160% text, on the test project, signed in as the test admin, on the standard seed; the list also opened from the 11th/14th email's link (`?owes=rent`).

| Page | Score | What changed |
|---|---|---|
| Performance `/collections/performance` | good (g g g g g g g g) | Who still owes has a fourth filter, "Every balance" / "Open charges from this month" / "Open rent from this month" (499 of 797 on the seed), after the property filter and before Take out subsidy; the email's link opens it on open rent, and the download says which was picked. On a phone it stacks full width with the others, no sideways scroll. Fixed while looking: at 160% text the % pills in Collected, by where broke inside the figure ("63.5 / 0%"); a badge holding a figure (`.n-tabular`) now stays on one line and the table scrolls inside its card. Rows by manager now come from the units' PMs for any property, not only Carriage-Regency's (no visible change on the seed). |
| Setup `/collections/setup` | good (g g g g g g g g) | Copied on each email has a seventh email, "Who still owes, the 11th and the 14th" (to the supervisor), and the emails list under Testing and emails has "Who still owes this month" (Automatic) with Preview and Send me a test. The People card and the supervisor field say the supervisor gets it. Four to a row at 1440 (three on the second row, as a definition list), one a row on a phone. |

## Insurance: cost by building reads the parts (Dec 16, 2026)

Screenshots at 1440, 2752 and an iPhone 14 at 160% text, on the test project, signed in as the test admin, on the standard seed. Every page loaded with no console errors and no sideways scroll at any size.

| Page | Score | What changed |
|---|---|---|
| Insurance reports `/analytics` | good (g g g g g g g g) | By building lists the parts with no parts beneath them, each premium split by the units placed in each, to the penny; a level is never a row, and picking it in the property filter shows its buildings. Units outside a building show as "Rest of the property", only where there are some; the heading says "44 buildings, and units outside a building at 7 properties" and the tab counts buildings only. The footnote says how the split works. On a phone the filters stack full width and the table folds to cards as before. |
| Reports (old link) `/history` | good (g g g g g g g g) | Redirects to Reports as before. |
| Insurance setup `/manage` | good (g g g g g g g g) | The Buildings column and its expanding list are gone (buildings are parts under their property, edited on Administration › Properties); the card says so in one line. Layout otherwise unchanged at every size. |

## Collections performance: this month's open Section 8 by agency (Dec 16, 2026)

Screenshots at 1440, 2752 and an iPhone 13 at 160% text, on the test project, signed in as the test admin, on the standard seed. The page loaded with no sideways scroll at any size.

| Page | Score | What changed |
|---|---|---|
| Performance `/collections/performance` | fair (g g g g g f g g) | On the Subsidy tab, By housing authority has a This month column (open Section 8 charged this month) between Tenants and Before, with a total. On the seed it reads $108,174.00 + $453,449.50 before = $561,623.50 total open, so the columns tie. With a sixth column, the half-width card at 1440 no longer fits "Oldest", which scrolls inside the card rather than the page; at 2752 it all fits. On a phone the table scrolls inside its card as before. |

## Collections letters, review and legal speed (Dec 16, 2026)

Screenshots at 1440, 2752 and an iPhone 13 at 160% text, on the test project, signed in as the test admin.

| Page | Score | What changed |
|---|---|---|
| Letters `/collections/letters` | good (g g g g g g g g) | Dec 16 2026: a filter bar under the card's heading (search by tenant, unit, property, town or marshal; the shared property filter; PM; town; printed or not) and a "Suggested to remove" pill with its count. A letter suggested to remove shows a Suggestion column: the badge, the reason in plain words ("Paid $5,700.00 (last on Dec 15) since the NTQ; owes nothing now", "Promised $6,375 by Dec 22"), and its one-click step (Close as paid / Hold until Dec 23) with Keep. Ticking letters shows "N selected", Change N letters… (a drawer listing the letters, then each line with what the letters say now: one value when they agree; when they differ, a "3 different" badge and each value with how many letters and whose, each with "Use this"; a switch on the line's heading changes it, then why) and Remove the N suggested. View stays on one line. Checked at 1440, 2752 and a phone at 160% text: the filters stack full width on the phone and the rows fold to cards with the suggestion in them. |
| Legal cases `/collections/court` | good (g g g g g g g g) | Dec 16 2026: no visible change; the list reads less (only the SSN and date-of-birth flags) and its four reads run together. |
| Monthly review `/collections/review` | good (g g g g g g g g) | Dec 16 2026: the decide buttons no longer grey out while a decision saves; the review moves to the next tenant at once and the help says the NTQ is issued just after. |
| Legal case `/collections/cases/[id]` | good (g g g g g g g g) | Dec 16 2026: opening a case reads Rent Manager in the background with no "Reading…" banner; the page simply updates, and only a failed read says so (checked locally, where Rent Manager is not connected, so the failure banner shows). The calls and the case list beside it load together with the case. Checked at 1440, 2752 and a phone at 160% text: layout as before. |
| NTQ case `/collections/cases/[id]` | good (g g g g g g g g) | Dec 16 2026: recording a case as sent to the attorney (or the summons as filed) opens the next case in the NTQ list beside it, with its filters as they were, instead of the case's Legal page (checked on the test project: after sending a quit-date case, the next NTQ case opened). Checked at 1440, 2752 and a phone at 160% text: layout as before. |
| Quit-day review `/collections/cases/[id]` | good (g g g g g g g g) | Dec 23 2026: a tenant who owes a little (under $1,000 or a month's rent) gets "Recheck on the 11th: back on Jan 11" beside Send to the attorney, Hold until… and Too low for the attorney (checked on the test project on a case owing $14.00: pressed, it held the case to Jan 11 with the reason in the activity; put back). Send to the attorney no longer asks a reason when the PM's outreach is not complete. The attorney email warns in red when no served NTQ goes with it. Checked at 1440, 2752 and a phone at 160% text: the buttons wrap in one row group, nothing clipped. |
| Units `/leasing/units` | good (g g g g g g g g) | At a glance is one compact row per town (owner, Dec 16 2026: "see it in one look … shouldn't be a long list to scroll through"): a column per size, and in each cell the property in grey, then its units as "name $rent" with the free-up date as 12/30, "held, {the prospect's name from Rent Manager}" or the first-month offer. A no-prorated-rent special shows once above the table. A unit's drawer and the page button say "Add a move-in offer", with a choice of a lower first month or no prorated rent. Checked at 1440, 2752 and a phone at 160% text; on a phone the table folds to cards. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | A Zillow Rental Manager lead gets "Reply on Zillow" (the reply goes into the Zillow conversation) and its automatic replies say "on Zillow"; a move-in offer on the unit shows above the reply. Layout unchanged at every size. |
| Leads `/leasing/leads` | good (g g g g g g g g) | No visible change: the page sends only the columns the list shows, about half the size, so it opens faster. |
| Leasing reports `/leasing/reports` | good (g g g g g g g g) | No visible change: its tables are read with the shared whole-table read, the pages after the first side by side, so it opens faster. Checked at 1440, 2752 and a phone at 160% text. |
| Payroll today `/payroll` | good (g g g g g g g g) | No visible change: its reads start together instead of one after another, so it opens faster. Checked at 1440, 2752 and a phone at 160% text. |
| Insurance today `/insurance` | good (g g g g g g g g) | No visible change: its reads start together instead of one after another, so it opens faster. Checked at 1440, 2752 and a phone at 160% text. |
| Units `/leasing/units` | good (g g g g g g g g) | At a glance has a band per Rent Manager location, a row per town, and in each size's cell the town's summary first ("2 open · $1,170 to $1,305 · 1 held"), then every property the same way: its name on its own line, its units under it (owner, Dec 16 2026: "inconsistent some have the property name some don't ... not grouped by RM location ... a summary for each town by unit type"). Move-in offers is one line per special with every property and unit it is on, and Change opens it filled in to add or take off properties and units. Checked at 1440, 2752 and a phone at 160% text; on a phone the table folds to cards. |
| Units `/leasing/units` | good (g g g g g g g g) | At a glance is sorted by town, then by property (owner, Dec 16 2026: "sorted by town first and then by property ... a summary for the town and for the property ... Available instead of Open ... None available instead of just be empty ... the unit details ... makes me dizzy"): each town is a tinted bold summary row (the system's new `total` row) with a green "N available" badge, the rent range and how many held per size; under it a row per property with the same summary and its units one to a line in one ink (name, rent, then grey notes). An empty size says None available. Checked at 1440, 2752 and a phone at 160% text; on a phone the table folds to cards. |

## Properties with their buildings folded in; one filter everywhere (Dec 16, 2026)

Screenshots at 1440, 2752 and an iPhone 13 at 160% text, on the test project, signed in as the test admin, on the standard seed (which now has a level: Parkside Village - Phase II with two buildings under it). No page scrolled sideways at any size.

| Page | Score | What changed |
|---|---|---|
| Leads `/leasing/leads` | good (g g g g g g g g) | The shared property filter (portfolio, property group, property) sits beside the search; the stage counts follow it. On a phone the lists stack full width. |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | An agent's "Properties they cover" is one picker instead of a switch per property and part: Rent Manager properties with their buildings under them (ticking a property ticks its buildings, shown "with" it and not clickable alone; unticked, single buildings can be chosen), and a second list of property groups (a condo or block of buildings). "Properties not shown" uses the same picker; a listing's property is one select with the groups after the properties. |
| Lead `/leasing/leads/[id]` | good (g g g g g g g g) | The property select in Details is the shared one; booking a showing lists the agents covering the unit's building or the property above it. |
| Units `/leasing/units` | good (g g g g g g g g) | The offer drawer's Properties is the shared picker; its units follow what is under the properties chosen. |
| Payments `/collections/payments` | good (g g g g g g g g) | Before and after has the full property filter (it had Location only); the by-location table follows the pick. |
| Insurance reports `/analytics` | good (g g g g g g g g) | By property over time has the same property and entity filter as the other tabs, beside its own search. |
| Design system `/design` | good (g g g g g g g g) | PropertyPicker and PropertySelect are in the gallery, and the property filter's example has a part with buildings under it, shown as a property group. |
| Units `/leasing/units` | good (g g g g g g g g) | At a glance as the Available sheet: the town is the header with its summary, then its Rent Manager location, then each property with its units; checked at 1440, 2752 and a phone at 160%. |
| Lead `/leasing/leads/[id]` | good (g g g g g g g g) | A Zillow relay lead shows the whole Zillow conversation, theirs left and ours right, with a box to answer on Zillow; checked at 1440, 2752 and a phone at 160%. |
| Design system `/design` | good (g g g g g g g g) | Conversation is in the gallery: a two-sided chat, ours tinted gold. |
| Lead `/leasing/leads/[id]` | good (g g g g g g g g) | No link opens Zillow's own chat; the Zillow conversation and Reply on Zillow show only where the prospect wrote from Zillow themselves, with every message's words; checked at 1440, 2752 and a phone at 160%. |
| Lead `/leasing/leads/[id]` | good (g g g g g g g g) | No Zillow chat or Zillow reply anywhere; a Zillow chat lead with no phone or email shows Ask for a phone or email, Open in Zillow and I contacted them on Zillow on What’s next, with a line saying why, and “No phone or email yet” in Needs attention; checked at 1440, 2752 and a phone at 160%. |

## The time-card reviewer reaches the review from the portal (Dec 16 2026)

Screenshots at 1440, 2752 and an iPhone 13 at 160% text, on the test project, on the standard seed, signed in as the test reviewer and the test admin. No page scrolled sideways at any size.

| Page | Score | What changed |
|---|---|---|
| Time-card review `/review` | good (g g g g g g g g) | Someone with only the reviewer switch now has the portal's frame: a Payroll tab, and a menu whose one page is Time-card review (no Home tab, which would only send them back). On a phone, Payroll and More in the tab bar. |
| Home `/home` | good (g g g g g g g g) | Unchanged for the admin: the same tabs; the office's Payroll menu has no Time-card review entry (it reviews from each run). |

## The property filter on every list; permissions fold by module (Dec 16, 2026)

The owner asked for the same location, portfolio, group and property filter on Payroll, Permissions, Leasing reports, Make-ready "and everywhere else", and for each person's permissions to be easier to edit without so much scrolling. Each page below was looked at on the test project at 1440, 2752 and a phone at 160% text.

| Page | Score | What changed |
|---|---|---|
| Permissions `/users/permissions` | good (g g g g g g g g) | A person fits on one screen at 1440: a summary card (role, what they open, properties, manages permissions, jobs), then tabs for Pages, Switches, Properties, Differences from the role and History. Each module is one folded row ("6 of 6 pages · Edit 6"); opened, a row sets every page in it to None, View or Edit at once. The property limit uses the shared picker (a Rent Manager property carries its buildings). On a phone it stays view only, the tabs wrap. |
| Payroll setup `/payroll/setup` | good (g g g g g g g g) | Properties, Codes & units, Managers and Who covers what each get the shared property filter beside their search (portfolio lists the seed's 4, with counts); shown only, the warnings and splits still count every property. Phone: filters stack full width. |
| Payroll insights `/payroll/insights` | good (g g g g g g g g) | The four by-property views get the shared filter; their totals are the picked properties' own; every other view is unchanged. |
| Leasing reports `/leasing/reports` | good (g g g g g g g g) | Portfolio, property group and property filters under the heading, kept in the address with the period; every figure and table follows; leasing-line calls with no lead stay whole, said in a footnote. |
| Make-ready `/compliance/make-ready` | good (g g g g g g g g) | The property filter is the same size as the crew and task boxes beside it (it was the small size), after the search, on all three tabs; Clear filters clears everything. |
| Renewals `/renewals` | good (g g g g g g g g) | New property filter above the tabs; a renewal counts at its policy's properties; tab counts follow. |
| Appliances `/inventory/appliances` | good (g g g g g g g g) | New property filter beside the status pills, by the unit an appliance is in or meant for. |
| Leads `/leasing/leads` | good (g g g g g g g g) | The property filter is the same size as the boxes beside it. |
| Units `/leasing/units` | good (g g g g g g g g) | The property filter is the same size as the boxes beside it on both tabs. |
| Activity `/inventory/activity` | good (g g g g g g g g) | The property filter is the same size as the boxes beside it. |
| Inventory setup `/inventory/setup` | good (g g g g g g g g) | The property choice is the shared property drop-down. |
| Claims `/claims` | good (g g g g g g g g) | The claim form's property choice is the shared property drop-down. |
| Violation case `/compliance/violations/[id]` | good (g g g g g g g g) | The details' property choice is the shared drop-down, with buildings under their property and condo sections as groups; the case's own property is kept. |
| Letter file `/compliance/violations/letters/[id]` | good (g g g g g g g g) | A new case's property choice is the shared drop-down. |
| Letter file `/compliance/violations/letters/[id]` | good (g g g g g g g g) | Unit as AppWork names it now takes Rent Manager's full unit name (12-B6) when a unit is matched or chosen, and its hint says so; the hint wraps under the box at 1440 and 2752 and on a phone at 160% text, with no sideways scroll. |
| Collections setup `/collections/setup` | good (g g g g g g g g) | What is reviewed gains a "Units left out" card: a property and unit picker with a reason to leave one out, then the list with Bring back, or a plain empty state. It reads like the card above at 1440 and 2752; on a phone at 160% text the form stacks and each row becomes a small card, with no sideways scroll. |

## Inventory: faster, and the review's fixes (Dec 21 2026)

The owner asked for the whole module to be faster, above all the photo upload, and for two reviews before staff start testing it. Each page below was looked at on the test project at 1440, 2752 and a phone at 160% text.

| Page | Score | What changed |
|---|---|---|
| Take (phone) `/inventory/field/take` | good (g g g g g g g g) | The photo shows at once and goes up while the person reads the summary; Next waits only while it is made smaller (about 0.2 s for a 12 MP photo). No layout change. |
| Count (phone) `/inventory/field/count` | good (g g g g g g g g) | The question names the item first ("Flooring: how many are on the shelf?"), in both languages. |
| Stock `/inventory/stock` | good (g g g g g g g g) | The count names the items not counted yet and says it closes once every item is counted; the title is "N stocked items". |
| Activity `/inventory/activity` | good (g g g g g g g g) | An empty week offers the week of the latest entries; "Week after" is gone on the current week. |
| Appliances `/inventory/appliances` | good (g g g g g g g g) | The flags use the same words as Today; the button reads "Mark it done". |
| Today `/inventory` | good (g g g g g g g g) | Flag words shared with Appliances. |
| Weekly runs `/inventory/billing` | good (g g g g g g g g) | Its title matches the menu, "Weekly runs". |
| Purchases `/inventory/purchases` | good (g g g g g g g g) | "1 line read", not "1 lines". |
| Checking a document `/inventory/purchases/review/[doc]` | good (g g g g g g g g) | "Add a line" under the lines: a line typed in by hand has its description and can be taken out, so a document that couldn't be read can still be entered. |
| Field home (phone) `/inventory/field` | good (g g g g g g g g) | Entries waiting for signal go out one at a time and come off the list by their own id. No layout change. |
| Find (phone) `/inventory/field/find` | good (g g g g g g g g) | Upload addresses are asked for when the page opens, so the sticker and the installed photo start going up at once. No layout change. |
| Appliance `/inventory/appliances/[id]` | good (g g g g g g g g) | After an action the page renders once, not twice. No layout change. |
| Weekly run `/inventory/billing/[id]` | good (g g g g g g g g) | As the appliance page. |
| Purchase `/inventory/purchases/[id]` | good (g g g g g g g g) | The purchase and its lines are read together; Post renders the page once. No layout change. |

## Inventory: tightened after the live cleanup (Dec 21 2026)

The owner asked for everything else the reviews found to be fixed. Each page below was looked at on the test project at 1440, 2752 and a phone at 160% text.

| Page | Score | What changed |
|---|---|---|
| Weekly runs `/inventory/billing` | good (g g g g g g g g) | A week with no run is named in a plain note: nothing is lost, its entries go into the next run. |
| Weekly run `/inventory/billing/[id]` | good (g g g g g g g g) | Its crumb reads "Weekly runs", as the menu. |
| Appliances `/inventory/appliances` | good (g g g g g g g g) | Each flag's "What was done" box sits under its words, the same for every flag; the list shows 25 at a time with Show more (a phone was a 25,000px stack). |
| Stock `/inventory/stock` | good (g g g g g g g g) | The Low tile says "No reorder points set" rather than 0 when no item has one. |
| Today `/inventory` | good (g g g g g g g g) | Stock at cost in cents, as on Stock. On a phone the tab bar always shows the module you are in (Inventory was only under More). |
| Count (phone) `/inventory/field/count` | good (g g g g g g g g) | A sticker read comes back with its appliance already found, one trip instead of two. No layout change. |
| Find (phone) `/inventory/field/find` | good (g g g g g g g g) | As Count. |

## Inventory: Rent Manager items picked, an empty count closes (Dec 21 2026)

Looked at on the test project at 1440, 2752 and a phone at 160% text (the item dialog at 1440).

| Page | Score | What changed |
|---|---|---|
| Inventory setup `/inventory/setup` | good (g g g g g g g g) | An item's Rent Manager item is picked from the billing location's own inventory items (read when the item is opened), not typed; the catalog column shows its Rent Manager name. Where Rent Manager can't be read (the test project) the box asks for the number and says why. |
| Stock `/inventory/stock` | good (g g g g g g g g) | Only an item the portal has on hand holds the count open; one with none on hand that wasn't counted is named in a line and stays at none, so an empty warehouse's count can be closed. |

## Compliance: the portal checked against AppWork every morning (Dec 21 2026)

Looked at on the test project at 1440, 2752 and a phone at 160% text, with the seed's last read carrying three differences.

| Page | Score | What changed |
|---|---|---|
| Compliance setup `/compliance/setup` | good (g g g g g g g g) | A new card above the reads, "Does the portal match AppWork?", lists each difference from the morning check as a problem (the system's `Issues`): a property with no work orders at all, and a property whose work orders or move-out inspections count differently by status, AppWork's figure beside the portal's. Its count shows in the sections list. With none it says every property matched, and when. On the phone each problem wraps under its mark; nothing runs sideways. |

### Dec 22 2026: Technicians, assigned and completed

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, Jun 1 to Nov 17 2026, with the seed's order histories (handovers, reopens, cancellations, and about one order in thirty not read yet).

| Page | Score | What changed |
|---|---|---|
| Technicians: assigned and completed `/compliance/technicians` | good (g g g g g g g g) | A new card under the ranking, "Assigned and completed · period", says up front that these are job counts, not effort. Work orders, Inspections or Both; one row per technician: Assigned, Completed of assigned (count and %), Open at start → end, with a total. A warning says how many orders are still counted by who holds them now, a red one names any technician whose numbers don't add up, and the footnote covers 0 of 0, a recent period and the inspections' basis. A technician's record shows the figures, how the work orders add up line by line, what became of those assigned, inspections, the orders behind each line (click a line) and month by month; Compare puts two or more side by side. The ranking above is unchanged. On the phone the rows stack, the notice and figures wrap, and nothing runs sideways. |
| Compliance setup: daytime reads `/compliance/setup` | good (g g g g g g g g) | The reads section says when the portal reads (each morning for the day before, and four times through the day for today), and the last ten reads name a daytime read "Daytime read" beside "Morning read" and "Refresh". Only words changed; at 1440, 2752 and the phone at 160% text the table and intro wrap as before, nothing runs sideways. |

### Dec 23 2026: Technicians, assigned and completed, completed of kept

Looked at on the test project at 1440, 2752 and an iPhone 14 at 160% text, Jun 1 to Nov 17 2026, with the seed's order histories.

| Page | Score | What changed |
|---|---|---|
| Technicians: assigned and completed `/compliance/technicians` | good (g g g g g g g g) | "Completed of kept" (assigned less cancelled and moved away) is the main share, in bold, with Completed of assigned beside it, in the table, the record, month by month and Compare; the footnote explains both. A second notice says how many cancelled orders have no cancellation date yet, so the period can still change. In a technician's record, reopened after completed and brought back after cancelled are separate lines, and a line that counts an order more than once says how many different orders it is. Share of all assigned moved under Assigned, so the figures keep one row. The tables fit at every width; on the phone the rows stack and nothing runs sideways. |
| Technicians: order of the page `/compliance/technicians` | good (g g g g g g g g) | Assigned and completed now sits between the figures and the ranking. Its Total row is filled in for every column and heads the table, tinted; ten technicians show, then "Show all 25 technicians". The two notices became one line, "Can still change", with Why. While the numbers are read the rows, total and button are held open, so the ranking under it stays where it is. On the phone the total is one tinted card and nothing runs sideways. |
| The design gallery `/design` | good (g g g g g g g g) | Table gains two examples: the total first with "Show all", and a table still being read. |

### Dec 22 2026: Compliance setup, a property with no work orders is a note

Looked at on the test project at 1440, 2752 and a phone at 160% text, with the seed's last read carrying two differences and one property with no work orders.

| Page | Score | What changed |
|---|---|---|
| Compliance setup `/compliance/setup` | good (g g g g g g g g) | "Does the portal match AppWork?" no longer lists a property with no work orders in AppWork or the portal as a problem: it is one muted line under the differences, naming the property, saying it is usual for a new or small property. The count in the heading and the sections list counts only real differences. On the phone the line wraps under the footnote; nothing runs sideways. |

### Dec 22 2026: a pay run, contractor hours at Nova's office

Looked at on the test project at 1440, 2752 and a phone at 160% text, with one seeded unit marked as the office for the look (put back after): two contractors, ten days each.

| Page | Score | What changed |
|---|---|---|
| A pay run, every figure `/payroll/runs/[id]` | good (g g g g g g g g) | A card "Contractor hours at Nova's office", one row per contractor with days, hours, who pays and what the work was; edged as a stop until each is decided. "Decide…" opens a drawer: the days, the note, and an owner or Nova. On the phone each row stacks with its button under it. |
| Payroll setup `/payroll/setup` | good (g g g g g g g g) | A code's drawer has a second tick box, "This is Nova's own office", under the property one, and the list shows it as a badge. The drawer's rows had almost no gap between them; it is now spaced with `n-stack`. |

### Dec 22 2026: Technicians, a technician's jobs fit the drawer

Looked at on the test project at 1115 (the owner's screen), 1440, 2752 and a phone at 160% text, November 2026, a technician with jobs never timed.

| Page | Score | What changed |
|---|---|---|
| Technicians `/compliance/technicians` | good (g g g g g g g g) | In a technician's drawer, "Done" showed a job with no start time as a long phrase ("time not available for inspections") in the Start to complete column, which never wraps, so the table ran past the drawer's right edge (owner, Dec 22 2026). It now says "Not timed" in grey, with one line under the table saying why. The table fits the drawer at every width; nothing scrolls sideways. |

### Dec 22 2026: the approval packet, tubs and unit paints

Looked at on the test project at 1440, 2752 and a phone at 160% text, on the seed's run with three paints billed.

| Page | Score | What changed |
|---|---|---|
| Approval packet `/payroll/runs/[id]/packet` | good (g g g g g g g g) | "Tub back-charge" and "Unit paint back-charge" sit under the payroll back-charge, each with its bills, laid out as the others are; Total back-charged and Nova's remainder count them. The approver's email and link carry the same lines. |

### Dec 22 2026: tubs and unit paints, wired in everywhere

Looked at on the test project at 1440, 2752 and a phone (Step 3, the two pages and Setup at 160% text too), on the seed's November run with two paints billed, with a pull lent to it for the look (removed after). The tubs page was looked at without AppWork connected, so with no jobs in it.

| Page | Score | What changed |
|---|---|---|
| Unit paints `/payroll/runs/[id]/paint` | good (g g g g g g g g) | The last card was a footer with no card above it, with a second line across its top; it is now a plain card. "Owners are billed" no longer names an account number, which Setup can change. |
| The tubs `/payroll/runs/[id]/tubs` | good (g g g g g g g g) | When every job is decided the way on is "Open the unit paints" and "Back to Step 3", as the paints page has; it used to go on to Step 4 with paints still waiting. The decided jobs' number says "Order N" or "Make-ready task N", not a minus number. |
| A pay run `/payroll/runs/[id]` | good (g g g g g g g g) | Step 3 names the unit paints it waits for; Step 4 has a line for each painter; Step 5 names a painter whose pay is off. The paint invoices are "Unit Paint Invoices" (they said "Commission Invoices"), and a paint bill carries the Back-charge badge as a tub bill does. |
| Payroll insights `/payroll/insights` | good (g g g g g g g g) | Tubs and unit paints have their own figure, line and column. In the by-property table the Tubs & paints and Commission columns show only when they hold something, so a regular run's table fits its card at 1440. |
| Payroll setup `/payroll/setup` | good (g g g g g g g g) | One more line on the checklist, "Tub and paint accounts", laid out as the others. It shows once every location is confirmed, which the test project's are not, so the line itself was not seen on screen. |
| Legal cases `/collections/court` | good (g g g g g g g g) | Cases with the attorney gains an Owes column (what the tenant owes now, money right-aligned like the stipulations' Amount) between Status and Follow up, only for those who see balances. One row each at 1440 and 2752; on a phone at 160% text each case card shows Owes beside Status, with no sideways scroll. |

## Inventory: bill an appliance to its planned unit; Rent Manager accounts set once (Dec 23 2026)

Screens at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project.

| Page | Score | What changed |
|---|---|---|
| Appliance `/inventory/appliances/[id]` | good (g g g g g g g g) | The Planned unit card has "Bill the owner now" (with a confirm) for someone given the new switch; once billed it says when and on which weekly run, offers "Take the early bill back" until a run bills it, and Change and Clear go away. Without the switch, an appliance with no serial number says "Enter its serial number first" and has no planned unit or write-off; an Edit user can type the serial from the sticker in The appliance card. |
| Appliances `/inventory/appliances` | good (g g g g g g g g) | One billed early reads "Billed early to …" in the unit column instead of "Planned: …". No layout change. |
| Inventory setup `/inventory/setup` | good (g g g g g g g g) | Rent Manager accounts is three short cards and one per location: "The same in every location" (Nova's vendor by name, an expense account number per type, picked from the billing location), "Only in" the billing location (stock accounts, Nova's property, charge types), then each location with its Ready badge, what its Rent Manager lacks, and only its customer account and optional bank to change. On open the page checks every location's Rent Manager and offers "Save what Rent Manager has" when they differ; the test project can't read Rent Manager, so it says each location shows what was saved. |
| Activity `/inventory/activity` | good (g g g g g g g g) | An early bill reads "Billed to planned unit". No layout change. |

## Inventory: a planned unit for each appliance; Bill now (Dec 23 2026)

Screens at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project.

| Page | Score | What changed |
|---|---|---|
| Purchase `/inventory/purchases/[id]` | good (g g g g g g g g) | The appliances card lists each appliance with its own planned unit ("Planned for …", "Billed early to …" or "No planned unit"), Set or Change with the unit picker in the row, "Bill the owner now" on each, and "Bill all N owners now" in the card's heading with one confirm listing them. The sub line says how many have a planned unit. On the phone each row stacks, badges and buttons under the unit. |
| Review a document `/inventory/purchases/review/[doc]` | good (g g g g g g g g) | "Planned unit for the appliances" (one for all) became "Planned units": a row for each appliance ("Fridge 18 CF · 1 of 2") with Set, Change and Clear. Without the early-bill switch, an appliance with no serial reads "Planned once its serial number is in". |
| Weekly runs `/inventory/billing` | good (g g g g g g g g) | A primary "Bill now" beside "Prepare the week of … now" (now the secondary button). A run made now is named "Billed now, up to Dec 23, 2026" in the Run column. When nothing can be billed it says why, entry counts and reasons, in a stop alert. |
| Run `/inventory/billing/[id]` | good (g g g g g g g g) | A run made now is titled "Billed now, up to …" with the lede "Everything not billed yet, up to …". Held-back reasons are said once each with their count instead of a line per entry. |
| Inventory today `/inventory` | good (g g g g g g g g) | A run made now in the Billing band is named "Billed now, up to …"; the week figure counts only the Monday run of the week. No layout change. |
| Appliance `/inventory/appliances/[id]` | good (g g g g g g g g) | An early bill not on a run yet says it goes on the next run (Weekly runs › Bill now, or Monday's). One line of wording; no layout change. |

## Inventory: the check that paid a bill fills in its refund (Dec 23 2026)

Screens at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project.

| Page | Score | What changed |
|---|---|---|
| Run `/inventory/billing/[id]` | good (g g g g g g g g) | A paid bill in a location reads "Paid · Bill in a location · paid by check 1043". A refund that came with one of the run's bills says the check that pays that property's bill is the refund and that its number fills in once Rent Manager shows the bill paid (it can still be typed); once filled it reads "Done · 1043". A write-off's refund keeps its old wording. No layout change. |

## Technicians: nothing left empty; Assigned and completed closed until opened (Dec 28 2026)

Read at 1440, 2752 and a phone at 160% text, on a day with work and on a day with none.

| Page | Score | What changed |
|---|---|---|
| Technicians `/compliance/technicians` | good (g g g g g g g g) | Assigned and completed is one closed card with "Show assigned and completed"; it opens in place and stays open from period to period. A day on which nobody completed a job says "No jobs were completed yesterday", names the last day with completed jobs and has a button that goes to it. The technicians with nothing completed have their own list under the ranking, with Hours worked (when anyone was timed), Open now, Oldest open and Last 12 weeks, so no column is blank row after row. On the phone the rows stack and nothing runs sideways. |
| Gallery `/design` | good (g g g g g g g g) | A table given no rows and no message says "Nothing to show here" in place of headings over nothing. |

## Violations: files judged one by one, a repeat says where the letter is, the unit before the work order (Dec 29 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project, with two temporary cases (removed after). Nothing runs sideways at any width.

| Page | Score | What changed |
|---|---|---|
| A case `/compliance/violations/[id]` | good (g g g g g g g g) | With no Rent Manager unit, "Choose the unit" is the main button and "Make the work order" is off, with a line saying why. The button opens a small dialog with the property's units, the one at the case's address already picked when only one fits. The details have the Rent Manager unit beside the unit as AppWork names it. |
| Letters to check `/compliance/violations/letters` | good (g g g g g g g g) | Each file in a batch has its own answer: one over 20 MB says its size and what to do, and the others go on. A file uploaded before is badged "Uploaded before" and says which case has the letter, with "Move it to this case" (after a confirmation) and "Open that case". On the phone the line and its buttons stack under the file name. |
| Gallery `/design` | good (g g g g g g g g) | No visible change: a file of the wrong kind in a batch is named, and the rest are taken. |

## Violations: AI finds the Rent Manager unit (Dec 29 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project, with temporary cases and a stand-in for the AI service (removed after).

| Page | Score | What changed |
|---|---|---|
| A case `/compliance/violations/[id]` | good (g g g g g g g g) | Choose the unit says it is looking, then opens on the unit AI suggests, with why under the box. The unit as written is asked for only while no Rent Manager unit is chosen. A saved unit that is not the one the case names is under Needs attention. |
| Check a letter `/compliance/violations/letters/[id]` | good (g g g g g g g g) | The Rent Manager unit AI found is already chosen, and Where says why; one it is not certain of is under Needs attention to check off. |

## Violations: units to check, in the register (Dec 29 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project, with temporary cases (removed after).

| Page | Score | What changed |
|---|---|---|
| Register `/compliance/violations` | good (g g g g g g g g) | A notice counts the cases whose unit needs checking and shows only those. Each has a badge under its address with Fix or accept beside it, which opens the same box as on the case; an accepted one keeps its reason there. |
| A case `/compliance/violations/[id]` | good (g g g g g g g g) | Details says when the unit was accepted and why, with Fix or accept the unit while it is flagged. |

## Inventory: edit or delete a purchase, a size the catalog lacks, who requests purchase orders (Dec 29 2026)

Screenshots at 1440, 2752 and a phone at 160% text on the test project, scored against the rubric.

| Page | Score | What changed |
|---|---|---|
| Purchase `/inventory/purchases/[id]` | good (g g g g g g g g) | A "Change it" card under Rent Manager: Edit and Delete (with a confirm saying what goes) while nothing from the purchase has gone anywhere, else one line saying why it can't change. A posting whose answer was lost has its own "Look for … in Rent Manager" button here instead of a pointer to Billing. On the phone the card is last, its two actions on one row. |
| Edit a purchase `/inventory/purchases/[id]/edit` | good (g g g g g g g g) | New: the review form filled with the saved purchase (its lines, extras, serials and each appliance's planned unit), titled "Edit …" with the purchase in the crumbs; "Save the changes" replaces it. No "set it aside", since it is a purchase already. |
| Review a document `/inventory/purchases/review/[doc]` | good (g g g g g g g g) | An appliance of a size the catalog lacks is flagged in its line ("The catalog has no 8.6 cu ft fridge, so nothing was picked") with "Add “Fridge 8.6 CF”" in the alert for whoever edits the catalog; a line with no item offers "It’s an appliance size the catalog doesn’t have: add it" (type and size, then Add). The line's fields now stack with the system's tight gap. |
| Setup `/inventory/setup` | good (g g g g g g g g) | The billing location's card has "Requested by (purchase orders)", picked from that location's active Rent Manager users, beside Nova's own property. |

### Dec 29 2026: the agent paid by check, on a commission run

Screenshots at 1440, 2752 and a phone at 160% text on a local copy of the test data with an invented commission run: nobody set, no list, a list with units to decide, the check to write, and done.

| Page | Score | What changed |
|---|---|---|
| A commission run `/payroll/runs/[id]` | good (g g g g g g g g) | New Step 6, "Pay the agent paid by check": who is paid, four figures, one table of the listed units with what the check found, then the lines of the check to write. One main button that follows the state (check the list, look for the check, go on). A unit opens in a drawer with its back-charge, its correction or the decision. |

## Insurance: a property removed mid-term, on the policy's record (Dec 29 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project, with one property of a seeded four-property policy removed (undone after).

| Page | Score | What changed |
|---|---|---|
| A policy `/policies/[id]` | good (g g g g g g g g) | A property removed mid-term is named with its day under the title, listed in its own card (the day, its share, what was written off, why and where it went) and badged in the premium breakdown, whose total still ties. The Properties figure counts what is covered now. On the phone the card stacks as label and value. Remove a property mid-term asks why, optionally. |

## Inventory: confirm before posting a purchase, cancel an edit, add a size on any appliance line (Dec 29 2026)

| Page | Score | What changed |
|---|---|---|
| Purchase `/inventory/purchases/[id]` | good (g g g g g g g g) | Post to Rent Manager asks first while the purchase can still be edited or deleted ("Once it is in Rent Manager, it can’t be edited or deleted here"), with Cancel and Post it. No layout change. |
| Edit a purchase `/inventory/purchases/[id]/edit` | good (g g g g g g g g) | "Cancel, keep it as it was" under Save the changes, full width like it, back to the purchase. A line matched to an appliance offers "Wrong size? Add an appliance size the catalog doesn’t have". |
| Review a document `/inventory/purchases/review/[doc]` | good (g g g g g g g g) | The same "Wrong size?" link on a line matched to an appliance, for whoever edits the catalog. |

## Leasing: reserve units in Rent Manager, a Reserved tab, listing from Compliance, outside brokers; no on-notice units (Dec 29 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project with the standard seed (24 reserved units, 5 invented brokers, 24 shared units).

| Page | Score | What changed |
|---|---|---|
| Units `/leasing/units` | good (g g g g g g g g) | A third tab, Reserved (n): unit, property, type, asking rent without specials, reserved for, move-in (a past one in the warning ink, Change), notes (Add a note / Change) and the turn on the make-ready board with its link; search and every filter including move-in and turn. Every unit leaves reserved units out; its figures are Vacant, Reserved (to the tab) and Held back. The drawer's Leasing section shows whether it is offered and which brokers see it, with Change the listing. On the phone each row stacks as label and value. |
| Units for brokers `/leasing/brokers` | good (g g g g g g g g) | New: the shared units, cheapest first, with size, rent (specials only where allowed), floor, parking and heat, and for Nova's own people whom each is shared with; town, bedrooms and search. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | A Reserve a unit card in the side column; its dialog asks the unit and move-in, and the name for a new Rent Manager prospect when the lead has none in that location. |
| Setup `/leasing/setup` | good (g g g g g g g g) | Outside brokers: each broker, firm, sign-in and whether active, with Add and Change in a drawer. |
| Make-ready board `/compliance/make-ready` | good (g g g g g g g g) | The unit's record has a Leasing section (listing and brokers, the reservation's move-in as a deadline); a reserved unit's move-in is a badge in the list. A unit Leasing hasn't read says why it can't be listed yet. |
| Move-outs `/compliance/move-outs` | good (g g g g g g g g) | A vacated unit's record has the same Leasing section. |
| Leasing reports `/leasing/reports` | good (g g g g g g g g) | No layout change: units on notice no longer count as open, so "units to offer" counts vacant units only. |


### Leasing: the prospect's location, moving a prospect, reservations both ways, listing without checkboxes, brokers who sign in (Dec 30 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project with the standard seed. The map's tiles are not reachable from the review machine, so the map was read with its pins on the blank ground; in a browser OpenStreetMap's tiles sit under them in grey.

| Page | Score | What changed |
|---|---|---|
| Units `/leasing/units` | good (g g g g g g g g) | The drawer is wide: the status, Offered and Shared with brokers as badges, a reservation as a notice, then tabs (the unit, leasing, floor, parking and notes). The listing uses switches and one broker drop-down with Select all and Select none; a save shows at once and the page stays put. The Offered column says whether brokers see the unit; the Offered filter adds Shared with outside brokers. |
| Units for brokers `/leasing/brokers` | good (g g g g g g g g) | Redone: figures (available, rents, sizes, specials), then By town (a heading per town with how many and from what rent, a card per unit with rent first), Map (a pin per building with its lowest rent, close pins drawn as one that zooms in, town pills that fit the map to a town, the picked building's units below) and List. A broker with no details is asked for them first. |
| A lead `/leasing/leads/[id]` | good (g g g g g g g g) | The In Rent Manager card names the location and links to the prospect; Reserved for this lead lists held units with Remove the reservation; the dialog keeps to the prospect's location or moves them, and with no prospect fills what the lead has. |
| Setup `/leasing/setup` | good (g g g g g g g g) | Outside brokers lists everyone with the Outside broker role, who is missing details (a warning above), and Add their details / Edit; a Rent Manager section holds the prospect link. |
| Make-ready board `/compliance/make-ready` | good (g g g g g g g g) | A Listed column (listed or not, and a reserved unit's move-in) and a leasing filter; the unit's record puts a reservation first and splits into tabs (tasks, the unit, leasing, the plan); Leased is a switch. |
| Move-outs `/compliance/move-outs` | good (g g g g g g g g) | The same Listed column and leasing filter; a reservation shows first in the record. |
| Design `/design` | good (g g g g g g g g) | Place map and listing cards, and the broker drop-down with Select all and Select none. |
| Home `/home` | good (g g g g g g g g) | No layout change: an outside broker is sent to their units instead, and the Home tab is not shown to them. |

### Dec 30 2026: where the agent paid by check is set, and the worksheet they send

Screenshots at 1440, 2752 and a phone at 160% text on a local copy of the test data with an invented commission run.

| Page | Score | What changed |
|---|---|---|
| Payroll setup `/payroll/setup` | good (g g g g g g g g) | New section "Agent paid by check" under Before each payroll: who it is and the rate on one line with "Change the agent or rate", or an empty card with "Set the agent and rate". The form opens in the same drawer as on the run. |
| A commission run `/payroll/runs/[id]` | good (g g g g g g g g) | Step 6 shows who is paid, or the button to set them, while it is still locked; before, it was blank until the owners were billed. A unit on the list can read "Different tenant" or "Which building?", with the units it may be offered in its drawer. |

## Compliance: a unit once on the make-ready board, and no inspection asked for a unit someone lives in (Dec 30 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project, with a second, archived card added for one vacant unit and a move-out from a unit already lived in (both removed after).

| Page | Score | What changed |
|---|---|---|
| Make-ready `/compliance/make-ready` | good (g g g g g g g g) | A unit is listed once, in its current turn; "Every vacant unit" and the line under the title leave out units someone lives in. The line reads "… vacant units still to turn in all". No layout change. |
| Move-outs `/compliance/move-outs` | good (g g g g g g g g) | A unit another tenant already lives in is past the question; opened, its badge reads "Lived in since …" beside the inspection's. The panel says no inspection is needed and why, in place of the overdue alert. No layout change. |

## Compliance: every vacant unit, ready ones included (Dec 30 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project.

| Page | Score | What changed |
|---|---|---|
| Make-ready `/compliance/make-ready` | good (g g g g g g g g) | "Every vacant unit" counts ready units too, as Rent Manager does, and a "Still to turn" pill beside it lists those with work left. The line under the title gives both numbers. Sheet units Rent Manager doesn't have, or has lived in, are off the page. |

## Inventory: editing a purchase that is in Rent Manager (Dec 30 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project, on a seeded purchase given a made-up posted purchase order and a vendor bill marked as edited (removed afterwards).

| Page | Score | What changed |
|---|---|---|
| A purchase `/inventory/purchases/[id]` | good (g g g g g g g g) | Rent Manager card: a document edited since it posted reads "edited here, not updated there yet", and the button reads "Update Rent Manager with the changes". Change it: Edit stays while the bill is unpaid; Delete gives way to a line saying why it can't be deleted. No layout change. |
| Editing a purchase `/inventory/purchases/[id]/edit` | good (g g g g g g g g) | For a purchase in Rent Manager, the lede and an info note above Save say the order and bill there change too, and that a received order stays as it is. No layout change. |

## Insurance: the rewrite review shows the credit typed (Dec 30 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project, with Rewrite with a new carrier open at its review step (nothing posted).

| Page | Score | What changed |
|---|---|---|
| A policy `/policies/[id]` | good (g g g g g g g g) | In the rewrite's review, Credit applied is the credit typed ($0.00 when blank), no longer the refund a cancellation would expect, and a total of nothing written off reads $0.00, not ($0.00). No layout change. |
| Quit-day review and attorney file `/collections/cases/[id]` | good (g g g g g g g g) | Dec 30 2026: "Send to the attorney" opens one panel. It numbers what one press does (the ledger in Rent Manager, marked done when it already is; the email; the record), then the email to the attorney with the lease to check, a warning when no served NTQ or an SSN or date of birth is missing, and the reason only when one is needed. On the attorney file, a hand-off in progress says so and refreshes itself, a stopped one says where in red with "Send to the attorney again", and the three steps are folded under "Or do it step by step". Checked on the test project with the ledger marked prepared (put back after): the panel opened, the two reads went through their own requests, and pressing it answered with the server's reason (no email locally). Checked at 1440, 2752 and a phone at 160% text: the panel's steps wrap and the footer buttons stack on the phone. |
| NTQ cases `/collections/cases` | good (g g g g g g g g) | Dec 30 2026: a case being sent to the attorney carries "Sending to the attorney"; one whose hand-off stopped carries "Not sent: open the case" in red, with the other badges in its name column. The list beside a case shows "Sending" or "Not sent" in place of its date. Layout as before at 1440, 2752 and a phone at 160% text. |

## Compliance: Make-ready takes its inspections from Move-outs, and every unit is checked against AppWork (Dec 30 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project.

| Page | Score | What changed |
|---|---|---|
| Make-ready `/compliance/make-ready` | good (g g g g g g g g) | "Waiting for the inspection" is the units Move-outs has not done, so the two pages give the same number; the link opens the inspection Move-outs matched. The layout is unchanged. |
| Compliance setup `/compliance/setup` | good (g g g g g g g g) | "Does the portal match AppWork?" also lists each make-ready unit that differs and how, and notes the vacant units with no make-ready in AppWork. Same card and rows as the property differences. |

## Leasing: specials per broker, broker filters, colour and the map card (Dec 30 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project (map tiles blocked in the review's sandbox; pins, the card and the attribution checked).

| Page | Score | What changed |
|---|---|---|
| Units for brokers `/leasing/brokers` | good (g g g g g g g g) | Filters a broker uses (towns, bedrooms, baths, lowest and highest rent, must-haves, order); each town its own category colour on its heading, cards and list chip; specials on a green tint; the map on CARTO's coloured tiles, and a picked pin opens a short card with "See all details" and "In the list", which open the unit marked. No side rail for a broker. |
| Units `/leasing/units` | good (g g g g g g g g) | The Offered column says only whether a unit is shared with brokers; the drawer's listing picks the brokers who may offer the specials. |
| Move-outs `/compliance/move-outs` | good (g g g g g g g g) | Listed now follows "How it was done". |
| Leasing setup `/leasing/setup` | good (g g g g g g g g) | A broker's phone is formatted as it is left and a bad phone or email is named on its field. |
| Design system `/design` | good (g g g g g g g g) | The map shows its card; the town colours `n-hue-1` to `n-hue-6` and a listing's special. |

## Compliance setup: which Refresh now compares again (Dec 30 2026)

| Page | Score | What changed |
|---|---|---|
| Compliance setup `/compliance/setup` | good (g g g g g g g g) | Two sentences name the pages whose Refresh now reads and compares (Today, Move-outs, Technicians); Make-ready's reads its board only. Words only, no layout change. |
## Leasing: the broker map's streets and its card's buttons (Dec 30 2026)

Read at 1440 signed in as the admin on the test project, with the tiles answered in the browser (the review's sandbox can't reach the tile services); the tile route itself answered and logged both sources it tried.

| Page | Score | What changed |
|---|---|---|
| Units for brokers `/leasing/brokers` | good (g g g g g g g g) | The map's tiles are OpenStreetMap's, fetched through the portal (CARTO's now want a key); the card has one button, "See all details", which opens the List found down to that unit. |
| Design system `/design` | good (g g g g g g g g) | The map card shows its one button. |


## Technicians: no cancelled work orders in Assigned and completed; what moved away, and to whom (Dec 30 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project.

| Page | Score | What changed |
|---|---|---|
| Technicians `/compliance/technicians` | good (g g g g g g g g) | Assigned and completed leaves cancelled work orders out of every number, so their lines are gone from Compare and from a technician's record. Moved away is a column of the table, beside Assigned, and the list behind it says who each work order is with now. The six columns fit at every width; on the phone the rows stack and nothing runs sideways. |


## A policy: Rebuild the schedule after a property was added (Dec 31 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project, with the journals out of date.

| Page | Score | What changed |
|---|---|---|
| A policy `/policies/[id]` | good (g g g g g g g g) | On the Journal tab, the "out of date" notice and the Rebuild question say that each property's months are worked out again, one added since included. Words only, no layout change. |


## A policy with one property whose share is off (Dec 31 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project, with the share set apart from the premium.

| Page | Score | What changed |
|---|---|---|
| A policy `/policies/[id]` | good (g g g g g g g g) | A live policy with one property shows its Property card, "Off by" and Edit included, when that share differs from the premium; otherwise it stays hidden, as before. The card is the one a draft already shows; on the phone its table scrolls inside the card and the page does not run sideways. |


## Technicians: when each was last in the AppWork app (Dec 31 2026)

Read at 1440, 2752 and a phone at 160% text, signed in as the admin on the test project: a month with the ranking, a day with nothing completed, and a technician's record.

| Page | Score | What changed |
|---|---|---|
| Technicians `/compliance/technicians` | good (g g g g g g g g) | "Last in the app" is a column beside the open work, in the ranking and in the list of those with nothing completed, and a figure in the record: the day with the time under it, or Never, or Not known. Job took says "Not timed" instead of a long phrase, so at 1440 the names keep the width they had. Nothing runs sideways. |
