# Collections — independent design review

Reviewed: head of #75 (`f6db774`) at `localhost:3075`, compared with `main` (`28b6f70`) at `localhost:3000`. Both read the Supabase **test** project only. Read-only for portal code.

## Scope and method

**Pages (14 surfaces).** `/collections` (Today), `/collections/review` (monthly review queue, with the record panel open), `/collections/review/preview`, `/collections/cases`, `/collections/cases/[id]` (NTQ case `…0003`, Served), `/collections/court`, `/collections/court/[id]` (legal case `…0004`, Stipulation with a missed payment), `/collections/letters` and the letter preview drawer, `/collections/payments`, `/collections/performance` and its Share drawer, `/collections/setup`, the "Add a tenant" drawer (`?add=1`), and `/shared/performance` signed out (the outside viewer's door).

**Roles.** admin (every page), viewer (NTQ case, review queue), outside viewer (signed-out `/shared/performance`). Editor: not captured separately (see "Not covered").

**Widths.** 390, 1440 and 2560 on every page of #75; 390 and 1440 on main for Today, review, cases, NTQ case, court, legal case, letters, payments, setup. The interactive states (drawers, the review record panel, keyboard order) at 1440, the review panel also at 390.

**Data.** The test project has 6 cases (3 at the NTQ, 1 legal with a stipulation, 2 closed), one review cycle (6 tenants, all decided), no performance runs, no payment groups, no share invitations. To see the queue with work in it, three review rows were added to the existing cycle, all named "Design review Tenant …" (one with a 66-character name, one with a PM "do not NTQ" note, one suggested Wait). They are deleted at the end (see the last section).

**Environment.** Every Collections page takes 30–200 s to render here on both builds (no Rent Manager credentials, no service key). That is not scored. Rent Manager reads fail with a configuration message; that message is judged as copy (COL-15), not as a bug.

**Skills used.** impeccable (critique, audit, layout, adapt, distill, clarify, polish lenses; `impeccable context --target app/collections` run once), design:design-critique, design:accessibility-review, design:ux-copy, frontend-design:frontend-design, ui-ux-pro-max:ui-ux-pro-max (bar: Linear, Stripe, Ramp). Each finding names the lenses it came from.

**What #75 changed in Collections** (`git diff 28b6f70..f6db774 -- app/collections app/shared components/collections`, 20 files, +83/−71): every page now names its template; the NTQ and legal case pages use a new "strip" layout (`.n-beside.strip`) and a two-column main (`.n-fit` / `.n-fit-cols`); "Clear" became a ghost "Clear filters" button; the review lede uses `fmtDate`; the court badge says "N days overdue"; the performance page converts the report's `11/15/2026` dates; Setup chips use `<Chip>`; Setup uses `.n-form-cols`; the Add-a-tenant pick list became a fieldset of radios; the legal sheet and Payments got `role=tabpanel`. Most pages look the same as main at 1440. The real differences are on the two case pages.

## Page scorecard (1–5)

| Page | Look | Layout | Clarity | Simplicity | Consistency | Avg | Verdict |
|---|---|---|---|---|---|---|---|
| `/collections` Today | 4 | 4 | 3 | 3 | 3 | 3.4 | A clear queue first. Then 24 gold stage links, the same totals again as cards, and "read —". |
| `/collections/review` (queue + record) | 3 | 3 | 3 | 3 | 2 | 2.8 | Strong record panel. Two tab bars on top of each other, a red "NTQ" category badge, a gold NTQ button that writes to Rent Manager with no confirmation, and rows the keyboard cannot open. |
| `/collections/review/preview` | 4 | 4 | 4 | 3 | 4 | 3.8 | Clear. Says "No preview yet" twice. |
| `/collections/cases` | 4 | 4 | 3 | 4 | 3 | 3.6 | A good register. "PM calls start 11/18/26" in the next-step column. |
| `/collections/cases/[id]` (NTQ) | 3 | 2 | 2 | 3 | 3 | 2.6 | The new strip layout folds the register at 1440, leaves a half-empty Activity card beside a long journey, and tabs out of visual order. The "now" step carries the wrong description. |
| `/collections/court` | 4 | 4 | 2 | 3 | 3 | 3.2 | Title says "1 legal case", the default tab says 0 and "No cases here."; "Overdue 0" while Today flags a missed stipulation payment. |
| `/collections/court/[id]` (legal, stipulation) | 3 | 3 | 2 | 2 | 3 | 2.6 | The missed payment is said five times; the stipulation card asks for the summons date with a disabled "Advance the case"; the Dec 1 payment is missing from the journey. |
| `/collections/letters` + preview | 4 | 4 | 3 | 4 | 3 | 3.6 | Plain and useful. "Print the 1 new", a dash in "Made", and a preview frame that doesn't fill its drawer. |
| `/collections/payments` (empty) | 4 | 4 | 3 | 4 | 3 | 3.6 | A good empty state; the alert tells staff to change a Vercel variable. |
| `/collections/performance` (no runs) + Share | 4 | 4 | 3 | 4 | 3 | 3.6 | Clean empty state. The Share drawer puts its send button in the body and emails with no confirmation. |
| `/collections/setup` | 3 | 3 | 3 | 3 | 4 | 3.2 | Complete, and PMs come from Rent Manager as the rule says. At 1440 it is one 4,500px column; Vercel variable names and Chrome developer steps sit in office copy. |
| Add a tenant (drawer) | 4 | 4 | 2 | 4 | 3 | 3.4 | A good two-step drawer. Its search error names three environment variables; the last step writes to Rent Manager with no confirmation. |
| `/shared/performance` (outside viewer, signed out) | 4 | 4 | 4 | 5 | 4 | 4.2 | A calm, clear door: email, then a code, read-only said plainly. |
| `/shared/performance` (signed in) | – | – | – | – | – | – | Blocked: needs service key; reviewed from code (COL-26). |

## Findings

Severity: **Broken** = doesn't work, or breaks a CLAUDE.md or DESIGN.md rule. **Flaw** = clearly wrong or poor. **Polish** = works, but below top quality. **Idea** = an improvement beyond fixing. "Main too" means the same thing is on `main`; "NEW" means #75 introduced it.

### Broken

**COL-01 · Broken · One click on the gold "NTQ" issues a Notice to Quit in Rent Manager with no confirmation**
- Where: `/collections/review`, record panel (and the drawer that replaces it below 1100px); all widths; admin, editor.
- What: the suggested choice is a gold button ("NTQ"). When it matches the suggestion and there is no PM "do not" note, `ReviewTable.tsx:62` calls `decide(r.id, d)` straight away. `decide` opens the case and then calls `issueCase` (`lib/collections-actions.ts:194-197`): "Approved means issued: the eviction starts in Rent Manager and the letter is made, now." The panel's own help line says "NTQ issues it in Rent Manager at once". The same holds for "Attorney intake" (`issueIntake`, which starts the eviction in Rent Manager). The Add-a-tenant drawer's last step ("Add and issue the NTQ", `AddTenant.tsx:46-47`) also writes at once; it only carries a footer note "This writes to Rent Manager at once."
- Why: DESIGN.md "Drawer and dialogs" says `Confirm` is for "anything that writes to Rent Manager", with the button naming the action and amount. PRODUCT.md principle 3: "Writes are deliberate." Here the most-clicked button on the busiest screen of the month is a one-click legal notice. A slipped click on the wrong row issues an eviction notice and posts the NTQ fee.
- Fix: route both through `<Confirm>`: "Issue the NTQ for {name} — {owed}" with the fee and "Starts the eviction in Rent Manager and makes the letter." Keep the reason box for overrides as it is. Do the same for "Add and issue the NTQ". Effort S.
- Skills: impeccable critique, design:design-critique, ui-ux-pro-max (destructive-action confirmation). **Main too.**

**COL-02 · Broken · Dates still show as 11/18/26 across Collections**
- Where: `/collections/cases` Next step column ("PM calls start 11/18/26"), the NTQ case's figure rail, step card title and journey "now" row, review suggestions ("Promised to pay in full by 11/28/26"), promise lines, wait toasts ("Will come back on 11/28/26"); every width and role.
- What: `fmtDay` in `lib/collections.ts:59-63` prints `M/D/YY` and is used 16 times (`lib/collections.ts:219-473`, `components/collections/TenantDetail.tsx:97`, `lib/collections-actions.ts:183,198`). #75 replaced it in the review lede only (`app/collections/review/page.tsx`). On the NTQ case the same date shows as "Nov 18" (rail figure), "11/18/26" (under it and in the step title) and "Due Nov 18, 2026" (badge) in one screen.
- Why: DESIGN.md "Display rules": one date format, `Nov 16, 2026` or `Nov 16`, via `fmtDate`.
- Fix: make `fmtDay` call `fmtDate(d, { year: false })` (adding the year only when it differs from today's), or delete it and use `fmtDate` everywhere. Effort S. Add a `check:design` rule against `\d+/\d+/\d{2}` templates.
- Skills: impeccable audit, design:ux-copy. **Main too; #75 fixed one of 16.**

**COL-03 · Broken · A dash where a value is missing: "read —", "Made —"**
- Where: Today, "This month's review" figure ("all decided · read —"), 390 and 1440; Letters, the "Made" column ("—"); any `fmtDate`/`fmtDateTime` given null in Collections.
- What: `app/collections/page.tsx:142` builds `read ${fmtDateTime(cycle.pulled_at)}`; `fmtDateTime(null)` returns "—" (`components/ui/format.ts:69-71`, `fmtDate` the same at :51). In the test data the cycle was never read, so the figure says "read —". On Letters the seed letter has no `at`, so "Made" is a dash (`LettersView.tsx:46`).
- Why: DESIGN.md: a missing figure is said in words; "Reports show the number, never N/A" (CLAUDE.md).
- Fix: "all decided · not read from Rent Manager yet" (the review page already has that sentence); give `fmtDate` a `missing` option as `fmtMoney` has, and make `—` impossible by default. Effort S.
- Skills: impeccable audit, design:ux-copy. **Main too.**

**COL-04 · Broken · "Judgement" on Today and the legal register**
- Where: Today, "Where the open cases are" ("Default Judgement", "Judgement"); `/collections/court` Status filter and Status column; every width.
- What: `app/collections/page.tsx:65`, `app/collections/court/CourtSheet.tsx:13`, `lib/collections.ts:702-703`.
- Why: DESIGN.md "Words" table: "Judgment — A court's ruling — Not Judgement". The journey copy on the case page already says "default judgment", so one screen uses both spellings.
- Fix: rename the labels (keep the stored court status keys if any rows depend on them). Effort S.
- Skills: design:ux-copy, impeccable clarify. **Main too.**

**COL-05 · Broken · The monthly review cannot be worked from the keyboard**
- Where: `/collections/review` (also Online payments and the Section 8 run, which share `ReviewList`/`DataTable onRowClick`); desk widths; every role.
- What: tabbing through the review goes NTQ tabs → status tab → "Preview the next review" → "Read Rent Manager again" → search → four filters → "Select all" → the column sort buttons → the three row checkboxes → (panel buttons only if a row was already opened by mouse). No row is ever a tab stop. `DataTable.tsx` attaches `onClick` to the `<tr>` and only `rowHref` rows have a link; the review's Tenant cell is a plain `<span>` (`ReviewList.tsx`). So a keyboard user can't open a tenant's figures, notes or ledger, and can't decide one by one.
- Why: WCAG 2.1.1 (Keyboard). This is the module's main monthly job.
- Fix: in `DataTable`, when `onRowClick` is set and the row has no link, render the first cell's text as a `<button className="n-link">` (or give the row `tabIndex=0` with Enter/Space), and move focus to the record panel on open. Fix it in the system so Payments and Letters get it too. Effort M.
- Skills: design:accessibility-review, impeccable audit. **Main too.**

### Flaw

**COL-06 · Flaw · The case page's "now" step shows another step's description**
- Where: `/collections/cases/[id]` and `/collections/court/[id]`, "The case journey"; every width; every role.
- What: on the NTQ case (Served, next step "PM calls start") the highlighted "now" row says "The signed NTQ goes to the state marshal, who serves it on the tenant — usually within a few days." On the stipulation case the "Stipulation payment missed" row says "The attorney files the summons and complaint with the housing court — usually within a week." `lib/collections-journey.ts:123-124` gives the now row `ahead[0]?.about`: the first milestone without a date, which for an imported or partly dated case is an earlier step, not the one in hand.
- Why: the journey is the page's explanation of where the case is. Telling the user the marshal is about to serve a case that was served a month ago undermines trust in every other line.
- Fix: carry the description with the step (`nextStep` already knows its key) or show no description on the now row when the keys differ. Effort S.
- Skills: impeccable critique, design:ux-copy. **Main too.**

**COL-07 · Flaw · A stipulation payment disappears from "what comes next"**
- Where: `/collections/court/[id]` (stipulation), journey; every width.
- What: the schedule has Nov 15 (missed), Dec 1 ($450) and Jan 15. The journey lists "Stipulation payment $450 · Nov 15", then "Stipulation payment · Jan 15, 2027" — Dec 1 is gone. `dedupe` (`lib/collections-journey.ts:144-147`) drops any item whose label was already seen, and two payments of $450 share the label "Stipulation payment $450". The missed Nov 15 payment also appears twice (as the now row and as an upcoming payment).
- Why: the next payment due is the single most useful date on a stipulation case; it is the one that vanished.
- Fix: dedupe on `label + date`, leave out unpaid payments already past (they are the now row), and put the date in the label ("$450 due Dec 1"). Effort S.
- Skills: impeccable critique. **Main too.**

**COL-08 · Flaw · A stipulation case asks for the summons date, with a disabled "Advance the case"**
- Where: `/collections/court/[id]`, "The stipulation" card; every width; admin, editor.
- What: under the payment schedule the card goes on to "The attorney files the summons & complaint — Ask the attorney for the date the summons and complaint were filed — Date filed [mm/dd/yyyy] — Advance the case" (disabled, no reason given). `CaseView.tsx:103-110` renders `CourtFlow` for every court-stage case; `courtStep(c)` returns the first court milestone without a date, which for this imported case is "filed". The case was already at a judgment with a stipulation.
- Why: the user is asked to go back three steps on a case that is past them, inside the card about the stipulation. A disabled gold button with no reason breaks DESIGN.md "StepFoot … with the reason it is locked beside it".
- Fix: on a stipulation case, show only the stipulation tools; offer missing earlier dates under "Legal record" as optional history. Effort M.
- Skills: impeccable critique, distill; design:design-critique. **Main too.**

**COL-09 · Flaw · One missed payment is announced five times on the legal case**
- Where: `/collections/court/[id]`; 1440 and 2560 most visibly; every role.
- What: "Next payment Nov 15 · Stipulation payment missed" (figure, in red), Needs attention row 1 "Late: Stipulation payment missed", row 2 "1 stipulation payment missed · Tell the attorney", the stop alert in the card "A stipulation payment was missed…", the "Missed payment $450.00" figure in red, the row tint and "Missed: only $200.00" badge, and the journey's "late" row.
- Why: repetition dilutes the one action that matters (tell the attorney) and makes the screen read as alarm. DESIGN.md: colour lives only in the small shapes (Mark, Badge); here the figure value and the next-payment date are brick text too. The "Next payment" figure also shows a past date.
- Fix: one Needs attention row with the action ("Tell the attorney: $450 missed Nov 15"), the schedule row tinted, everything else neutral; label the figure "Missed payment" when it is past and keep the value in ink. Effort S.
- Skills: impeccable distill, design:design-critique, ui-ux-pro-max. **Main too** (structure); the strip layout makes all five visible in the first screen.

**COL-10 · Flaw · NEW: at 1440 the case register is folded away; moving to the next case now takes an extra click**
- Where: `/collections/cases/[id]`, `/collections/court/[id]` at 1280–1599 (laptop and the common office desk); admin, editor, viewer.
- What: main at 1440 shows the register ("Cases", filter, NTQ 3 / Legal 1, each case with owed and late badge) beside the record. #75 shows a 44px vertical bar "Cases · 4" with a menu icon; the list opens only on a click. The record gets the width but leaves it largely empty (COL-11).
- Why: DESIGN.md does say the register folds below 1600, so #75 follows the letter. But the register exists so "one click moves to the next record"; on the width most of the office uses it is now two clicks and the late badges of the other cases are out of sight. The record column at 1440 is 1,090px wide, enough for a 300px register.
- Fix: keep the register open from 1280 with the record's side column above the main (as #75 already does), or remember an "open" choice per person by default. Revisit the 1600 threshold in DESIGN.md. Effort S.
- Skills: impeccable layout, adapt; ui-ux-pro-max. **NEW in #75.**

**COL-11 · Flaw · NEW: the Activity card sits beside a long journey and leaves a large empty block**
- Where: `/collections/cases/[id]`, `/collections/court/[id]` at 1440 and 2560.
- What: `CaseView.tsx:102` wraps the main column in `.n-fit` / `.n-fit-cols` (two columns from a container width). The case journey (about 1,150px tall) and the tab card (Activity, Phone calls, Attorney file, Legal record, Court documents, Dates & balance, Rent Manager; about 200px tall with one event) sit side by side, leaving roughly 950px of empty paper under the tab card. On main the tabs ran full width under the journey. Inside its half-width card the 7 tabs wrap onto two rows even at 2560 ("Rent Manager" alone on the second row), and onto three rows at 390.
- Why: DESIGN.md "A side column is never longer than the main column next to it" is the same principle: unequal neighbours make the page look unfinished. The activity log, notes, calls and documents (the history people check most) are pushed into a cramped half.
- Fix: keep the case tabs full width below the journey (as main), or put the journey in the tabs ("Journey" first). Use `.n-wide-cols` only for cards of similar height. Effort S.
- Skills: impeccable layout, frontend-design, ui-ux-pro-max. **NEW in #75.**

**COL-12 · Flaw · NEW: keyboard focus on the case page jumps from the breadcrumb to the bottom of the page and back up**
- Where: `/collections/cases/[id]`, `/collections/court/[id]` below 1920; admin, editor.
- What: tab order after the crumbs: "Activity" tab → note field (bottom right of the page) → "Read Rent Manager now" → "See the ledger" → "Hold until a date…" → "NTQ not valid…" → "Close the case…" (the Actions strip near the top). The strip layout (`system.css:1562-1583`) moves the side column above the main visually while the DOM keeps main first.
- Why: WCAG 2.4.3 (Focus Order); a keyboard user scrolls to the bottom and back for the first action.
- Fix: put the side column first in the DOM for the strip layout (render `side` before `main` in `<Detail>` when `strip`), or use `order` only from widths where it sits beside. Effort S.
- Skills: design:accessibility-review, impeccable audit. **NEW in #75.**

**COL-13 · Flaw · Legal cases: "1 legal case" over an empty tab, and "Overdue 0" while Today says it is late**
- Where: `/collections/court`; every width; every role.
- What: the title counts all open cases with the attorney (1). The default tab "Cases with the attorney" excludes stipulations (`CourtSheet.tsx:52`) and shows "0" and "No cases here." The Overdue pill says 0. The only case is under "Stipulations 1", where its payment is 2 days missed. Today lists it under "Stipulation payments missed · 1".
- Why: the first screen contradicts its own title and hides the one overdue item. An empty state with no next step is a dead end (DESIGN.md `Empty`: "and the next step").
- Fix: open on the tab that has the work (or show stipulations in the main list with a Stipulation badge); make the empty state point to it ("The open case is on Stipulations · 1 missed payment"); count the Overdue pill across both tabs or put a count on the Stipulations tab in amber. Effort S.
- Skills: impeccable critique, clarify; design:design-critique. **Main too.**

**COL-14 · Flaw · Link tabs render gold, so tabs look like links and every stage row is gold**
- Where: NTQ tabs ("Monthly review / Section 8 run / Cases"), Letters tabs, every `TabLinks` in the portal; Today's 24 stage rows; all widths.
- What: `.n-page a { color: var(--gold-700) }` (`system.css:55`, specificity 0,1,1) beats `.n-tab { color: var(--ink-500) }` (`:322-325`, 0,1,0). So the unselected link tabs are gold while button tabs (`<Tabs>`, e.g. "Stipulations", "Fixed") are grey. On the review page the two tab bars stacked on top of each other differ only by this accident. On Today every stage name in "Where the open cases are" is a gold link, including 18 rows at 0.
- Why: DESIGN.md: "Gold marks only the main action and where you are." The same component looks different depending on whether it is a link.
- Fix: `.n-page a.n-tab, .n-page a.n-tab:visited { color: var(--ink-500) }` (or lower `.n-page a` with `:where()`). On Today give the stage rows ink text and grey zero counts (`.n-row` link with `color: inherit`). Effort S, shell-wide.
- Skills: impeccable audit, polish; design:design-critique. **Main too.**

**COL-15 · Flaw · Office staff are told to set environment variables in Vercel**
- Where: Add a tenant, after a search ("That did not work. RM_BASE_URL, RM_USERNAME and RM_PASSWORD must be set in Vercel."); Online payments alert ("Fixes can't be written until an admin turns on RM_ENABLE_POSTING in Vercel."); Setup → Phone calls ("the API key stored in Vercel (TELEBROAD_API_KEY)").
- What: configuration names and the hosting provider in the copy of working screens.
- Why: CLAUDE.md "UI copy is plain and specific … no jargon". The person who sees it cannot act on it. (The failure itself comes from this environment and is not reported as a bug.)
- Fix: "Rent Manager isn't connected, so tenants can't be searched. Ask an admin to connect it in Administration." and "Writing to Rent Manager is off. Payments can still be left as they are." Keep the variable names for an admin-only diagnostics line. Effort S.
- Skills: design:ux-copy, impeccable clarify. **Main too.**

**COL-16 · Flaw · "Issued 2" on Today opens a register that shows 1**
- Where: Today, "Where the open cases are" → "Issued"; every width.
- What: the count folds approved and signed cases into "Issued" (`app/collections/page.tsx:68-69`), but the link `/collections/cases?stage=issued` filters on the exact stage (`cases/page.tsx:37`), so it lists Test Tenant Two only. Intake cases (`stage === 'intake'`) are counted in no row at all, so the NTQ total can be short.
- Why: a count that changes when you click it is a trust problem on a dashboard whose job is "where the open cases are".
- Fix: list Approved, Issued, Signed as their own rows (or link the folded row with `stage=issued,approved,signed`), and add Intake. Effort S.
- Skills: impeccable critique, ui-ux-pro-max. **Main too.**

**COL-17 · Flaw · A green, amber and red "Suggested" badge in the review list**
- Where: `/collections/review` list, Suggested column and the panel ("Suggested: NTQ" in brick, "Wait" in amber); every width.
- What: the suggestion is a category (NTQ / Attorney intake / Wait / Skip) but is drawn in state colours; "NTQ" is red.
- Why: DESIGN.md: "Don't use green, amber or red for categories." Red reads as "error" on the most common suggestion.
- Fix: `Badge` with the category tones (`plum`, `teal`, `slate`, `neutral`), keep `warn` only for "PM: do not NTQ". Effort S.
- Skills: impeccable audit, design:design-critique. **Main too.**

**COL-18 · Flaw · Two identical underline tab bars stacked on the review page**
- Where: `/collections/review`; 390 to 2560.
- What: `NtqTabs` (Monthly review / Section 8 run / Cases) and directly below it the status `Tabs` (To decide / NTQ / Attorney intake / Waiting / Skipped / Left the list / All). Both are underlined tabs with counts; the second one narrows a list.
- Why: DESIGN.md "Tabs, pills": `Pills` narrow a list; `Tabs` switch sections. Two bars of the same look make the hierarchy unreadable, and at 390 the second bar scrolls sideways inside itself.
- Fix: make the status row `<Pills>` (ink when chosen, with counts) inside the list card's `Toolbar`. Effort S.
- Skills: impeccable layout, design:design-critique, ui-ux-pro-max. **Main too.**

**COL-19 · Flaw · Sharing the performance page emails an outside person in one click, from a button in the drawer body**
- Where: `/collections/performance` → Share drawer; 1440; admin.
- What: "Send the invitation" is a primary inside the drawer body (`DashboardView.tsx:181`); the footer holds only a note. It sends an email with a link to tenant names and balances to the typed address with no confirmation and no read-back of the address.
- Why: DESIGN.md: Drawer actions belong in the footer; `Confirm` for anything that "sends email". A typo in the address leaks tenant data to a stranger (the code step protects the page, but the invitation itself reveals Nova's data exists).
- Fix: footer actions ("Cancel" / "Send the invitation"); a `Confirm` that repeats the address: "Send an invitation to jane@example.com? They will see every tenant's name and balance." Effort S.
- Skills: impeccable critique, design:ux-copy. **Main too.**

**COL-20 · Flaw · Setup at 1440 is one 4,500px column of nine cards**
- Where: `/collections/setup`, Settings tab, 1280–1599.
- What: `.n-form-cols` (added in #75) only lays cards two or three across from 1600. At 1440 the page is a single 760px column with about 640px of empty paper to its right, nine cards long (Timeline, People, What is reviewed, Online payments, Letters, Rent Manager, Phone calls, Automation, Property managers). There is no way to jump to a card.
- Why: setup is used rarely and searched for one setting at a time; the longest scroll in the module sits on the most common office width.
- Fix: start `.n-form-cols` at 1280, or add a contents strip (`PillLinks`, as `/design` has) to jump to each card. Effort S.
- Skills: impeccable layout, adapt. **Main too** (single column); #75 improved only the wide widths.

### Polish

**COL-21 · Polish · Today repeats its own totals as four big cards**
- Where: `/collections` Today, side column; 390 to 2560.
- What: "Open cases: NTQ cases 3 · Legal cases 1" repeats the two totals that head the stage card beside it. At 390 the stage card (24 rows, 18 of them 0) comes before the figures, so the money ("Owed on open cases $12,950") is the last thing on the phone.
- Why: duplicate information and the most decision-relevant figure (owed) buried.
- Fix: keep "Owed on open cases" and "This month's review" as `Kpi`s; drop the two count cards; on a phone put the figures (two-up, `.n-kpis`) before the stage card and fold zero rows ("Show the empty stages"). Effort S.
- Skills: impeccable distill, adapt; ui-ux-pro-max. **Main too.**

**COL-22 · Polish · Tap targets of 22px on the phone**
- Where: Today at 390 (the 24 stage rows are 328×22 links); crumbs on preview and case pages (21px).
- Why: DESIGN.md "Touch": in the touch shell queue-row links and controls are at least 44px; WCAG 2.5.8 asks for 24px.
- Fix: give the stage rows `min-height: var(--touch)` in the touch shell. Effort S.
- Skills: design:accessibility-review. **Main too.**

**COL-23 · Polish · Three names for "read Rent Manager again"**
- Where: case pages "Read Rent Manager now", review "Read Rent Manager again" (shown when the page also says "Not read from Rent Manager yet."), Online payments and the stipulation card "Check Rent Manager now", Performance "Refresh now".
- Why: DESIGN.md "Words": "Refresh now — read an outside system again (a plain button; Freshness says when it was last read)".
- Fix: "Refresh now" everywhere with `<Freshness>` beside it. Effort S.
- Skills: design:ux-copy. **Main too.**

**COL-24 · Polish · Small copy slips**
- "a NTQ" throughout (AddTenant "Start a NTQ", review dialogs, letters) — said "an N-T-Q". "Print the 1 new" (Letters) → "Print the new letter". "No preview yet" twice on the preview page (beside the button and as the Empty title). "Also on the calendar: Jan 3, 2027, ntq good until." (lower-cased label, `CaseExtras.tsx:164`). "Checked Dec 2" for a payment not yet due (it will be checked) on the stipulation schedule. The viewer's Actions card keeps "Not read yet. Reads the balance… changes nothing there.", describing a button the viewer doesn't have. "The suggested choice is gold." explains styling in the UI.
- Skills: design:ux-copy, impeccable clarify. **Main too.**

**COL-25 · Polish · Detail rough edges**
- The money column heading ("Owes", "Amount") sits higher than its neighbours and its sort icon is on the left (cases, stipulation schedule): the right-aligned header in `DataTable` puts the icon before the label. "No amount" is set in mono in the money column and overhangs it.
- The "Nothing needs attention" card on the case page has a flat bottom edge that runs into the next card's top (`Attention` empty variant without a body).
- The letter preview frame stops about 150px above the drawer footer instead of filling the drawer (`.n-docframe` fixed height).
- In the review list the checkbox sits on its own line above the tenant's name; a long name wraps to five lines in a 160px column while the record panel beside it has room.
- The review record panel is a scroll box; its last section ("Promises in the notes…" and the rules) is cut at the panel's bottom edge in a full-page view. DESIGN.md: no scroll box inside a panel.
- Skills: impeccable polish, frontend-design. **Main too.**

### Idea

**COL-26 · Idea · The outside viewer's page: make "who it's from" and "how fresh" the first thing**
- Where: `/shared/performance` (code only when signed in: `app/shared/performance/page.tsx`, `DashboardView.tsx:414`).
- What: signed in, the guest sees an info alert "Shared with {name} by Nova Management. Read-only." with "Sign out", then the staff page minus Refresh and Share. The sign-in door is good (one field, a code, "Nothing you do here changes anything at Nova").
- Idea: in the standalone header show "Shared with you by Nova Management · figures as of {date}" and the Sign out link, and drop the alert, so the first screen is the figures. Effort S.
- Skills: frontend-design, ui-ux-pro-max.

**COL-27 · Idea · Let the review be decided in turn from the keyboard**
- With COL-05 fixed, add J/K (next/previous tenant) and N / I / W / S for the four decisions in the record panel, with the confirm of COL-01. The monthly review is the one screen where speed over 50–200 rows matters. Effort M.
- Skills: ui-ux-pro-max, impeccable critique.

### Added after the phone and Share checks

**COL-28 · Flaw · The invitation list says "Nobody outside the portal has access" when it could not be read**
- Where: `/collections/performance` → Share drawer; admin.
- What: `app/collections/performance/page.tsx` reads the invitations with `listInvites().catch(() => [])`. In this session the read fails (no service key), and the drawer says "Has access · 0 — Nobody outside the portal has access."
- Why: on a privacy screen a failed read must never look like "nobody". An admin checking who can still see tenant balances is told no one can, which may be false. (The failure itself is this environment; the design of the fallback is the finding.)
- Fix: pass the error through and show `<Alert tone="stop" title="The list of people with access could not be read.">Try again; until then, assume the people you invited can still open the page.</Alert>`. Effort S.
- Skills: impeccable critique, design:ux-copy. **Main too.**

**COL-29 · Polish · On a phone the review drawer prints the tenant's name twice**
- Where: `/collections/review` at 390, after tapping a tenant.
- What: the drawer title and the record heading inside it both show the full name; with a long name ("Design review Tenant Alexandria Montgomery-Vanderbilt-Castellanos Jr.") the two headings take the top 330px, and the decision buttons start below the first screen's middle. Also at 390 the status tab row scrolls sideways: "Waiting 1" is cut and "Skipped", "Left the list" and "All" are off screen with no hint (see COL-18).
- Fix: in the drawer, use the context line for the review name and drop the duplicate heading (`TenantDetail` with `hideTitle` inside a Drawer). Effort S.
- Skills: impeccable adapt, ui-ux-pro-max. **Main too.**

## Part 2: flows

Click counts start from the Collections Today page, admin, 1440, and count clicks and key presses that choose something (typing is not counted). Steps that would write to Rent Manager or send email were stopped before the final click.

**1. Work the monthly queue (decide a tenant).** Today → menu "NTQ" (1, opens Monthly review on "To decide") → click the tenant row (2, the record opens beside the list) → read Why / History notes / Ledger / Phone calls tabs → gold "NTQ" (3, **writes to Rent Manager at once — stopped**). Next tenant: 1 click on the next row, 1 decision. Wait and Skip add a dialog with a reason (2 more).
- Friction: the decision that issues a legal notice has no confirmation (COL-01). The list cannot be opened from the keyboard (COL-05). The suggestion badge is red for the normal case (COL-17). Two tab bars on top of each other (COL-18). The "do not NTQ" tenant is tinted but shows the same gold NTQ button. Good: the record panel puts the figures, notes and ledger one tab away, and the reason box for overrides is pre-filled with the suggestion.
- Viewer: the same list and panel, with no decision buttons; the menu tells them "3 to decide in this month's review", which they cannot do (no hint who can).

**2. Work an NTQ case.** Today → "Open the case →" on the queue row (1) → the case page, step card "PM calls start 11/18/26 · Due Nov 18, 2026" (served case: nothing to do until the date) → to the next case: "Cases · 4" bar (2) → pick the case (3). On main the register was open at 1440: 2 clicks to the next case.
- Friction: the same date three ways on one screen (COL-02). The journey's now row describes the marshal serving the notice (COL-06). Activity and notes are squeezed into a half-width card beside the journey (COL-11). Keyboard users reach the note field before the Actions (COL-12). Good: the Needs attention / Actions strip puts "Hold", "NTQ not valid", "Close" in one row; closing is `quiet-danger` with a dialog.

**3. Work a legal case.** Menu "Legal cases" (1) → "No cases here." on the default tab → "Stipulations 1" (2) → the row (3) → the case. From Today's queue row it is 1 click.
- Friction: the empty default tab and "Overdue 0" (COL-13); five warnings for one missed payment (COL-09); the card goes on to ask for the summons date with a disabled "Advance the case" (COL-08); the Dec 1 payment is missing from "what comes next" (COL-07). "Mark paid…" per row and "Edit the schedule" are clear.

**4. Add a tenant.** Menu "+ Add a tenant" (1, the drawer opens with the step map "Find the tenant · Start the case") → type a name, "Search Rent Manager" (2) → here: "That did not work. RM_BASE_URL, RM_USERNAME and RM_PASSWORD must be set in Vercel." (COL-15). With Rent Manager connected (from code): pick the tenant (3) → choose where it starts (4) → write why → "Add and issue the NTQ" (5, **writes to Rent Manager at once — not reached**; COL-01). The drawer is otherwise one of the best in the module: two steps, a required reason, the consequence said in the footer.

**5. Preview a letter.** Menu "Letters" (1) → "View" on the row (2) → the drawer "Notice to Quit" with Correct a line…, Download and "Open to print" (gold) (3). Opening took about 60 s here (environment). The PDF did not render in headless Chromium, so the letter's content was not reviewed. Friction: "Print the 1 new", "Made —" (COL-03, COL-24).

**6. Share the performance page.** Menu "Performance" (1) → "Share" (2) → type the address (and a name) → "Send the invitation" (3, **sends email — stopped**). Outside viewer: the emailed link → `/shared/performance` → email → "Send me a code" → code → "Open the page" (blocked: needs service key). Friction: no confirmation or read-back of the address (COL-19); a failed read shows "Nobody outside the portal has access" (COL-28). The signed-out door is calm and clear (scored 4.2).

**PM source (CLAUDE.md rule).** Checked in code and UI: the PM on every row comes from Rent Manager (`managersFor` in `lib/collections-rm.ts:125`, used by the review read, the payment check and the sheet import). Setup → Property managers says "Each tenant's PM comes from Rent Manager: the unit's 'Property Manager' field where it has one, else the manager on the property", and only holds each PM's email and phone. Nothing in Collections reads Payroll's manager assignments, and nothing in the UI suggests a PM can be assigned by hand. The "Not set" fallback in the PM column is honest. No finding.

## Blocked: needs service key

- `/shared/performance` signed in (the outside viewer's page): `supabaseAdmin()` reads the day's figures. Reviewed from code only (COL-26). The code-based sign-in (`signInShare`, `requestShareCode`) also uses the service client; not exercised (it would send email).
- The Share drawer's list of people with access (`listInvites`) and sending or revoking an invitation. What the user sees now: "Has access · 0 — Nobody outside the portal has access." (judged as COL-28).
- `/collections/performance` for someone limited to certain properties (`PerformancePart`, read with the service client after the area check). Not captured.
- `/collections/performance` with figures: the test project has no `collections_dashboard_runs`, and "Refresh now" needs Rent Manager. The tables (`WhoOwes`, `SubTenants`, `Collections`, `Subsidy`) and the new `usDate` conversion were reviewed from code only.

## Not covered and why

- **Editor** was not captured separately; the session time went to the flows. Findings marked "admin, editor" apply to anyone holding the edit grant the code checks (`holds(p, 'collections.cases', 'edit')` and the review grants); the review editor's actual grants were not checked against the test database.
- **Widths 768, 1280, 1920 and 3440** were not captured for Collections (the run takes 30–200 s per page per width here). 390, 1440 and 2560 cover the phone, desk and ultra rules; COL-10 and COL-20 are about 1280–1599 and were judged from 1440.
- **Online payments with rows** (to fix / fixed / problems, the fix confirmation, the "Before and after" tab): no payment groups in the test project, and the fix writes to Rent Manager.
- **Section 8 run, closed cases, intake cases, a case on hold or reinstating**: no such data, and creating them means changing existing fake cases.
- **Setup's "Testing and emails" and "Sheet import" tabs**: not opened.
- **The letter PDF itself**: the frame stays blank in headless Chromium.
- **Toasts and busy states after a decision**: every decision writes to Rent Manager, so none was made.

## Test data used

Three rows were added to `collections_reviews` in the existing November cycle (`88888888-0000-4000-8000-0000000d0e01` … `d0e03`, all named "Design review Tenant …") and deleted when the review was done. Nothing else in the test project was changed.
