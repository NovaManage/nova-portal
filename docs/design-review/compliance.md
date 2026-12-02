# Design review: Compliance

This is an independent review of the Compliance module as it stands at the head of #75 (f6db774), served at localhost:3075. It is compared with main (28b6f70) at localhost:3000. Both servers read the test Supabase project only.

## Scope and method

- **Pages:**
  - `/compliance` (Today).
  - `/compliance/move-outs`: the Inspections tab, the Why they left tab, the move-out record drawer, the figure filters, the range, portfolio and property filters, and paging.
  - `/compliance/technicians`: Day, Week, Month and Range; the "How the ranking works" panel; the technician drawer; the idle-technician toggle.
  - `/compliance/setup`: read-only and editable views, and the unsaved-changes bar.
  - Loading and empty states, reviewed from the code and from the data as it stands.
- **Out of Compliance:** There is no make-ready or AppWork tubs screen in Compliance in either tree. The AppWork tubs page is `/payroll/runs/[id]/tubs`, which belongs to the Payroll review. "Make-ready" appears nowhere in the code.
- **Roles:** admin, editor and viewer (the review-* users). The drawer was checked for each role:
  - Admin and editor can set the reason and link an inspection.
  - The viewer gets Previous, Next and Open in AppWork only.
  - Setup is read-only for editor and viewer.
  - All three roles see **Refresh now**.
- **Widths:**
  - #75, admin: full-page captures at 390, 768, 1280, 1440, 1920, 2560 and 3440.
  - main, admin: 390, 768, 1440 and 2560.
  - #75, viewer: 390 and 1440. #75, editor: 1440.
  - Playwright scripts, at 1440 and 390: the move-out drawer (open, Tab order, scroll, Escape), the figure filter, the tabs, Technicians by month, the technician drawer, the ranking help, and Setup's dirty state. A keyboard-only pass ran on Move-outs at 1440.
- **Edge states:** I added 62 move-outs to the test database, all named "Design review …" and dated June 2026, so the 60-day counts on Home and Today did not change. One had a 90-character tenant name, a long unit name and a long note. They were used to check paging ("Showing 50 of 70"), long-name wrapping and the drawer, then deleted. The count is back to the original 8.
- **Data:** 8 fake move-outs (Oct 15 to Nov 12, 2026), 4 inspections, 8 work orders and one read (Nov 15, 6:46 AM).
- **Not pressed:**
  - **Refresh now**, because it calls Rent Manager and AppWork.
  - Any **Open in AppWork** or work-order link. Requests to appworkco.com were blocked in the scripts.
  - **Save changes** on Setup. I raised the bar by changing a field, but never saved.
  - **Save the reason**, and "This is the one for this move-out".
- **Skills used:**
  - impeccable: critique, audit, layout, adapt, clarify, polish and distill lenses.
  - design:design-critique, design:accessibility-review, design:ux-copy, frontend-design:frontend-design, ui-ux-pro-max:ui-ux-pro-max.
  - Impeccable's interview step could not run, because this is a subagent with no question tool. Its context came from PRODUCT.md and DESIGN.md.
- **Automated checks:** axe-core found no violations on any Compliance page at 390 or 1440, on either tree. None of the pages scrolls sideways at any width. The redesign fixed most of main's small tap targets at 390: on main, the queue's "Open" links were 47x21 and the segment buttons 38px tall.

## What the redesign changed in Compliance

The Compliance code changed little: 6 files, +69/−79. The changes:

- Page templates were set: Today uses `dashboard`, Move-outs and Technicians use `list`, Setup uses `form`.
- Today's two work cards sit side by side from 1600px (`.n-wide-cols`).
- The three bar lists on Why they left moved into a 3-up `.n-grid.auto.fit`, and By property became full width.
- Setup's cards sit two across from 1600px (`.n-form-cols`).
- Raw chips were replaced with `<Chip>`, the hand-drawn sparkline with `<CountSpark>`, and the raw link with `<LinkButton>`.
- Long tables got `pageSize`.
- Some copy changed: some pronouns, "(Refresh)" became "(on request)", and "Show N technicians with open work…" became "Show N more…".
- The Technicians date inputs no longer clip. On main the field showed "11/16/," and now shows the full date.

Most of what is good or bad in Compliance comes from shared parts: `DataTable`, `Drawer`, `Freshness`, `Figures`, `QueueRow` and the rail status in `lib/module-status.ts`.

## Page scorecard

Scores are 1 to 5 for the #75 state, across every width and role checked.

| Page | Look | Layout | Clarity | Simplicity | Consistency | Avg | Verdict |
|---|---|---|---|---|---|---|---|
| Today `/compliance` | 4 | 3 | 3 | 4 | 3 | 3.4 | Calm and readable, and the work comes first. But its "need action" count disagrees with the rail's, and at 1920+ the main queue is squeezed to half the width beside an empty card. |
| Move-outs: Inspections | 4 | 3 | 3 | 4 | 3 | 3.4 | A strong register with clickable figures, but its rows cannot be opened from the keyboard, and the opening sentence double-counts. At 768 the table is crushed, and at ultra widths it is very sparse. |
| Move-outs: Why they left | 3 | 2 | 4 | 4 | 4 | 3.4 | The new 3-up grid is worse than main: an orphan card at 1280, wrapped labels and an empty card at 1440, and a By property table stretched to 2200px at 2560. |
| Move-out record (drawer) | 4 | 4 | 3 | 4 | 3 | 3.6 | Well structured: the process, then the inspection, then why they left. But "No inspection" offers no way to AppWork, and "Go back to the portal's own match" floats with no context. |
| Technicians | 4 | 4 | 3 | 3 | 4 | 3.6 | Clean and well-spaced ranking. The default day is often empty, the idle toggle says "Show 1 more" when nothing is shown, and dashes stand in for values. |
| Technician record (drawer) | 4 | 4 | 3 | 4 | 3 | 3.6 | Clear figures and two lists. It works differently from the move-out drawer (no Previous/Next, a second Close), and the work-order links do not say they open AppWork. |
| Setup | 4 | 3 | 3 | 4 | 3 | 3.4 | A good form with a clear read-only notice. At 1920 the two-up layout leaves a hole, the template hint contradicts what the data shows, and "Refresh" here means "on request" in the head. |

## Findings

The labels in brackets give the severity, the effort and whether the finding is new in #75 or also on main.

### Broken

**CMP-01: The rows of every Compliance table cannot be opened from the keyboard** [Broken · M · also on main]
- **Where:**
  - Move-outs: Inspections table, "Moving out in the next 30 days", and "Short stays" on Why they left.
  - Technicians: the ranking.
  - All widths and roles.
- **What's wrong:**
  - `DataTable` makes a clickable row a `<tr onClick>` with no `tabIndex`, no key handler and no link inside (`components/ui/DataTable.tsx:133-141`; main is the same).
  - In the keyboard pass on Move-outs, Tab went through the filters, the six figures and the six sort buttons, then jumped to `BODY`. No row was ever focused.
  - The move-out record (reason, link inspection, Previous/Next) and the technician record (open jobs) can only be reached by mouse or touch.
  - A keyboard user can reach a record only through Today's queue links: the 10 most urgent move-outs and the 5 top-ranked technicians.
  - Because the opener is not focusable, closing a drawer with Escape sends focus to `MAIN` instead of back to the row. The Drawer's return-focus code (`components/ui/Drawer.tsx:11,39`) has nothing to return to.
- **Why it matters:** WCAG 2.1.1 (keyboard). DESIGN.md also promises that focus returns to the opener.
- **Fix:** In `DataTable`, give rows with `onRowClick` or `rowHref` a focus target:
  - either `tabIndex={0}`, `role="button"`-like semantics and Enter/Space handling on the `<tr>`,
  - or (better) render the row's key cell as a `TextButton`/`Link` so it has a name.
  - Add a visible focus ring for `tr.link:focus-visible` in `system.css`.
- **Skills:** design:accessibility-review, impeccable audit.

**CMP-02: The move-out "need action" counts disagree between the rail and the pages** [Broken · S · also on main]
- **Where:** Every Compliance page, at every width and role.
- **What's wrong:**
  - The rail's status card says "4 move-outs need action · 4 not in AppWork · 0 not assigned · 0 overdue", and the Move-outs badge says 4.
  - On the same screen, Today's card says "6 move-outs need action", all six overdue.
  - The Move-outs "Needs action" figure says 6, with the sub-line "4 not in AppWork · 0 not assigned · 2 overdue".
  - The rail's own comment says it is "the same as Needs action on Move-outs" (`lib/module-status.ts:87`). But it treats any move-out with an inspection linked by hand as handled (`:98-99`, `open = rows.filter(r => r.inspection_id == null)`).
  - The two hand-linked move-outs here (Tenant Eight, #700004, and Tenant Four) are 30 and 14 days overdue, and the drawer shows a "30 days overdue" alert for Eight. The rail does not count them.
- **Why it matters:** "Every number ties out" (PRODUCT.md principle 1). A manager clicking "4 move-outs need action" lands on a list headed 6.
- **Fix:** Compute the rail count with the same `toMoveOuts`/`needsAction` rule the pages use (from `lib/compliance-core`), including hand-linked inspections. Add a case to `npm run test:compliance`.
- **Skills:** impeccable critique, design:design-critique.

**CMP-03: Gendered pronouns are still in Compliance copy** [Broken · S · partly fixed in #75, the rest also on main]
- **Where:** Technicians and Setup, for all roles.
- **What's wrong:** DESIGN.md (Words) says to name people by their job and never by a gendered pronoun. #75 changed some lines but left:
  - `TechniciansView.tsx:205`: "as AppWork counts **his** completed tasks", in "How the ranking works".
  - `TechniciansView.tsx:290`: the drawer error title "**His** work orders and inspections could not be read".
  - `SetupView.tsx:142`: "to the moment **he** presses Complete". This is visible on Setup at every width.
  - The same paragraph mixes styles: "the technician completed… as AppWork counts his…".
- **Fix:**
  - "as AppWork counts the technician's completed tasks"
  - "The technician's work orders and inspections could not be read"
  - "to the moment they press Complete"
- **Skills:** design:ux-copy, impeccable clarify.

### Flaw

**CMP-04: Why they left: the new 3-up grid breaks at desk widths** [Flaw · S · NEW in #75]
- **Where:** `/compliance/move-outs?tab=why` at 1280 and 1440, for all roles.
- **What's wrong:** `MoveOutsView.tsx:504` changed main's `.n-grid c2` (Why / How long) into `.n-grid auto fit` and moved Month by month into it. With a 360px minimum (`system.css:1607`):
  - At 1280 the grid fits two cards. "Month by month" drops to the second row, alone on the left, with an empty half beside it.
  - At 1440 it fits three. The bar labels wrap onto two lines ("Owed rent (no eviction)", "Relocating (job / area)", "Gave notice, no reason given"), which they did not at 1440 on main.
  - Month by month (two bars) is stretched to the height of the seven-row Why card, so it is about two-thirds empty.
- **Why it matters:** Desk widths (1280 to 1599) are the main office screens. Main looked better here.
- **Fix:**
  - Keep Why and How long as a pair (`.n-pair-wide` or `.n-grid.c2`).
  - Show Month by month either as the `Months` strip (`.n-months`) full width, or paired with By property (see CMP-05).
  - Use `.n-wide-cols.c3` only from 2600.
- **Skills:** impeccable layout and adapt, frontend-design.

**CMP-05: By property is stretched across the whole frame** [Flaw · S · NEW in #75]
- **Where:** Why they left, at 1920, 2560 and 3440.
- **What's wrong:**
  - `MoveOutsView.tsx:532` makes By property full width (it was half width on main).
  - With five short columns, at 2560 the "Moved out" figure sits about 650px from the property name, and "Median stay" about 1650px away. The eye cannot follow a row.
- **Fix:** Give the table a measure. Either pair it with Month by month (`.n-pair-wide`, side by side from 1600), or set column widths so it stays compact (`compact` with `width` on the Property column) and leave the rest of the row empty.
- **Skills:** impeccable layout, ui-ux-pro-max.

**CMP-06: The idle-technician toggle says "Show 1 more" when nothing is shown, and the page opens on an empty day** [Flaw · S · copy NEW in #75, empty default also on main]
- **Where:** `/compliance/technicians` (default Day = yesterday), at all widths and roles.
- **What's wrong:**
  - Yesterday nobody completed a job, so the table shows an empty state: "No technician completed a work order or inspection yesterday. Show the technicians with nothing done (below) to see their open work."
  - The button below reads "**Show 1 more** with nothing done yesterday" (`TechniciansView.tsx:223`). "More" implies some are listed. The redesign also dropped "with open work", which is the one reason to press it. Main said "Show 1 technician with open work and nothing done that day".
  - The empty state and the button name the same thing in two ways.
  - The only technician with open work (Test Tech One, 1 open, 4 days) is hidden until it is pressed.
- **Fix:**
  - When `active.length === 0`, show the idle technicians by default.
  - Word the toggle "Show 1 technician with open work but nothing done yesterday" / "Hide…".
  - Keep the empty state's wording the same as the button's.
- **Skills:** design:ux-copy, impeccable clarify and distill.

**CMP-07: The Move-outs summary double-counts, and two figures seem to contradict each other** [Flaw · S · also on main; #75 reworded it]
- **Where:** Move-outs, on both tabs, at all widths.
- **What's wrong:**
  - The lede reads "In the last 60 days: 4 move-outs with no inspection in AppWork, 6 move-outs past 3 days and not inspected." The 6 includes the 4 (`takeaway`, `MoveOutsView.tsx:185-191`), so it reads as 10 problems.
  - The figure "Not within 3 days **6**" sits over "**100%** of those inspected were on time" (`:228-229`). This is correct (the 6 are uninspected), but it reads as a contradiction.
  - "Inspected 2 · 25% of 8 · 0 action items found in 0" (`:231`) is hard to parse.
- **Fix:**
  - Lede: "6 move-outs are past 3 days without an inspection; 4 of them aren't in AppWork yet."
  - Figure sub: "Of the 2 inspected, both were on time (typically 1.5 days)".
  - Inspected sub: "25% of 8; no action items found".
- **Skills:** design:ux-copy, impeccable clarify.

**CMP-08: At tablet width the move-outs table is crushed** [Flaw · M · also on main (shared DataTable)]
- **Where:** Move-outs, Inspections, at 768.
- **What's wrong:**
  - Table rows turn into cards only on a phone (≤680). At 768, all six columns stay.
  - The Unit cell wraps to five lines ("Test / Property / 22 · 8H / Test / Portfolio · 2BR"), the tenant name to two or three, and "Why they left" to three. Each row is about 140px tall.
  - At 768 the portal is in the touch shell (DESIGN.md: tablet 681–1000).
- **Fix:** Let `DataTable cards` switch at the touch-shell breakpoint (≤1000) for tables with more than about four columns, or add a `cardsBelow` prop. Alternatively, fold Unit and Moved out into the Tenant cell's `n-sub` line at tablet.
- **Skills:** impeccable adapt, ui-ux-pro-max.

**CMP-09: "No inspection" tells the user to create one in AppWork but gives no way there** [Flaw · S · also on main]
- **Where:** The move-out drawer, for a move-out with no inspection, at all widths and roles.
- **What's wrong:**
  - The alert says "There is no move-out inspection in AppWork for this unit. Create it in AppWork and assign a technician." (`MoveOutsView.tsx:354`).
  - "Open in AppWork" is shown only when an inspection exists (`:366`). This is the most common action case (4 of 6 here), and it is a dead end.
- **Fix:** Put the AppWork link in the alert's `action` ("Open AppWork", to the unit or the new-inspection page). The exact AppWork URL is a business detail to confirm with Nova, not guess.
- **Skills:** impeccable critique, design:design-critique.

**CMP-10: The drawer's close button is 36×36 on a phone** [Flaw · S · also on main (shared)]
- **Where:** Both drawers, at 390 and 768.
- **What's wrong:**
  - `.n-close` is a fixed 36px (`app/styles/system.css:439`). DESIGN.md says anything pressed on a phone is at least 44px (`--touch`).
  - The interactive run measured it at 36x36 inside the drawer at 390. The other drawer controls were 44px.
- **Fix:** Add `.n-close` to the touch-shell 44px rule (`min-width/height: var(--touch)`).
- **Skills:** design:accessibility-review.

**CMP-11: The same read is called "on request" in the head and "Refresh" in Setup's table** [Flaw · S · NEW in #75]
- **Where:** Setup ("Reads of Rent Manager and AppWork" → How), at all widths.
- **What's wrong:**
  - #75 changed the freshness line to "(on request)" (`ReadLine.tsx:48`).
  - Setup's table still renders "Refresh" for the same read (`SetupView.tsx:53`). On the same screen, the head says "last read Nov 15, 6:46 AM (on request)" and the table says "Nov 15, 6:45 AM · Refresh".
  - The two times also differ: the head uses the finish time and the table the start time.
- **Fix:** Use one word in both places. "Refresh now" is the DESIGN.md term, so "Refresh now" in the table and "(Refresh now)" in the head, or "On request" in both. Show the same time in both.
- **Skills:** design:ux-copy, impeccable polish.

**CMP-12: Setup's template field gives a false alarm** [Flaw · S · also on main]
- **Where:** Setup, Move-out inspections card, for all roles.
- **What's wrong:**
  - With no AppWork templates stored, the field shows "AppWork's templates show here after the next read." and, under it, "None ticked and none is named "Move Out": tick the right one, or no move-out will find its inspection." (`SetupView.tsx:76-79`).
  - There is nothing to tick.
  - The claim is false: move-outs are matched to "Move-Out Inspection" (#700004 in the drawer).
- **Fix:** When `templates.length === 0`, show only the first line and say what happens meanwhile ("Until then, any template named Move Out counts").
- **Skills:** design:ux-copy.

**CMP-13: The Refresh error messages are written for developers** [Flaw · S · also on main · reviewed from code, not pressed]
- **Where:** Refresh now, on any Compliance page.
- **What's wrong:** `lib/compliance-actions.ts:38-41` returns:
  - "Rent Manager is not connected (RM_* settings in Vercel)."
  - "AppWork is not connected (APPWORK_* settings in Vercel)."
  - "The portal has no service key to save with."

  ReadLine shows these on the page ("Refresh did not work (time): …") and in a toast, to office staff and viewers.
- **Fix:** "Couldn't read Rent Manager: the connection isn't set up. Tell an admin." Keep the technical detail in the log.
- **Skills:** design:ux-copy.

### Polish

**CMP-14: At 1920+ the main queue on Today gets half the work column, beside an empty card** [Polish · S · NEW in #75]
- **Where:** `/compliance` at 1920, 2560 and 3440.
- **What's wrong:**
  - `.n-wide-cols` (`page.tsx:73`) splits the work column 50/50.
  - At 1920 the queue rows wrap ("…Assigned, not done / (Test Tech Two)").
  - The "Technicians yesterday" card beside it holds only "Nobody ranked yesterday" and ends about 400px higher.
  - The one thing that needs action has half the room.
- **Fix:** When the technicians card is empty, give the queue `.n-span`. Or use a 3:2 split for this dashboard's work column.
- **Skills:** impeccable layout, frontend-design.

**CMP-15: Today says the same thing twice** [Polish · S · also on main]
- **Where:** `/compliance`, for admin, editor and viewer.
- **What's wrong:**
  - "Technicians yesterday · 0 jobs done" with its "All technicians" button.
  - The "Jobs done yesterday 0" figure, with its own "Technicians →" link.
  - That is two counts and two links for one fact.
- **Fix:** Drop the count from the card head, or drop the figure. Keep one way to Technicians.
- **Skills:** impeccable distill.

**CMP-16: Absent values are shown six different ways** [Polish · S · also on main]
- **Where:** Technicians (figures and columns), both drawers.
- **What's wrong:**
  - "Tenant waited, typically —" and "A job took, typically —" (`hoursText`/`minutesText` return "—", `lib/compliance-core.ts:587,592`).
  - Elsewhere the same idea is "none" (Oldest open), "not known" (Waiting), "Not read" (Action items), "items not read", "not started in app" and "Not recorded".
  - CLAUDE.md says to show the number, never N/A. A bare dash reads as missing data.
- **Fix:** Say it in words, matched to the reason: "No jobs yet" in a figure, "none" in a cell.
- **Skills:** design:ux-copy, impeccable polish.

**CMP-17: The Technicians totals label wraps** [Polish · S · NEW in #75]
- **Where:** Technicians, at 1440 (Month).
- **What's wrong:** The Rank column was narrowed from 96 to 64 (`TechniciansView.tsx:138`), so the totals label "Total, 2 / technicians" breaks onto two lines in the footer.
- **Fix:** Let the totals label span the Rank and Technician cells, or keep the 96px width.
- **Skills:** impeccable polish.

**CMP-18: Quoted notes get doubled quotation marks** [Polish · S · also on main]
- **Where:** Inspections table, "Why they left" column, and the drawer's "Read from Rent Manager's notes".
- **What's wrong:**
  - When a note already starts with a quotation mark, the code wraps it in another pair. For example ““Rent is too high.” (test note)” and ““We are moving out of state.” (test note)”.
  - The wrapping is in `MoveOutsView.tsx:276,400,482`.
- **Fix:** Strip leading and trailing quotation marks before wrapping, or style it as `.n-quote` with no added marks.
- **Skills:** impeccable polish.

**CMP-19: The freshness line wraps on a phone and the button floats on a tablet** [Polish · S · wrap NEW in #75, float also on main]
- **Where:** Every Compliance page head, at 390 and 768.
- **What's wrong:**
  - At 390, "(on request)" breaks onto a line of its own (main's "(Refresh)" fitted).
  - At 768, "Refresh now" sits centred above a left-aligned line, at about x 255 to 375, aligned to nothing.
- **Fix:** In `Freshness`, left-align the action with the line in the touch shell, and use a shorter tag such as "(asked for)" or "· manual".
- **Skills:** impeccable adapt.

**CMP-20: Setup's two-up layout leaves a hole** [Polish · S · NEW in #75]
- **Where:** Setup at 1920 and 2560.
- **What's wrong:** With `.n-form-cols` (`SetupView.tsx:68`), the short "Move-out inspections" card ends about 200px above the taller "Technicians" card. "How AppWork's timers are counted" then starts below that gap.
- **Fix:** Use DESIGN.md's `.n-tall` on the Technicians card, or reorder the cards so the short card sits under a tall one.
- **Skills:** impeccable layout.

**CMP-21: The phone header and the page heading name Technicians differently** [Polish · S · also on main]
- **Where:** `/compliance/technicians` at 390 and 768.
- **What's wrong:** The compact header says "Technician work orders" (`lib/modules.ts:197`). The H1 says "Technicians", and the page counts inspections as well as work orders.
- **Fix:** Use "Technicians".
- **Skills:** design:ux-copy.

**CMP-22: Inline links on Today's figures are small tap targets** [Polish · S · also on main]
- **Where:** `/compliance` at 390.
- **What's wrong:** The tap-target check measured "Technicians →" at 78x18 and "Why they left →" at 316x37 inside the figure subs.
- **Fix:** Give `.n-link.arrow` in a `Kpi` sub a 44px target on touch, as `TextButton` does.
- **Skills:** design:accessibility-review.

**CMP-23: The range switch hides "All" on a phone** [Polish · S · also on main]
- **Where:** Move-outs at 390.
- **What's wrong:** The `Seg` "60 days / This month / Last month / 12 months / All" scrolls inside itself. "All" is cut to "A" at the right edge, with no fade or hint that it scrolls.
- **Fix:** On a phone, use a select for the range, or let `Seg` wrap. Alternatively, add a fade mask to `.n-seg` when it overflows.
- **Skills:** impeccable adapt, ui-ux-pro-max.

**CMP-24: Late rows carry three signals, and the table floats at ultra widths** [Polish · S · also on main]
- **Where:** Move-outs, Inspections, at 1440 and wider.
- **What's wrong:**
  - Each late row has a pink "attention" tint, a pink status pill and a pink "N days overdue" badge. With 6 of 8 rows late, the table is a pink block and the tint no longer singles anything out.
  - At 3440, the six columns spread across about 2200px, with wide gaps between Tenant and Unit.
- **Fix:** Drop the row tint when the badge already carries the state, or tint only rows overdue more than twice the allowance. Give the Tenant and Unit columns widths.
- **Skills:** impeccable quieter and polish, frontend-design.

**CMP-25: The two drawers behave differently** [Polish · S · also on main]
- **Where:** The technician drawer.
- **What's wrong:**
  - There is no Previous/Next to move between technicians, as the move-out record has.
  - The footer has a second "Close" that repeats the ×.
  - The links "Work order #600007" open AppWork in a new tab with no external icon. DESIGN.md's term for this is "Open in AppWork" (`TechniciansView.tsx:251-253`).
- **Fix:**
  - Add `prev`/`next` over the ranking order.
  - Drop the footer Close, or put Previous/Next there.
  - Add `Icon name="external"` and an accessible name with "Open in AppWork".
- **Skills:** design:design-critique, impeccable polish.

**CMP-26: The loading skeleton uses the wrong template for Today and Setup** [Polish · S · NEW in #75]
- **Where:** `app/compliance/loading.tsx:6`.
- **What's wrong:** The skeleton is `template="list"` for all four pages. Today is a dashboard and Setup a form, so the frame jumps when the page arrives (most noticeable at 1600+).
- **Fix:** Add a `loading.tsx` per route with its own template, or a template-neutral skeleton.
- **Skills:** impeccable polish.

**CMP-27: Short stays' empty state is a dead end, and wrong when a bar is picked** [Polish · S · also on main]
- **Where:** Why they left, "Short stays" card.
- **What's wrong:**
  - "Nobody left within a year in this period" gives no next step.
  - The same text appears when a reason bar is picked and has no rows (`MoveOutsView.tsx:528`), which is not what was asked.
- **Fix:** "Nobody left within a year since Sep 18. Try 12 months." When a bar is picked: "No move-outs for {reason}."
- **Skills:** design:ux-copy.

**CMP-28: "Go back to the portal's own match" floats under the inspection details** [Polish · S · also on main]
- **Where:** The move-out drawer, for a hand-linked inspection (admin and editor).
- **What's wrong:** The ghost button sits alone under the inspection's details with no label saying the inspection was linked by hand. Only "(linked by hand)" in the Template value hints at it.
- **Fix:** Group it with a line: "You linked inspection #700004 by hand. Use the portal's own match instead." Use `TextButton`.
- **Skills:** design:ux-copy, impeccable clarify.

### Idea

**CMP-29: Close the loop after working an item in AppWork** [Idea · M · also on main]
- The list changes only after a read: the morning read, or Refresh now, which reads everything and takes minutes.
- After fixing something in AppWork, the person sees it still listed as late. That is confusing at the end of a "clear the list" session.
- Show "Fixed it in AppWork? It drops off after the next read (6 AM), or Refresh now" by the Needs action figure. Better still, offer a refresh of only the open move-outs.
- **Skills:** impeccable critique, design:design-critique.

**CMP-30: Work the queue as a sequence from Today** [Idea · S · also on main]
- Today's "Open" opens one move-out. Its Previous and Next follow every move-out in the range by urgency (`MoveOutsView.tsx:122-123`), not just the six that need action, so Next walks on into inspected ones without saying so.
- Offer "Work through these 6" that opens the first one, with Next limited to the action list and "6 of 6 · done" at the end.
- **Skills:** impeccable distill, ui-ux-pro-max.

## Part 2: flows

### Flow A: clear the compliance move-outs (admin or editor, at 1440)

Goal: work the "needs action" list until it is clear.

1. Home → the rail says "4 move-outs need action" (CMP-02: the true count is 6). Click it: **1 click** → `/compliance/move-outs?show=action` filtered to Needs action, 6 rows. Alternatively, Compliance → Today (1) → "Open" on a queue row (2).
2. Click a row: **1 click** → the drawer. The alert says what is wrong:
   - "30 days overdue · Test Tech Two has the inspection but has not completed it", or
   - "There is no move-out inspection in AppWork … Create it in AppWork and assign a technician."
3. Act in AppWork:
   - With an inspection: "Open in AppWork" (1 click, a new tab).
   - Without one: **no link** (CMP-09). The person has to find the unit in AppWork by hand.
   - Nothing can be assigned or created from the portal. That is by design, since AppWork is the system of record.
4. Optional: set the reason (select plus Save the reason, 2 clicks), or link the right inspection ("This is the one for this move-out", 1 click).
5. Next: **1 click** per move-out. Six move-outs come to about 1 + 6×(1 + 1) = **13 clicks** plus the AppWork work.
6. The list does not clear until a read. Refresh now (not pressed) reads Rent Manager and AppWork again and "takes a few minutes". Until then, everything worked still shows as late (CMP-29).

Friction:
- The rail count is wrong (CMP-02).
- No way to AppWork when there is no inspection (CMP-09).
- Keyboard users cannot open rows at all (CMP-01).
- The lede double-counts (CMP-07).
- Opened from Today, Next walks past the six needing action into inspected ones (CMP-30).
- On a phone the drawer works and its controls are 44px, except the × (CMP-10).

Viewer: the same path, but read-only. The drawer offers Previous, Next and Open in AppWork. Refresh now is available, by design, since it only reads.

### Flow B: review (and "assign") a technician's open jobs (admin, editor or viewer, at 1440)

1. Compliance → Today → "Technicians yesterday" shows "Nobody ranked yesterday". Click "All technicians": **1 click**. Today shows only technicians ranked yesterday, so a technician with open work but no jobs done is not reachable from Today.
2. Technicians opens on Day = yesterday. The table is empty: "No technician completed…".
3. Click "Show 1 more with nothing done yesterday": **1 click** (CMP-06). Test Tech One appears, with 1 open.
4. Click the row: **1 click** → the drawer. "Open now · 1", sorted by days waiting, with each job linking out to AppWork.
5. To reassign, open the job in AppWork (1 click). The portal has no assign action.

That is **3 clicks** to see the open jobs, **4** to reach AppWork. Alternatively, switch to Month (1 click) to see everyone with jobs done, then click a row (1).

Friction:
- The default day is often empty (CMP-06).
- Keyboard users cannot open a technician at all (CMP-01).
- The drawer has no Previous/Next between technicians (CMP-25).
- The drawer's lists loaded only after a noticeable skeleton (about 3 seconds at 390 on the test server).
- The "Open now" figure, "1 · Work orders and inspections assigned to a technician today, whatever the period", is clear.

## Blocked: needs service key

- **Refresh now** (all Compliance pages): `refreshCompliance` saves with `supabaseAdmin()` (`lib/compliance-actions.ts:40`). It also needs Rent Manager and AppWork, and pressing it would call them, so it was not pressed. Reviewed statically:
  - the busy state "Reading Rent Manager and AppWork…",
  - the success and failure lines shown on the page and in a toast,
  - the error wording (CMP-13).
- Nothing else in Compliance reads with the service-role client. Today, Move-outs, Technicians (including `periodOrders` for the drawer) and Setup all use the person's own session and worked.

## Not covered and why

- **Reviewer role:** reviewers have no Compliance grant. The module is not in their switcher, and the shell review covers its absence.
- **Someone limited to certain properties** (`limited` on Today, with its footnote): none of the review users is limited, and changing a real test user's scope was out of bounds. Reviewed from the code only (`app/compliance/page.tsx:30-37,132`). The footnote reads clearly.
- **"Nothing read yet" and "The last read failed" (`NotYet`)** and the "Reading…" running state: these would need the shared `compliance_runs` row changed. Other sessions read that row, so it was left alone. Reviewed statically. The copy "Press Refresh now, above, to read Rent Manager and AppWork for the first time. It takes a few minutes…" is clear. A viewer without refresh rights is told when figures will appear.
- **Saving Setup, saving a reason, linking an inspection:** not done, to avoid writing to shared fake records. Setup's dirty state and save bar were seen (Undo and Save changes), and the field was not saved.
- **A flagged technician** (over the open limit): the test data has none. The red "Flagged" badge and the drawer's "Flagged: too much open work" alert, with "See the limits", were reviewed from code (`TechniciansView.tsx:140,278-283`).
- **Dark mode, 200% zoom, screen reader speech:** not run in this pass.
