# Design review: signed-out pages

Independent review of the redesign at #75 head `f6db774` (port 3075) against `main` `28b6f70` (port 3000), both on the TEST Supabase project. Finding prefix **SO**.

## Scope and method

- **Pages:** `/login` (plus `?idle=1`, `?next=`, and the `#error=` fragment states), `/reset` (request a link, `?used=1`, `?ready=1`, and the "choose a new password" half seen signed in), `/reset/[token]` (before and after the button is pressed, with a bogus token and with a real token row), `/join/[token]` (valid, expired, unknown, weak password, mismatch while typing, mismatch on submit, submit), `/welcome` (signed out and signed in), `/auth/complete` (no parameters, bad `?code=`, broken `#access_token`, expired-link fragment), the shared `AuthLayout` / `AuthNote` frame (`components/ui/AuthLayout.tsx`, `app/styles/system.css` "SIGNED-OUT FRAME" and "AUDIT ADDITIONS: Signed-out"), the sign-in error messages (`lib/auth-words.ts`), and redirects for signed-out visitors (`/`, `/home`, `/payroll`, `/insurance?tab=policies`, `/review`, `/collections`, `/account`, `/design`, an unknown path, `/shared/performance`, `/approve/<bogus>`).
- **Roles:** none (signed out) for all pages; `review-viewer` and `review-admin` for the sign-in-and-return flow; `review-viewer` to see `/welcome`, `/reset` and `/join` while signed in.
- **Widths:** full-page captures of the 6 base routes at 390, 768, 1280, 1440, 1920, 2560 and 3440 on #75; 390 and 1440 (plus 1920 and 3440 for `/login`) on main. Every interactive state at 390 and 1440 on #75. Keyboard tab order and focus rings at 390 and 1440. Computed sizes and colours of the text and controls on both trees. axe-core at 390 and 1440 on every base route, both trees.
- **Test data:** I created two invitations (one valid with a long name, one expired) and three `password_reset_links` rows whose link pointed back at `/auth/complete` with an expired-link fragment, all named "Design review". All five rows were deleted at the end. I checked that no auth user or profile was created.
- **Skills used:** impeccable (critique, audit, layout, adapt, clarify and polish lenses), design:design-critique, design:accessibility-review, design:ux-copy, frontend-design:frontend-design, ui-ux-pro-max:ui-ux-pro-max. Each finding lists the ones it relied on.

**Overall verdict.** The signed-out pages were already the most finished part of the portal on main, and #75 changes little here. Most changes are real improvements: every page now has its own tab title, "Forgot your password?" and Show/Hide are 44px targets (they were 22px and 38px on main), the frame has one `h1` instead of two, the idle notice uses the information tone instead of the warning tone, a join that succeeds no longer shows a red "error", and the loading fallbacks are no longer blank. There is one regression on wide screens (SO-02), and one Broken item that #75 half-fixed: it added the 16px phone field rule, but these pages override it (SO-01). The rest is debt carried over from main: two `<main>` landmarks, inconsistent error pages, a reset-request success state that leaves the form live, raw Supabase text, and focus dropped after an error.

## Page scorecard (#75)

| Page | Look | Layout | Clarity | Simplicity | Consistency | Avg | One-line verdict |
|---|---|---|---|---|---|---|---|
| AuthLayout frame (all pages) | 4 | 3 | 4 | 4 | 4 | 3.8 | Calm, well made and on brand up to 1440; from 1600 up the pitch panel has three left edges (SO-02) and the door is a large white void. Two `<main>` landmarks (SO-03). |
| `/login` | 4 | 3 | 4 | 5 | 4 | 4.0 | You see the purpose in a second and the wrong-password message is excellent. Fields are 15px on a phone (SO-01), focus is lost after an error (SO-09), and the placeholder reads as a filled-in value (SO-12). |
| `/login?idle=1` | 4 | 4 | 3 | 4 | 4 | 3.8 | The right tone now, but it says the 30 minutes twice on one screen (SO-11). |
| `/reset` (request a link) | 4 | 4 | 3 | 4 | 3 | 3.6 | Clear ask. After success the form stays live with no "check your email" state (SO-05). Labels differ from sign-in (SO-16). |
| `/reset` (choose a new password) | 4 | 4 | 4 | 4 | 3 | 3.8 | Good live rule list. The mismatch error fires on the first keystroke (SO-04). Signed in, there is no way back (SO-17). |
| `/reset/[token]` | 4 | 4 | 3 | 3 | 3 | 3.4 | It explains mail scanners to the person. On failure the button label hedges, then a second red error follows on the next page (SO-08). |
| `/join/[token]` (valid) | 4 | 4 | 3 | 4 | 4 | 3.8 | Name prefilled and rules ticked off live. The weak-password problem is said twice, with symbol lists that disagree (SO-15). The address breaks at its hyphen (SO-14). The mismatch line nags early (SO-04). |
| `/join/[token]` (invalid) | 4 | 4 | 4 | 4 | 3 | 3.8 | Plain and gives a way out. Built differently from the other error pages (SO-06). |
| `/welcome` | 4 | 4 | 4 | 5 | 3 | 4.0 | Both states say what happened and what to do. Same error-pattern inconsistency (SO-06). |
| `/auth/complete` | 4 | 4 | 3 | 5 | 3 | 3.8 | Good plain-English mapping for known failures. Unknown ones show raw Supabase text (SO-07). |
| Redirects (signed out to protected pages) | 4 | 5 | 3 | 5 | 5 | 4.4 | Every protected page tested goes to `/login?next=…` and returns there after sign-in. The page doesn't say why you are there (SO-19). |

## Findings

### Broken

**SO-01 · Broken · Signed-out fields are 15px on a phone, so iOS zooms into the autofocused field on load**
- Page: `/login`, `/reset`, `/reset` (new password), `/join/[token]`. Width 390 (all widths up to 900). Role: none.
- What's wrong: DESIGN.md:175 says "On a phone controls are 16px so iOS doesn't zoom". #75 added the token (`tokens.css:74` `--text-field-touch: 16px`) and the phone rule (`system.css:594` `.n-input … { font-size: var(--text-field-touch) }`, specificity 0,1,0). The door's own rule `system.css:625` `.n-auth-card .n-input { height: 44px; font-size: var(--text-lg); }` has specificity 0,2,0, so it wins. Measured at 390: the email field computes to 15px on #75 (15px on main too). `/login` autofocuses the email field (`LoginForm.tsx:77`), `/reset` autofocuses its field (`ResetForm.tsx:118`), and the new-password field is autofocused (`ResetForm.tsx:110`). So on an iPhone, Safari zooms in the moment the page loads and the person has to pinch back out. These are the pages used most often on a phone: links from email are opened there.
- Why it matters: it breaks a DESIGN.md rule, on the first screen everyone sees. The fix #75 intended has no effect on exactly the pages that need it most.
- Fix: inside the existing `@media (max-width: 900px)` block for `.n-auth` (system.css:629-634), add `.n-auth-card .n-input { font-size: var(--text-field-touch); }`. Or keep `--text-lg` only from 901px up. Effort S.
- Skills: impeccable (adapt, audit), ui-ux-pro-max (touch and interaction), design:accessibility-review.
- New in #75? Also on main (15px). On #75 it now contradicts the rule #75 added.

### Flaw

**SO-02 · Flaw · REGRESSION: from 1600px up the pitch panel has three different left edges**
- Page: every signed-out page. Widths 1920, 2560, 3440. Role: none.
- What's wrong: #75 added `system.css:1431-1435` (`@media (min-width:1600px) { .n-auth-place { align-items:center } .n-auth-place > * { width:100%; max-width:620px } }`). Two more specific rules override it: `.n-auth-place .n-auth-logo { width:168px }` keeps the logo at 168px, so it is centred; `.n-auth-place .n-auth-pitch { max-width:540px }` makes the pitch a 540px centred column; and the footer is a 620px centred column. At 1920 the logo's left edge is about 448px, the headline about 263px and the footer about 223px: three edges stacked on top of each other. At 3440 it is the same, smaller. On main the logo, headline, module grid and footer all share one 72px left edge (main `login@1920`), which is what DESIGN.md:369 ("the pitch sits centred in its half at 620px") seems to intend: one centred column, not three.
- Why it matters: the first thing every user sees on a desktop monitor looks unaligned and unfinished. This is the kind of detail a Linear or Stripe sign-in never gets wrong.
- Fix: centre one 620px column and keep everything inside it left-aligned. Either give `.n-auth-place` `padding-inline: max(72px, calc((100% - 620px) / 2))` and drop `align-items:center` and the `> *` rule, or wrap the three children in a `.n-auth-place-inner` (max-width 620, `margin-inline:auto`, flex column) and add it to `AuthLayout.tsx`. Remove the pitch's 540 cap above 1600, or apply it to the headline only. Effort S.
- Skills: impeccable (layout, critique), frontend-design, design:design-critique.
- New in #75? **New.**

**SO-03 · Flaw · Two `<main>` landmarks on every signed-out page**
- Page: all 6 routes. Widths: all. Role: none.
- What's wrong: `app/layout.tsx:87` wraps signed-out pages in `<main>{children}</main>`, and `AuthLayout.tsx:28` renders `<main className="n-auth-door">` inside it. axe reports `landmark-main-is-top-level`, `landmark-no-duplicate-main` and `landmark-unique` at 390 and 1440 on every route, on both trees. A screen-reader user's "jump to main" lands on the outer wrapper, which also contains the pitch panel, not on the form.
- Why it matters: landmark navigation is how screen-reader users skip to the form, and it is broken on the front door.
- Fix: change the signed-out branch in `app/layout.tsx` to a plain `<div>` or fragment, since `AuthLayout` and `Standalone` already provide `main`. This is a shared shell file, so check that every signed-out page renders through `AuthLayout` or `Standalone`. Effort S.
- Skills: design:accessibility-review, impeccable (audit).
- New in #75? Also on main.

**SO-04 · Flaw · "The two passwords don't match" fires on the first keystroke of the second field**
- Page: `/join/[token]`, `/reset` (new password). Widths: all. Role: none or the recovering user.
- What's wrong: `JoinForm.tsx:78` and `ResetForm.tsx:112` render `<p className="n-error-line" role="alert">The two passwords don't match.</p>` whenever `pw2 && pw !== pw2`. That is true from the first character typed into "Type it again". Captured in `join-mismatch-typing@390`: the red line appears under a field the person is still typing in, and because it has `role="alert"` a screen reader interrupts on every keystroke until the two match.
- Why it matters: it scolds someone who is doing nothing wrong. Premature validation is the commonest form-UX complaint.
- Fix: show it only after the second field loses focus, or once `pw2.length >= pw.length`. Use `Field`'s error slot with `aria-invalid` on the input (DESIGN.md:175 "an error replaces the hint… with aria-invalid") instead of a free `role="alert"` paragraph. Effort S.
- Skills: design:ux-copy, ui-ux-pro-max (forms and feedback: inline validation), design:accessibility-review.
- New in #75? Also on main. #75 only hides it while the top alert is showing.

**SO-05 · Flaw · Asking for a reset link "succeeds" but leaves the form live, with no "check your email" state**
- Page: `/reset`. Widths: all. Role: none.
- What's wrong: `ResetForm.tsx:104` shows `msg` as an ok `Alert` ("If that address has an account, a reset link is on its way.", `lib/actions.ts:2152`) above the same live email field and "Email me a reset link" button (`ResetForm.tsx:116-123`). Nothing tells the person to go to their inbox, which address it went to, or how long to wait. The button invites pressing again, and the server silently stops after 3 links in 15 minutes (`actions.ts:2180`) while still saying "on its way". I could only see the failure state here (see Blocked); this is traced from the code.
- Why it matters: this is the moment of highest anxiety on the signed-out side. Someone who presses again three times gets a fourth "on its way" and no email.
- Fix: on `ok`, replace the form with a confirmation state in the door: h1 "Check your email", a line that names the address ("If **x@novamanage.com** has an account, we've sent a link. It works once and lasts an hour."), a quiet `.n-auth-aside` with "Use a different address" and "Back to sign in". Offer "Send another" only after about a minute. Effort M.
- Skills: impeccable (clarify, critique), design:ux-copy, design:design-critique.
- New in #75? Also on main.

**SO-06 · Flaw · The five "something went wrong with your link" screens use four different patterns and wordings**
- Page: `/join/[token]` invalid, `/welcome` signed out, `/auth/complete` error, `/reset/[token]` after pressing, `/reset?used=1`. Widths: all. Role: none.
- What's wrong:
  - Join invalid (`JoinForm.tsx:54-60`): h1 that names the problem, grey paragraph, no Alert, button, aside link.
  - Welcome (`welcome/page.tsx:27-31`): h1 that names the problem, grey paragraph, button.
  - Auth complete (`CompleteAuth.tsx:84-86`): h1 "That link didn't work", then a red Alert, then a button.
  - Reset handoff (`ResetHandoff.tsx:24-35`): a neutral h1 "Reset your password", then a red Alert, then a small grey `n-sub` paragraph, then a button.
  - `/reset?used=1`: a normal page with a red Alert at the top.

  The same event is also worded differently: "That link has already been used or has expired" / "This link has already been used, or it is more than an hour old" / "That link was already used" / "It may have expired, been used already, or been withdrawn".
- Why it matters: a person bouncing through these pages (and the reset flow can show two of them in a row, see SO-08) sees each one invent its own layout. "Consistent terms" is a CLAUDE.md copy rule.
- Fix: add one `AuthProblem` part next to `AuthNote` in `components/ui/AuthLayout.tsx`: an h1 that says what happened, one plain paragraph with the way out, one primary `LinkButton`, and an optional `.n-auth-aside`. Choose one: either the h1 carries the problem and there is no red Alert (the join and welcome style, which reads calmer), or always an Alert. Pick one sentence for "used or expired" and use it everywhere. Document it in DESIGN.md and add it to `/design`. Effort M.
- Skills: impeccable (critique, clarify), design:design-critique, design:ux-copy.
- New in #75? Also on main.

**SO-07 · Flaw · Unknown auth errors are shown as raw Supabase text**
- Page: `/login` with an error fragment, `/auth/complete`. Widths: all. Role: none.
- What's wrong: `LoginForm.tsx:47` and `CompleteAuth.tsx:39` show `error_description` from the URL verbatim, and `CompleteAuth.tsx:61` shows `error.message` for any code-exchange failure it doesn't recognise. Seen on #75 `/login#error=server_error&error_description=Database+error+saving+new+user`: a red alert that says only "Database error saving new user". `signInWhy`, `linkWhy` and `newPasswordWhy` all fall back to the raw message (`auth-words.ts:34,51,76`).
- Why it matters: developer text on the front door doesn't tell anyone what to do. The file's own header says it exists to stop this.
- Fix: run the fragment through `linkWhy`. Make the fallbacks plain ("That link couldn't be used. Ask for a new one.", "Something went wrong signing in. Try again in a minute; if it keeps happening, tell an administrator."), and keep the raw text for `console.error` only. Effort S.
- Skills: design:ux-copy, impeccable (clarify).
- New in #75? Also on main.

**SO-08 · Flaw · The reset-link handoff explains plumbing, hedges on failure, then shows a second error page**
- Page: `/reset/[token]` then `/reset?used=1`. Widths: all. Role: none.
- What's wrong:
  - Before the press, `ResetHandoff.tsx:26` says: "Press the button to go on. The link is used only at that point, so a mail scanner can't use it up before you get here." (seen at 1440). That is the implementation explained to the user.
  - After a failed press: a red Alert, a grey "you may still be able to choose your password. If not, the next page lets you ask for a fresh one", and a two-outcome button label "Choose my password, or get a new link" (lines 30-35).
  - That button goes to `/reset?used=1`, which opens with a second red Alert: "That link was already used, and each one works only once…" (`ResetForm.tsx:101-103`). One event, two consecutive error screens.
- Why it matters: the person came to do one thing. They get a security lecture, then a maybe, then the same bad news again.
- Fix:
  - Before the press: "Continue to choose a new password for your Nova account." Keep the scanner reason in the code comment only.
  - On failure: send them straight to `/reset?used=1`, which already shows the password form if this browser still holds the session and the request form if not. Drop the handoff's own error screen.
  - On `/reset?used=1`: use the calmer SO-06 pattern.

  Effort S.
- Skills: design:ux-copy, impeccable (clarify, distill), ui-ux-pro-max.
- New in #75? Also on main (the handoff changed only 4 lines).

**SO-09 · Flaw · After a failed sign-in by click, focus drops to `<body>`**
- Page: `/login` (also every `Button busy` in the door). Widths: all. Role: none.
- What's wrong: `Button` sets `disabled` while busy (`components/ui/core.tsx:32`), so the focused submit button loses focus. Measured on #75: after clicking Sign in with a wrong password, the error appears after about 1.9s and `document.activeElement` is `BODY`. The Alert is announced (it has `role="alert"`), but a keyboard user has to tab back in from the top to fix the password.
- Why it matters: WCAG 2.4.3 (focus order) and plain efficiency. The next action is always "retype the password".
- Fix: on a `signInWhy` error, focus the password input and select its text (pass a ref through `PasswordField`). For busy buttons across the system, consider `aria-disabled` plus ignoring clicks, instead of the `disabled` attribute. Effort S.
- Skills: design:accessibility-review, ui-ux-pro-max (focus management).
- New in #75? Also on main.

### Polish

**SO-10 · Polish · The form floats to a different height on each page of the same flow**
- Page: all. Widths: 1280 and up. What's wrong: `.n-auth-door { align-items:center }` (system.css:620) centres the card vertically, so the h1 moves with the content length. At 1440 the h1 sits at about y=245 on `/login`, 190 on `/login?idle=1`, 390 on `/reset/[token]` and 360 on `/auth/complete`. Going login, then reset, then handoff, the eye has to hunt for the heading each time. Fix: `align-items:flex-start` with a fixed top offset (`padding-top: clamp(var(--space-16), 18vh, 200px)`) so the heading sits in the same place on every page. Effort S. Skills: impeccable (layout, polish), frontend-design. Also on main.

**SO-11 · Polish · The idle notice repeats the lock note on the same screen**
- Page: `/login?idle=1`. Widths: all. What's wrong: the info Alert ("You were signed out after 30 minutes without activity, to keep the portal safe. Sign in again to pick up where you left off.", `LoginForm.tsx:37-38`) and the `AuthNote` ("…you are signed out after 30 minutes without activity", line 84-85) say the same thing about 300px apart. At 1440 the Alert also leaves "off." alone on its last line. The info tone (new in #75, and right) has no mark while stop has one (`core.tsx:147`); that is fine but noticeable next to the error state. Fix: shorten to "You were signed out after 30 minutes without activity. Sign in to carry on where you were." and render `AuthNote` without its second sentence when the notice shows. Add `text-wrap: pretty` to `.n-alert-body`. Effort S. Skills: design:ux-copy, impeccable (distill). The tone change is new in #75; the duplication is also on main.

**SO-12 · Polish · The email placeholder reads as a filled-in value**
- Page: `/login`. Widths: all, most at 390. What's wrong: `placeholder="you@novamanage.com"` is drawn in `--ink-500` (#776960, measured), the same colour as the intro paragraph, inside an autofocused gold-bordered field. At 390 it looks prefilled, and "Use your Nova work email" already says the same thing. Fix: drop the placeholder, or add a lighter `::placeholder` colour token (e.g. `--ink-400`) to `.n-input` in system.css. Effort S. Skills: impeccable (polish), ui-ux-pro-max (forms: placeholder is not a label). Also on main.

**SO-13 · Polish · The Show/Hide toggle is the smallest text on the page**
- Page: every password field. Widths: all. What's wrong: 12px, weight 600, `--ink-500` (measured) next to 15px field text, so it reads as an afterthought. #75 did make its target 51×44 (it was 49×38 on main), which is good. Fix: `--text-sm` (13.5) in `--ink-700`. Effort S. Skills: impeccable (polish), design:accessibility-review. Text size also on main; the target is new and fixed.

**SO-14 · Polish · Email addresses break at their hyphen in the intro line**
- Page: `/join/[token]`, `/reset` (new password). Widths: 390 and 1440. What's wrong: "Invitation for **design-review-** / **invitee@test.novaportal.invalid**" (`JoinForm.tsx:66`); "setting the password for **review-** / **viewer@test…**" (`ResetForm.tsx:92`). The browser breaks at the hyphen, so it looks like two words. Real Nova addresses with hyphens or long surnames will do this too. Fix: `.n-auth-intro strong { white-space: nowrap; }` with `overflow-wrap:anywhere` as the fallback, or put the address on its own line. Effort S. Skills: impeccable (polish, adapt). Also on main.

**SO-15 · Polish · A weak password is explained twice, with three different symbol lists**
- Page: `/join/[token]`, `/reset` (new password). Widths: all. What's wrong:
  - After pressing Create with "short", a red Alert spells out every missing rule ("…at least 8 characters, an uppercase letter, a number and a symbol, such as ! ? @ # or $.") directly above the rule list, which has just turned red with the same four ✕ (`join-weak-submit@390`).
  - The symbols are named three ways: the rule label "! ? @ # $" (`password-words.ts:27`), `passwordProblem`'s note "! ? @ # $ % & * - + = ." (line 50), and `newPasswordWhy` with the same longer list (`auth-words.ts:64`). Meanwhile `PASSWORD_SYMBOLS` accepts 32 characters.
- Fix: on submit, turn the list red, focus the field and keep the Alert short ("Your password needs a few more things; see the list under it."). Use one phrase for symbols everywhere ("a symbol such as ! ? @ # $"). Effort S. Skills: design:ux-copy, impeccable (distill). Also on main.

**SO-16 · Polish · The same field has different names on different pages**
- Page: `/login` vs `/reset` vs `/join`. What's wrong: "Email" (login) vs "Your email" with the hint "The address you sign in with." (reset); "Password" vs "New password" vs "Choose a password"; "Type it again". Fix: "Email" everywhere; "New password" plus "Type it again" on both choose-a-password forms. Effort S. Skills: design:ux-copy. Also on main.

**SO-17 · Polish · Signed in, `/reset` and `/welcome` have no way back into the portal except one button**
- Page: `/reset` signed in (`75signedin/reset@390`). What's wrong: a signed-in person who opens `/reset` (from an old bookmark, or "Forgot your password?" in another tab) gets the full signed-out door with "Choose a new password", no rail, and no Cancel or "Back to the portal". The only exit is the browser's back button. Fix: when `ready && !cameFromLink && !recovered`, add `.n-auth-aside` with "Back to the portal". Better, send signed-in visitors without a link to the account page's password section. Effort S. Skills: impeccable (critique), ui-ux-pro-max (navigation: no dead ends). Also on main.

**SO-18 · Polish · On ultrawide screens the door is a white void**
- Page: all. Widths: 2560, 3440. What's wrong: the door column is `minmax(560px, .8fr)`, about 1530px at 3440, holding a 380px card. With SO-02 the two halves read as unrelated islands with about 1300px of nothing between them. Fix: give `.n-auth` a `max-width` (around 2200px) centred on the paper colour, or let the place column take 1.4fr at 2560 and up. Effort S. Skills: impeccable (adapt, layout). Partly new: the 1600 rule is new, and main has a similar void.

**SO-19 · Polish · The greeting uses the browser's clock; Home uses New York's**
- Page: `/login`. What's wrong: `LoginForm.tsx:32` greets by the browser's local hour. Home greets by the server's New York time. In the test run the same person saw "Good afternoon" on sign-in and "Good morning, Review" on Home within seconds of each other. CLAUDE.md says times are America/New_York. Fix: compute the greeting the same way Home does, from `lib` date helpers with an America/New_York hour. Effort S. Skills: impeccable (polish), design:ux-copy. Also on main.

### Idea

**SO-20 · Idea · Say why someone was sent to sign in.** `/payroll` signed out goes to `/login?next=%2Fpayroll`, which shows the generic "Sign in" (all 9 protected paths tested). When `next` is present, the intro could read "Sign in to open Payroll." This is reassuring when someone follows a link from an email or chat. Effort S. Skills: design:ux-copy, ui-ux-pro-max.

**SO-21 · Idea · Carry the typed email to the reset page.** "Forgot your password?" (`LoginForm.tsx:80`) links to a bare `/reset`, so the person types their address again. Link to `/reset?email=` and prefill it. Effort S. Skills: impeccable (distill), ui-ux-pro-max.

**SO-22 · Idea · If an invitation goes bad between opening and submitting, switch to the invalid state.** `JoinForm.tsx:34` puts the server's "This invitation is no longer valid. Ask for a new link." in a red Alert above the full, still-live form under the heading "Set up your account". Switching to the same "This invitation isn't valid" state the page shows on load (with Go to sign in) would be clearer. Effort S. Skills: design:ux-copy, impeccable (clarify).

## Part 2: flows

### Sign in (admin and viewer, #75 and main)
1. Open `/payroll` signed out. You are redirected to `/login?next=%2Fpayroll` (0 clicks).
2. Email is autofocused. Type the email, Tab, type the password, press Enter (0 clicks; or 1 click on Sign in).
3. The button says "Signing in…" and is busy. You land on `/payroll`: admin on #75 after 31s, admin on main after 28s, viewer to `/insurance` on #75 after 28s. The time is the dev server compiling on both trees, not judged.

Friction:
- The page doesn't say why you are there (SO-20).
- On a phone, iOS zooms into the email field on load (SO-01).
- If the password is wrong, focus is lost (SO-09).
- The viewer's `next=/payroll` (a module they can't see) silently lands on `/home` with no word of why. That is a permissions question for the shell review.
- Already signed in, `/login` redirects to `/`. Good.

### Reset a password (code plus partial run)
1. `/login`, click "Forgot your password?" (1 click). This goes to `/reset`, and the email typed on `/login` is lost (SO-21).
2. Type the email, click "Email me a reset link" (2). Here: "Email is not configured. Ask an administrator." (no service key; see Blocked). With the key, the generic "on its way" Alert appears above the still-live form (SO-05).
3. In the email, `/reset/<token>`: a page explaining mail scanners, then "Continue to set my password" (3) (SO-08).
4. With a real link, Supabase hands over to `/auth/complete`, which redirects to `/reset?ready=1` with "Choose a new password". I exercised this with my own token whose link carried an expired-link fragment: it landed on "That link didn't work. That link has already been used or has expired.", then "Request a new link" (4) to `/reset`. With a bogus token: a red error, then "Choose my password, or get a new link" (4), then `/reset?used=1` with a second red error (SO-08).
5. Type the new password twice (the mismatch line nags while you type, SO-04), click "Set new password" (5). Then "Password changed. Taking you in…" and `/` after 0.9s.

Five clicks on the happy path. That is reasonable; the friction is in the wording and the error states, not the length.

### Accept an invitation (invites created on the test DB, then deleted)
1. Open `/join/<token>`: "Set up your account / Invitation for <email>", name prefilled from the invite (0 clicks). The address breaks at its hyphen (SO-14).
2. Type the password twice and click "Create my account" (1). Weak: told twice, symbol lists disagree (SO-15). Mismatch: a red Alert "The two passwords do not match. Retype the second one." Good on submit, too eager while typing (SO-04).
3. Valid submit: here "This invitation is no longer valid. Ask for a new link." because the service key is missing (createInvitedUser can't read the invite; not reported as a bug). With the key it creates the user, signs in and goes to `/` (or "Your account is set up. Taking you to sign in…" if the automatic sign-in fails; this is now a green status, which #75 fixed from a red error).
4. Expired or unknown invitation: "This invitation isn't valid", with "Go to sign in" and "Forgot the password you chose? Reset it". A clear dead end handled well.

One click for the whole job is excellent.

### Redirects for signed-out visitors (#75)
- `/` goes to `/login` (no `next`, correct).
- `/home`, `/payroll`, `/insurance?tab=policies` (the query is kept), `/review`, `/collections`, `/account`, `/design`, and `/nonexistent-page` all go to `/login?next=…`. An unknown path still asks you to sign in rather than showing a 404, which avoids revealing which paths exist. Fine.
- `/shared/performance` stays public and shows its own email-code gate.
- `/approve/<bogus>` stays public.

## Blocked: needs service key

- **Sending a reset email** (`emailPasswordReset`, `lib/actions.ts:2150`). The page shows a red Alert: "Email is not configured. Ask an administrator." As a design: it is clear that nothing was sent. But a signed-out person usually can't reach "an administrator", and the email field stays filled and live, which invites retrying. A better message would name who to contact, or say "Password reset email isn't working right now. Ask Nova's office to send you a new invitation."
- **Creating the account from an invitation** (`createInvitedUser`, `lib/actions.ts:2226`). The page shows "This invitation is no longer valid. Ask for a new link." in a red Alert above the still-live form, while the heading still says "Set up your account" (see SO-22). Note: when the admin client is entirely missing, the code's message is "Account setup is not configured. Ask an administrator."; here the key is present but unusable, so the invite lookup fails and the misleading "no longer valid" shows.
- **The real recovery session**: `generateLink`, then `/auth/complete#access_token…&type=recovery`, then `/reset?ready=1`, then setting the password. Reviewed from code (`CompleteAuth.tsx`, `ResetForm.tsx`, `lib/auth-fragment.ts`). The signed-in "Choose a new password" view was seen as review-viewer.
- **`/welcome` after a real email confirmation.** Both states were seen (signed out and signed in as review-viewer), but not reached through a real confirmation link.
- **`/approve/[token]`** (signed out, bogus token). It shows "This page isn't here… Use Find anything at the top to look up a policy, case, run or person. Go to Home". For the outside approver (who has no account, per the `middleware.ts:45` comment), both suggestions are dead ends: there is no "Find anything" and no Home for them. Flagged for the payroll reviewer; it may differ once the service key can read the token.
- **`/shared/performance`.** Only the email-code gate was seen ("Send me a code"); not reviewed beyond that.

## Not covered and why

- **A real iOS or Android device.** SO-01 (zoom on focus) comes from the computed 15px against Safari's documented under-16px behaviour, not from watching it happen on a phone.
- **Screen readers** (VoiceOver, NVDA): not available here. Landmarks, roles and announcements were checked from axe, the DOM and the code.
- **The rate-limit message** ("Too many attempts in a row…", `auth-words.ts:31`): I did not hammer the shared test Supabase project to trigger a 429. The wording was reviewed from code. "Not confirmed" and "turned off" (`auth-words.ts:24-30`) were also reviewed from code only; no such test account exists and I did not create one.
- **The transient loading states** "One moment…" (`ResetChecking`) and "Signing you in…" (`SigningIn`): they are too quick to capture locally. Reviewed in code: the heading shows, plus a Skeleton for reset, and they are no longer blank (new in #75, good).
- **Browser zoom at 200%, and dark or forced-colours modes:** not run.
- **The `/design` gallery specimen of `AuthLayout`:** not compared beyond DESIGN.md text.
