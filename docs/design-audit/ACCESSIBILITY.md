# Accessibility audit: the whole Nova portal

**Standard:** WCAG 2.1 AA, plus DESIGN.md's own 44px touch rule | **Date:** Nov 17, 2026 | **Build:** the design audit's finished branch (all seven sections stacked)

## How it was checked

- **Automated scan:** axe-core 4.10 (WCAG 2.0/2.1 A and AA rules) on 66 pages at 1440px and 390px: every signed-in page with a real record, every signed-out page, and the /design gallery and its seven templates. A control page with planted faults confirmed the scan was live (it flagged button-name, color-contrast, document-title and image-alt).
- **Touch targets:** a Playwright scan at 390px of every button, field, select, tab, pill and segmented switch on every signed-in page.
- **Contrast:** worked out from the tokens for every text and control pairing the system uses.
- **Section reviews:** each section's agent ran design:accessibility-review on its own pages (keyboard paths through tabs, menus, drawers and dialogs; labels; heading order). See the ledger rows.

## Summary

**Automated findings:** 0 violations of the WCAG 2.0/2.1 A and AA rules on 66 pages × 2 widths. axe's best-practice rules were not run. The independent review ran them and found a second `<main>` on every signed-out page (the layout's wrapper around the frame's own) and duplicate landmarks on `/design` (three h1s, two breadcrumb navs with one name); both are fixed (Nov 17). The side column of a record is an `<aside>` inside `<main>`, which axe's best-practice rule `landmark-complementary-is-top-level` reports on record pages; it is left as is, since that aside belongs to the record.

**Fixed in the final pass:**
- 1 major: touch targets under 44px on a phone.
- 2 minor:
  - an alert's own mark disappeared into the alert's tint;
  - every signed-out page had two `<h1>`s.

**Not machine-checked:** screen-reader output (VoiceOver/NVDA).

### Perceivable
| # | Issue | WCAG | Severity | Fix |
|---|---|---|---|---|
| 1 | In a warning or success `Alert`, its `Mark` was drawn in the same tint as the alert, so the circle vanished and only a bare "!" or tick showed | 1.4.11 Non-text contrast | 🟢 Minor | The mark is drawn solid inside an alert (`.n-alert.warn > .n-mark.attention`, `.n-alert.ok > .n-mark.done`) |
| 2 | Every signed-out page had two `<h1>`: the pitch ("One place for the work…") and the form's title | 1.3.1 Info and relationships | 🟢 Minor | The pitch is a styled paragraph (`.n-auth-headline`); the form keeps the one `h1` |
| 3 | Sparklines and charts said nothing to a screen reader (Technicians before the audit) | 1.1.1 Non-text content | 🟡 Major | `CountSpark`, `Spark`, `BarChart`, `Months` carry their figures as the accessible name |

### Operable
| # | Issue | WCAG | Severity | Fix |
|---|---|---|---|---|
| 1 | At 390px the header's Find (38px) and account (36px) buttons, fields (40px; small ones 32px), segmented switches (38px), sortable table headings (19px) and step-list steps (32px) were under the 44px DESIGN.md asks | 2.5.5 Target size | 🟡 Major | One touch rule in system.css (up to 1000px) brings every one to 44px |
| 2 | A click inside a row's "⋯" menu could open the row's editor under the menu | 2.1.1 / 3.2.1 Predictable | 🟡 Major | `DataTable` ignores clicks inside `[role=menu]` |
| 3 | The phone's More sheet had its own focus handling | 2.4.3 Focus order | 🟢 Minor | It uses the shared `useDialog` (focus moves in, Tab stays inside, Escape closes, focus returns) |
| 4 | Find anything opened under the phone's tab bar | 2.4.7 / 1.4.13 | 🟡 Major | Portalled into the body, above the tab bar |

### Understandable
| # | Issue | WCAG | Severity | Fix |
|---|---|---|---|---|
| 1 | Buttons that said "OK" or "Clear" | 3.3.2 Labels | 🟢 Minor | They name the action: "Nothing to do", "Remove the file", "Clear the answers", "Clear filters" |
| 2 | Raw keys and ids in Permissions' recent changes | 3.3.2 | 🟢 Minor | Written in words |

### Robust
| # | Issue | WCAG | Severity | Fix |
|---|---|---|---|---|
| 1 | Tab sets without tab panels (Online payments, Legal cases, Lists) | 4.1.2 Name, role, value | 🟡 Major | Proper `role=tabpanel` with `aria-labelledby` |
| 2 | Chip remove buttons named only "×" | 4.1.2 | 🟡 Major | `Chip` names what it removes (`removeLabel`) |

## Colour contrast

| Element | Foreground | Background | Ratio | Required | Pass |
|---|---|---|---|---|---|
| Body text ink-900 on paper | #240c04 | #f7f5f1 | 17.08:1 | 4.5:1 | ✅ |
| Secondary ink-700 on surface | #4a352b | #ffffff | 11.44:1 | 4.5:1 | ✅ |
| Muted ink-500 on paper | #776960 | #f7f5f1 | 4.85:1 | 4.5:1 | ✅ |
| Muted ink-500 on surface | #776960 | #ffffff | 5.28:1 | 4.5:1 | ✅ |
| Link gold-700 on surface | #8a6a22 | #ffffff | 5.04:1 | 4.5:1 | ✅ |
| Link gold-700 on paper | #8a6a22 | #f7f5f1 | 4.63:1 | 4.5:1 | ✅ |
| Primary button text on gold-700 | #ffffff | #8a6a22 | 5.04:1 | 4.5:1 | ✅ |
| Danger button text on stop-700 | #ffffff | #a1330c | 7.01:1 | 4.5:1 | ✅ |
| Field border ink-400 on surface | #9a8f82 | #ffffff | 3.17:1 | 3:1 | ✅ |
| Focus ring gold-700 on surface | #8a6a22 | #ffffff | 5.04:1 | 3:1 | ✅ |
| Warning text on its tint | #6b4600 | #fbeed6 | 7.32:1 | 4.5:1 | ✅ |
| Blocked text on its tint | #6e2208 | #fbe6de | 9.22:1 | 4.5:1 | ✅ |
| Done text on its tint | #1a6308 | #e6f2e2 | 6.41:1 | 4.5:1 | ✅ |
| Information text on its tint | #2c51aa | #e6ecfa | 6.19:1 | 4.5:1 | ✅ |

## Keyboard

| Element | Tab | Enter / Space | Escape | Arrows |
|---|---|---|---|---|
| Module tabs, module menu | In order, after "Skip to the page" | Opens | — | — |
| Find anything | ⌘K / Ctrl K or "/" | Opens the result | Closes, focus returns | Move through results |
| Tabs (`Tabs`) | Into the selected tab | — | — | Move between tabs |
| Drawer, Dialog, Confirm | Focus moves in, stays inside | Default action | Closes the top one, focus returns | — |
| Row menu (`Menu`) | The "⋯" button | Opens | Closes, focus returns | Move between items |
| Levels (None / View / Edit) | Into the group | — | — | Choose a level |
| Register beside a record | Its fold bar and list | Opens the record | — | — |

## Left to do (needs a person or a write)

1. **Screen-reader pass** with VoiceOver and NVDA on the three busiest flows: the pay run, an NTQ case and Permissions. An automated scan can't hear the result.
2. ~~Drawers and dialogs that open only after a write~~: done Nov 17 on the test project (Add a tenant, Batch served, the letter preview, the reason dialog, toasts) at all seven widths; focus and Escape go through the shared `useDialog`.
3. **200% zoom** at 1280px: the templates reflow as at 640px, but this was not screenshotted page by page.
