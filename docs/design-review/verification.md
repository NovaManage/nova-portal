# Part 3: checking the redesign's claims (finding prefix VER)

Reviewed commit `f6db774` (the head of #75), compared with `main` at `28b6f70`. This part reads what the redesign says about itself:
- `docs/design-audit/REPORT.md`, `LEDGER.md` and `ACCESSIBILITY.md`;
- the description of PR #75, and its check runs and CI job log, read only;
- the seven section reviews in this folder.

Each claim is then checked with commands, plants and the code. Nothing in the portal was changed. Every test write went to a scratch worktree, which has since been removed.

## Scope and method

- **Trees.**
  - `/home/user/reviewmain` is `main`; `/home/user/review75` is #75. Both servers were up for the whole session (3000 and 3075 answered 200).
  - The enforcement plants ran in a scratch `git worktree` of `f6db774`. Its dev server ran on port 3999 (`next dev --webpack`, because Turbopack refuses a symlinked `node_modules`). The server was stopped and the worktree removed afterwards.
- **Roles.**
  - Static traces cover every role.
  - In the browser: reviewer and admin on 3075, signed in again because their sessions had expired, and signed-out visitors.
- **Pages opened in the browser here:**
  - `/approve/not-a-real-link`, signed out;
  - `/review` and `/review/<id>` as the reviewer;
  - `/payroll/runs` as admin.

  Every other page was covered by the section reviewers. Their files were read in full where this part relies on them.
- **Skills used:**
  - `code-review` (high, on 28b6f70..f6db774). The forked run finished, but its result came back empty, so every code finding below comes from my own trace of the diff.
  - `securitymaxxing:diff`, on the same range. Verdict: safe to merge with follow-ups (see VER-12).
  - The design skills (impeccable, design:accessibility-review, design:ux-copy) are named per finding where a finding judges the design, not just a number.
- **Widths:** this part checks numbers and enforcement, not looks. The layout check ran at all seven widths (390, 768, 1280, 1440, 1920, 2560, 3440) against the scratch server.

## Verdict on each item

| # | Claim checked | Verdict | Evidence |
|---|---|---|---|
| 1 | No logic changed (`lib`, `app/api`, `middleware.ts`, `scripts/sql` untouched; UI changes are presentation only) | **partly** | `git -C /home/user/review75 diff 28b6f70 f6db774 -- lib app/api middleware.ts scripts/sql \| wc -l` → `0`. No changed file has `"use server"`. No `.from/.select/.eq/.order/.limit/.range/.rpc`, `redirect`, `revalidate` or `dynamic` value changed in any `.ts`/`.tsx` (I grepped all 8,947 lines of the UI diff). Props from server pages are unchanged. Every implicit submit button became `<Button type="submit">`, matched label by label, and no file has fewer submit buttons than forms. But there are a few non-visual changes, all listed under VER-11. Each is safe, and one is a real bug fix (the claim status badge). So "presentation only" is not literally true. |
| 2 | The reviewer sees no money | **confirmed (static); runtime blocked** | `ReviewerScreen.tsx`, `ReviewList.tsx`, `PortfolioReference.tsx`, `reviewerView` and `redact.ts` are byte-identical to main. `ReviewerDaily.tsx` and `ConfirmRows.tsx` only swap `<button className="n-link">` for `TextButton`. `/review/[id]/page.tsx:55` and `as-reviewer/page.tsx:49` still pass only `reviewerViewFor(reviewerView(x, …))`. The email rules still go through `gasPlainFor` (`as-reviewer/page.tsx:55`). `reviewerView` (`lib/payroll-exceptions-load.ts:331-355`, unchanged) sends `detail: f.plain ?? f.detail` after `stripExceptions(…, {}, {reviewerPage:true})` masks the untagged text. `test:redact` passes 91 checks on both trees. The only #75 changes on these pages are the error frame when the service key is missing and the loading skeleton. Runtime: the reviewer is sent to `/account` (see Blocked), so no RSC payload could be inspected. |
| 3 | Tests, tsc and build: same results before and after | **confirmed** (but weak evidence) | All 26 suites have exit 0 and identical last lines on both trees (table below). `npx tsc --noEmit` exits 0 with no output on both. The build logs `/home/user/build75.log` and `/home/user/buildmain.log` both say "✓ Compiled successfully" and list routes; neither records an exit code. The suites only test `lib`, which #75 does not touch, so identical output was guaranteed and says nothing about the UI. |
| 4 | The numbers in REPORT.md | **partly** | Most numbers reproduce. Five do not; see VER-08 and the table below. |
| 5 | The enforcement really works | **partly** | `check:design` catches the ordinary cases. It has holes that can be shown: VER-01, VER-02, VER-03. `check:layout` misses error pages and stretched pages (VER-06, VER-07). CI never checks a signed-in page and uploads no screenshots (VER-04, VER-05). The Stop hook works, but skips silently without `node_modules` (VER-13). |
| 6 | The gaps (pending rows, 45 findings, 18 buttons, 13 tables, 22 inline styles) | **partly** | 36 rows are pending, not 38. The 45 findings and 22 inline styles are as stated. There are 14 raw tables, not 13. Most leftovers are justified, but 3 raw buttons are not (VER-09). Add a tenant and the letter preview were opened by the Collections reviewer. The reviewer's filled-in page and the approval link cannot be opened without the service key. |
| 7 | Anything claimed done that isn't | **refuted for several claims** | Money with cents and brackets, New York dates, wording free of gender, 44px on phones, "no capability removed, same clicks or fewer", "one `Chip`" and "CI uploads screenshots" are each contradicted by evidence (VER-04, VER-09, VER-10). |

### Item 3: test results, main vs #75

| Suite | main (exit · last line) | #75 (exit · last line) |
|---|---|---|
| test:fingercheck | 0 · all passed | 0 · all passed |
| test:rm | 0 · all passed | 0 · all passed |
| test:password | 0 · all passed | 0 · all passed |
| test:exceptions | 0 · all passed | 0 · all passed |
| test:register | 0 · all passed | 0 · all passed |
| test:rm-batch | 0 · all passed | 0 · all passed |
| test:rm-session | 0 · all passed | 0 · all passed |
| test:ctsavings | 0 · all passed | 0 · all passed |
| test:collections | 0 · 37 collections checks passed | 0 · 37 collections checks passed |
| test:dashboard | 0 · 11 passed | 0 · 11 passed |
| test:share | 0 · 9 passed | 0 · 9 passed |
| test:scheduler | 0 · all ok | 0 · all ok |
| test:demo | 0 · all passed | 0 · all passed |
| test:next-run | 0 · all passed | 0 · all passed |
| test:engine | 0 · all passed | 0 · all passed |
| test:accrual | 0 · all passed | 0 · all passed |
| test:tubs | 0 · all passed | 0 · all passed |
| test:gl | 0 · all passed | 0 · all passed |
| test:compliance | 0 · all passed | 0 · all passed |
| test:permissions | 0 · all passed | 0 · all passed |
| test:access | 0 · all passed | 0 · all passed |
| test:scope | 0 · all passed | 0 · all passed |
| test:redact | 0 · all passed (91 lines with "passed") | 0 · all passed (91) |
| test:property-links | 0 · All property list checks pass. | 0 · same |
| test:search | 0 · All search checks pass. | 0 · same |
| test:commission | 0 · all passed | 0 · all passed |
| `npx tsc --noEmit` | 0, no output | 0, no output |
| `npm run build` | build log: compiled, routes listed | build log: compiled, routes listed |

### Item 4: the numbers, re-measured

I ran their script (`scripts/design-metrics.mts`) on both trees from each tree's own directory. I also counted independently with grep and node.

| Measure | REPORT before → after | Re-measured before (main) | Re-measured after (#75) | Note |
|---|---|---|---|---|
| legacy.css lines | 1,149 → 0 | 1,149 | file gone (`app/styles` holds only `system.css` and `tokens.css`) | confirmed |
| Legacy classes still used | 65 in 19 files → 0 | 65 / 19 | 0 / 0 | confirmed |
| Inline `style={{}}` | 42 → 0 that set a style (22 left) | 42 | 22, all custom properties only (each listed under item 6) | confirmed |
| Hard-coded colours | 91 → **0** | 91 (90 css, 1 tsx) | **1** (`app/layout.tsx:30`, `themeColor: '#f7f5f1'`, unchanged from main) | the CSS part (90 → 0) holds; the 0 total does not (VER-08) |
| px font sizes | 128 → 0 | 128 | 0 (no `font…px` in any stylesheet but tokens.css; no `fontSize:` in any tsx) | confirmed |
| Files without components/ui | 34 → 22 | 34 | 22 | confirmed |
| Raw `<button>` outside ui | 394 → 18 | 394 | 18 | confirmed |
| Raw `<table>` outside ui | 29 → **13** | 29 | **14** | `app/recs/RecsView.tsx:401` is hidden from `check:design` (VER-01) |
| Pages without a template | 52 → 0 | 52 `template` findings | 0 | confirmed |
| `check:design` findings | 996 → 45 | **936** today (835 under `a…`, 101 under `c…`) | 45 = 12 fixed-width + 18 raw-button + 2 raw-dialog + 13 raw-table | the 996 came from an earlier script; #75 stopped counting breakpoints and comments (said in the PR body), so the baseline can't be reproduced. The 45 holds. |
| Layout checks failing | 115 → 0 | not re-run on main | public pages: 56 checks, 0 failing (scratch server, matches the CI log). Signed-in pages: **could not be run** (VER-05) | partly |
| WCAG A/AA violations (axe) | 0 | — | the section reviewers saw 0 under WCAG rules but found landmark violations (VER-10) | partly |
| `metrics-after.json` (committed) | — | — | says colours 13, px fonts 15, tables 14 | stale; contradicts REPORT (VER-08) |

## Findings

### Broken

**VER-01 · Broken · `check:design` stops seeing raw elements after `accept="image/*"`**
- **Route:** the check itself (`scripts/check-design.mts`, the `code` strip just above the raw-element loop). All widths, all roles.
- **What's wrong:** to skip comments, the check deletes everything matching `/\/\*[\s\S]*?\*\//`. The string `accept="image/*,.pdf"` opens a fake comment that runs to the next real `*/`.
  - In `app/recs/RecsView.tsx`, lines 321–525 are hidden. A node trace printed `block 321 525 "/*,.pdf\" className=\"n-sr\" …"`.
  - So the raw `<table className="n-table cards">` at `RecsView.tsx:401`, and 4 of its 25 `<select>`s, are never examined.
  - On main the same hole made `check:design` count 28 raw tables against the metrics script's 29.
  - Anything placed in that region (a raw button, a select without `.n-select`) passes.
- **Why it matters:** the PR body says the check "no longer counts code comments as raw elements". The fix created a blind spot, and REPORT's "13 raw tables" comes out of that blind spot.
- **Fix:** strip comments with the TypeScript scanner (`ts.createScanner`, which knows strings), or strip only `{/* … */}` and comments at the start of a line. Then add `RecsView.tsx: 1` to `raw-table` in the allowlist, or convert the table. Effort S.
- **Skills:** code-review, securitymaxxing:diff (method). **NEW in #75** (the stripper came in #67/#75).

**VER-02 · Broken · The colour and inline-style rules are easy to slip past**
- **Route:** `scripts/check-design.mts`, the tsx colour loop and `styleObjects`.
- **What's wrong:** I planted one violation at a time in `app/account/page.tsx` in the scratch worktree:

  | Plant | check:design |
  |---|---|
  | `<rect fill="#ff0000" />` | **PASS** (rc 0) |
  | `<rect fill="#00ff00" />` | FAIL (color) |
  | `const sx = { color: "red" }; <p style={sx}>` | **PASS** |
  | `<style>{".x{color:red;font-size:13px}"}</style>` | **PASS** |
  | `styles/extra.css` (outside `app/` and `components/`) | **PASS** |
  | `.n-zz { font-size: 0.8rem; }` in `system.css` | **PASS** |
  | `style={{ color: "var(--ink-500)" }}` | FAIL (inline-style) |
  | `style={{ fontSize: 13 }}` | FAIL |
  | raw `<button>` | FAIL |
  | `app/account/extra.css` | FAIL (css-file) |
  | `width: 300px` in `system.css` | FAIL (fixed-width 13 > 12) |
  | page without `template` | FAIL |

  Why the colour plant passes: the skip test `'#[a-z]|"#[a-z]` meant for anchors also matches every quoted hex colour that starts with a–f. So `"#ff0000"`, `'#abcdef'` and `'#f7f5f1'` are never flagged. The last one is why `layout.tsx:30` passes `check:design` but is counted by `design:metrics`.
- **Why it matters:** REPORT says the check "fails on … colours or px font sizes outside tokens.css". About half of all hex colours are invisible to it, and so are style objects held in a variable, `<style>` blocks, stylesheets outside `app/` and `components/`, and font sizes in rem.
- **Fix:**
  - Skip only `href="#…"` and `id=` contexts, by matching the attribute, not the first letter.
  - Flag `style={identifier}`.
  - Flag `<style` in tsx.
  - Walk the whole repo for `.css`/`.scss` (excluding `node_modules` and `.next`).
  - Flag any `font-size` that is not a `var(--…)` outside tokens.css.

  Effort S.
- **Skills:** code-review. **NEW in #75.**

**VER-09 · Broken · Several "done" claims are contradicted by the code and by the section reviewers**
- **Route:** REPORT "What changed, in short" and "Simplified or removed"; ACCESSIBILITY Operable 1; PR #75 body. All widths, all roles.
- **Money "with cents and brackets":** five UI files still import the legacy `money` from `@/lib/format` (it prints `-$54.00` and returns "—" for null):
  - `app/renewals/shared.tsx:15`, `app/policies/[id]/forms.tsx:5` and `app/policies/[id]/NoteOverview.tsx:5`, found by grep;
  - `RunView.tsx`, `Working.tsx`, `RmPostView.tsx` and `InsightsView.tsx`, per PAY-01.

  Whole dollars still show where the exact amount matters (INS-02: "Reserved $1,235" above "$1,234.50").
- **"New York dates":** COL-02 and PAY-05 still show `11/18/26` (`fmtDay` in `lib/collections.ts`).
- **"Without assuming a gender":** CMP-03 and PAY-03.
- **"Everything pressed is 44px" on phones:**
  - `app/styles/system.css:1477` sets `.n-toast button { min-width: var(--touch) }` inside the phone query.
  - `system.css:1494` then sets `min-width: 24px; min-height: 24px` for every width. Same specificity, later rule wins, so the toast's Dismiss is 24×24 on a phone (SH-02).
  - Also COL-22 (22px stage rows) and the small targets on Administration (76×21, 49×32, 64×32, 13×16).
- **"No capability was removed; each is reachable in the same number of clicks or fewer":** the folded registers at 1280–1599px add a click to reach the next record:
  - COL-10 (case register);
  - ADM-02 (People on Permissions);
  - INS-04 (Policies register);
  - INS-07 (Brokers and Actions moved under the fold on a renewal).
- **"Three copies of TextButton and two of Chip are one each":** `components/payroll/ReviewerDaily.tsx:160` still hand-builds `<span className="n-chip">…<button aria-label="Remove …">`. This is on the reviewer's own page, beside the system `Chip` that has `onRemove`.
- **Why it matters:** REPORT is the record a person will trust when merging. These are the claims a user notices first: money, dates, phone tapping, extra clicks.
- **Fix:** correct REPORT and the PR bodies, or finish the work:
  - `fmtMoney` in those files, then delete `money` from `lib/format.ts` in a separate logic PR;
  - delete the 24px rule at `system.css:1494`;
  - `Chip` in `ReviewerDaily`.

  Effort M.
- **Skills:** impeccable (audit), design:ux-copy, design:accessibility-review. Most are **also on main**. They are Broken here because REPORT claims them fixed. The toast override is **NEW** (SH-02).

### Flaw

**VER-03 · Flaw · "The allowlist may only shrink" quietly compares against itself**
- **Route:** `scripts/check-design.mts`, `atBase()` / `legacyAt()`.
- **What's wrong:** the base is tried in the order `DESIGN_BASE_REF`, then `origin/main`, then `HEAD`. When the base ref does not exist, or does not have the allowlist, it falls back to `HEAD`. I committed a grown allowlist (`raw-button app/account/page.tsx: 1`, plus the button) on a scratch branch:

  | `DESIGN_BASE_REF` | Result |
  |---|---|
  | unset | **pass** (rc 0, "46 allowlisted findings") |
  | `origin/main` | **pass** (main has no allowlist yet) |
  | `origin/does-not-exist` | **pass** |
  | `f6db774` | fail ("allowlist-grew … 0 → 1") |

  Uncommitted growth is caught, because HEAD still holds the old file.
- **Why it matters:** in a local session (the Stop hook sets no `DESIGN_BASE_REF`), and in CI whenever the base is missing or the ref is mistyped, anyone can commit a bigger allowlist and pass. After #67 merges, `origin/main` will have the file and normal PRs into main are protected. A missing ref should fail, not fall back.
- **Fix:**
  - If `DESIGN_BASE_REF` is set but unreadable, fail.
  - Fall back to `git merge-base HEAD origin/main`, never to `HEAD`.
  - Print which base was used.

  Effort S.
- **Skills:** code-review, securitymaxxing:diff. **NEW.**

**VER-04 · Flaw · CI uploads no screenshots**
- **Route:** `.github/workflows/design.yml`, `actions/upload-artifact@v4` with `path: .layout-shots/`.
- **What's wrong:** the job log for check run 133832121260 (PR #75, conclusion success) ends with `##[warning]No files were found with the provided path: .layout-shots/. No artifacts will be uploaded.` The step defaults to `include-hidden-files: false`, and `.layout-shots` is a hidden folder.
- **Why it matters:** REPORT says "CI uploads only the signed-out pages and the invented-data template pages". It uploads nothing, so a reviewer of a later PR has no pictures.
- **Fix:** add `include-hidden-files: true`, or write to `layout-shots/` (and add that to `.gitignore`). Effort S.
- **Skills:** code-review. **NEW.**

**VER-05 · Flaw · CI's "/design" check is really the sign-in page, and no signed-in page is checked in CI**
- **Route:** `scripts/check-layout.mts` (`PUBLIC_PAGES` includes `/design`) and `design.yml`.
- **What's wrong:**
  - `/design` is not public: `middleware.ts:46-54` sends a signed-out visitor away. `curl` on 3999 and 3075 gives `307 → /login?next=%2Fdesign`. The CI log prints "✓ /design @390 … @3440", but those 7 checks measured `/login`.
  - The CI env shows `PORTAL_TEST_EMAIL:` empty, followed by the warning that `/design` and the templates were not checked. So on #75, CI checked 7 distinct signed-out pages and no signed-in page.
  - Even with the secrets set, CI runs `--templates`, which checks only `/design` and its 7 examples, never the 60 working pages.
  - Locally, `check:layout` launches Chromium without the proxy, so in this sandbox it cannot sign in to the test project. I could not re-run the signed-in layout numbers.
- **Why it matters:** the "0 failing on all 60 signed-in pages" (PR #75 checklist) was taken once, on one machine, and is not re-checked by anything that runs on a pull request.
- **Fix:**
  - Drop `/design` from `PUBLIC_PAGES`, or fail when the final URL differs from the requested one.
  - Set the repository secrets against a **test** project (see VER-12).
  - Let `chromium.launch` take `HTTPS_PROXY`, so it runs behind a proxy.

  Effort S–M.
- **Skills:** code-review. **NEW.**

**VER-06 · Flaw · `check:layout` passes a page that crashed or is a 404**
- **Route:** `scripts/check-layout.mts`, `main()`. It records `status` but `ok` is only `problems.length === 0`.
- **What's wrong:**
  - Plant: a `throw new Error("boom")` in `LoginForm.tsx`. Result: rc 0, every width ✓.
  - A missing record renders the 404 inside a 200 stream: `/approve/not-a-real-link` returns 200 with digest `NEXT_HTTP_ERROR_FALLBACK;404`. So a "not found" page also passes.
  - Pages that need the service key (`/review`, `as-reviewer`) pass in the same way.
- **Why it matters:** "0 failing" can include pages that show the error screen.
- **Fix:** fail when `status >= 400`, when the page holds the error boundary's or not-found's marker (for example a `data-error-page` attribute on `app/error.tsx` and `not-found.tsx`), or when the final URL differs from the requested one. Effort S.
- **Skills:** code-review. **NEW.**

**VER-07 · Flaw · `check:layout` catches pages that are too narrow, not pages stretched too wide, and checks only one kind of record**
- **Route:** `scripts/check-layout.mts`, `measure()`.
- **What's wrong:**
  - The 60% rule is a minimum, and only for working templates. A page that stretches to 2,200px passes. The section reviewers found several: INS-12 (`/insurance` at 2560), CMP-05 (By property) and ADM-03 (thin tables at 3440).
  - The 560px record rule looks only at `.n-detail > .n-detail-main`. A record built on `.n-beside`, `.n-split-record` or a flow is never measured. The squeezed renewal that the PR says the check "caught" was fixed by moving the record into the Detail parts.
  - Declaring `template="form"` or `"reading"` exempts a page from the width rule altogether.
  - A full-window red `position: fixed` overlay (plant) passes.
- **Why it matters:** the layout regressions the section reviewers found would not be caught by the check that REPORT presents as the guarantee.
- **Fix:**
  - Add a maximum line length for a working row (for example, a row's title and its action no more than ~1,200px apart).
  - Run the record rule on `.n-split-record` and `.n-flow-main`.
  - Flag fixed elements that cover more than half the window.

  Effort M.
- **Skills:** impeccable (layout), code-review. **NEW.**

**VER-12 · Flaw · CI will sign a real account in to the live portal**
- **Route:** `design.yml` steps "Build" and "Start the portal"; `next.config.js:21-22` (committed: `NEXT_PUBLIC_SUPABASE_URL` is the live project `yxdyedbtbedeewjqigwb`).
- **What's wrong:**
  - CI builds and starts the portal against the live database.
  - REPORT's "Next steps for a person" asks someone to add `PORTAL_TEST_EMAIL` / `PORTAL_TEST_PASSWORD` as repository secrets. Once they do, every same-repo pull request signs that account in to production, loads `/design`, and screenshots it.
- **What limits the risk:** the workflow uses `pull_request`, not `_target`, so forks get no secrets, and it has `contents: read`.
- **Why it matters:** CLAUDE.md: "Correctness and privacy come before speed". A CI job should not hold a production login.
- **Fix:** build in CI with `NEXT_PUBLIC_SUPABASE_URL` / `…ANON_KEY` overridden to a test project. Make `next.config.js` read `process.env` first. Effort S.
- **Skills:** securitymaxxing:diff. **NEW.**

### Polish

**VER-08 · Polish · REPORT's numbers are a little better than the facts**
- **What's wrong:**
  - **Colours:** "0" is really 1 (`layout.tsx:30` `themeColor`). It is unavoidable in a meta tag, and the same as on main, but it should be said.
  - **Raw tables:** "13" is really 14 (VER-01).
  - **Pending ledger rows:** REPORT and the task say "38"; there are **36**. `grep pending` matches 37 table rows, and one is `PermissionEditor.tsx`, whose purpose text says "A pending change"; its widths are all checked.
  - **"242 rows, all done":** 36 of those rows were "audited from code only".
  - **`check:design` before:** "996" can't be reproduced; the current script gives 936 on main.
  - **The committed `docs/design-audit/after/metrics-after.json`** (last changed in `9526e5e`) still says colours 13, px fonts 15. REPORT's "after" column doesn't match the file it points to.
- **Why it matters:** small, but REPORT presents itself as the proof.
- **Fix:** run `npm run design:metrics -- --write docs/design-audit/after/metrics-after.json` on the final tree and copy the figures from it. Effort S.
- **Skills:** code-review. **NEW** (docs only).

**VER-10 · Polish · "0 axe violations" holds only for the WCAG-tagged rules**
- **What's wrong:** ACCESSIBILITY.md ran axe with the WCAG 2.0/2.1 A and AA tags only. With axe's default rules, the section reviewers found:
  - `landmark-main-is-top-level`, `landmark-no-duplicate-main` and `landmark-unique` on every signed-out page (`app/layout.tsx:87` `<main>` around `AuthLayout.tsx:28`'s `<main>`; signed-out.md);
  - `landmark-unique` ×3 and `landmark-complementary-is-top-level` ×2 on `/design` at 1440 (home-and-shell.md).
- **Why it matters:** a nested `<main>` is a real screen-reader problem, even though WCAG A/AA tags don't flag it.
- **Fix:** say "0 WCAG A/AA violations (best-practice rules not run)", and fix the nested `<main>`. Effort S.
- **Skills:** design:accessibility-review. **NEW** for the nested main on signed-out pages (see signed-out.md).

**VER-11 · Polish · Non-visual changes inside "presentation only" files (all safe)**

These are listed so that "no logic changed" can be read exactly. Each was read in context.

| File:line | Change | Safe? |
|---|---|---|
| `app/claims/status.ts` (new), `app/claims/[id]/page.tsx`, `PolicyRecord.tsx:18` | The status words and tones moved out of the `'use client'` `ClaimForm`. On main, the server-rendered claim head imported them from a client module, got references instead of the objects, and the badge fell back to "open". | Safe. It is a **bug fix**, which REPORT doesn't mention. |
| `app/claims/[id]/ClaimRecord.tsx:102` | "Paid" with no amount recorded now reads `$0.00` (was "nothing yet"). The page head still adds "nothing yet". | Safe, but "not recorded" and "zero" now look the same in the details card (CLAUDE.md: "Zero is a value, not an absence"). Suggest `<Money value={0} />` plus `n-sub` "nothing yet". |
| `app/claims/[id]/ClaimRecord.tsx:186-205` | "Edit the claim" and "Log a call or email" moved from the Actions card to the card heads (`:94`, `:119`). The Actions card shows only for `canDelete`. | Safe: same `canEdit` gates. |
| `app/collections/cases/[id]/CaseView.tsx:217` | Undo in the Actions card only when `st === 'closed'`. An open case keeps Undo in the step card's foot (`:157`, `:164`) and on the Activity tab (`:404`). | Safe; deliberate (REPORT "Three Undo controls"). |
| `app/collections/review/page.tsx:56-57` | The lede no longer says the run day ("on the {review_day}th, or the Monday after … or a Friday") or "Nova does not serve them a NTQ". | Safe; the rule is lost from this page (it is said on the preview page). |
| `app/login/page.tsx` → `LoginForm.tsx` | The page became a server wrapper with `metadata`; the form logic moved unchanged (diffed: only copy and the alert's tone changed). | Safe. |
| `app/reset/ResetForm.tsx` | New `recovered` state, used only for copy. A hidden read-only `username` input so password managers save against the right address. The form submits from state, not FormData. | Safe. |
| `app/auth/complete/page.tsx`, `app/reset/page.tsx` | Suspense fallback `null` → a "Signing you in…" / "One moment…" screen; `robots: noindex` on token pages. | Safe. |
| `components/ui/DataTable.tsx` | Row click ignored inside `[role=menu], [role=menuitem]`. | Safe; a fix. |
| `components/Shell.tsx` | Skip link added; `<main tabIndex={-1}>`; the More sheet uses `useDialog`. | Safe. |
| `components/ui/TextButton.tsx` | `type="button"` by default. Raw `<button className="n-link">` without a `type` inside forms (for example in `FingercheckBar.tsx` and `EmployeesView.tsx`) no longer submits by accident. | Safe; a fix. |
| `app/design/templates/[template]/page.tsx` | New route. Behind sign-in (`middleware.ts:46-54`), checks the parameter against a fixed list, invented data only. | Safe. |

- **Skills:** code-review, securitymaxxing:diff. **NEW.**

**VER-13 · Polish · The Stop hook works, but skips silently and only runs `check:design`**
- **Route:** `.claude/settings.json`, second Stop hook.
- **What's wrong:** simulated with `CLAUDE_PROJECT_DIR=<scratch>`:

  | Case | Exit |
  |---|---|
  | Clean tree | 0 |
  | Raw `<button>` planted | **2**, with the failure and "fix the pages (DESIGN.md) before finishing" on stderr |
  | Same violation with `node_modules` moved away | **0**, no message |
  | `CLAUDE_PROJECT_DIR` unset | 0 |

  The hook does not run `check:layout`, `tsc` or the build.
- **Why it matters:** a fresh cloud session without `npm ci` is not checked, and nothing says so.
- **Fix:** print "check:design skipped: run npm ci" to stderr before `exit 0`. Effort S.
- **Skills:** code-review. **NEW.**

**VER-14 · Polish · The leftovers: which are justified**

18 raw buttons:
- **Justified (shell or system internals):** `FindAnything.tsx:42,159`, `TopBar.tsx:68,80`, `Shell.tsx:79,98`, `Toast.tsx:33`, `PasswordField.tsx:29`. These are the system's own parts living outside `components/ui`. Moving them into `components/ui` would make that true in code.
- **Justified:** `TubsView.tsx:300`, a photo thumbnail button. `DashboardView.tsx:250,255`, the expand and sort controls of a tree table that `DataTable` can't draw.
- **Not justified:**
  - `RunGuide.tsx:699-700`, a Yes/No pair with `aria-pressed`. That is exactly `Seg`.
  - `ReviewerDaily.tsx:160`, a hand-made `n-chip` remove button. That is `Chip onRemove` (VER-09).
  - `DesignGallery.tsx:134,238` (`n-link arrow`) and `:320-321` (link-list rows). The gallery shows the hand-made version of parts that exist: `TextButton arrow` and `RowButton`.

13 (really 14) raw tables, all `n-table`:
- **Justified:** the typed-field grids and side-by-side comparisons in Insurance (`FinancePanel.tsx:306,408`, `NoteOverview.tsx:149,242,292`, `PolicyRecord.tsx:1216,1375,1484`, `forms.tsx:57,490`, `RenewalFlow.tsx:769,932`) and the tree table in `DashboardView.tsx:268`.
- **Not listed anywhere:** `RecsView.tsx:401` (`n-table cards`). It looks like an ordinary list and could be `DataTable`.

22 inline styles: all set only a custom property (`--w`, `--x`, `--h`, `--i`, `--c`, `--n-bar-h`) from data, so they are justified. The exceptions are the 4 in `DesignGallery.tsx` (100, 364, 518, 540), which are constants and could be classes. Nothing to fix there.

12 fixed widths, all in `system.css`:

| Line | Rule |
|---|---|
| 307 | `.n-toolbar .n-search` 360px |
| 308 | `.n-toolbar .n-select` 240px |
| 464 | `.n-menu` min 220px |
| 612 | `.n-auth-pitch` 540px |
| 621 | `.n-auth-card` 380px |
| 748 | `.n-findbox` 620px |
| 805 | `.n-fresh` 360px |
| 1293 | `.n-field-narrow` 260px |
| 1315 | `.n-maxw` 640px |
| 1346 | `.n-measure-sm` 330px |
| 1434 | `.n-auth-place > *` 620px |
| 1437 | `.n-standalone.reading .n-standalone-main` 1180px |

Each is a reasonable component measure, but each is a bare number in the system instead of a `--measure-*` token in `tokens.css`. That is why they are allowlisted rather than fixed.

- **Fix:** `Seg` in RunGuide; `Chip` in ReviewerDaily; `TextButton`/`RowButton` in the gallery; `--measure-sm/md/lg` tokens. Effort S.
- **Skills:** impeccable (audit, distill), frontend-design:frontend-design. **NEW** (leftovers of #75).

**VER-15 · Polish · A wrong approval link shows the signed-in 404 to someone who is signed out**
- **Route:** `/approve/not-a-real-link`. 1440, signed out (the approver).
- **What's wrong:** the page says "This page isn't here … Use Find anything at the top to look up a policy, case, run or person. **Go to Home**". The visitor is not signed in: there is no Find anything, and Home sends them to the sign-in page. Main shows the same words, so this is not new; #75 only narrows it into a reading card (`n-card n-reading`).
- **Why it matters:** the owner who approves payroll is the one person who only ever sees this page from an email.
- **Fix:** a `Standalone` not-found for `/approve/*`: "This approval link no longer works. The office sends a fresh one when the figures change." (same as PAY-24). Effort S.
- **Skills:** design:ux-copy. **Also on main.**

## Scorecard (the screens opened in this part)

| Page | Look | Layout | Clarity | Simplicity | Consistency | Avg | One-line verdict |
|---|---|---|---|---|---|---|---|
| `/approve/not-a-real-link` (signed out) | 3 | 4 | 2 | 3 | 3 | 3.0 | Clean card, wrong words for a signed-out owner (VER-15). |
| `/review`, `/review/<id>` (reviewer, no service key) | 2 | 3 | 1 | 3 | 2 | 2.2 | Silently lands on My account; the new "Reviews cannot be opened" alert never shows (as in SH-16 and PAY). |
| The enforcement (check:design, check:layout, CI, hook) as a product | 3 | n/a | 3 | 4 | 3 | 3.3 | Good bones, and it catches the ordinary cases, but holes that can be demonstrated (VER-01 to 07). |

Every other page is scored in the section files.

## Part 2: the enforcement workflow, as a developer would meet it

1. A developer adds a page with a raw button and a hex colour `#c0392b`, then commits.
   - Locally, the Stop hook runs `check:design`. The button fails (exit 2). The colour passes (VER-02).
   - Friction: the message names the rule and the line, which is good. It never mentions the colour.
2. To pass, they add the button to `design-allowlist.json` and commit.
   - Locally with no `DESIGN_BASE_REF`, it passes (VER-03), until `origin/main` holds the file.
3. They open a pull request.
   - CI runs `check:design` with `DESIGN_BASE_REF=origin/<base>`. Once the base has the allowlist, the growth is caught.
   - CI then runs `check:layout` on 7 signed-out pages (one of them twice, VER-05). Their new signed-in page is never loaded.
   - No screenshots are attached (VER-04).
4. The reviewer reads "design ✓" on the pull request.
   - Friction: a green check that never loaded the new page.

Clicks are not the measure here. The point is that 2 of 4 steps give false confidence.

## Blocked: needs service key

- `/review`, `/review/[id]`: the reviewer's filled-in page and its RSC payload. The static proof is in item 2. The runtime check of what a reviewer's browser receives needs the key.
- `/payroll/runs/[id]/as-reviewer`: the office's preview of the reviewer page and email.
- `/approve/[token]` with a real token: The approver's page. Opening one also records it as opened.
- The 9 Payroll ledger rows pending "needs the service key": `ReviewList`, `review/[id]/page`, `ConfirmRows`, `PortfolioReference`, `ReviewerDaily`, `ReviewerScreen`, `ApproveView`, and the approve page, among others.

## Not covered, and why

- **Signed-in `check:layout`:** `check-layout.mts` launches Chromium without a proxy, so it cannot reach the test Supabase project to sign in here. The "0 of 60 signed-in pages failing" claim is unverified (VER-05).
- **`npm run build` was not re-run:** I relied on `/home/user/build75.log` and `/home/user/buildmain.log`, as allowed. Both show a successful compile, but neither records an exit code.
- **The 60% rule:** not exercised with a plant, because it applies only to working pages from 1920 and up, which are signed-in pages (see above).
- **Add a tenant and the letter preview:** opened by the Collections reviewer (collections.md: Add a tenant drawer scored 3.4; the letter frame stops ~150px short of the drawer footer). Not reopened here. Batch served needs a PDF upload, which writes, so it was not opened.
- **Screen-reader pass:** not available in this environment (as in ACCESSIBILITY.md).
- **The `code-review` skill:** it ran, but returned no text, so its findings are not part of this file.
