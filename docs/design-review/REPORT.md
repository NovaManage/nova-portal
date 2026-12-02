# Independent design review of the redesign (#67 to #75)

**Reviewed commit:** `f6db77468ec4b7214f54a937494dc39bb3691773` (head of #75)
**Compared with:** `main` at `28b6f70e3780ca67b524fa9468aef823987a33a7`
**Date:** 2026-11-17 · **Data:** Supabase TEST project only (fake data) · **Writes:** none to Rent Manager, Fingercheck, AppWork or email

This report merges eight working files in this folder. Each finding there has the evidence: route, width, role, file:line, the measurement or capture, and the skills used.

| File | Section | Pages scored | Findings |
|---|---|---|---|
| [signed-out.md](signed-out.md) | Sign in, reset, join, welcome, auth frame | 11 | 22 |
| [home-and-shell.md](home-and-shell.md) | Home, rail, top bar, Find anything, menus, idle, 404, `/design` | 22 | 27 |
| [insurance.md](insurance.md) | Insurance | 15 | 36 |
| [payroll.md](payroll.md) | Payroll, reviewer pages, approval link | 19 | 25 |
| [collections.md](collections.md) | Collections, shared performance page | 13 | 29 |
| [compliance.md](compliance.md) | Compliance | 7 | 30 |
| [administration-and-account.md](administration-and-account.md) | People, Permissions, Properties, My account | 9 | 26 |
| [verification.md](verification.md) | Part 3: the redesign's own claims | 3 | 15 |

---

## 1. Verdict: **Yes, after these fixes**

The redesign is a real step up, and it changed no logic. That leaves it mergeable, but not as it stands.

**What it got right:**
- `legacy.css` is gone.
- Raw buttons went from 394 to 18.
- Every page is on a template.
- Hard-coded CSS colours and px font sizes are gone.
- Signed-out pages now have their own titles and 44px targets.
- Fewer small tap targets on phones in every module.
- A skip link.
- The claim badge bug is fixed.
- `lib/`, `app/api/`, `middleware.ts` and `scripts/sql/` are untouched.
- The reviewer's pages still receive only `reviewerView()` output.
- All 26 test suites, the type check and the build give the same result on both trees.

**Why not merge it as it stands:**
1. **It brings new layout regressions at the widths the office works at.**
   - At 1280 to 1599px the register beside a record folds into a rotated bar. Moving to the next record takes an extra click, and the freed width goes unused (INS-04, COL-10, ADM-02).
   - A renewal's "Add the current broker" falls below the fold (INS-07).
   - The case page gets an empty block and a jumping focus order (COL-11, COL-12).
   - From 1920 up, lists and tables stretch to 2,200px (INS-12, ADM-03, CMP-05).
   - Other grids break or leave holes (CMP-04, PAY-14, SO-02).
2. **It breaks one rule it says it fixed, and only half-fixes another.**
   - The phone toast's close button is 24px, because a later rule overrides the 44px one (SH-02).
   - Sign-in fields are still 15px on phones, so iOS zooms in on load (SO-01).
3. **Its own record and guard rails are not yet trustworthy.**
   - The report overstates what was done (VER-08, VER-09).
   - The `check:design` / `check:layout` holes can be demonstrated (VER-01 to VER-07).
   - CI will sign a real account in to the **live** portal once the test secrets are added (VER-12).

Every one of these is a small or medium design-only fix. A fix PR on top of #75 (the prompt is in section 7) clears them in a day or two.

**Fix next, but don't hold the merge.** These are equally serious but are **also on main**, so merging #75 does not make them worse:
- **COL-01:** one click on the gold "NTQ" issues a Notice to Quit in Rent Manager, with no confirmation.
- **SH-01, PAY-06, CMP-02:** Home, the module menus and the pages give different counts. Payroll says "on track" while a run is three weeks late. This needs a small logic PR.
- **COL-05, CMP-01:** no table row can be opened from the keyboard.
- **INS-01:** the New policy drawer is right-aligned.

**Limit:** this session never had a service-role key. These were reviewed from code only and are marked "Blocked" in each file:
- the reviewer's filled-in `/review` pages and as-reviewer;
- The approver's approval link with a real token;
- the signed-in shared performance page;
- accepting an invitation, the reset-email hand-off and the last step of a password change.

Everything else was opened in a browser.

---

## 2. Part 3: the redesign's claims, item by item

Full evidence, commands and plant tables are in [verification.md](verification.md).

| # | Claim | Result | Evidence |
|---|---|---|---|
| 1 | **No logic changed** | **True for logic; "presentation only" is not literally true** | `git diff 28b6f70 f6db774 -- lib app/api middleware.ts scripts/sql` is **0 lines**. No changed file has `"use server"`; no query, filter, `redirect`, `revalidate` or `dynamic` value changed across the 8,947-line UI diff. About a dozen non-visual edits live in UI files, all safe and listed in VER-11. One is a real bug fix the report doesn't mention: the claim status badge. `code-review` (high) ran but returned an empty result, so the code findings come from a manual trace. `securitymaxxing:diff`: **safe to merge with follow-ups** (VER-12). |
| 2 | **The reviewer sees no money** | **True in code; not checked in a browser** | `ReviewerScreen`, `ReviewList`, `PortfolioReference`, `reviewerView`, `redact.ts` are byte-identical to main. `ReviewerDaily` and `ConfirmRows` only swap a raw button for `TextButton`. `/review/[id]/page.tsx:55` and `as-reviewer/page.tsx:49` still pass only `reviewerViewFor(reviewerView(…))`. `test:redact` passes 91 checks on both trees. The page the browser receives could not be inspected without the service key. |
| 3 | **Tests, type check, build pass on both** | **True, but weak evidence** | All 26 suites exit 0 with identical last lines on both trees; `tsc --noEmit` clean on both; both builds compiled. The suites only test `lib/`, which #75 doesn't touch, so they prove nothing about the UI. |
| 4 | **The numbers in the redesign's REPORT** | **Mostly true; five are off** | Confirmed: legacy.css 1,149→0; legacy classes 65→0; inline styles 42→22 (custom properties only); px fonts 128→0; files without `components/ui` 34→22; raw buttons 394→18; pages without template 52→0; `check:design` 45 now. Off: colours are **1** not 0 (`layout.tsx:30` `themeColor`); raw tables **14** not 13 (one hidden by VER-01); pending ledger rows **36** not 38; the "996 before" can't be reproduced (936 with today's script); the committed `metrics-after.json` is stale and contradicts the report (VER-08). Signed-in layout "0 of 60 failing" could not be re-run (VER-05). |
| 5 | **Enforcement works** (check:design and check:layout fail on violations, CI runs them, Stop hook runs, allowlist only shrinks) | **Partly** | Plants that **fail as they should**: raw `<button>`, `style={{fontSize:13}}`, `style={{color:"var(--…)"}}`, a new `.css` under `app/`, a 13th fixed width, a page without `template`. Plants that **pass but should fail**: `fill="#ff0000"` (any quoted hex starting a–f), `style={sx}`, an inline `<style>` block, a stylesheet outside `app/`/`components/`, a `rem` font size, everything after `accept="image/*"` in a file (VER-01, VER-02). `check:layout` passes a page that throws and a 404 (VER-06), never flags over-stretched pages (VER-07). **CI**: runs on every PR (check run on #75 green), but checks 7 signed-out pages only; its "/design" check measures `/login` (VER-05); uploads **no** screenshots, `.layout-shots/` is hidden (VER-04). **Stop hook**: exits 2 on a planted violation; exits 0 **silently** when `node_modules` is missing (VER-13). **Allowlist only shrinks**: true in CI once main has the file; locally, or with a missing/wrong base ref, it compares against `HEAD` and a grown allowlist passes (VER-03). |
| 6 | **The stated gaps** (38 pending rows, 45 findings, 18 raw buttons, 13 raw tables, 22 inline styles) | **Mostly true** | 36 pending (not 38); 45 findings and 22 inline styles as stated; 14 raw tables (not 13). Of the leftovers, `RunGuide` Yes/No (should be `Seg`), `ReviewerDaily` chip (should be `Chip`) and the gallery's hand-made links are not justified (VER-14). The unchecked screens were opened where possible: Add a tenant and the letter preview (collections.md), `/approve` with a bad link (VER-15). The reviewer's filled-in page and a real approval link need the key. |
| 7 | **Claimed done but not** | **Several claims refuted** | These are contradicted by code and captures (VER-09): "money with cents and brackets" (PAY-01: legacy `money` still prints `-$54.00` on four payroll screens; INS-02 whole dollars); "New York dates" (COL-02, PAY-05: `11/18/26`); "no gendered wording" (PAY-03, CMP-03); "everything pressed is 44px on phones" (SH-02, COL-22); "no capability removed, same clicks or fewer" (INS-04, INS-07, COL-10, ADM-02); "one Chip" (`ReviewerDaily.tsx:160`); "CI uploads screenshots" (VER-04); "0 axe violations" (true for WCAG A/AA tags only; nested `<main>` on every signed-out page, VER-10). |

---

## 3. Findings

There are 210 findings across the eight files. A few were merged under one rule where several modules hit the same thing; the original IDs are kept. **Broken** means it doesn't work, or it breaks a CLAUDE.md / DESIGN.md rule. **Flaw** means clearly wrong or poor. **Polish** means it works but falls short of top quality. **Idea** goes beyond fixing.

**Totals:** 21 Broken, 100 Flaw, 71 Polish, 18 Idea. Of these, 46 are new in #75, fully or partly. The rest are also on main: #75 restyled those pages but didn't fix them.

The full index of all 210 is in section 8. Each ID links to its file, which has the evidence and the skills used.

### 3.1 Broken, ranked by harm

| Rank | IDs | Where · width · role | What's wrong | Why it matters | Fix (system part / token) | Effort | New? |
|---|---|---|---|---|---|---|---|
| 1 | **COL-01** | `/collections/review` record panel and drawer; Add a tenant last step · all widths · admin, editor | The gold "NTQ" (and "Attorney intake", "Add and issue the NTQ") writes to Rent Manager at once when it matches the suggestion: `ReviewTable.tsx:62` calls `decide()` → `issueCase`, which starts the eviction and posts the fee. | A slipped click issues a legal notice. DESIGN.md: `Confirm` is for anything that writes to Rent Manager; PRODUCT.md "writes are deliberate". | Route through `<Confirm>`: "Issue the NTQ for {name}, {owed}" with "Starts the eviction in Rent Manager and makes the letter." | S | main |
| 2 | **SH-01, PAY-06, CMP-02** (+COL-16, INS-15) | Home, module menus, module overviews · all widths · all roles | Same fact, three values. Payroll overview "on track / Nothing needs you" with a green dot while Home shows a run 20 days late. Compliance menu "4 need action, 0 overdue" over a page listing 6, all overdue (`lib/module-status.ts:98` ignores hand-linked inspections). Insurance 5 vs 6 live policies. | "Every number ties out" (PRODUCT.md 1). A person believes the overview and payroll stays late. | One source per module for "needs you" and late state, shared by menu status, page lede and Home row. Late run: `Badge tone="stop"` "Late since Oct 28". **Needs a logic PR** (counts) plus a design PR (wording). | M | Payroll contradiction NEW; rest main |
| 3 | **COL-05, CMP-01** | Every `DataTable` with `onRowClick` (Collections review, Payments, Letters, Move-outs, Technicians) · all widths · all roles | Rows are `<tr onClick>` with no tab stop or key handler (`DataTable.tsx:133-141`). Keyboard users can't open a tenant, move-out or technician; Escape sends focus to `<main>`. | WCAG 2.1.1. The monthly review is the module's main job. | In `DataTable`: render the key cell as `TextButton`/`Link` when `onRowClick` is set; return focus to it from `Drawer`. | M | main |
| 4 | **INS-01** | New policy drawer (`/policies`, `?new=1`) · 1280–3440 · admin, editor | Every label, the title and the property list are right-aligned. Mounted inside `.n-head-aside`, which sets `text-align: right` (`system.css:513`). | The first form a new user meets looks broken. | `.n-drawer { text-align: start }` in system.css, or portal `Drawer` to `document.body`. | S | main |
| 5 | **PAY-01, INS-02** | Run "every figure", Working, Rent Manager, Insights; `/claims` rail, renewal quote tiles, Analytics · all widths | Legacy `lib/format money` prints `-$54.00` and "—". `whole` rounds "Reserved $1,235" above a "$1,234.50" total, and a $7,450.25 quote to "$7,450". | Money is cents; negatives are bracketed; splits tie to the penny. | `fmtMoney` from `components/ui/format.ts` everywhere; `whole` only on page-head figures. | S | main (#75 left it unfinished) |
| 6 | **INS-03, COL-03, CMP-16** | Claims Paid, policy History, NoteOverview, finance fees, Collections "read —", Letters "Made —", Compliance figures | A dash where the value is $0.00, a percentage or "not read yet". | "Zero is a value"; "Reports show the number, never N/A". | `fmtMoney(0)`; a `missing:` option on `fmtDate` like `fmtMoney`; caveats in `Footnote`; "Not recorded" in `.n-muted`. | S–M | main |
| 7 | **COL-02, PAY-05** (+PAY-19, SH-24) | Collections cases, review, toasts; Payroll menu status, exception details, MyCTSavings | `11/18/26` and `10/26`. One NTQ screen shows the same date three ways. | One date format via `fmtDate`. | `fmtDay` → `fmtDate(d, {year:false})`; add a `check:design` rule for `\d+/\d+/\d{2}` templates. | S | main; mixed formats on one card NEW |
| 8 | **SO-01** | `/login`, `/reset`, `/join` · 390–900 · signed out | Fields compute to 15px: `.n-auth-card .n-input` (0,2,0) beats #75's phone rule (0,1,0). iOS zooms on the autofocused field. | DESIGN.md:175. The first screen everyone sees on a phone. | Add `.n-auth-card .n-input { font-size: var(--text-field-touch) }` in the `max-width:900px` block. | S | main (#75's fix doesn't reach it) |
| 9 | **SH-02** | Toasts · 390, 768 · all roles | Close button is 24×24: `system.css:1494` overrides the 44px rule at `:1477`. | DESIGN.md 44px on phones. The toast sits over the tab bar, so a mis-tap changes module. | Move the 24px rule into `@media (min-width:1001px)`; fold the three toast blocks into one. | S | **NEW** |
| 10 | **ADM-01, INS-10** | Invite drawer, `/account` password card, Record a claim · all widths | Errors arrive as toasts over the drawer's buttons, or as browser bubbles; the field gets no `aria-invalid`. Deductible "abc" saves as nothing. | DESIGN.md Field: the error replaces the hint, on the control. | Return `{field, error}` and render through `Field error`; validate money as money; raise toasts above drawer footers. | S–M | main |
| 11 | **PAY-04, COL-17** | Pay runs status; review suggestion badges | "Open" runs shown green, even 3 weeks late; the normal NTQ suggestion shown red. | State colours mean state, never category. Green only for done. | `Badge tone="neutral"` for Open, `stop` when overdue; neutral for a suggestion. | S | main |
| 12 | **PAY-02** | `/payroll/setup/codes` Properties · all widths · admin | The page's one gold button, "+ Add a property", creates a top-level property from free text. | CLAUDE.md: properties come from Rent Manager; no hand-made top-level property. | Remove, or limit to a part under a picked Rent Manager property; make the listing-file update the page action. **Ask the owner first.** | M | main, made more prominent in #75 |
| 13 | **PAY-03, CMP-03** | Tubs, Employees setup, Technicians, Compliance setup | "He is paid", "his completed tasks", "the moment he presses Complete". | DESIGN.md Words: name by job, never a gendered pronoun. | "The technician is paid", "the technician's", "they press". | S | main, partly fixed in #75 |
| 14 | **COL-04** | Collections Today, legal register | "Judgement" | DESIGN.md Words: "Judgment". | Rename labels; keep stored keys. | S | main |

### 3.2 New in #75: fix before merge

These are Flaws #75 introduced, so merging makes them worse than main. All are design-only.

| IDs | Where · width | What | Fix | Effort |
|---|---|---|---|---|
| **INS-04, COL-10, ADM-02** | Every `RegList` record (`/policies/[id]`, `/collections/cases/[id]`, `/users/permissions`) · 1101–1599 | The register folds to a 44px rotated "Policies · 8" bar; next record now takes open, scan, click. The side column still stacks above the tabs (`system.css:1163-1169`), so the record starts below the fold. | Keep the register open from 1280. Or, when folded, give `.n-detail` its two columns back so the side column sits beside the record, and use a horizontal `Button size="sm"` "Policies · 8" in the breadcrumb row. **Mockup 1.** | M |
| **INS-07** | `/renewals/[id]` · 1280, 1440 | Brokers ("Add the current broker") and Actions moved under History, below the fold; a 570px empty column under the step map. | Put Brokers and Actions in the left column under the step map, or keep main's right column with a horizontal `StepList`. | M |
| **INS-12, ADM-03, CMP-05, CMP-14, SO-02, SO-18** | List and dashboard pages, signed-out door · 1920–3440 | The frame now grows to 2,560px. Rows stretch to 2,200px; the link sits 1,300px from its title; thin tables float; the auth pitch has three left edges. | Add a `--table-max` reading width for list cards, and `QueueRow`-style links beside titles. Use the `--col-dash` template (figures beside a capped queue) for overviews. Give the auth pitch one left edge. **Mockup 2.** | M |
| **COL-11, COL-12** | `/collections/cases/[id]` · 1440 | Activity sits beside a long journey and leaves an empty block; Tab jumps from the breadcrumb to the bottom and back. | Activity full width under the journey; source order matches visual order. | S |
| **CMP-04, PAY-14, CMP-20** | Why they left; Employees settings; Compliance setup · desk widths | New auto grids break into holes. | Fixed 2-up `.n-grid` with spans, or stack. | S |
| **SH-09** (Payroll duplicate) | Payroll pages | The page's main action appears in both the menu foot and the page head. | One main action per page, in the page head. | S |
| **SH-10, SH-11, SH-12** | `/design`, `/design/templates/*`, `system.css` | Templates drawn without the module menu (wider than any real page); the gallery has 3 `h1`s, internal "added by" notes and empty demo cards; `system.css` ends in appended "AUDIT ADDITIONS" blocks, which caused SH-02. | Draw templates inside the real shell; tidy the gallery; fold the appended blocks into their sections. | M |
| **VER-01 to VER-07, VER-12, VER-08, VER-09** | Tooling and the redesign's own report | See section 2. VER-12 is the important one: committed `next.config.js:21` points at the live project, so CI with the test secrets set would sign in to production. | Make `next.config.js` read `process.env` first and set CI to the test project; fix the checks; correct the report. | S–M |

### 3.3 Other Flaws, Polish and Ideas

Section 8 lists them all. The themes that recur across modules:
- **The words don't fit the role reading them.**
  - View-only users are told "7 things need you" and shown "Continue the run" (SH-06, PAY-08).
  - The reviewer is silently sent to My account (SH-16, PAY-10, ADM-14).
  - A signed-out owner on a bad approval link is told to "Use Find anything" (VER-15, PAY-24).
- **Each module names the same things differently,** and puts its main action in a different place (SH-08, SH-09, ADM-07, COL-23, CMP-11, INS-25).
- **Facts are repeated** two to five times on one screen (COL-09, PAY-07, INS-19/20).
- **Overlays don't trap or return focus** (SH-03, SH-04, SH-05, INS-11, SO-09).
- **Some phone targets are still small** (CMP-10, SH-14, COL-22, INS-33, PAY-22).
- **Empty states and error frames differ page to page** (PAY-15, SO-06, SO-08).

---

## 4. Part 2: flows and click counts

| Flow | Role | Clicks (#75) | vs main | Main friction |
|---|---|---|---|---|
| Sign in | any | 0–1 (Enter) | same | iOS zoom (SO-01); focus lost after a failed sign-in (SO-09); doesn't say why you were sent to sign in |
| Reset a password | any | 5 | same | Reset email lost between pages (SO-21); after "Send" the form stays live and never says "check your email" (SO-05); four layouts for bad links (SO-06/08) |
| Accept an invitation | invitee | 1 | same | Mismatch nags from the first key (SO-04); final step blocked here (key) |
| Run payroll, overview → approval request | admin | ~8 | same | Step 1 names its one task three times (PAY-07); lock reasons disagree (PAY-09); a sent link still reads "Not started" |
| Review time cards | reviewer | 1 per payroll + 1–2 per exception (from code) | same | Lands on My account, no word why (PAY-10, SH-16) |
| Approve via link | the approver (outside) | 2 (approve) or 3 (question) | same | Bad link shows signed-in 404 (VER-15); "—" in bottom-line figures if a label doesn't match |
| Work the monthly Collections queue | admin, editor | 2 to open + 1 to decide, per tenant | same | One-click legal notice (COL-01); keyboard can't open rows (COL-05); red badge for the normal case (COL-17) |
| Work an NTQ case → next case | admin | 3 | **+1 vs main (2)** | Register folded (COL-10); one date three ways (COL-02); empty block (COL-11) |
| Work a legal case | admin | 3 | same | Empty default tab (COL-13); five warnings for one missed payment (COL-09) |
| Share the performance page | admin → outside viewer | 3, then email code | same | No preview of what they'll see; outside view blocked here (key) |
| Renew a policy, record → bind | admin | ~10 + 2 fields | **worse: key card below fold** | Brokers off-screen (INS-07); step 3 dead end (INS-18); map with three "current" steps (INS-08); run-together compare (INS-09) |
| Enter a claim | admin | 3 + 4 fields | same | Toast-only validation over the buttons (INS-10); defaults to a draft policy; Paid "—" (INS-03) |
| Clear compliance move-outs (6) | admin, editor | ~13 + AppWork | same | Rail says 4, page says 6 (CMP-02); no AppWork link when there is no inspection (CMP-09); keyboard can't open rows (CMP-01) |
| A technician's open jobs | any | 3 (4 to AppWork) | same | Default day empty (CMP-06); no Previous/Next between technicians (CMP-25) |
| Invite a user | admin | 8 from Home | same, clearer wording | Duplicate address is a toast over buttons (ADM-01); `localhost` link (ADM-11); can't set access until they accept (ADM-10) |
| Change a person's access | admin | 4 | **+1 at 1280–1599** (People folded) | "Saved" while the bar says "not applied yet" for 5–15s (ADM-04); the review hides what a property limit removes (ADM-05) |
| Change own password | any | 2 to reach + submit | same | Wrong current password is a toast; the field stays neutral (ADM-01) |

Viewer and editor role checks (insurance.md, collections.md, compliance.md, administration-and-account.md) found no edit control shown to a viewer. Where a viewer is shown work they can't do, the cause is wording (SH-06, PAY-08), not a missing permission check.

---

## 5. Scorecard (#75), worst first

Each column is scored 1–5 (5 = top tier); "Avg" is their mean. 99 pages and parts were scored. The full table is in section 9. The 25 worst:

| # | Page | Section | Avg | Verdict |
|---|---|---|---|---|
| 1 | `/review`, `/review/[id]` (reviewer) | Payroll | 2.2 | Silently lands on My account; its new error alert never shows (needs the key) |
| 2 | `/policies/[id]` | Insurance | 2.4 | Contradicts itself about state; record below actions and a big Delete; register folded |
| 3 | New policy drawer | Insurance | 2.4 | Right-aligned throughout at desk widths |
| 4 | `/collections/cases/[id]` (NTQ) | Collections | 2.6 | Register folded at 1440, half-empty Activity, focus jumps |
| 5 | `/collections/court/[id]` (legal) | Collections | 2.6 | The missed payment is said five times |
| 6 | `/home` as reviewer | Home & shell | 2.6 | Ends on My account with no word why |
| 7 | `/payroll/runs/[id]` (guided) | Payroll | 2.6 | Strong step map; step 1 names one blocker three times |
| 8 | `/setup/employees` | Payroll | 2.6 | New grid leaves holes; gendered copy |
| 9 | Jobs tab (Administration) | Admin & account | 2.8 | Four settings scattered over uneven columns |
| 10 | `/users/properties` | Admin & account | 2.8 | "Nothing read yet" over a dead table of empty pickers |
| 11 | `/collections/review` | Collections | 2.8 | Strong record panel; two tab bars stacked; red NTQ |
| 12 | `/design` gallery | Home & shell | 2.8 | Has become an append log with internal notes |
| 13 | `/worklist` | Insurance | 2.8 | Says 8 incomplete where the module says 2 |
| 14 | `/changelog` | Insurance | 2.8 | Sign-in noise buries policy edits |
| 15 | `/renewals/[id]` | Insurance | 2.8 | Strong flow; Brokers fell below the fold |
| 16 | `/runs/[id]/tubs` | Payroll | 2.8 | "He is paid"; env-variable instructions to office staff |
| 17 | `/setup/myctsavings` | Payroll | 2.8 | Hard-coded figures in help; "— pick —" |
| 18 | `/users/permissions` | Admin & account | 3.0 | Strong editor; People list folds at 1280/1440 |
| 19 | `/approve` bad link (signed out) | Part 3 | 3.0 | Wrong words for a signed-out owner |
| 20 | Run "every figure" view | Payroll | 3.0 | `-$54.00`; disabled Close with no reason |
| 21 | `/runs/[id]/exceptions` (empty) | Payroll | 3.0 | A warning alert as the empty state |
| 22 | `/runs/[id]/rent-manager` | Payroll | 3.0 | ALL-CAPS system words, "check(s)" |
| 23–25 | as-reviewer, setup/rent-manager, `/compliance/move-outs` | Payroll, Compliance | 3.0–3.2 | See section 9 |

Most module pages score 3.2–3.6; signed-out pages, Find anything, the top bar, the idle warning and the skip link score 3.8–4.4.

---

## 6. Top 10 improvements

1. **Give the register back at 1280–1599px and use the freed width.** INS-04, COL-10, ADM-02, INS-05, INS-07. All `RegList` record pages. M. **Mockup:** see Mockups below.
2. **Cap working rows and tables on wide screens.** INS-12, ADM-03, CMP-05, CMP-14, SO-02, SO-18, VER-07. Lists, overviews, `/users`, the signed-out door. M. **Mockup:** see Mockups below.
3. **One source of truth for "what needs you" and late state.** SH-01, PAY-06, CMP-02, COL-16, INS-15, COL-13, SH-27. Home, menus and overviews. M: a logic PR plus a design PR. **Mockup:** see Mockups below.
4. **Confirm before any Rent Manager write or outside email.** COL-01, COL-19. Collections review, Add a tenant, Performance Share. S.
5. **Finish keyboard and touch.**
   - Keyboard-openable `DataTable` rows.
   - Focus traps, and focus returned to the opener.
   - 44px targets on phones.
   - Covers COL-05, CMP-01, SH-03, SH-04, SH-05, INS-11, SO-09, COL-12, SH-02, SO-01, CMP-10, SH-14, COL-22, INS-33. M.
6. **Finish the money, date and missing-value rules.** `fmtMoney` with brackets and cents, `fmtDate` only, words instead of dashes. Delete the legacy `money`/`fmtDay` helpers in a follow-up logic PR. PAY-01, INS-02, INS-03, COL-02, COL-03, PAY-05, CMP-16. S.
7. **Errors on the field, never in a toast over the drawer's buttons.** Failure toasts stay until dismissed. ADM-01, INS-10, ADM-17, SH-13. S–M.
8. **Word each screen for the role reading it, and never refuse access silently.**
   - The reviewer lands on their reviews, or is told why not.
   - A viewer isn't told to "continue the run".
   - The approval link gets its own expired-link page.
   - Covers SH-06, PAY-08, SH-16, PAY-10, ADM-14, PAY-11, VER-15, PAY-24. M.
9. **One vocabulary and one place for the page's main action.** Tabs that look like tabs. State colours only for state. SH-08, SH-09, INS-14, PAY-20, ADM-07, COL-23, CMP-11, COL-14, COL-18, PAY-04, COL-17. M.
10. **Make the guard rails honest.**
    - Close the `check:design` / `check:layout` holes.
    - CI on a test project with screenshots uploaded.
    - Correct the redesign's report.
    - Tidy `system.css` and the gallery.
    - Covers VER-01 to VER-09, VER-12, VER-13, SH-10, SH-11, SH-12. S–M.

### Mockups

One Claude Design canvas holds all three (it's private until it's shared from its Share menu): https://claude.ai/artifact/Mx3Ejydi6tSVyxLaPAoU1n

1. **Record at 1440**: the register stays open beside the record. The side column (Needs attention, Renewal, "More actions…") sits beside the tabs, not above them. Delete goes into More actions.
2. **Overview at 2560**: the working column is capped at a reading width. Links sit beside row titles. Key figures and recent changes fill the extra room.
3. **One source of truth**: the menu status, the overview title, the "Needs you" list and Home all show the late run the same way, with the stop tone. An open run is neutral.

---

## 7. FIX PROMPT

Paste this into a new session to fix the findings above.

```text
Fix the design findings from the independent review of the Nova portal redesign.

READ FIRST: CLAUDE.md, ARCHITECTURE.md, DESIGN.md, docs/design-review/REPORT.md and the
section file for each finding you touch (docs/design-review/<section>.md has route, width,
role, file:line, evidence and the suggested fix).

BASE: start a new branch from the head of #75 (f6db774 or later), unless told to work on
the stacked branches. Do not push to, comment on or merge #67–#75 unless told to.

RULES (all of them, every commit):
- Design only. lib/, app/api/, middleware.ts and scripts/sql/ stay untouched. No changed
  queries, filters, conditions, permission checks or calculations. Anything that needs one
  goes on the LOGIC FOLLOW-UPS list at the end, not in this PR.
- Build from the design system: components/ui/*, app/styles/system.css, tokens.css. If a
  part is missing, add it to the system first (and to /design), then use it.
- Keep docs/design-audit/LEDGER.md current: one row per page touched, with the widths checked.
- One commit per page (or per system part), message in the repo's style, e.g.
  "Insurance: the New policy drawer is left-aligned again".
- Before each push: npm run check:design, npm run check:layout, npx tsc --noEmit,
  npm run build, and the test suites for anything near money must pass. Never weaken a
  check or grow the allowlist to get green.
- Run against the Supabase TEST project only. Never write to Rent Manager, Fingercheck or
  AppWork, never send email (RM_ENABLE_POSTING must not be true; no SMTP).
- Check every page you change at 390, 1280, 1440 and 2560, as the roles that see it.

== BEFORE MERGE ==

Design system / shell
- SH-02: toast close is 24px on phones; move the 24px rule (system.css:1494) into
  @media (min-width:1001px); fold the three toast blocks into the TOAST section.
- SH-12: fold the appended "AUDIT ADDITIONS" blocks in system.css into their sections.
- INS-01: .n-drawer { text-align: start } so no drawer inherits from where it is mounted;
  check every drawer mounted in a page-head slot.
- INS-04 / COL-10 / ADM-02 (RegList, all record pages): keep the register open from 1280px,
  or when folded give .n-detail its two columns back and use a horizontal
  Button size="sm" "Policies · 8" in the breadcrumb row. No rotated text.
- INS-12 / ADM-03 / CMP-05 / CMP-14: add a --table-max reading width token for list cards
  and tables; overviews use the --col-dash template (figures beside a capped queue); links
  sit beside the row title (QueueRow), not across the card.
- SH-10 / SH-11: draw /design/templates inside the real shell (with the module menu); one
  h1 on /design, no internal "added by" notes, no empty demo cards.

Signed out
- SO-01: .n-auth-card .n-input { font-size: var(--text-field-touch) } inside the
  max-width:900px auth block.
- SO-02 / SO-18: one left edge for logo, headline and footer in the pitch panel at 1600+;
  cap the door so the two halves read as one page.
- SO-03 / VER-10: remove the nested <main> (app/layout.tsx:87 around AuthLayout's <main>).

Insurance
- INS-07: on /renewals/[id] at 1280–1599, Brokers and Actions in the left column under the
  step map (or keep main's right column and make the step map a horizontal StepList).
- INS-02: drop `whole` on the claims rail, quote tiles, Lowest quote, RankList/ShareList rows.
- INS-03: $0.00 and real percentages instead of dashes; "Not recorded" in .n-muted.

Payroll
- PAY-01: replace lib/format money/shortDate imports in RunView, Working, RmPostView,
  InsightsView, renewals/shared.tsx, policies/[id]/forms.tsx, NoteOverview.tsx with
  fmtMoney/fmtDate from components/ui/format.ts (with a `missing:` wording).
- PAY-03: "The technician is paid", "The approver needs no account… Their answer…".
- PAY-05 (page-level strings only): fmtDate for the menu status, MyCTSavings, setup/codes.
- PAY-14: Employees settings grid without holes (fixed .n-grid spans).
- SH-09 / PAY-20: one main action per Payroll page, in the page head.

Collections
- COL-11 / COL-12: on the case page, Activity full width under the journey; source order =
  visual order.

Compliance
- CMP-03: remove "his"/"he" (TechniciansView.tsx:205, :290; SetupView.tsx:142).
- CMP-04 / CMP-20: replace the auto grids that leave holes.

Enforcement and docs
- VER-12: next.config.js reads NEXT_PUBLIC_SUPABASE_URL / _ANON_KEY from process.env first;
  .github/workflows/design.yml builds against a TEST project. Never put a live login in CI.
- VER-01: strip comments with the TypeScript scanner (strings aware); allowlist or convert
  RecsView.tsx:401.
- VER-02: flag quoted hex colours (skip only href="#…"/id), style={identifier}, <style> in
  tsx, any .css outside app/ and components/, non-token font-size (rem too).
- VER-03: fail if DESIGN_BASE_REF is set but unreadable; fall back to
  `git merge-base HEAD origin/main`, never HEAD; print the base used.
- VER-04: upload-artifact include-hidden-files: true (or a non-hidden folder).
- VER-05: drop /design from PUBLIC_PAGES or fail when the final URL differs; chromium.launch
  honours HTTPS_PROXY.
- VER-06: check:layout fails on status >= 400, on the error/not-found marker, or a redirect.
- VER-07: add a max row length (title to action ≤ ~1,200px); run the record rule on
  .n-split-record and .n-flow-main; flag fixed overlays over half the window.
- VER-13: the Stop hook prints "check:design skipped: run npm ci" before exit 0.
- VER-08 / VER-09: re-run design:metrics on the final tree, write metrics-after.json, and
  correct docs/design-audit/REPORT.md and the PR bodies (colours 1, tables 14, pending 36,
  what is and isn't done).
- VER-14: Seg in RunGuide.tsx:699; Chip onRemove in ReviewerDaily.tsx:160; TextButton/RowButton
  in DesignGallery; --measure-sm/md/lg tokens for the 12 fixed widths.

== CAN WAIT (also on main; do these next, in this order) ==

1. COL-01, COL-19: <Confirm> before any Rent Manager write or outside email ("Issue the NTQ
   for {name}, {owed}"; "Send the performance page to {email}").
2. COL-05 / CMP-01 (DataTable): keyboard-openable rows (key cell as TextButton/Link),
   focus returns to it on close. Then SH-03, SH-04, SH-05, INS-11, SO-09 (focus traps and
   return), and the 44px targets: CMP-10, SH-14, COL-22, INS-33, PAY-22.
3. ADM-01, INS-10, ADM-17, SH-13: errors on the Field (aria-invalid), toasts above drawer
   footers, failure toasts persist.
4. COL-02 (page strings), COL-03, CMP-16, PAY-04, COL-17, COL-04, PAY-19, SH-24.
5. SH-06, PAY-08, SH-16, PAY-10, ADM-14, PAY-11, VER-15, PAY-24: words for the role reading
   them; an Alert instead of a silent redirect; a Standalone expired page for /approve/*.
6. SH-08, SH-09, INS-14, ADM-07, COL-23, CMP-11, COL-14, COL-18: one vocabulary, one
   place for the main action.
7. Everything else in docs/design-review/*.md, Flaw before Polish, page by page.

== LOGIC FOLLOW-UPS (separate PRs, not this one) ==
- SH-01 / PAY-06 / CMP-02 / COL-16 / INS-15: one source for "needs you" counts and late
  state (lib/module-status.ts must count hand-linked inspections like the pages do); add a
  test:compliance case.
- COL-02 / PAY-05 in lib/: fmtDay in lib/collections.ts and the date strings in
  lib/payroll-exceptions.ts, lib/payroll-freshness.ts.
- PAY-01: delete legacy money/shortDate from lib/format.ts once no UI imports them.
- PAY-03 in lib/payroll-notify.ts:24 ("a row she says…").
- PAY-02: ask the owner, then remove or restrict "+ Add a property" (CLAUDE.md property rule).
- ADM-01: return {field, error} from inviteUser / changePassword so the UI can mark the field.
- ADM-11: the invitation link must come from portalUrl() (it showed localhost here; check
  production config).
```

---

## 8. All findings index

Severities are as merged in section 3: VER-01, VER-02 and VER-09 moved from Broken to Flaw because they affect tooling, not users, and CMP-16 moved from Polish to Broken under the "dash for a value" rule. "main" means the problem is also on main. Ideas aren't marked either way.

| ID | Severity | Section | Finding | New in #75? | Effort |
|---|---|---|---|---|---|
| [SH-02](home-and-shell.md) | Broken | Home & shell | Toasts on a phone (`.n-toasts`) · 390, 768 · all roles · NEW | NEW | S |
| [ADM-01](administration-and-account.md) | Broken | Admin & account | Form errors arrive as toasts or browser bubbles, not on the field | main | S–M |
| [COL-01](collections.md) | Broken | Collections | One click on the gold "NTQ" issues a Notice to Quit in Rent Manager with no confirmation | main | S |
| [COL-02](collections.md) | Broken | Collections | Dates still show as 11/18/26 across Collections | main | S |
| [COL-03](collections.md) | Broken | Collections | A dash where a value is missing: "read —", "Made —" | main | S |
| [COL-04](collections.md) | Broken | Collections | "Judgement" on Today and the legal register | main | S |
| [COL-05](collections.md) | Broken | Collections | The monthly review cannot be worked from the keyboard | main | M |
| [CMP-01](compliance.md) | Broken | Compliance | The rows of every Compliance table cannot be opened from the keyboard | main | M |
| [CMP-02](compliance.md) | Broken | Compliance | The move-out "need action" counts disagree between the rail and the pages | main | S |
| [CMP-03](compliance.md) | Broken | Compliance | Gendered pronouns are still in Compliance copy | main | S |
| [CMP-16](compliance.md) | Broken | Compliance | Absent values are shown six different ways | main | S |
| [SH-01](home-and-shell.md) | Broken | Home & shell | Home vs module pages vs module menus · all widths · all roles · Both | main | M |
| [INS-01](insurance.md) | Broken | Insurance | New policy drawer is right-aligned at desk widths | main | S |
| [INS-02](insurance.md) | Broken | Insurance | Money rounded to whole dollars where the exact amount matters | main | S |
| [INS-03](insurance.md) | Broken | Insurance | A dash shown where the value is zero or a percentage | main | S–M |
| [PAY-01](payroll.md) | Broken | Payroll | Money with a minus sign and an em dash still reaches four payroll screens | main | S |
| [PAY-02](payroll.md) | Broken | Payroll | The gold primary on Properties & codes creates a top-level property by hand | main, more prominent in #75 | M |
| [PAY-03](payroll.md) | Broken | Payroll | Payroll copy assumes a gender | main | S |
| [PAY-04](payroll.md) | Broken | Payroll | "Open" runs are shown in green | main | S |
| [PAY-05](payroll.md) | Broken | Payroll | Numeric dates still in payroll copy | main | S |
| [SO-01](signed-out.md) | Broken | Signed out | Signed-out fields are 15px on a phone, so iOS zooms into the autofocused field on load | main | S |
| [ADM-02](administration-and-account.md) | Flaw | Admin & account | Regression: the People list on Permissions folds to a rotated bar at 1280–1599 | NEW | M |
| [ADM-03](administration-and-account.md) | Flaw | Admin & account | Wide screens stretch thin tables and forms instead of using the room | NEW | M |
| [ADM-07](administration-and-account.md) | Flaw | Admin & account | Three names for the reviewer, two for "not a property", two for "module" | NEW (part on main) | S |
| [COL-10](collections.md) | Flaw | Collections | NEW: at 1440 the case register is folded away; moving to the next case now takes an extra click | NEW | S |
| [COL-11](collections.md) | Flaw | Collections | NEW: the Activity card sits beside a long journey and leaves a large empty block | NEW | S |
| [COL-12](collections.md) | Flaw | Collections | NEW: keyboard focus on the case page jumps from the breadcrumb to the bottom of the page and back up | NEW | S |
| [CMP-04](compliance.md) | Flaw | Compliance | Why they left: the new 3-up grid breaks at desk widths | NEW | S |
| [CMP-05](compliance.md) | Flaw | Compliance | By property is stretched across the whole frame | NEW | S |
| [CMP-06](compliance.md) | Flaw | Compliance | The idle-technician toggle says "Show 1 more" when nothing is shown, and the page opens on an empty day | NEW (part on main) | S |
| [CMP-11](compliance.md) | Flaw | Compliance | The same read is called "on request" in the head and "Refresh" in Setup's table | NEW | S |
| [SH-09](home-and-shell.md) | Flaw | Home & shell | Page actions across modules · desktop · admin and editor · Both (Payroll's duplicate is NEW) | NEW (part on main) | M |
| [SH-10](home-and-shell.md) | Flaw | Home & shell | `/design/templates/*` · all widths · admin · NEW | NEW | M |
| [SH-11](home-and-shell.md) | Flaw | Home & shell | `/design` · all widths · admin · NEW | NEW | M |
| [SH-12](home-and-shell.md) | Flaw | Home & shell | `app/styles/system.css` organisation · n/a · n/a · NEW | NEW | M |
| [INS-04](insurance.md) | Flaw | Insurance | Regression: the register beside the record is folded at 1101–1599px, and the record gains nothing | NEW | M |
| [INS-07](insurance.md) | Flaw | Insurance | Regression: Brokers and Actions on a renewal fell below the fold at desk widths | NEW | M |
| [INS-12](insurance.md) | Flaw | Insurance | Regression: the Overview stretches to 2,200px on wide screens | NEW (part on main) | M |
| [INS-17](insurance.md) | Flaw | Insurance | Insurance drawers don't share one shape | NEW (part on main) | M |
| [PAY-06](payroll.md) | Flaw | Payroll | The overview says "Payroll is on track" while a run is three weeks past its process date | NEW (logic on main) | M |
| [SO-02](signed-out.md) | Flaw | Signed out | REGRESSION: from 1600px up the pitch panel has three different left edges | NEW | S |
| [VER-01](verification.md) | Flaw | Part 3 | `check:design` stops seeing raw elements after `accept="image/*"` | NEW | S |
| [VER-02](verification.md) | Flaw | Part 3 | The colour and inline-style rules are easy to slip past | NEW | S |
| [VER-03](verification.md) | Flaw | Part 3 | "The allowlist may only shrink" quietly compares against itself | NEW | S |
| [VER-04](verification.md) | Flaw | Part 3 | CI uploads no screenshots | NEW | S |
| [VER-05](verification.md) | Flaw | Part 3 | CI's "/design" check is really the sign-in page, and no signed-in page is checked in CI | NEW | S–M |
| [VER-06](verification.md) | Flaw | Part 3 | `check:layout` passes a page that crashed or is a 404 | NEW | S |
| [VER-07](verification.md) | Flaw | Part 3 | `check:layout` catches pages that are too narrow, not pages stretched too wide, and checks only one kind of record | NEW | M |
| [VER-09](verification.md) | Flaw | Part 3 | Several "done" claims are contradicted by the code and by the section reviewers | NEW (part on main) | M |
| [VER-12](verification.md) | Flaw | Part 3 | CI will sign a real account in to the live portal | NEW | S |
| [ADM-04](administration-and-account.md) | Flaw | Admin & account | "Saved" while the bar still says "not applied yet" | main | S |
| [ADM-05](administration-and-account.md) | Flaw | Admin & account | The review hides what a property limit takes away | main | S |
| [ADM-06](administration-and-account.md) | Flaw | Admin & account | Rent Manager card says "nothing read yet" and then shows a table you can't use | main | S |
| [ADM-08](administration-and-account.md) | Flaw | Admin & account | Jobs never says they are Payroll jobs, and save on change unlike the tab beside it | main | S |
| [ADM-09](administration-and-account.md) | Flaw | Admin & account | Inviting a time-card reviewer still offers sections that will be thrown away | main | S |
| [ADM-10](administration-and-account.md) | Flaw | Admin & account | An invitation can't carry a person's access; setting it means waiting for them to join | main | M–L |
| [ADM-11](administration-and-account.md) | Flaw | Admin & account | Copy-link invitation is built from the browser's address, not the portal's | main | S |
| [ADM-12](administration-and-account.md) | Flaw | Admin & account | Phone Permissions: the Properties switch looks live but does nothing | main | S |
| [ADM-13](administration-and-account.md) | Flaw | Admin & account | Selects squeezed to ~150px on a phone on Properties | main | S |
| [ADM-14](administration-and-account.md) | Flaw | Admin & account | Admin URLs refuse silently | main | S |
| [COL-06](collections.md) | Flaw | Collections | The case page's "now" step shows another step's description | main | S |
| [COL-07](collections.md) | Flaw | Collections | A stipulation payment disappears from "what comes next" | main | S |
| [COL-08](collections.md) | Flaw | Collections | A stipulation case asks for the summons date, with a disabled "Advance the case" | main | M |
| [COL-09](collections.md) | Flaw | Collections | One missed payment is announced five times on the legal case | main | S |
| [COL-13](collections.md) | Flaw | Collections | Legal cases: "1 legal case" over an empty tab, and "Overdue 0" while Today says it is late | main | S |
| [COL-14](collections.md) | Flaw | Collections | Link tabs render gold, so tabs look like links and every stage row is gold | main | S |
| [COL-15](collections.md) | Flaw | Collections | Office staff are told to set environment variables in Vercel | main | S |
| [COL-16](collections.md) | Flaw | Collections | "Issued 2" on Today opens a register that shows 1 | main | S |
| [COL-17](collections.md) | Flaw | Collections | A green, amber and red "Suggested" badge in the review list | main | S |
| [COL-18](collections.md) | Flaw | Collections | Two identical underline tab bars stacked on the review page | main | S |
| [COL-19](collections.md) | Flaw | Collections | Sharing the performance page emails an outside person in one click, from a button in the drawer body | main | S |
| [COL-20](collections.md) | Flaw | Collections | Setup at 1440 is one 4,500px column of nine cards | main | S |
| [COL-28](collections.md) | Flaw | Collections | The invitation list says "Nobody outside the portal has access" when it could not be read | main | S |
| [CMP-07](compliance.md) | Flaw | Compliance | The Move-outs summary double-counts, and two figures seem to contradict each other | main | S |
| [CMP-08](compliance.md) | Flaw | Compliance | At tablet width the move-outs table is crushed | main | M |
| [CMP-09](compliance.md) | Flaw | Compliance | "No inspection" tells the user to create one in AppWork but gives no way there | main | S |
| [CMP-10](compliance.md) | Flaw | Compliance | The drawer's close button is 36×36 on a phone | main | S |
| [CMP-12](compliance.md) | Flaw | Compliance | Setup's template field gives a false alarm | main | S |
| [CMP-13](compliance.md) | Flaw | Compliance | The Refresh error messages are written for developers | main | S |
| [SH-03](home-and-shell.md) | Flaw | Home & shell | More sheet, Find anything, every `useDialog` dialog · 390 (also desktop) · all roles · Both | main | S |
| [SH-04](home-and-shell.md) | Flaw | Home & shell | Idle warning · all widths · all roles · Both | main | S |
| [SH-05](home-and-shell.md) | Flaw | Home & shell | Account menu (`AccountMenu` in `TopBar.tsx:45-81`) · all widths · all roles · Both | main | S |
| [SH-06](home-and-shell.md) | Flaw | Home & shell | Home, every role without edit rights · all widths · viewer · Both | main | M |
| [SH-07](home-and-shell.md) | Flaw | Home & shell | Phone More sheet on Home and other module-less pages · 390, 768 · all roles · Both | main | S |
| [SH-08](home-and-shell.md) | Flaw | Home & shell | Module menus and overview pages · all widths · all roles · Both | main | M |
| [SH-13](home-and-shell.md) | Flaw | Home & shell | Toasts · all widths · all roles · Both | main | S |
| [SH-14](home-and-shell.md) | Flaw | Home & shell | Breadcrumbs (`.n-crumbs`) and gallery links on a phone · 390 · all roles · Both | main | S |
| [SH-15](home-and-shell.md) | Flaw | Home & shell | No `app/global-error.tsx` · n/a · all roles · Both | main | S |
| [SH-16](home-and-shell.md) | Flaw | Home & shell | Reviewer landing when the review list cannot be read · all widths · reviewer · Both (judged as an error state; the cause is the missing service key) | main | S |
| [INS-05](insurance.md) | Flaw | Insurance | On a desk, actions and "Delete this policy…" come before the record | main | M |
| [INS-06](insurance.md) | Flaw | Insurance | A renewed policy says three different things about its state | main | M |
| [INS-08](insurance.md) | Flaw | Insurance | The renewal step map uses the same mark for "current" and "not done" | main | S |
| [INS-09](insurance.md) | Flaw | Insurance | The side-by-side quote table runs words together | main | S |
| [INS-10](insurance.md) | Flaw | Insurance | Claim form: validation only by toast, and the toast covers the buttons | main | S |
| [INS-11](insurance.md) | Flaw | Insurance | Closing the New policy drawer drops keyboard focus on the page body | main | S |
| [INS-13](insurance.md) | Flaw | Insurance | The Insurance change log is flooded with sign-in rows | main | S |
| [INS-14](insurance.md) | Flaw | Insurance | Two "renew" actions and two "New policy" buttons | main | S |
| [INS-15](insurance.md) | Flaw | Insurance | Worklist count disagrees with the rest of the module, and its table wraps badly | main | S |
| [INS-16](insurance.md) | Flaw | Insurance | Lists on a phone hides 6 of its 10 sections | main | S |
| [INS-18](insurance.md) | Flaw | Insurance | Renewal step 3 is a dead end, with a gold button inside a sentence | main | S |
| [INS-19](insurance.md) | Flaw | Insurance | "Cash leaving the business" leaves out empty months | main | S |
| [INS-20](insurance.md) | Flaw | Insurance | The Overview month strip reads "nothing" while $19,800 is due | main | S |
| [INS-21](insurance.md) | Flaw | Insurance | Policy record: the renewal card and attention items don't say what to do | main | S |
| [PAY-07](payroll.md) | Flaw | Payroll | Step 1 of the run names the same blocker three times and offers an unrelated button | main | M |
| [PAY-08](payroll.md) | Flaw | Payroll | A viewer is told "On you" and offered the gold action | main | S |
| [PAY-09](payroll.md) | Flaw | Payroll | Step 7 gives two different reasons for the same lock, and names a person | main | S |
| [PAY-10](payroll.md) | Flaw | Payroll | The reviewer is silently sent to My account when their review cannot open | main | M |
| [PAY-11](payroll.md) | Flaw | Payroll | "View as the reviewer" fails as "This page isn't here… the record was removed" | main | S |
| [PAY-12](payroll.md) | Flaw | Payroll | The tubs page shows developer instructions and a primary that cannot work | main | S |
| [PAY-13](payroll.md) | Flaw | Payroll | The Rent Manager posting page speaks in system words and repeats itself | main | S |
| [PAY-14](payroll.md) | Flaw | Payroll | The Employees settings grid leaves large holes on a desk | ? | S |
| [PAY-15](payroll.md) | Flaw | Payroll | Empty states differ page to page within one run | mixed | S |
| [PAY-16](payroll.md) | Flaw | Payroll | The Setup readiness list omits the approver | main | S |
| [PAY-17](payroll.md) | Flaw | Payroll | MyCTSavings help text hard-codes one payroll's real figures | main | S |
| [SO-03](signed-out.md) | Flaw | Signed out | Two `<main>` landmarks on every signed-out page | main | S |
| [SO-04](signed-out.md) | Flaw | Signed out | "The two passwords don't match" fires on the first keystroke of the second field | main | S |
| [SO-05](signed-out.md) | Flaw | Signed out | Asking for a reset link "succeeds" but leaves the form live, with no "check your email" state | main | M |
| [SO-06](signed-out.md) | Flaw | Signed out | The five "something went wrong with your link" screens use four different patterns and wordings | main | M |
| [SO-07](signed-out.md) | Flaw | Signed out | Unknown auth errors are shown as raw Supabase text | main | S |
| [SO-08](signed-out.md) | Flaw | Signed out | The reset-link handoff explains plumbing, hedges on failure, then shows a second error page | main | S |
| [SO-09](signed-out.md) | Flaw | Signed out | After a failed sign-in by click, focus drops to `<body>` | main | S |
| [ADM-19](administration-and-account.md) | Polish | Admin & account | Same idea, two looks: "Starts from" | NEW (part on main) | S |
| [CMP-14](compliance.md) | Polish | Compliance | At 1920+ the main queue on Today gets half the work column, beside an empty card | NEW | S |
| [CMP-17](compliance.md) | Polish | Compliance | The Technicians totals label wraps | NEW | S |
| [CMP-19](compliance.md) | Polish | Compliance | The freshness line wraps on a phone and the button floats on a tablet | NEW (part on main) | S |
| [CMP-20](compliance.md) | Polish | Compliance | Setup's two-up layout leaves a hole | NEW | S |
| [CMP-26](compliance.md) | Polish | Compliance | The loading skeleton uses the wrong template for Today and Setup | NEW | S |
| [SH-17](home-and-shell.md) | Polish | Home & shell | `/home` layout · 768, 1920 to 3440 · all roles · NEW | NEW | S |
| [SH-19](home-and-shell.md) | Polish | Home & shell | 404 (`app/not-found.tsx`) · all widths · all roles · NEW layout, Both copy | NEW | S |
| [SH-24](home-and-shell.md) | Polish | Home & shell | Gallery copy and controls · desktop · admin · NEW | NEW | S |
| [PAY-23](payroll.md) | Polish | Payroll | Employees settings still half on the old markup | NEW leftover | S |
| [SO-18](signed-out.md) | Polish | Signed out | On ultrawide screens the door is a white void | NEW | S |
| [VER-08](verification.md) | Polish | Part 3 | REPORT's numbers are a little better than the facts | NEW | S |
| [VER-10](verification.md) | Polish | Part 3 | "0 axe violations" holds only for the WCAG-tagged rules | NEW | S |
| [VER-11](verification.md) | Polish | Part 3 | Non-visual changes inside "presentation only" files (all safe) | NEW | — |
| [VER-13](verification.md) | Polish | Part 3 | The Stop hook works, but skips silently and only runs `check:design` | NEW | S |
| [VER-14](verification.md) | Polish | Part 3 | The leftovers: which are justified | NEW | S |
| [ADM-15](administration-and-account.md) | Polish | Admin & account | "Apply 1 change" over "Gains 3" | main | S |
| [ADM-16](administration-and-account.md) | Polish | Admin & account | Three looks for "selected" in None/View/Edit | main | S |
| [ADM-17](administration-and-account.md) | Polish | Admin & account | Toasts cover drawer footers | main | S |
| [ADM-18](administration-and-account.md) | Polish | Admin & account | Words that are system words | main | S |
| [ADM-20](administration-and-account.md) | Polish | Admin & account | Count tiles on Who can see what are filters that don't look like it | main | S |
| [ADM-21](administration-and-account.md) | Polish | Admin & account | Dates and hyphens | main | S |
| [ADM-22](administration-and-account.md) | Polish | Admin & account | Pills on empty lists | main | S |
| [ADM-23](administration-and-account.md) | Polish | Admin & account | Long help paragraph on the property limit | main | S |
| [COL-21](collections.md) | Polish | Collections | Today repeats its own totals as four big cards | main | S |
| [COL-22](collections.md) | Polish | Collections | Tap targets of 22px on the phone | main | S |
| [COL-23](collections.md) | Polish | Collections | Three names for "read Rent Manager again" | main | S |
| [COL-24](collections.md) | Polish | Collections | Small copy slips | main | S |
| [COL-25](collections.md) | Polish | Collections | Detail rough edges | main | S |
| [COL-29](collections.md) | Polish | Collections | On a phone the review drawer prints the tenant's name twice | main | S |
| [CMP-15](compliance.md) | Polish | Compliance | Today says the same thing twice | main | S |
| [CMP-18](compliance.md) | Polish | Compliance | Quoted notes get doubled quotation marks | main | S |
| [CMP-21](compliance.md) | Polish | Compliance | The phone header and the page heading name Technicians differently | main | S |
| [CMP-22](compliance.md) | Polish | Compliance | Inline links on Today's figures are small tap targets | main | S |
| [CMP-23](compliance.md) | Polish | Compliance | The range switch hides "All" on a phone | main | S |
| [CMP-24](compliance.md) | Polish | Compliance | Late rows carry three signals, and the table floats at ultra widths | main | S |
| [CMP-25](compliance.md) | Polish | Compliance | The two drawers behave differently | main | S |
| [CMP-27](compliance.md) | Polish | Compliance | Short stays' empty state is a dead end, and wrong when a bar is picked | main | S |
| [CMP-28](compliance.md) | Polish | Compliance | "Go back to the portal's own match" floats under the inspection details | main | S |
| [SH-18](home-and-shell.md) | Polish | Home & shell | Headline money figures (`.n-kpi-value`) · all widths · all roles · Both | main | S |
| [SH-20](home-and-shell.md) | Polish | Home & shell | Error boundary (`app/error.tsx`) · n/a · all roles · Both (the digest wording is better in #75) | main | S |
| [SH-21](home-and-shell.md) | Polish | Home & shell | Find anything · all widths · admin, editor, viewer · Both | main | S |
| [SH-22](home-and-shell.md) | Polish | Home & shell | Table header (`.n-sort`, `th.num`) · desktop · all roles · Both | main | S |
| [SH-23](home-and-shell.md) | Polish | Home & shell | `.n-choice` radio cards · all widths · editor, admin · Both | main | S |
| [INS-22](insurance.md) | Polish | Insurance | Numeric column headings sit higher than text headings | main | S |
| [INS-23](insurance.md) | Polish | Insurance | Status words and empty values in mixed case and wording | main | S |
| [INS-24](insurance.md) | Polish | Insurance | The claim record repeats itself | main | S |
| [INS-25](insurance.md) | Polish | Insurance | "History" means three different things | main | S |
| [INS-26](insurance.md) | Polish | Insurance | Leftover and insider wording | main | S |
| [INS-27](insurance.md) | Polish | Insurance | Documents tab | main | S |
| [INS-28](insurance.md) | Polish | Insurance | The Activity tab says the same thing three times | main | S |
| [INS-29](insurance.md) | Polish | Insurance | "Done when … with the reason kept", but the reason is optional | main | S |
| [INS-30](insurance.md) | Polish | Insurance | The renewals list doesn't show urgency | main | S |
| [INS-31](insurance.md) | Polish | Insurance | History headline compares unlike years | main | S |
| [INS-32](insurance.md) | Polish | Insurance | The bracketed average reads as a negative | main | S |
| [INS-33](insurance.md) | Polish | Insurance | Phone: policy links in table cards are 21px tall | main | S |
| [PAY-18](payroll.md) | Polish | Payroll | The run head's key value floats as a lone "6" | main | S |
| [PAY-19](payroll.md) | Polish | Payroll | One period, three spellings | main | S |
| [PAY-20](payroll.md) | Polish | Payroll | Repeated actions and progress on the run page | main | S |
| [PAY-21](payroll.md) | Polish | Payroll | Insights select stretches at 2560 and mislabels an ended period | ? | S |
| [PAY-22](payroll.md) | Polish | Payroll | Setup links "Fix it→" and "See it→" are small targets on a phone | main | S |
| [SO-10](signed-out.md) | Polish | Signed out | The form floats to a different height on each page of the same flow | main | S |
| [SO-11](signed-out.md) | Polish | Signed out | The idle notice repeats the lock note on the same screen | main | S |
| [SO-12](signed-out.md) | Polish | Signed out | The email placeholder reads as a filled-in value | main | S |
| [SO-13](signed-out.md) | Polish | Signed out | The Show/Hide toggle is the smallest text on the page | main | S |
| [SO-14](signed-out.md) | Polish | Signed out | Email addresses break at their hyphen in the intro line | main | S |
| [SO-15](signed-out.md) | Polish | Signed out | A weak password is explained twice, with three different symbol lists | main | S |
| [SO-16](signed-out.md) | Polish | Signed out | The same field has different names on different pages | main | S |
| [SO-17](signed-out.md) | Polish | Signed out | Signed in, `/reset` and `/welcome` have no way back into the portal except one button | main | S |
| [SO-19](signed-out.md) | Polish | Signed out | The greeting uses the browser's clock; Home uses New York's | main | S |
| [VER-15](verification.md) | Polish | Part 3 | A wrong approval link shows the signed-in 404 to someone who is signed out | main | S |
| [ADM-24](administration-and-account.md) | Idea | Admin & account | Sessions on My account | — | L |
| [ADM-25](administration-and-account.md) | Idea | Admin & account | "Forgot your password?" while signed in | — | S |
| [ADM-26](administration-and-account.md) | Idea | Admin & account | Compare a person with their template, or with another person | — | M |
| [COL-26](collections.md) | Idea | Collections | The outside viewer's page: make "who it's from" and "how fresh" the first thing | — | S |
| [COL-27](collections.md) | Idea | Collections | Let the review be decided in turn from the keyboard | — | M |
| [CMP-29](compliance.md) | Idea | Compliance | Close the loop after working an item in AppWork | main | M |
| [CMP-30](compliance.md) | Idea | Compliance | Work the queue as a sequence from Today | main | S |
| [SH-25](home-and-shell.md) | Idea | Home & shell | Home · all widths · all roles | — | M |
| [SH-26](home-and-shell.md) | Idea | Home & shell | Find anything · all widths · all roles | — | M |
| [SH-27](home-and-shell.md) | Idea | Home & shell | Module menu status · desktop · all roles | — | M |
| [INS-34](insurance.md) | Idea | Insurance | Keyboard next/previous record | — | M |
| [INS-35](insurance.md) | Idea | Insurance | After recording a claim, go to the claim | — | S |
| [INS-36](insurance.md) | Idea | Insurance | Show the expiring premium inside the quote form | — | S |
| [PAY-24](payroll.md) | Idea | Payroll | Give the approval link its own expired-link page | — | S |
| [PAY-25](payroll.md) | Idea | Payroll | Put a late or overdue column on Pay runs | — | S |
| [SO-20](signed-out.md) | Idea | Signed out | Say why someone was sent to sign in. | — | S |
| [SO-21](signed-out.md) | Idea | Signed out | Carry the typed email to the reset page. | — | S |
| [SO-22](signed-out.md) | Idea | Signed out | If an invitation goes bad between opening and submitting, switch to the invalid state. | — | S |

---

## 9. Full scorecard (#75)

Look, Layout, Clarity, Simplicity, Consistency, each 1–5.

| # | Page | Section | Look | Layout | Clarity | Simplicity | Consistency | Avg | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `/review`, `/review/[id]` (reviewer) | Payroll | 2 | 3 | 1 | 3 | 2 | **2.2** | Blocked. The reviewer is silently sent to My account; the new error alert never shows. |
| 2 | `/policies/[id]` | Insurance | 3 | 2 | 2 | 2 | 3 | **2.4** | Contradicts itself about state. At desk widths the record sits below actions and a big Delete button. The register folds away (regression). |
| 3 | New policy drawer | Insurance | 2 | 2 | 3 | 3 | 2 | **2.4** | Right-aligned throughout at desk widths. Looks broken. |
| 4 | `/collections/cases/[id]` (NTQ) | Collections | 3 | 2 | 2 | 3 | 3 | **2.6** | The new strip layout folds the register at 1440, leaves a half-empty Activity card beside a long journey, and tabs out of visual order. The "now" step carries the… |
| 5 | `/collections/court/[id]` (legal, stipulation) | Collections | 3 | 3 | 2 | 2 | 3 | **2.6** | The missed payment is said five times; the stipulation card asks for the summons date with a disabled "Advance the case"; the Dec 1 payment is missing from the journey. |
| 6 | `/home`, reviewer (and `/`) | Home & shell | 3 | 3 | 1 | 3 | 3 | **2.6** | Ends up on My account with no word about why (needs the service key; see the blocked list). |
| 7 | `/payroll/runs/[id]` (guided) | Payroll | 3 | 3 | 2 | 2 | 3 | **2.6** | A strong step map, but step 1 names the same blocker three times, a big "6" floats loose in the head, and the year repeats in every title. |
| 8 | `/setup/employees` | Payroll | 3 | 2 | 3 | 3 | 2 | **2.6** | The new auto grid leaves large holes; the copy uses gendered pronouns; the people table has no empty state. |
| 9 | `?tab=jobs` Jobs | Admin & account | 3 | 2 | 3 | 4 | 2 | **2.8** | Four settings scattered over two or three columns with uneven selects; never says these are Payroll jobs; saves instantly unlike its sibling tab. |
| 10 | `/users/properties` | Admin & account | 3 | 3 | 2 | 3 | 3 | **2.8** | Says "nothing read yet" and shows a dead table of empty pickers under it. Two names for the same "not a property" action. Selects squeezed on a phone. |
| 11 | `/collections/review` (queue + record) | Collections | 3 | 3 | 3 | 3 | 2 | **2.8** | Strong record panel. Two tab bars on top of each other, a red "NTQ" category badge, a gold NTQ button that writes to Rent Manager with no confirmation, and rows the… |
| 12 | `/design` gallery | Home & shell | 3 | 3 | 3 | 2 | 3 | **2.8** | The parts are good. The page has become an append log of "audit additions", with internal notes, empty demo cards and three `h1`s. |
| 13 | `/worklist` | Insurance | 3 | 3 | 2 | 3 | 3 | **2.8** | Says 8 incomplete where the rest of the module says 2. Policy numbers break across lines at 1440. |
| 14 | `/changelog` | Insurance | 3 | 3 | 2 | 2 | 4 | **2.8** | Sign-in noise from Profiles fills the top of the Insurance log. 200 rows per page. |
| 15 | `/renewals/[id]` | Insurance | 3 | 2 | 3 | 3 | 3 | **2.8** | A strong step flow, but at 1280/1440 Brokers and Actions dropped below the fold (regression). The step map misleads, and comparison text runs together. |
| 16 | `/runs/[id]/tubs` | Payroll | 3 | 4 | 2 | 3 | 2 | **2.8** | Says "He is paid", shows environment-variable instructions to office staff, and offers a gold "Read AppWork now" that cannot work. |
| 17 | `/setup/myctsavings` | Payroll | 3 | 3 | 2 | 3 | 3 | **2.8** | Hard-coded figures from one payroll in the help text; "— pick —". |
| 18 | `/users/permissions` By person | Admin & account | 4 | 2 | 3 | 3 | 3 | **3.0** | Strong summary-first editor. At 1280/1440 the people list folds to a rotated bar (regression); at 2560 levels scatter over three columns. |
| 19 | `/approve/not-a-real-link` (signed out) | Part 3 | 3 | 4 | 2 | 3 | 3 | **3.0** | Clean card, wrong words for a signed-out owner (VER-15). |
| 20 | `/payroll/runs/[id]?details=1` | Payroll | 3 | 4 | 3 | 3 | 2 | **3.0** | Still shows money with a minus sign, plus a disabled "Close the run" that gives no reason. |
| 21 | `/runs/[id]/exceptions` (empty) | Payroll | 3 | 4 | 2 | 4 | 2 | **3.0** | The empty state is a warning alert with no next step; sibling pages use `Empty`. |
| 22 | `/runs/[id]/rent-manager` | Payroll | 3 | 4 | 2 | 3 | 3 | **3.0** | Uses all-caps system words (ESTIMATE, ACTUAL), "check(s)", and says the same blocker twice. |
| 23 | `/runs/[id]/as-reviewer` | Payroll | 3 | 4 | 1 | 4 | 3 | **3.0** | Blocked. What shows is a 404 page saying the record "was removed". |
| 24 | `/setup/rent-manager` (390) | Payroll | 3 | 4 | 2 | 3 | 3 | **3.0** | The not-connected state tells office staff to set RM_BASE_URL and other variables in Vercel; "Back to Setup" appears twice (a lede link and a button), as on every… |
| 25 | Review-and-apply drawer | Admin & account | 4 | 3 | 2 | 4 | 3 | **3.2** | "Apply 1 change" over "Gains 3"; a property limit hides what the person will lose; the bar still says "not applied yet" after "saved". |
| 26 | Admin URLs as editor/viewer/reviewer | Admin & account | 3 | 4 | 2 | 4 | 3 | **3.2** | Correctly refused, but silently: editor and viewer land on Home with no word why. |
| 27 | `/collections/court` | Collections | 4 | 4 | 2 | 3 | 3 | **3.2** | Title says "1 legal case", the default tab says 0 and "No cases here."; "Overdue 0" while Today flags a missed stipulation payment. |
| 28 | `/collections/setup` | Collections | 3 | 3 | 3 | 3 | 4 | **3.2** | Complete, and PMs come from Rent Manager as the rule says. At 1440 it is one 4,500px column; Vercel variable names and Chrome developer steps sit in office copy. |
| 29 | `/home`, viewer | Home & shell | 4 | 4 | 2 | 3 | 3 | **3.2** | Tells a read-only person that 7 things "need you" and offers "Start renewals" and "Continue the run". |
| 30 | Module menu (rail), all modules | Home & shell | 4 | 4 | 2 | 4 | 2 | **3.2** | Looks tidy, but the status line contradicts the page, and the group names and actions differ by module. |
| 31 | 404 | Home & shell | 3 | 3 | 3 | 3 | 4 | **3.2** | Says it three times. The card is now half width and floats on the left at 1440 and up. |
| 32 | Error boundary (code only) | Home & shell | 3 | 3 | 3 | 3 | 4 | **3.2** | Clear, with a reference when there is one. Stacked headings again. No `global-error.tsx`. |
| 33 | `/analytics` | Insurance | 4 | 3 | 3 | 3 | 3 | **3.2** | Handsome charts. Whole-dollar lists, a month chart that drops empty months, jargon ("programme", "6003"). |
| 34 | `/history` | Insurance | 4 | 4 | 2 | 3 | 3 | **3.2** | Clear table. The headline "+358.3%" compares unlike years, and empty years show a dash. |
| 35 | `/payroll` overview | Payroll | 4 | 4 | 2 | 3 | 3 | **3.2** | Clean dashboard. Its headline says "on track" while the side list shows a run three weeks overdue. |
| 36 | `/setup/codes` | Payroll | 3 | 4 | 3 | 3 | 3 | **3.2** | The gold primary on the page is "+ Add a property", which goes against CLAUDE.md. |
| 37 | The enforcement (check:design, check:layout, CI, hook) as a product | Part 3 | 3 | n/a | 3 | 4 | 3 | **3.3** | Good bones, and it catches the ordinary cases, but holes that can be demonstrated (VER-01 to 07). |
| 38 | `/users` People | Admin & account | 4 | 3 | 3 | 4 | 3 | **3.4** | Calm, clear list with one main action. At 1920+ the four columns are stretched across 1600–2200px (main was a centred 1156px column). |
| 39 | Invite drawer (`/users`) | Admin & account | 4 | 4 | 3 | 3 | 3 | **3.4** | Good two-step drawer with honest copy. Errors arrive as toasts over the buttons; sections stay tickable for a reviewer who will get none. |
| 40 | `/account` My account | Admin & account | 4 | 2 | 4 | 4 | 3 | **3.4** | Good copy and inline password rules. Three different layouts at 1440 / 1920 / 2560, with 870px password boxes on wide screens. Wrong-password error is a toast. |
| 41 | `/collections` Today | Collections | 4 | 4 | 3 | 3 | 3 | **3.4** | A clear queue first. Then 24 gold stage links, the same totals again as cards, and "read —". |
| 42 | Add a tenant (drawer) | Collections | 4 | 4 | 2 | 4 | 3 | **3.4** | A good two-step drawer. Its search error names three environment variables; the last step writes to Rent Manager with no confirmation. |
| 43 | Today `/compliance` | Compliance | 4 | 3 | 3 | 4 | 3 | **3.4** | Calm and readable, and the work comes first. But its "need action" count disagrees with the rail's, and at 1920+ the main queue is squeezed to half the width beside… |
| 44 | Move-outs: Inspections | Compliance | 4 | 3 | 3 | 4 | 3 | **3.4** | A strong register with clickable figures, but its rows cannot be opened from the keyboard, and the opening sentence double-counts. At 768 the table is crushed, and at… |
| 45 | Move-outs: Why they left | Compliance | 3 | 2 | 4 | 4 | 4 | **3.4** | The new 3-up grid is worse than main: an orphan card at 1280, wrapped labels and an empty card at 1440, and a By property table stretched to 2200px at 2560. |
| 46 | Setup | Compliance | 4 | 3 | 3 | 4 | 3 | **3.4** | A good form with a clear read-only notice. At 1920 the two-up layout leaves a hole, the template hint contradicts what the data shows, and "Refresh" here means "on… |
| 47 | `/recs` | Insurance | 4 | 4 | 3 | 3 | 3 | **3.4** | Empty state reviewed only. The toolbar mixes a gold text link with two buttons. |
| 48 | `/manage` Lists | Insurance | 4 | 4 | 3 | 3 | 3 | **3.4** | Fine on a desk. On a phone, 6 of 10 tabs are hidden in a sideways scroll. |
| 49 | `/payroll/insights` | Payroll | 4 | 3 | 3 | 3 | 4 | **3.4** | Better than main: one chosen view and real `Pills`. At 2560 the select stretches across the whole width, and the default run is labelled "period in progress" three… |
| 50 | `/reset/[token]` | Signed out | 4 | 4 | 3 | 3 | 3 | **3.4** | It explains mail scanners to the person. On failure the button label hedges, then a second red error follows on the next page (SO-08). |
| 51 | `?tab=who` Who can see what | Admin & account | 4 | 4 | 4 | 3 | 3 | **3.6** | The best page in the section: a clear reverse view. The count tiles are filters with no sign that they are. |
| 52 | `/collections/cases` | Collections | 4 | 4 | 3 | 4 | 3 | **3.6** | A good register. "PM calls start 11/18/26" in the next-step column. |
| 53 | `/collections/letters` + preview | Collections | 4 | 4 | 3 | 4 | 3 | **3.6** | Plain and useful. "Print the 1 new", a dash in "Made", and a preview frame that doesn't fill its drawer. |
| 54 | `/collections/payments` (empty) | Collections | 4 | 4 | 3 | 4 | 3 | **3.6** | A good empty state; the alert tells staff to change a Vercel variable. |
| 55 | `/collections/performance` (no runs) + Share | Collections | 4 | 4 | 3 | 4 | 3 | **3.6** | Clean empty state. The Share drawer puts its send button in the body and emails with no confirmation. |
| 56 | Move-out record (drawer) | Compliance | 4 | 4 | 3 | 4 | 3 | **3.6** | Well structured: the process, then the inspection, then why they left. But "No inspection" offers no way to AppWork, and "Go back to the portal's own match" floats… |
| 57 | Technicians | Compliance | 4 | 4 | 3 | 3 | 4 | **3.6** | Clean and well-spaced ranking. The default day is often empty, the idle toggle says "Show 1 more" when nothing is shown, and dashes stand in for values. |
| 58 | Technician record (drawer) | Compliance | 4 | 4 | 3 | 4 | 3 | **3.6** | Clear figures and two lists. It works differently from the move-out drawer (no Previous/Next, a second Close), and the work-order links do not say they open AppWork. |
| 59 | `/home`, admin and editor | Home & shell | 4 | 4 | 3 | 4 | 3 | **3.6** | Calm and well built. Each module now gets its own card, but the order follows modules, not urgency, and some figures contradict the module pages. |
| 60 | Phone header, tab bar and More (390, 768) | Home & shell | 4 | 4 | 3 | 4 | 3 | **3.6** | Good tab bar with a focus trap (new). The page behind still scrolls. On Home, More shows Insurance's pages with no heading. |
| 61 | `/insurance` Overview | Insurance | 4 | 3 | 3 | 4 | 4 | **3.6** | Calm and well ordered at 1440. Stretches badly at 2560+. The empty month strip and the bracketed average confuse. |
| 62 | `/policies` | Insurance | 4 | 4 | 3 | 3 | 4 | **3.6** | Good register. Two "New policy" buttons, and draft copy on the Current view. |
| 63 | `/renewals` | Insurance | 4 | 4 | 3 | 4 | 3 | **3.6** | Clean. The progress dots have no legend, and urgency is not shown. |
| 64 | `/claims` | Insurance | 4 | 4 | 3 | 4 | 3 | **3.6** | Clear register. The Reserved figure rounds away cents, and Paid shows a dash. |
| 65 | `/claims/[id]` | Insurance | 4 | 4 | 3 | 3 | 4 | **3.6** | Tidy. Every fact is shown two or three times. |
| 66 | `/payroll/runs` | Payroll | 4 | 4 | 3 | 4 | 3 | **3.6** | A tidy register, but "Open" is green and an overdue run looks like any other. |
| 67 | `/reset` (request a link) | Signed out | 4 | 4 | 3 | 4 | 3 | **3.6** | Clear ask. After success the form stays live with no "check your email" state (SO-05). Labels differ from sign-in (SO-16). |
| 68 | `/collections/review/preview` | Collections | 4 | 4 | 4 | 3 | 4 | **3.8** | Clear. Says "No preview yet" twice. |
| 69 | Account menu | Home & shell | 3 | 4 | 4 | 5 | 3 | **3.8** | Works with a mouse. A keyboard user gets no menu behaviour, and items are 38px on a phone. |
| 70 | `/design/templates/dashboard` | Home & shell | 4 | 4 | 4 | 4 | 3 | **3.8** | The queue is "Needs you today" here but "Needs a person today" in Collections, the module it imitates. |
| 71 | Record a claim drawer | Insurance | 4 | 4 | 3 | 4 | 4 | **3.8** | Rebuilt on `Field`. The only validation is a toast that covers the buttons. |
| 72 | `/runs/[id]/position-audit` (empty) | Payroll | 4 | 4 | 4 | 4 | 3 | **3.8** | A clear empty state with a next step, drawn without a card. |
| 73 | AuthLayout frame (all pages) | Signed out | 4 | 3 | 4 | 4 | 4 | **3.8** | Calm, well made and on brand up to 1440; from 1600 up the pitch panel has three left edges (SO-02) and the door is a large white void. Two `<main>` landmarks (SO-03). |
| 74 | `/login?idle=1` | Signed out | 4 | 4 | 3 | 4 | 4 | **3.8** | The right tone now, but it says the 30 minutes twice on one screen (SO-11). |
| 75 | `/reset` (choose a new password) | Signed out | 4 | 4 | 4 | 4 | 3 | **3.8** | Good live rule list. The mismatch error fires on the first keystroke (SO-04). Signed in, there is no way back (SO-17). |
| 76 | `/join/[token]` (valid) | Signed out | 4 | 4 | 3 | 4 | 4 | **3.8** | Name prefilled and rules ticked off live. The weak-password problem is said twice, with symbol lists that disagree (SO-15). The address breaks at its hyphen (SO-14).… |
| 77 | `/join/[token]` (invalid) | Signed out | 4 | 4 | 4 | 4 | 3 | **3.8** | Plain and gives a way out. Built differently from the other error pages (SO-06). |
| 78 | `/auth/complete` | Signed out | 4 | 4 | 3 | 5 | 3 | **3.8** | Good plain-English mapping for known failures. Unknown ones show raw Supabase text (SO-07). |
| 79 | Find anything | Home & shell | 4 | 4 | 4 | 4 | 4 | **4.0** | A strong command box: grouped, keyboard-first, and Tab stays inside. The empty result and the "where this opens" cues are thin. |
| 80 | Toasts | Home & shell | 4 | 4 | 4 | 5 | 3 | **4.0** | Good wording and placement above the tab bar. The phone close button is 24px because of a CSS order bug. They vanish on a timer. |
| 81 | `/design/templates/list` | Home & shell | 4 | 4 | 4 | 4 | 4 | **4.0** | Close to real list pages. The numeric header baseline is off. |
| 82 | `/design/templates/detail` | Home & shell | 4 | 4 | 4 | 4 | 4 | **4.0** | Good record and Needs attention split. |
| 83 | `/design/templates/beside` | Home & shell | 4 | 4 | 4 | 4 | 4 | **4.0** | Clear. |
| 84 | `/design/templates/flow` | Home & shell | 4 | 4 | 4 | 4 | 4 | **4.0** | Clear step map. |
| 85 | `/design/templates/form` | Home & shell | 4 | 4 | 4 | 4 | 4 | **4.0** | Fine. |
| 86 | `/runs/[id]/compare` (empty) | Payroll | 4 | 4 | 4 | 4 | 4 | **4.0** | Good empty state. The pull button now sits in the head with its freshness line. |
| 87 | `/payroll/people` | Payroll | 4 | 4 | 4 | 4 | 4 | **4.0** | The shared People pattern, used properly. |
| 88 | `/payroll/setup` | Payroll | 4 | 4 | 4 | 4 | 4 | **4.0** | The best page in the module: a readiness list, then where each setting lives. It misses the approver address. |
| 89 | `/setup/diagnostics` | Payroll | 4 | 4 | 4 | 4 | 4 | **4.0** | Plain and calm. |
| 90 | `/approve/[token]` | Payroll | 4 | 4 | 4 | 4 | 4 | **4.0** | Code only. A strong single-column page with a bottom line, how it was checked, and one answer. |
| 91 | `/login` | Signed out | 4 | 3 | 4 | 5 | 4 | **4.0** | You see the purpose in a second and the wrong-password message is excellent. Fields are 15px on a phone (SO-01), focus is lost after an error (SO-09), and the… |
| 92 | `/welcome` | Signed out | 4 | 4 | 4 | 5 | 3 | **4.0** | Both states say what happened and what to do. Same error-pattern inconsistency (SO-06). |
| 93 | `/shared/performance` (outside viewer, signed out) | Collections | 4 | 4 | 4 | 5 | 4 | **4.2** | A calm, clear door: email, then a code, read-only said plainly. |
| 94 | Top bar (desktop) | Home & shell | 4 | 4 | 4 | 5 | 4 | **4.2** | Clean ledger header. Find grows with the frame. The account menu is not a real menu. |
| 95 | Idle warning | Home & shell | 4 | 4 | 4 | 5 | 4 | **4.2** | Now on system parts, and it reads well. Tab escapes the dialog. |
| 96 | `/design/templates/reading` | Home & shell | 4 | 4 | 4 | 5 | 4 | **4.2** | Fine. |
| 97 | Skip link and focus | Home & shell | 4 | n/a | 4 | 5 | 4 | **4.3** | The skip link is first and lands on `<main>`. The gold focus ring is visible everywhere it was tried. |
| 98 | Redirects (signed out to protected pages) | Signed out | 4 | 5 | 3 | 5 | 5 | **4.4** | Every protected page tested goes to `/login?next=…` and returns there after sign-in. The page doesn't say why you are there (SO-19). |
| 99 | `/` redirect | Home & shell | n/a | n/a | 5 | 5 | 5 | **5.0** | Goes straight to Home, or to the reviewer's page. |

---

## 10. How this review was done

- **Independence.** Seven section reviewers and a Part 3 verifier each worked from the code, the running app and DESIGN.md / CLAUDE.md. None opened `docs/design-audit/` or the PR descriptions until Parts 1 and 2 were done; only the verifier read them, afterwards. The synthesis spot-checked the most severe findings against `f6db774`: SH-02, SO-01, INS-01, COL-01, PAY-02, PAY-06, CMP-02, COL-05/CMP-01, the fold rule, VER-01, VER-02, VER-04, VER-12, ADM-11. All held; ADM-11's line is `UserTable.tsx:69`. Before publishing, SH-02, SO-01, INS-01, COL-01 and VER-12 were checked again.
- **Runs.**
  - #75 at `f6db774` on port 3075 and main at `28b6f70` on port 3000.
  - Both production builds, against the Supabase TEST project.
  - `RM_ENABLE_POSTING=false`, no SMTP, no Rent Manager / Fingercheck / AppWork credentials.
- **Logins.** Four temporary logins (admin, editor, viewer, reviewer), invite-only, created for this review and deleted afterwards. Test rows the reviewers created (named "Design review …") were deleted or restored.
- **Widths.** 390, 768, 1280, 1440, 1920, 2560 and 3440, full-page, per page. On each page, measured:
  - horizontal overflow;
  - main column width;
  - tap targets under 44px at 390;
  - axe-core at 390 and 1440;
  - page errors.
- **Skills.** Recorded per finding in the section files: impeccable (critique, audit, layout, adapt, distill, clarify, polish), design:design-critique, design:accessibility-review, design:ux-copy, frontend-design, ui-ux-pro-max, playwright, code-review and securitymaxxing:diff (Part 3).
- **Not covered.**
  - Real iOS or Android devices.
  - Screen readers.
  - 200% zoom, dark mode and forced colours.
  - The service-key pages listed in section 1.
  - Anything that would write to Rent Manager or send email (stopped one click short).
