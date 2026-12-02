# Payroll — independent design review

Reviewed: head of #75 (`f6db774`) at `localhost:3075`, compared with `main` (`28b6f70`) at `localhost:3000`. Both read the Supabase **test** project only. Read-only for portal code; nothing was written to the test database.

## Scope and method

**Pages (21 routes).** `/payroll`, `/payroll/insights`, `/payroll/people`, `/payroll/runs`, `/payroll/runs/[id]` (guided steps 1, 6, 7, 9 and the `?details=1` "Every figure" view), `/payroll/runs/[id]/exceptions`, `/compare`, `/packet` (code only), `/position-audit`, `/rent-manager`, `/tubs`, `/as-reviewer`, `/payroll/setup`, `/setup/codes`, `/setup/diagnostics`, `/setup/employees`, `/setup/myctsavings`, `/setup/rent-manager` (code only), `/review`, `/review/[id]`, `/approve/[token]`.

**Data used.** Runs `…0001` (closed, Oct 25 – Nov 7), `…0002` (open, Nov 8 – Nov 21, API), `…0003` (open, Oct 11 – Oct 24, uploaded files, process-by date Oct 28 — three weeks overdue). No Fingercheck pull exists for any run, so the pulled-figures states (exceptions list, bills, checks) were reviewed from code.

**Roles.** admin (all pages), viewer (run page), reviewer (`/review`, `/review/[id]`, `/payroll`, `/payroll/runs`, `/approve/…`). Editor: not captured (see "Not covered").

**Widths.** 390, 1440, 2560 on every captured page; the overview also at 768, 1280, 1920, 3440; the pay-run list at 390, 768, 1280. `main` at 390 and 1440 for overview, runs, run, insights, compare, tubs.

**Environment note.** On both builds, every payroll page takes 60–220 seconds to render in this environment (the run page about 115–220 s, on `main` too), so many full-page captures show the loading skeleton. That slowness comes from the setup here (no service key, no Fingercheck or AppWork), not from the redesign, and is not scored. The skeletons were judged as a loading state.

**Skills used.** impeccable (critique, audit, layout, adapt, distill, clarify, polish lenses; `impeccable context` run once against `app/payroll`), design:design-critique, design:accessibility-review, design:ux-copy, frontend-design:frontend-design, ui-ux-pro-max:ui-ux-pro-max (top-tier bar: Linear, Stripe, Ramp). Each finding names the lenses it came from.

## Page scorecard (1–5)

| Page | Look | Layout | Clarity | Simplicity | Consistency | Avg | Verdict |
|---|---|---|---|---|---|---|---|
| `/payroll` overview | 4 | 4 | 2 | 3 | 3 | 3.2 | Clean dashboard. Its headline says "on track" while the side list shows a run three weeks overdue. |
| `/payroll/runs` | 4 | 4 | 3 | 4 | 3 | 3.6 | A tidy register, but "Open" is green and an overdue run looks like any other. |
| `/payroll/runs/[id]` (guided) | 3 | 3 | 2 | 2 | 3 | 2.6 | A strong step map, but step 1 names the same blocker three times, a big "6" floats loose in the head, and the year repeats in every title. |
| `/payroll/runs/[id]?details=1` | 3 | 4 | 3 | 3 | 2 | 3.0 | Still shows money with a minus sign, plus a disabled "Close the run" that gives no reason. |
| `/runs/[id]/exceptions` (empty) | 3 | 4 | 2 | 4 | 2 | 3.0 | The empty state is a warning alert with no next step; sibling pages use `Empty`. |
| `/runs/[id]/compare` (empty) | 4 | 4 | 4 | 4 | 4 | 4.0 | Good empty state. The pull button now sits in the head with its freshness line. |
| `/runs/[id]/position-audit` (empty) | 4 | 4 | 4 | 4 | 3 | 3.8 | A clear empty state with a next step, drawn without a card. |
| `/runs/[id]/rent-manager` | 3 | 4 | 2 | 3 | 3 | 3.0 | Uses all-caps system words (ESTIMATE, ACTUAL), "check(s)", and says the same blocker twice. |
| `/runs/[id]/tubs` | 3 | 4 | 2 | 3 | 2 | 2.8 | Says "He is paid", shows environment-variable instructions to office staff, and offers a gold "Read AppWork now" that cannot work. |
| `/runs/[id]/as-reviewer` | 3 | 4 | 1 | 4 | 3 | 3.0 | Blocked. What shows is a 404 page saying the record "was removed". |
| `/runs/[id]/packet` | – | – | – | – | – | – | Code only (opens as a panel on step 7). |
| `/payroll/insights` | 4 | 3 | 3 | 3 | 4 | 3.4 | Better than main: one chosen view and real `Pills`. At 2560 the select stretches across the whole width, and the default run is labelled "period in progress" three weeks after it ended. |
| `/payroll/people` | 4 | 4 | 4 | 4 | 4 | 4.0 | The shared People pattern, used properly. |
| `/payroll/setup` | 4 | 4 | 4 | 4 | 4 | 4.0 | The best page in the module: a readiness list, then where each setting lives. It misses the approver address. |
| `/setup/codes` | 3 | 4 | 3 | 3 | 3 | 3.2 | The gold primary on the page is "+ Add a property", which goes against CLAUDE.md. |
| `/setup/diagnostics` | 4 | 4 | 4 | 4 | 4 | 4.0 | Plain and calm. |
| `/setup/employees` | 3 | 2 | 3 | 3 | 2 | 2.6 | The new auto grid leaves large holes; the copy uses gendered pronouns; the people table has no empty state. |
| `/setup/myctsavings` | 3 | 3 | 2 | 3 | 3 | 2.8 | Hard-coded figures from one payroll in the help text; "— pick —". |
| `/setup/rent-manager` (390) | 3 | 4 | 2 | 3 | 3 | 3.0 | The not-connected state tells office staff to set RM_BASE_URL and other variables in Vercel; "Back to Setup" appears twice (a lede link and a button), as on every Setup sub-page. |
| `/review`, `/review/[id]` (reviewer) | 2 | 3 | 1 | 3 | 2 | 2.2 | Blocked. The reviewer is silently sent to My account; the new error alert never shows. |
| `/approve/[token]` | 4 | 4 | 4 | 4 | 4 | 4.0 | Code only. A strong single-column page with a bottom line, how it was checked, and one answer. |

## Findings

Severity: **Broken** = doesn't work, or breaks a CLAUDE.md or DESIGN.md rule. **Flaw** = clearly wrong or poor. **Polish** = works, but below top quality. **Idea** = an improvement beyond fixing.

### Broken

**PAY-01 · Broken · Money with a minus sign and an em dash still reaches four payroll screens**
- Where: `/payroll/runs/[id]?details=1` (seen at 1440, admin), Working tab, `/runs/[id]/rent-manager`, `/payroll/insights`; all widths and roles.
- What: the "every figure" view reads "Departments and managers is out by **-$54.00**". `RunView.tsx:195`, `Working.tsx`, `RmPostView.tsx` and `InsightsView.tsx` still import the legacy `money` from `lib/format.ts:1-7`. It prints a minus sign and returns "—" for null. Insights' `cell()` also returns "—", shown as the description of "Billed in total" at every width.
- Why: DESIGN.md "Display rules" says a negative is bracketed and never a minus, and that a missing figure is said in words. #75's own commits moved FingercheckBar and Compare to `fmtMoney` but left these files, so one run shows "(54.00)" style in one panel and "-$54.00" in the next.
- Fix: replace `lib/format` `money`/`shortDate` with `fmtMoney` / `fmtDate` from `components/ui/format.ts` (with `missing: '…words…'`), and delete the legacy helpers so `check:design` catches any new use. Effort S.
- Skills: impeccable audit, ui-ux-pro-max. **Also on main; #75 left it unfinished.**

**PAY-02 · Broken · The gold primary on Properties & codes creates a top-level property by hand**
- Where: `/payroll/setup/codes`, Properties tab; 390, 1440, 2560; admin.
- What: the one gold button on the page is "+ Add a property" (`PropertiesPanel.tsx:73`). It opens a form with a free-text "Rent Manager property" field (`:156-200`).
- Why: CLAUDE.md says "Properties come from Rent Manager… Don't add a way to create a top-level property by hand." The flow exists on main as a plain `n-btn primary`; #75 turned it into a system `<Button variant="primary">`, the page's main action. The form's `<label>`s are also not tied to their inputs (no `htmlFor`), which fails WCAG 1.3.1.
- Fix: remove the add path, or limit it to a part under an existing Rent Manager property picked from `properties`. Make "Update the codes and units from a listing file" the page's action. Use `<Field htmlFor>` in the edit drawer. Effort M. Raise the business rule with the owner before building.
- Skills: impeccable critique, design:accessibility-review. **On main; made more prominent in #75.**

**PAY-03 · Broken · Payroll copy assumes a gender**
- Where: `/runs/[id]/tubs` ("He is paid" figure, table column and drawer note: `TubsView.tsx:127, 330, 445, 472`); `/setup/employees` ("He needs no account… His answer…", `EmployeesView.tsx:136`; the notice "a row **she** says needs a change", `lib/payroll-notify.ts:24`); 1440, admin and editor.
- Why: DESIGN.md "Words" says people are named by their job, never by a pronoun that assumes a gender. #75 changed the placeholder to "How to greet them" one line below "He needs no account", so the same card now contradicts itself.
- Fix: "The technician is paid", "The approver needs no account… Their answer…", "a row the reviewer says needs a change". Effort S.
- Skills: design:ux-copy, impeccable clarify. **Also on main.**

**PAY-04 · Broken · "Open" runs are shown in green**
- Where: `/payroll/runs` status column (`RunList.tsx:36`, `Badge tone={… 'ok'}`), and the run head "Open" badge; every width; every role.
- Why: DESIGN.md tokens: "State colours mean state, never category. Green only for done." An open run, including one three weeks overdue, reads as done or OK.
- Fix: `Badge tone="neutral"` for Open; `tone="stop"` with "N days overdue" once the process-by date has passed (see PAY-06). Closed runs keep neutral, or `ok` if "closed" is meant as done. Effort S.
- Skills: impeccable audit, ui-ux-pro-max. **Also on main.**

**PAY-05 · Broken · Numeric dates still in payroll copy**
- Where: the module menu status, "Contractors & payroll **11/8–11/21**", on every payroll page (wraps as "11/8– / 11/21" at 1920+); `/setup/myctsavings` "On the 10/14 checks"; exception flag details from `lib/payroll-exceptions.ts:171` ("Mon 10/26", which the reviewer and the office see); time-card freshness `lib/payroll-freshness.ts:26`; the Properties & codes period `setup/codes/page.tsx:85`.
- Why: the DESIGN.md date rule is `Nov 16, 2026`, one format. #75 fixed `dayLabel` in ExceptionsBoard to "Tue, Oct 27", but the flag detail text beside it still says "Mon 10/26", so a single review card now carries two formats.
- Fix: route all of these through `fmtDate` (with `{ weekday: true }` where the weekday matters). Effort S.
- Skills: impeccable polish, design:ux-copy. **Partly new in #75** (the mixed formats on one card); the rest is also on main.

### Flaw

**PAY-06 · Flaw · The overview says "Payroll is on track" while a run is three weeks past its process date**
- Where: `/payroll`; every width; admin.
- What: the head reads "Payroll is on track / Nothing needs you". The new "Open runs" card beside it lists "Oct 11 – Oct 24, 2026 · process by Oct 28, 2026". The module menu shows a green dot and "2 runs open". The status only counts runs with `input_source = 'api'` (`page.tsx:81`), so a run on uploaded files is never checked. Home's queue (`lib/home-queue.ts:117-123`) already works out lateness.
- Why: PRODUCT.md principle 2 is "What needs action comes first." #75's new Open runs list (`page.tsx:237-254`) makes the contradiction visible on the same screen.
- Fix: count every open run in `offCourse`. Add a "N days overdue" `QueueRow state="attention"` per late run. Put the late badge on the Open runs list and the menu status (`Badge tone="stop"`). Effort M.
- Skills: impeccable critique, design:design-critique, ui-ux-pro-max. **The logic is on main; the visible contradiction is new in #75.**

**PAY-07 · Flaw · Step 1 of the run names the same blocker three times and offers an unrelated button**
- Where: `/payroll/runs/[id]` step "Start the run"; 390 and 1440; admin and viewer.
- What: in one card: "! Rent Manager mapping", then "Show me how" next to a "Set gas eligibility" button (gas is already ready on Setup), then a checkbox line "Rent Manager mapping: Not confirmed for Nova: those bills cannot post." as an underlined link, then "Pull from Fingercheck now", then the gold "Confirm the Rent Manager mapping".
- Why: three mentions and four controls for one blocker. The eye cannot find the one thing to do, and the gas button suggests a second problem that does not exist.
- Fix: one `QueueRow` per missing item, each with its own action, and the step's primary as the first missing item. Drop the standing "Set gas eligibility" button unless gas is in the missing list. Effort M.
- Skills: impeccable distill, design:design-critique. **Also on main** (same render on `main` at 1440).

**PAY-08 · Flaw · A viewer is told "On you" and offered the gold action**
- Where: `/payroll/runs/[id]`, 1440, viewer.
- What: the banner says "On you: Step 1, Start the run", and the gold "Confirm the Rent Manager mapping" is shown (`lib/payroll-guide.ts:81` gives it as a link, so `canEdit` does not hide it). Skip and Pull are hidden for the viewer, which proves the role is known.
- Why: PRODUCT.md principle 5: show each person only what their role allows, without making the screen feel broken. A read-only person is sent to a setup page where they cannot confirm anything.
- Fix: for someone without `payroll.runs` edit, the banner says "Waiting on the office: Step 1" and the primary is withheld, or shown as a `LinkButton` that only reads "See the mapping". Effort S.
- Skills: impeccable critique, design:design-critique. **Also on main** (logic unchanged).

**PAY-09 · Flaw · Step 7 gives two different reasons for the same lock, and names a person**
- Where: `/payroll/runs/[id]?step=tovi`, `?step=figures`; 1440; admin.
- What: the step footer says "Not until **Step 5** is done: the approver is sent the exact figures" (`RunGuide.tsx:873`). The "Next" card on step 6 says "Unlocks when **Step 6** is done: The approver gets the exact figures" (`lib/payroll-guide.ts:695`). Elsewhere on the same card: "in case **the approver** asks for it", "Unlocks when the approver approves", next to "the approver" on the same page.
- Why: the user is told two different gates. DESIGN.md says labels name the job, and the Setup page lets anyone be the approver.
- Fix: one source for the gate text. Use "the approver" in labels, and the stored approver's name only from data (`tovi_name`). Effort S.
- Skills: design:ux-copy, impeccable clarify. **Also on main.**

**PAY-10 · Flaw · The reviewer is silently sent to My account when their review cannot open**
- Where: `/review`, `/review/[id]`, `/payroll`, `/payroll/runs`; 390 and 1440; reviewer. Blocked by the service key; recorded as an error-state design.
- What: the reviewer's own landing (`/review`) redirects to `/account` with no message. The reason is `reviewAccess()` returning null → `elsewhere()` → `/account` (`lib/access-server.ts:49-52`). #75's new alert "Reviews cannot be opened on this server" (`app/review/page.tsx:18-24`) only shows when the key is missing completely, never when the read fails. The same happens for a reviewer whose permission was removed or who opens a run not sent to them: they land on a password page with no reason.
- Why: for the narrowest role there are no tabs, so this is a dead end with no explanation. Same on main.
- Fix: `/review` should render its own `Empty`/`Alert` ("You have no time-card reviews open. The office sends one when a payroll has exceptions.") instead of redirecting. `elsewhere` should carry a reason that `/account` shows as an `Alert tone="info"`. Effort M.
- Skills: design:ux-copy, impeccable harden, design:accessibility-review (axe at 390 flagged `meta-refresh` and `page-has-heading-one` on the redirect hop). **Also on main.**

**PAY-11 · Flaw · "View as the reviewer" fails as "This page isn't here… the record was removed"**
- Where: `/runs/[id]/as-reviewer`; 390 and 1440; admin. Blocked by the service key; judged as an error state.
- What: when the exceptions read fails, `loadRunExceptions` returns null → `notFound()` (`as-reviewer/page.tsx:43`), so the office sees the generic 404 ("The address may be from an old link, or the record it pointed to was removed").
- Why: the run exists, and the 404 copy tells an admin something untrue. #75 added a proper alert for the missing-key case only.
- Fix: tell "the run does not exist" apart from "the review could not be read", and give the second an `Alert tone="warn"` inside the page's own head, as #75 did for the missing key. Effort S.
- Skills: design:ux-copy, impeccable harden. **Also on main.**

**PAY-12 · Flaw · The tubs page shows developer instructions and a primary that cannot work**
- Where: `/runs/[id]/tubs`; 390, 1440, 2560; admin.
- What: the gold "Read AppWork now" button sits on a card that says "Needs you: AppWork is not connected". Below it, a warn alert reads "Set APPWORK_API_TOKEN and APPWORK_CLIENT_TOKEN in Vercel (Settings → Environment Variables, Production) and redeploy" (`TubsView.tsx:114`). "Not connected" is said twice (in the card and in the alert). "Each weekday at 7" should be 7:00 AM.
- Why: office staff cannot act on environment variables. A gold primary that can only fail breaks "one gold primary, named for what it does". The time format breaks the 12-hour rule.
- Fix: when AppWork is not configured, disable the button with its reason, and say once "AppWork is not connected. Ask whoever looks after the portal to connect it." Keep the variable names on `/payroll/setup/diagnostics`. Use `fmtTime`. The same applies to `/setup/rent-manager`, whose alert says "Set RM_BASE_URL, RM_USERNAME, RM_PASSWORD in Vercel. Leave RM_ENABLE_POSTING unset…" (seen at 390). Effort S.
- Skills: design:ux-copy, impeccable clarify, frontend-design. **Also on main** (#75 cut three mentions to two).

**PAY-13 · Flaw · The Rent Manager posting page speaks in system words and repeats itself**
- Where: `/runs/[id]/rent-manager`; 390, 1440, 2560; admin.
- What: "Fingercheck shows this run as ESTIMATE. Posting waits for ACTUAL: processed checks", then the next bullet "This run is an estimate. It can be closed and exported once the checks are processed", then "1 tie-out check(s) fail on the run." (`lib/rm-post.ts:92-108`). The "The mapping" bare text link sits beside an outlined "Back to the run" button.
- Why: #75's commit for FingercheckBar replaced the all-caps mode labels, but this page builds its own. Two bullets say one thing. "(s)" is unfinished copy.
- Fix: "Nothing can be posted yet: the payroll has not been processed in Fingercheck." plus "1 tie-out does not match". Make "The mapping" a `LinkButton size="sm"`. Effort S.
- Skills: design:ux-copy, impeccable clarify. **Also on main.**

**PAY-14 · Flaw · The Employees settings grid leaves large holes on a desk**
- Where: `/payroll/setup/employees`; 1440 (seen), likely 1920+; admin.
- What: new in #75, `n-grid auto n-top` (`EmployeesView.tsx:104`) puts four cards of very different heights in a row. "Left out of the early/late check" is about 150px tall beside two 300px cards. "Email notices" (about 750px) drops alone into row 2, leaving two empty columns about 700px tall. The People table below starts at about y = 1340, so it is not "in the first screen" as the code comment claims.
- Why: DESIGN.md says the form template keeps cards that stand alone at reading width. This grid makes ragged columns instead.
- Fix: `.n-form-page.n-form-cols` with Email notices `.n-span`, or put the three short cards in one row and Notices beside the table. Effort S.
- Skills: impeccable layout, adapt. **New in #75.**

**PAY-15 · Flaw · Empty states differ page to page within one run**
- Where: `/runs/[id]/exceptions` (warn `Alert` "Nothing has been pulled from Fingercheck for this run yet.", with no next step); `/position-audit` (an `Empty` with no card, plus a next step); `/compare` (an `Empty` in a card, plus a next step); the details "Source rows" tab ("No files loaded yet." as plain text); the Employees People table (header row only, no message).
- Why: DESIGN.md says `Empty` names the next step. "Nothing pulled yet" is the same state on four sibling pages and looks different on each. Using a warning for a normal early state over-alarms.
- Fix: one `<Empty title="Nothing pulled from Fingercheck yet">Pull from Fingercheck on the run, or wait for the 7:00 AM pull.</Empty>` in a `Card` on all four, and a `DataTable` `empty` on the People table. Effort S.
- Skills: impeccable polish, design:design-critique. **Mixed:** the Alert and position-audit variants are #75's; the others are on main.

**PAY-16 · Flaw · The Setup readiness list omits the approver**
- Where: `/payroll/setup`; every width; admin.
- What: "Ready for the next payroll? 3 of 5 ready" checks the mapping, reviewer, gas, always-bill-as and MyCTSavings. The approver's address on `/setup/employees` is empty in test data, and step 7 cannot send without it, but the list does not mention it.
- Fix: add "Payroll approver" to the readiness list with "Fix it →" to `/setup/employees#approval`. Effort S.
- Skills: impeccable critique. **Also on main.**

**PAY-17 · Flaw · MyCTSavings help text hard-codes one payroll's real figures**
- Where: `/setup/myctsavings`; 390 (seen); admin.
- What: "On the 10/14 checks the only retirement deduction was 401KP (code type K1): 30 people, $2,709.96" is fixed copy (`CtSavingsView.tsx:51-52`), shown on the test project as if it were this data.
- Why: money in prose that never changes becomes wrong, which goes against "every number ties out". It also uses a numeric date.
- Fix: read it from the latest pull, or drop the figures. Effort S.
- Skills: design:ux-copy. **Also on main.**

### Polish

**PAY-18 · Polish · The run head's key value floats as a lone "6"**
- Where: `/payroll/runs/[id]`; 390, 1440, 2560.
- What: a large light "6" sits above "days to process, by Nov 23, 2026", right-aligned on its own line, higher than the title's baseline. At 390 it stands alone between the badge and the button.
- Fix: per the Detail template ("the key value in mono on the right with its term"), use the PageHead key-value slot with `--fig-head`, aligned to the title, reading "6 days to process". Effort S.
- Skills: impeccable layout, frontend-design. Also on main.

**PAY-19 · Polish · One period, three spellings**
- What: the run head and crumb say "Nov 8, 2026 – Nov 21, 2026" in guided mode. The same run's "Every figure" view, the overview and the list say "Nov 8 – Nov 21, 2026". The menu says "11/8–11/21".
- Fix: one `periodLabel` everywhere. Effort S. Skills: design:ux-copy. Also on main.

**PAY-20 · Polish · Repeated actions and progress on the run page**
- What: the module menu's foot button "Open the run" shows while you are on the run. "0 of 12 steps done" appears in the head and again in a card under the step map. The overview card says "Open the run to see where it stands" above a "0 of 12 steps done" bar it does not actually know.
- Fix: hide the menu foot action on its own target. Drop the second progress card. Show no bar when the guide is not stored. Effort S. Skills: impeccable distill. Mostly on main; the menu foot action is shell-wide.

**PAY-21 · Polish · Insights select stretches at 2560 and mislabels an ended period**
- What: the run select is about 1,460px wide at 2560. The default run (Oct 11 – Oct 24) is "estimate, period in progress" three weeks after it ended. At 390 the user scrolls past nine pills before the first figure.
- Fix: cap the field at `--form-w`. Word the state "estimate: not processed yet". On a phone, put the pills in a `Seg` or select. Effort S.
- Skills: impeccable adapt. The pills and select are improved in #75; the width is new in #75.

**PAY-22 · Polish · Setup links "Fix it→" and "See it→" are small targets on a phone**
- What: at 390 the links are about 20px tall, under the 44px `--touch`. The MyCTSavings row's chevron is drawn heavier than its siblings.
- Fix: `TextButton`, or give the `n-linklist` row the tap target. Effort S. Skills: design:accessibility-review.

**PAY-23 · Polish · Employees settings still half on the old markup**
- What: raw `n-card`/`n-card-head` and `n-badge` beside new `Badge`/`Button`. The radio choices in the MyCTSavings drawer have no fieldset or legend. Text inputs use "Find" or "Find…" without the `n-search` icon used on Insights and People. Buttons say just "Save" (DESIGN.md: buttons name their action).
- Fix: `Card`/`CardHead`, `.n-choices`, `n-search`, "Save the reviewer's address". Effort S. Skills: impeccable audit, design:accessibility-review.

### Idea

**PAY-24 · Idea · Give the approval link its own expired-link page**
- What: a wrong or old token falls through to the portal's generic 404 ("Use Find anything at the top…"). The approver has no account, so that advice is useless.
- Fix: a `Standalone` page: "This approval link no longer works. The office sends a fresh one when the figures change." Effort S. Skills: design:ux-copy.

**PAY-25 · Idea · Put a late or overdue column on Pay runs**
- What: the list has a process date but no lateness.
- Fix: a "Process by" column reading "N days left / N days overdue" in DESIGN.md's words, sortable. Effort S. Skills: ui-ux-pro-max.

## Reviewer sees no money: what was checked

- `/review/[id]` passes only `reviewerViewFor(reviewerView(...))` to `ReviewerScreen` (`app/review/[id]/page.tsx`). `reviewerView` (`lib/payroll-exceptions-load.ts:331-355`) keeps who, date, time, job, `plain ?? detail`, todo, state, notes (only the reader's own), cards (name, position, department, locations), reference (properties covered and **hours**), still-on-clock, pull time and confirm rows (gas yes/no, positions, departments, properties). It starts from `stripExceptions(whole, {}, { reviewerPage: true })` with empty permissions, so `deny` is true and every untagged flag detail and to-do goes through `maskPayText` / `maskPay` (`lib/permissions/redact.ts:1259-1300`). Nothing on this path changed between main and #75 (the diff on both files is empty). #75 only changed the reviewer pages' error frames and the loading skeleton.
- Network: the reviewer's browser received `/review` (307), `/home` RSC (307 → `/review`) and `/account`. No review payload was served, because the read fails here. **Re-check the RSC payload of `/review/[id]` with the service key.**
- `/payroll` and `/payroll/runs` as the reviewer redirect to `/review` (307) and then to My account. No payroll page rendered for the role.

## Part 2: flows

**Run payroll (admin, 1440), from the overview to the approval request.** Overview → "Open the run" (1) → step 1 shows "Confirm the Rent Manager mapping" (2, opens Setup → Rent Manager; stopped, as it writes) → back, "Pull from Fingercheck now" (not pressed: no credentials) → "Go to Step 2" (3) → steps 3 to 6 are each one "Go to Step n" (4–7) → step 7 "Send the link again" (disabled: "Not until Step 5 is done"). That is 7 clicks to reach the approval request with nothing filled in. Friction:
- (a) Step 1 hides its one task among three repeats (PAY-07).
- (b) The step map lets you open any locked step. Each one says why it is locked, but the "On you: Step 1" banner stays on every page, so you always know where the run really is. Good.
- (c) The two lock reasons disagree (PAY-09).
- (d) The test data already holds a sent link ("Link sent to approver@… Nov 17, 9:33 AM, opened 9:52 AM") while the step reads "Not started / Not approved yet". A sent link should move the step to "Waiting on the approver".
- (e) Every run page took about 2–4 minutes to open here (on main too). Not scored.

**Review time cards as the reviewer (390 and 1440).** Sign in → land on My account, not reviews (0 useful clicks; dead end, PAY-10). Blocked by the service key. From code: `/review` lists the payrolls sent, each opens `/review/[id]` (1), each exception has "Fixed in Fingercheck" or "Not an error…" with a required note (1–2 per item), then confirm the employee rows. The office's "View as the reviewer" (from `/runs/[id]/exceptions`, 1 click) is also blocked (PAY-11).

**Approve through the approval link (statically).** Email → `/approve/[token]` (1) → read the bottom line (three figures), the "how it was checked" marks and any "looks different" warning → "Approve $X" (2; the total is on the button, which is good) or "Something looks wrong" (2) → type → "Send the question" (3). The breakdowns sit in five folds below the answer card, so approving needs no scrolling and the detail is one tap away. #75 improved the head (the period leads the lede), and the done state ("Nothing more is needed from you · Recorded …") no longer repeats the title. Friction:
- The fold "The whole breakdown" uses bare `<a>` links (no `n-link`).
- A bad token gets the generic 404 (PAY-24).
- `fmtMoney(null)` shows "—" in the bottom-line figures when a row label does not match (`ApproveView.tsx:39-44`). It should say "Not in this payroll".

## Blocked: needs service key

- `/review` and `/review/[id]` (the reviewer's list and review screen, including the network payload check above).
- `/payroll/runs/[id]/as-reviewer` (shows a 404 here).
- `/approve/[token]` (`openApproval` uses the service client). Reviewed from code and the diff only.
- `/payroll/runs/[id]/packet` and the step 7 packet panel (reviewer email preview uses the service read).
- Sending the review email and the approval link.

## Not covered and why

- **Editor role:** not captured. Captures were very slow (about 1 per minute) and the editor sees the admin layout less Administration. Re-check that the Edit and "⋯" actions on Setup registers appear for the editor.
- **Widths 768, 1920 and 3440** for pages other than the overview and runs list. Many 2560 and 3440 captures caught the loading skeleton because the pages took more than 60s.
- **Pulled-data states** (exceptions list, bills, checks, compare tables, Working tab with rows, big tables, long names). The test project has no Fingercheck pull and no AppWork, and creating one needs outside credentials.
- **Keyboard-only walk, focus order, toasts, drawers** (the exclude and MyCTSavings drawers, the step "Skip" note). Not exercised: each page load took 1–4 minutes. Axe results were collected only for the reviewer redirects.
- `/setup/rent-manager`: 390 only. The closed run `…0001`: 390 only, not looked at. The remaining capture batches were stopped to free the shared server.
