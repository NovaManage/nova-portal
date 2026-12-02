# Design review: Home and the shell

Independent review of the redesign at the head of #75 (`f6db774`), compared with main (`28b6f70`). Prefix: **SH**. Read-only: no portal code was changed.

## Scope and method

**Pages and parts.** `/` and `/home` for admin, editor, viewer and reviewer; the top bar (`components/TopBar.tsx`) with module tabs and the account menu; the module menu (`components/Rail.tsx`) in Insurance, Payroll, Collections, Compliance and Administration; Find anything (`components/FindAnything.tsx`); the phone header, tab bar and More sheet (`components/Shell.tsx`) at 390 and 768; the idle sign-out warning (`components/IdleGuard.tsx`); toasts (`components/Toast.tsx`); the 404 page (`app/not-found.tsx`); the error boundary (`app/error.tsx`, from code only); the skip link and focus order; the design gallery `/design` and all seven templates at `/design/templates/{list,detail,beside,dashboard,flow,form,reading}`. Each module's overview page was looked at only for portal-wide consistency.

**Widths.** `/home`, `/design` and the 404 page at all seven widths (390, 768, 1280, 1440, 1920, 2560, 3440). Templates at 390, 1280, 1920 and 3440. Other roles' Home and main at 390, 1440 and 2560. Interactive states at 1440 and 390, plus 768 for the phone menu.

**Roles.** The review logins `review-admin`, `review-editor`, `review-viewer` and `review-reviewer`. The viewer's permissions were checked through `my_permissions()` under RLS: view on everything, edit on nothing.

**How.** I took full-page captures with metrics (horizontal overflow, small tap targets, axe at 390 and 1440) and looked at every capture. Playwright scripts covered: Tab order from the top, the skip link, Ctrl K / `/` / click to open Find, typing, arrow keys, Enter, Tab inside Find, Escape and focus return, the empty result, a policy, a tenant and a person; the account menu with mouse and keyboard; the More sheet (focus trap, Escape, scroll lock, navigating); the idle warning, forced by back-dating the `nova_active` cookie and answered with "Stay signed in"; toasts and the short-question dialog from the gallery; a 404 under a module path. Code came from both trees and from `git diff 28b6f70..f6db774`. `lib/` is unchanged between the trees, so every data and wording problem that comes from `lib/` is also on main.

**Skills used.** impeccable (critique, audit, layout, adapt, distill, clarify and polish lenses), design:design-critique, design:accessibility-review, design:ux-copy, frontend-design:frontend-design, ui-ux-pro-max:ui-ux-pro-max. Each finding says which skills it rests on, shortened to: IMP (impeccable), CRIT (design-critique), A11Y (accessibility-review), COPY (ux-copy), FD (frontend-design), PRO (ui-ux-pro-max).

## Page scorecard

Scores run from 1 to 5. The scale is set against a Linear, Stripe or Ramp standard.

| Page / part | Look | Layout | Clarity | Simplicity | Consistency | Avg | Verdict |
|---|---|---|---|---|---|---|---|
| `/home`, admin and editor | 4 | 4 | 3 | 4 | 3 | 3.6 | Calm and well built. Each module now gets its own card, but the order follows modules, not urgency, and some figures contradict the module pages. |
| `/home`, viewer | 4 | 4 | 2 | 3 | 3 | 3.2 | Tells a read-only person that 7 things "need you" and offers "Start renewals" and "Continue the run". |
| `/home`, reviewer (and `/`) | 3 | 3 | 1 | 3 | 3 | 2.6 | Ends up on My account with no word about why (needs the service key; see the blocked list). |
| `/` redirect | n/a | n/a | 5 | 5 | 5 | 5.0 | Goes straight to Home, or to the reviewer's page. |
| Top bar (desktop) | 4 | 4 | 4 | 5 | 4 | 4.2 | Clean ledger header. Find grows with the frame. The account menu is not a real menu. |
| Module menu (rail), all modules | 4 | 4 | 2 | 4 | 2 | 3.2 | Looks tidy, but the status line contradicts the page, and the group names and actions differ by module. |
| Phone header, tab bar and More (390, 768) | 4 | 4 | 3 | 4 | 3 | 3.6 | Good tab bar with a focus trap (new). The page behind still scrolls. On Home, More shows Insurance's pages with no heading. |
| Find anything | 4 | 4 | 4 | 4 | 4 | 4.0 | A strong command box: grouped, keyboard-first, and Tab stays inside. The empty result and the "where this opens" cues are thin. |
| Account menu | 3 | 4 | 4 | 5 | 3 | 3.8 | Works with a mouse. A keyboard user gets no menu behaviour, and items are 38px on a phone. |
| Idle warning | 4 | 4 | 4 | 5 | 4 | 4.2 | Now on system parts, and it reads well. Tab escapes the dialog. |
| Toasts | 4 | 4 | 4 | 5 | 3 | 4.0 | Good wording and placement above the tab bar. The phone close button is 24px because of a CSS order bug. They vanish on a timer. |
| 404 | 3 | 3 | 3 | 3 | 4 | 3.2 | Says it three times. The card is now half width and floats on the left at 1440 and up. |
| Error boundary (code only) | 3 | 3 | 3 | 3 | 4 | 3.2 | Clear, with a reference when there is one. Stacked headings again. No `global-error.tsx`. |
| Skip link and focus | 4 | n/a | 4 | 5 | 4 | 4.3 | The skip link is first and lands on `<main>`. The gold focus ring is visible everywhere it was tried. |
| `/design` gallery | 3 | 3 | 3 | 2 | 3 | 2.8 | The parts are good. The page has become an append log of "audit additions", with internal notes, empty demo cards and three `h1`s. |
| `/design/templates/list` | 4 | 4 | 4 | 4 | 4 | 4.0 | Close to real list pages. The numeric header baseline is off. |
| `/design/templates/detail` | 4 | 4 | 4 | 4 | 4 | 4.0 | Good record and Needs attention split. |
| `/design/templates/beside` | 4 | 4 | 4 | 4 | 4 | 4.0 | Clear. |
| `/design/templates/dashboard` | 4 | 4 | 4 | 4 | 3 | 3.8 | The queue is "Needs you today" here but "Needs a person today" in Collections, the module it imitates. |
| `/design/templates/flow` | 4 | 4 | 4 | 4 | 4 | 4.0 | Clear step map. |
| `/design/templates/form` | 4 | 4 | 4 | 4 | 4 | 4.0 | Fine. |
| `/design/templates/reading` | 4 | 4 | 4 | 5 | 4 | 4.2 | Fine. |

All templates are drawn without the module menu, so they show more width than any real module page gets (SH-10).

**Portal-wide consistency verdict.** The shared parts are now one system: header, cards, queue rows, badges, KPI cards, tables and dialogs. Every page declares a template (67 of 67 `<Page>` roots carry `template=`). The leftover inconsistency is in **words and placement**, not pixels:

- The same "needs attention" queue has four names.
- The module menus use four different sets of group names.
- The main action sits at the foot of the menu in some modules, at the right of the page head in others, and twice on Payroll.
- The status line at the top of each menu disagrees with its own page and with Home.

None of these modules feels like another product anymore. The disagreement in figures between Home, the menu and the page is the most damaging problem left (SH-01).

## Findings

Ordered Broken, Flaw, Polish, Idea. "Both" means the problem is on main too. "NEW" means #75 introduced it.

### Broken

**SH-01 · Broken · Home vs module pages vs module menus · all widths · all roles · Both**

*What's wrong.* Three places state the same fact, and they contradict each other:

- **Payroll.** Home lists "Pay run Oct 11 – Oct 24 is open, 20 days late" in red. The Payroll overview's title says "Payroll is on track", its lede says "Nothing needs you", and the menu status shows "2 runs open" with the green "clear" dot (captures `rail-3075_payroll`, `a75/home@1440`).
- **Compliance.** The menu says "4 move-outs need action · 4 not in AppWork · 0 not assigned · 0 overdue". The page below it says "6 move-outs need action", and every one of the six rows reads "11 to 30 days overdue". Home says 4.
- **Insurance.** Home and the Active premium card say "5 live policies". The menu status and the Live policies card say "6 live of 8".

Home's KPI also gives "Payroll · next processing: Wed, Oct 28", a date 20 days in the past, with no word that it is late.

*Why it matters.* A person reads the overview, believes it, and payroll stays late. This is a correctness problem in what the shell tells people. CLAUDE.md asks for correctness before speed.

*Fix.*
- Use one source per module for "needs you" counts and late state. The menu status, the page lede and the Home row should all come from the same `lib/home-queue` item.
- A Payroll overview with a late open run must not say "on track". Show the late run first.
- A past "next processing" date reads "Late since Wed, Oct 28" with the `stop` badge.
- Use one meaning of "live" everywhere.

*Effort:* M. *Skills:* CRIT, IMP (critique, clarify), COPY.

**SH-02 · Broken · Toasts on a phone (`.n-toasts`) · 390, 768 · all roles · NEW**

*What's wrong.* The toast close button measures **24×24** at 390. The phone rule in `app/styles/system.css:1477` (`.n-toast button { min-width: var(--touch); min-height: var(--touch) }` inside `@media (max-width:1000px)`) is overridden by an unconditional rule later in the file, at `system.css:1494` (`.n-toast button { … min-width: 24px; min-height: 24px; }`). Both have the same specificity, so the later one wins. DESIGN.md says phone targets are 44px.

*Why it matters.* The system says one thing and ships another. Toasts sit right above the tab bar, so a mistap lands on a tab.

*Fix.* Move the 24px rule above the media query, or into `@media (min-width:1001px)`. Fold the three toast blocks (lines 456, 1475, 1494) back into the TOAST section (see SH-15).

*Effort:* S. *Skills:* A11Y, IMP (audit), PRO.

### Flaw

**SH-03 · Flaw · More sheet, Find anything, every `useDialog` dialog · 390 (also desktop) · all roles · Both**

*What's wrong.* Scroll lock does not work. With the More sheet open at 390, a wheel over the scrim moved the page from scrollY 300 to 700 on #75 (main: to 1630). The cause is in `useDialog` (`components/ui/Drawer.tsx:34`) and FindDialog: both set `document.body.style.overflow = 'hidden'`. But `html` has `overflow-x: clip` (`system.css:19`, also in main's `legacy.css:17`). Because of that, the body's overflow no longer moves up to the viewport, and the viewport keeps scrolling.

*Why it matters.* The page jumps underneath a dialog. On iOS this is the classic "lost my place" bug.

*Fix.* Lock scrolling on `document.documentElement` (`overflow: hidden`), or add a `.n-locked` class on `html` in `system.css` and restore it on close. Keep `overflow-x: clip` on html.

*Effort:* S. *Skills:* A11Y, IMP (audit, adapt), PRO.

**SH-04 · Flaw · Idle warning · all widths · all roles · Both**

*What's wrong.* The `alertdialog` has no focus trap. From "Stay signed in", four Tab presses reached the "Insurance" tab behind the scrim (`ix/admin-3075-1440` log). `IdleGuard.tsx:115-139` renders `n-modal` without `useDialog`, unlike every other dialog now.

*Why it matters.* A keyboard or screen-reader user can wander behind a modal that is about to sign them out. WCAG 2.4.3; modal semantics are broken.

*Fix.* Use `useDialog` with a no-op close, or a trap-only variant, on the idle dialog, and keep its Enter and Escape behaviour.

*Effort:* S. *Skills:* A11Y, PRO.

**SH-05 · Flaw · Account menu (`AccountMenu` in `TopBar.tsx:45-81`) · all widths · all roles · Both**

*What's wrong.* The menu declares `role="menu"` and `role="menuitem"` but has none of the menu behaviour:

- Opening it leaves focus on the avatar.
- ArrowDown does nothing.
- Escape closes it and drops focus to `<body>`, not back to the avatar.

At 390, "My account" and "Administration" are **38px** tall while "Sign out" is 44px: `system.css:597` only raises `.n-menu button`, not links.

*Why it matters.* Screen readers announce a menu that does not behave like one. Two of the three phone targets are under 44px.

*Fix.* Either drop `role=menu` and use a plain disclosure (button plus list of links, focus first item on open), or build on the system `<Menu>` (`components/ui/Menu.tsx`) with arrow keys and focus return. Add `.n-menu a { min-height: var(--touch) }` to the phone block.

*Effort:* S. *Skills:* A11Y, PRO.

**SH-06 · Flaw · Home, every role without edit rights · all widths · viewer · Both**

*What's wrong.* The viewer (view on everything, edit on nothing, checked under RLS) is told "**7 things need you**; 3 are past due". The rows say "Start renewals", "Continue the run" and "Work the list" (`v75/home@1440`). `lib/home-queue.ts` filters by `holds(perms, …)` for view, not for the right to act.

*Why it matters.* It tells people they are accountable for work they cannot do, and the action verbs promise actions that are not there.

*Fix.* For someone who can only view, word the lede as "7 things are open across your modules" and use view verbs ("See the run"). Or hide items that only an editor can act on. Add a `canAct` flag to `QueueItem` and use it in `QueueRow` (`go` label).

*Effort:* M. *Skills:* COPY, CRIT, IMP (clarify).

**SH-07 · Flaw · Phone More sheet on Home and other module-less pages · 390, 768 · all roles · Both**

*What's wrong.*
- On `/home`, tapping **More** opens a sheet titled "More" that lists Insurance's pages ("2 drafts to finish", Overview, Worklist … Lists, "+ New policy") with no "Insurance" heading (`ix/more-home-admin`). Nothing says these are Insurance's pages.
- The sheet's close button is 36×36 (main: 38×38).

*Why it matters.* A person on Home thinks these are general pages. This is a wrong mental model on the most-used phone screen.

*Fix.*
- On Home, account and `/design`, the More sheet should show only Administration and My account.
- Elsewhere, title the sheet with the module name ("Insurance").
- Make `.n-sheet .n-close` 44px.

*Effort:* S. *Skills:* CRIT, IMP (adapt), A11Y.

**SH-08 · Flaw · Module menus and overview pages · all widths · all roles · Both**

*What's wrong.* The same concepts are named differently in each module:

- **The queue:** "Needs you today" (Home, and the dashboard template), "Needs action" (Insurance), "Needs a person today" (Collections), "6 move-outs need action" (Compliance). Payroll has none.
- **The first menu page:** "Overview" (Insurance, Payroll) vs "Today" (Collections, Compliance).
- **The `h1`:** "Insurance overview", "Payroll is on track", "Collections today", "Compliance today".
- **Menu group names:** "Monitor / Portfolio", "Run / Reference / Setup / Admin", "Work / Reference / Setup", "Track / Reference / Setup".
- **The side column heading:** "Key figures", "Open cases", none, "Open runs".
- **The row link:** "Open →" in Compliance vs "Open the case →" in Collections.

*Why it matters.* Each module reads as its own dialect. DESIGN.md's term table (around line 412) exists for exactly this.

*Fix.*
- Pick one: the queue is always "Needs you today"; the first page is always "Today", titled "<Module> today".
- Use three standard group names (Work, Records, Setup).
- Head the side column "This month" or "Key figures" everywhere.
- Add these to the DESIGN.md terms table.

*Effort:* M. *Skills:* COPY, CRIT, IMP (distill), PRO.

**SH-09 · Flaw · Page actions across modules · desktop · admin and editor · Both (Payroll's duplicate is NEW)**

*What's wrong.* Where the page's main action lives depends on the module:

- At the foot of the menu: "+ New policy", "+ Add a tenant", "Open the run". Compliance has none.
- At the right of the page head: Payroll's "Pay runs", which also repeats the menu link; Compliance's "Refresh now".
- On Payroll, "Open the run" appears twice on one screen (card button and menu foot). #75 adds an "Open runs" card that is a third way into the runs.

DESIGN.md contradicts itself: line 431 says the page's one primary action goes at the right of PageHead; line 379 says the module's most-used action goes at the foot of the menu. The menu-foot action is styled as a plain outline button pinned to the bottom of the window (`n-side-action`), far from the work, and uses a typed "+" rather than an icon.

*Why it matters.* There is no single place to look for "what can I do here", and duplicate controls add noise.

*Fix.*
- Settle the rule in DESIGN.md: page action in `PageHead actions`; the menu foot only for a module-wide create.
- Remove Payroll's PageHead "Pay runs" and its duplicate "Open the run".
- Use `<Icon name="plus">` instead of "+" text.

*Effort:* M. *Skills:* CRIT, IMP (distill, layout), FD.

**SH-10 · Flaw · `/design/templates/*` · all widths · admin · NEW**

*What's wrong.* The template examples render with no module menu. `Shell.tsx` treats `path.startsWith('/design/')` as "home", which hides the rail. So every template is shown about 250px wider than any real module page. At 1440 the real main column is about 1140px; the template's is 1376px. DESIGN.md says the templates exist "so it can be looked at, and checked … at every width".

*Why it matters.* The reference renders hide exactly the squeeze that real pages suffer, so a layout that "passes" in the gallery can fail in a module.

*Fix.* Render each template inside a sample menu (a `RailPanel` with invented pages). Or add `?rail=1` to show both frames side by side.

*Effort:* M. *Skills:* IMP (layout, adapt), CRIT.

**SH-11 · Flaw · `/design` · all widths · admin · NEW**

*What's wrong.*
- The gallery renders **three `h1`s** ("Design system", "Sign in", "November pay run"). Main had one.
- axe reports `landmark-unique` ×3 (duplicate "Breadcrumb" navs) and `landmark-complementary-is-top-level` ×2 (`aside` inside the demos) at 1440.
- The bottom third reads as an append log rather than a system:
  - Section names like "(added by Payroll)", "(added by Administration)", "Payroll audit additions", "Chips (added by the Collections audit)". Main had 3 such "added by" titles; #75 has 6 plus "Payroll audit additions" (`DesignGallery.tsx:333-550`).
  - Empty demo cards ("How long they stayed", "Month by month"; "The list: rows that open the record beside it.").
  - A stray "HFH-CV26-6040026-S [32] days after issue".
  - A sparkline wedged inside the "What we are buying" bar-list card.
  - Class names in the body copy (`.n-beside.strip`, `.n-fit`).

*Why it matters.* The gallery is the system's front door. It currently reads as unfinished and fails its own heading rules.

*Fix.*
- Demote demo page titles to `h2`, or render frames in an `<iframe>` or with `aria-hidden` headings.
- Give demo navs unique labels.
- Regroup the additions under the existing sections (Queue, Record, Fields, Charts) and delete process notes.
- Give every demo real content or remove it.

*Effort:* M. *Skills:* IMP (critique, distill), A11Y, FD.

**SH-12 · Flaw · `app/styles/system.css` organisation · n/a · n/a · NEW**

*What's wrong.* `system.css` now ends in five per-section "AUDIT ADDITIONS" appendices (lines 1445–1600+) that override base rules defined earlier. Toast rules live in three places (456, 1475, 1494), and the shell section has its own phone tap-target block (1470–1484) apart from the base phone block (595–597). SH-02 is a direct result.

*Why it matters.* With one design system, an override far from its base rule is how regressions creep in, and DESIGN.md can no longer point to "the TOAST section".

*Fix.* Fold each appendix back into its component section, and keep one `@media (max-width:1000px)` touch block.

*Effort:* M. *Skills:* IMP (audit), PRO.

**SH-13 · Flaw · Toasts · all widths · all roles · Both**

*What's wrong.* Toasts close themselves after 3.5s (done) or 7s (failure) with no pause on hover or focus (`Toast.tsx:23`). Failures go through the same `role="status"` polite region as successes, with a hidden "Error:" prefix. A 7-second failure such as "That did not save: the date is before the policy starts." can be gone before it is read.

*Why it matters.* WCAG 2.2.1 (timing adjustable). The message that matters most is the one most likely to be missed.

*Fix.*
- Keep failures until dismissed, or pause the timer on hover or focus.
- Announce failures through a separate `role="alert"` region.

*Effort:* S. *Skills:* A11Y, COPY, PRO.

**SH-14 · Flaw · Breadcrumbs (`.n-crumbs`) and gallery links on a phone · 390 · all roles · Both**

*What's wrong.* The crumb links measure 34×21 ("Home", "Design system") on every template and detail page. The gallery's "Open full-size" links are 328×21. The phone touch block (`system.css:1470-1484`) covers buttons, pills and tabs, but not crumbs or text links.

*Why it matters.* Crumbs are the way back on every detail page on a phone.

*Fix.* Add `.n-crumbs a { display:inline-flex; min-height: var(--touch); align-items:center }` to the phone block, and the same for `.n-link` card links.

*Effort:* S. *Skills:* A11Y, IMP (adapt).

**SH-15 · Flaw · No `app/global-error.tsx` · n/a · all roles · Both**

*What's wrong.* `app/error.tsx` covers pages. If the root layout throws (the session or permissions read in `app/layout.tsx`), Next shows its default, unbranded error page.

*Why it matters.* The one failure that hits everyone at once gets the least designed screen.

*Fix.* Add `global-error.tsx` with the signed-out frame (`.n-standalone-*`), the same copy as `error.tsx`, and "Try again".

*Effort:* S. *Skills:* IMP (harden), COPY.

**SH-16 · Flaw · Reviewer landing when the review list cannot be read · all widths · reviewer · Both (judged as an error state; the cause is the missing service key)**

*What's wrong.* `/home` → `/review` → `elsewhere()` (`lib/access-server.ts:49-51`) silently redirects to `/account`. The reviewer sees "My account" with a header that has only the logo and avatar, no message, and no way to the reviews (`r75/home@1440`). The page's own "Reviews cannot be opened on this server" alert (`app/review/page.tsx:17-23`) is good, but it is only reached when the admin client is missing, not when the access check fails.

*Why it matters.* The reviewer has exactly one job, and this state hides that the job is unavailable.

*Fix.* When `reviewAccess` fails, render the same `Alert` on `/review` ("We couldn't open your reviews. Ask whoever looks after the portal.") instead of redirecting.

*Effort:* S. *Skills:* COPY, CRIT.

### Polish

**SH-17 · Polish · `/home` layout · 768, 1920 to 3440 · all roles · NEW**

*What's wrong.*
- At 1920, the module cards sit two across and stretch to uneven heights.
- At 3440 (frame 2560), three across leaves Compliance as an orphan under Insurance, with a large empty band beside it.
- At 768, the "November so far" figures go three plus one, leaving Compliance alone in its row.
- Each module card repeats a count badge ("2") that the row marks already show.
- Because rows are grouped by module, the most urgent item (Payroll, 20 days late) sits below Insurance's not-late renewal. Main's single list had the same order.

*Why it matters.* On wide screens, Home's focal point is spread across a grid.

*Fix.*
- Order module cards by their most urgent item.
- Use `n-wide-cols` with `grid-auto-flow: dense`, or cap it at two across.
- Use two-up KPIs at 768.
- Drop the card count `Count`.

*Effort:* S. *Skills:* IMP (layout), FD, PRO.

**SH-18 · Polish · Headline money figures (`.n-kpi-value`) · all widths · all roles · Both**

*What's wrong.* In IBM Plex Mono at `--fig-lg`, "$37,800" renders as "$37 , 800": the monospaced comma takes a full cell. The same happens in Collections' "$12,950" and the gallery's "$876,395". Next to "Wed, Oct 28" (sans) in the same column, the figures look mismatched.

*Fix.* Add `letter-spacing: -0.03em` on `.n-kpi-value`, or `font-feature-settings` for a proportional comma. Keep mono for column figures, where alignment matters.

*Effort:* S. *Skills:* FD, IMP (polish).

**SH-19 · Polish · 404 (`app/not-found.tsx`) · all widths · all roles · NEW layout, Both copy**

*What's wrong.*
- The page says it three times: "This page isn't here" / "The address may be from an old link…" / "Nothing at this address".
- It says "Use Find anything at the top", but on a phone Find is an unlabelled magnifier.
- #75 narrowed the card to the reading measure. At 1440 and up, a 500px card floats on the left with nothing beside it (`a75/no_such_page@1440` vs `a00`).
- There is no "Go back".

*Fix.*
- One heading and one sentence.
- Actions: "Go to Home" (primary), "Go back", and a button that opens Find directly.
- No card. Keep the reading template.

*Effort:* S. *Skills:* COPY, IMP (distill).

**SH-20 · Polish · Error boundary (`app/error.tsx`) · n/a · all roles · Both (the digest wording is better in #75)**

*What's wrong.* The headings stack the same way: "This page didn't load", then "Try again in a moment". It also asserts "Nothing was changed", which a render-error boundary cannot know.

*Fix.* "This page didn't load. Try again; if it keeps happening, send this reference…", without the claim.

*Effort:* S. *Skills:* COPY.

**SH-21 · Polish · Find anything · all widths · admin, editor, viewer · Both**

*What's wrong.*
- **Empty result.** "Nothing you can open matches 'zzqxv'." sits only in the footer, next to the "↑ ↓ move ↵ open" keys, which do nothing in this state. There is no suggestion of what to try.
- **People.** Results show only an email, and Enter goes to `/users/permissions?p=…`. Nothing says it opens Permissions.
- **Tenants.** "Test Tenant" returns only "NTQ and legal cases", while the placeholder promises "tenant, unit".
- **Speed.** Record results took 7–16s in this environment with only "Searching…". This may be the test setup's latency, so I'm not calling it a bug, but there is no partial state either.

*Fix.*
- Show an empty state in the list ("No match. Try a policy number, a tenant's last name, or a page.") and hide the keys hint when there are no hits.
- Add the destination as the sub-line ("Permissions · review-editor@…").
- Change the placeholder to what is really searched.

*Effort:* S. *Skills:* COPY, IMP (clarify), PRO.

**SH-22 · Polish · Table header (`.n-sort`, `th.num`) · desktop · all roles · Both**

*What's wrong.* Right-aligned numeric headers sit about 4px higher than left-aligned ones ("Days open" and "Owed" vs "Tenant", "Property"), visible in the gallery, list and dashboard templates. The sort glyph is 10px at 35% opacity and sits before the label. That makes it a faint speck.

*Fix.* Use `align-items: baseline` on `.n-sort` with the same line-height in both directions. Give the glyph 12px at 50% opacity.

*Effort:* S. *Skills:* IMP (polish), FD.

**SH-23 · Polish · `.n-choice` radio cards · all widths · editor, admin · Both**

*What's wrong.* The radio touches its label ("◉Pro rata") and sits above the text baseline. `.n-choice input { margin: 0 var(--space-3) 0 0 }` has no effect because the input sits inside a column flex.

*Fix.* Wrap the input and title in a row (`display:flex; gap: var(--space-3); align-items:center`).

*Effort:* S. *Skills:* IMP (polish).

**SH-24 · Polish · Gallery copy and controls · desktop · admin · NEW**

*What's wrong.*
- The short-question example "Leave this run open?" offers "Keep working" / "Leave it open". Both read as keeping the run open, so it is a weak model for every confirmation built from it.
- The jump links at the top use `n-pill`, the filter control, so they look like filters.
- Rail dates use "11/8–11/21", while everything else says "Nov 8 – Nov 21".

*Fix.*
- Use a clear pair, for example "Stop here for now?" with "Keep working" / "Stop for now".
- Give the in-page nav its own quiet link row (`.n-toc`).
- Use the same date format everywhere (`format.ts`).

*Effort:* S. *Skills:* COPY, FD.

### Idea

**SH-25 · Idea · Home · all widths · all roles**

Add a "Past due first" sort as the default and let the module grouping be the secondary view. Keep the person's choice with the existing `useSticky`. Ramp and Linear inboxes lead with urgency, not with the org chart. *Effort:* M. *Skills:* CRIT, PRO.

**SH-26 · Idea · Find anything · all widths · all roles**

Show recently opened records and the current module's pages before anything is typed. That turns the empty box into a launcher. Allow a scope prefix ("p:" policies, "t:" tenants). *Effort:* M. *Skills:* PRO, FD.

**SH-27 · Idea · Module menu status · desktop · all roles**

Make the status line one shared component that always links to the module's queue, always uses Home's count, and uses the `stop` dot when anything is late. This fixes SH-01 for good. *Effort:* M. *Skills:* IMP (distill).

### Improvements in #75 worth keeping (not findings)

- **Phone tap targets.** At 390, Find and the avatar went from 40×38 and 36×38 to 44×44, and Home's pills and queue links now meet 44px (main: 38px and 21px).
- **More sheet focus trap.** Tab now stays inside the sheet (main: it escaped).
- **Home structure.** The "Needs you today" title now sits above its filter pills, and the queue has a proper `section` and `h2`.
- **Reviewer frame.** It now gets the skip link and a focusable `<main>`.
- **Idle warning.** Now built from system parts (`n-modal center`, `Icon`).
- **Find anything.** Now portalled to `body`, so it is never trapped under the sticky header.

## Part 2: flows

Clicks are counted from Home, at 1440 unless stated.

1. **Home → Insurance's most common job (start due renewals).** 1 click: "Start renewals →" on the Insurance card. Through the tabs: Insurance (1) → Renewals in the menu (2). *Friction:* Home says "1 renewal … within 40 days" while the Insurance overview says "2 renewals due in the next 60 days" (two windows for the same thing).
2. **Home → Payroll (continue the late run).** 1 click: "Continue the run →" on the red row. Through the tabs: Payroll (1). The overview then features the *newer* Nov 8 run and says "on track". The late Oct run is only reachable through the new "Open runs" card (2) or Pay runs (2–3). *Friction:* high (SH-01).
3. **Home → Collections (work today's late cases).** 1 click: "Work the list →". Through the tabs: Collections (1); the queue is the first card. *Friction:* low. The menu status dot is green while 3 cases are overdue.
4. **Home → Compliance (chase move-outs).** 1 click: "See move-outs →". Through the tabs: Compliance (1). *Friction:* the menu says "0 overdue", and the page lists 6 overdue.
5. **Find a policy.** Ctrl K, type "TEST-PROP-004", Enter → `/policies/<id>`. That is 1 shortcut, typing and 1 key, or 3 actions by mouse (Find, type, click). Works. The arrow keys move the highlight, and `aria-activedescendant` follows.
6. **Find a tenant.** Ctrl K, "Test Tenant Two", Enter → `/collections/cases/<id>`. Works, but only for tenants with a case (SH-21).
7. **Find a person (admin).** Ctrl K, "Review Editor", Enter → `/users/permissions?p=<id>`. Works. Nothing says it opens Permissions.
8. **Find with no result.** "zzqxv" → "Nothing you can open matches 'zzqxv'." in the footer. Escape closes and focus goes back to where it was.
9. **Sign out.** Avatar (1) → Sign out (2). On a phone it is the same 2 taps. On a keyboard: Tab to the avatar, Enter, Tab three times, Enter (the arrow keys do nothing; SH-05). Not completed, so as not to sign out the review session mid-run; the code path is `supabaseBrowser().auth.signOut()` then `/login`.
10. **Phone: Home → a module page.** Tab bar "Insurance" (1) → More (2) → "Policies" (3). On Home, More shows Insurance's pages unlabelled (SH-07). Escape and the close button both work, and focus returns to More.
11. **Idle warning.** It appeared with focus on "Stay signed in" and a live countdown; one click dismissed it. Tab escaped the dialog (SH-04).

## Blocked: needs service key

- **`/review` and `/review/[id]` (the reviewer's landing).** Here it silently redirects to `/account`. The error state is judged in SH-16. The page itself was reviewed from code only; its "Reviews cannot be opened on this server" alert is well worded.
- **`/payroll/runs/[id]/as-reviewer`.** Not opened. It reads with the admin client.
- **Home for the reviewer**, so whether her day is clear on her first screen. Blocked by the above.

## Not covered and why

- **Signing out end to end.** Stopped before it, to keep the shared review sessions alive. The flow was counted and the code traced instead.
- **The error boundary live.** There is no safe way to make a page throw without editing code. Reviewed from code only.
- **Idle sign-out at zero.** Stopped at the warning, so as not to end the session.
- **Dark mode, print and 200% zoom.** No dark theme exists. Print rules were read in code (`system.css:725-731`) but not rendered. Zoom was not tested for lack of time.
- **Screen-reader speech.** Checked through roles, labels and live regions in the DOM, not with VoiceOver or NVDA.
- **Each module's own pages beyond their overview.** Owned by the module reviewers; looked at only for consistency.
