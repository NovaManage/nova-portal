---
name: Nova Management Portal
description: Nova's internal operations portal for insurance, payroll, collections and compliance, and every department added after them.
colors:
  gold-500: "#c9a227"
  gold-300: "#e2c489"
  gold-700: "#8a6a22"
  gold-800: "#6b5118"
  gold-wash: "rgba(214,176,97,.16)"
  ink-900: "#240c04"
  ink-700: "#4a352b"
  ink-500: "#776960"
  ink-400: "#9a8f82"
  ink-300: "#c8c0b4"
  line: "#e8e3da"
  line-soft: "#f1ede6"
  paper: "#f7f5f1"
  paper-2: "#faf8f4"
  surface: "#ffffff"
  ok-700: "#1a6308"
  ok-100: "#e6f2e2"
  warn-700: "#8a5a00"
  warn-800: "#6b4600"
  warn-100: "#fbeed6"
  stop-700: "#a1330c"
  stop-800: "#6e2208"
  stop-100: "#fbe6de"
  stop-50: "#fdf6f3"
  info-700: "#2c51aa"
  info-100: "#e6ecfa"
  cat-plum: "#6b3a8f"
  cat-teal: "#0f6b6b"
  cat-rose: "#a32663"
  cat-slate: "#4a5568"
typography:
  display:
    fontFamily: "Source Serif 4, Georgia, serif"
    fontSize: "34px"
    fontWeight: 600
    lineHeight: 1.12
    letterSpacing: "-0.02em"
  h1:
    fontFamily: "Source Serif 4, Georgia, serif"
    fontSize: "30px"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  h2:
    fontFamily: "Source Serif 4, Georgia, serif"
    fontSize: "24px"
    fontWeight: 600
  h3:
    fontFamily: "Source Sans 3, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
  body:
    fontFamily: "Source Sans 3, system-ui, sans-serif"
    fontSize: "14.5px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Source Sans 3, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 600
  figure:
    fontFamily: "IBM Plex Mono, ui-monospace, Menlo, monospace"
    fontSize: "21px"
    fontWeight: 500
    letterSpacing: "-0.02em"
    fontFeature: "'tnum' 1"
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "12px"
  pill: "999px"
spacing:
  "1": "2px"
  "2": "4px"
  "3": "6px"
  "4": "8px"
  "6": "12px"
  "8": "16px"
  "10": "20px"
  "12": "24px"
  "16": "32px"
  "24": "48px"
components:
  button-primary:
    backgroundColor: "{colors.gold-700}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    height: "40px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-700}"
    borderColor: "{colors.line}"
    rounded: "{rounded.md}"
  button-danger:
    backgroundColor: "{colors.stop-700}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
  input:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.ink-400}"
    textColor: "{colors.ink-900}"
    rounded: "{rounded.md}"
    height: "40px"
  card:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.line}"
    rounded: "{rounded.xl}"
  pill-on:
    backgroundColor: "{colors.ink-900}"
    textColor: "{colors.surface}"
    rounded: "{rounded.pill}"
---

# Design System: Nova Management Portal

The portal is one product. Every page, in every module and every department added later, is built from this system and nothing else. The tokens live in `app/styles/tokens.css`, the components and templates in `app/styles/system.css` and `components/ui/`, and all of it is drawn live, with invented figures, at **`/design`**. If a page needs something that isn't here, it is added here (CSS, component, this file and `/design`) first, then used. No page styles itself.

## The direction, and where it came from

- **Direction A, "the Ledger":** light, editorial, calm. Paper page, white surfaces, hairline rules, very little shadow. Gold marks only the main action and where you are; warm ink carries the words; money lines up in tabular digits (mono only down a table's columns). Chosen by the owner on Nov 15 2026 from two directions mocked up on the same six screens.
- **Plus two parts of Direction B:** the **list beside the record** for registers (Policies, NTQ, Legal, Move-outs), and **step progress inside dialogs**.
- **Navigation:** module tabs across the top (the owner: "keep yours"), the module's own pages in a quiet menu beside the page, a tab bar at the bottom on a phone.
- **Not used:** B's dark icon rail and dark header bands (the owner has rejected dark header bands twice), and the visual rules of earlier sessions, which inform only logic and context.

## Display rules (the owner's)

- **Money:** tabular (lined-up) figures, two decimals; right-aligned and **mono only in a table's columns**. A headline or key figure (the page head's value, a figure rail, a Kpi, a tile) is the body font with tabular digits, never mono: mono at that size reads spaced out on a phone (the owner, Nov 18 2026). `<Money>` gives `.n-tabular`; `.n-mono` / `.n-num` are for table cells only (`check:design` and `check:layout` fail one outside a cell). A negative is in **brackets**, `($1,284.50)`, never a minus sign and never red. Whole dollars only on a headline figure that asks for it. **Zero is a value:** `$0.00`, never blank. Use `fmtMoney` / `<Money>`.
- **Percentages:** always the number, never N/A or a dash. A caveat goes in a footnote.
- **Dates:** one format, `Nov 16, 2026` (or `Nov 16` where the year is plain). **Times:** 12-hour, `6:20 AM`. Both in **New York** (`fmtDate`, `fmtTime`, `fmtDateTime`).
- **Labels** name the job, not the person: "Waiting for review", not "Waiting for Sofia". Real names come only from data.
- **Separators:** parts of one line are joined with `·`, glued to the word before it by a non-breaking space (`'\u00a0· '` in a string, `&nbsp;· ` in JSX text and attributes), so a phone breaks the line after the dot and **no line ever starts with `·`** (`check:layout` fails one). Different kinds of fact go on their own lines instead: what it is, then where and who. Buttons or links in a line are joined with `<Joined items>`, which keeps each with its trailing dot (beside a button the browser may break even at a non-breaking space).
- **Copy:** plain and specific. Say what happened and what to do next. A button names its action ("Cancel and write off $3,376.99"), never "OK" or "Submit".

## Tokens (`app/styles/tokens.css`)

| Group | Tokens | Use |
|---|---|---|
| Brand | `--gold-500` logo gold · `--gold-700` gold that reads on white (main button, current tab, links) · `--gold-800` gold text on a gold tint · `--gold-300` soft rings · `--gold-wash` selected and focus tint | Gold is never text on white below 700, never a large fill or a stripe. |
| Ink | `--ink-900` words · `--ink-700` secondary words, labels · `--ink-500` muted words (4.8:1 on paper) · `--ink-400` field borders (3:1) · `--ink-300` quiet borders | One text colour family. No coloured words except state. |
| On dark | `--on-dark` | Words and marks drawn on a dark or coloured fill (the primary button, a chosen pill, a blocked mark). Never `#fff` in a stylesheet. |
| Surfaces | `--paper` page · `--paper-2` bands inside a card · `--surface` cards, header, fields · `--line` card edges and hairlines · `--line-soft` rules inside a card | Warmth comes from surfaces, not colour. |
| State | `--ok-*` done · `--warn-*` needs attention · `--stop-*` blocked, late · `--info-*` information, each with its `-100` tint | State colours mean state, never category. Green only for done. |
| Category | `--cat-plum`, `--cat-teal`, `--cat-rose`, `--cat-slate` with `-100` | Policy types and other categories. Never green, amber or red. |
| Type | `--text-display` 34 · `--text-h1` 30 · `--text-h2` 24 · `--text-h2-sm` 21 (a centred dialog's title) · `--text-h3` 16 · `--text-lg` 15 · `--text-md` 14.5 · `--text-base` 14 · `--text-sm` 13.5 · `--text-xs` 12.5 · `--text-2xs` 12 · `--text-3xs` 11.5 (the floor) · `--fig-lg` 26 · `--fig-md` 21 · `--fig-head` 28 / `--fig-head-sm` 24 (the head's key value) · `--fig-word` 22 · `--fig-sm` 17 · `--text-h1-sm` 26 / `--text-display-sm` 28 (on a phone) · `--text-hero` 44 (the signed-out pitch) · `--text-field-touch` 16 (fields on a phone) | Serif for display, h1, h2; sans for everything else, figures in tabular digits; mono only in a table's figure columns. |
| Space | `--space-1` 2 … `--space-28` 56 (2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 48, 56) | Tight inside a group, generous between groups. |
| Radius | `--radius-sm` 6 · `--radius-md` 8 controls · `--radius-lg` 10 alerts · `--radius-xl` 12 cards · `--radius-full` pills | |
| Control | `--control-sm` 32 · `--control-md` 40 · `--control-lg` 46 · `--touch` 44 | Anything pressed on a phone is at least 44px. |
| Elevation | `--shadow-1` hairline lift · `--shadow-2` a card that floats · `--shadow-drawer` · `--shadow-pop` dialogs, menus, toasts | Depth comes from white on paper and a hairline; shadow is for things that float. |
| Motion | `--ease-out` · `--dur-fast` 120 · `--dur-base` 180 · `--dur-slow` 260 | Motion orients (a drawer slides in from where it lives) or gives feedback. Never decoration. Reduced motion turns it off. |
| Layers | `--z-sticky` · `--z-header` · `--z-drawer` · `--z-modal` · `--z-toast` | |
| Layout | `--frame-max` none · `--content-max` 1600 · `--frame-pad` 32 / 40 · `--side-w` 188 / 204 · `--col-side`, `--col-dash`, `--col-reg`, `--col-map` (the templates' side columns, a step wider from 1600) · `--form-w` 760 · `--header-h` 60 · `--drawer-w` 560 · `--measure` 72ch | The header and the module menu span the window; the page stops at `--content-max` and sits centred right of the menu (see "Large screens"). Prose keeps its measure. |

There are no other names: the legacy aliases (`--gold-deep`, `--ink-2`, `--slate`…) and `legacy.css` were removed when the last page moved onto the system (Nov 2026 design audit). Nothing outside `tokens.css` sets a colour, a font size in px or a page-level width (`npm run check:design`).

## Components (`components/ui`, classes `n-*`)

Import from `@/components/ui`. Each component resets the bare-element rules it could inherit, so it looks the same on any page. **No part inherits its alignment** from where it is mounted: every part's root starts at `text-align: start` (one `:where()` rule in system.css), and a part that wants another sets it on itself (`check:layout` fails a part that leans right or centre because its parent does).

### Button: `<Button>`, `<LinkButton>`
| Variant | Use |
|---|---|
| `primary` (gold) | The one main action of a screen. One per screen. |
| `secondary` (default, white) | Every other action. |
| `ghost` | A quiet action inside text or a footer ("Show me how", "Skip this step"). |
| `danger` (brick) | A destructive action that is the point of a dialog; names what it does and the amount. |
| `quiet-danger` | A destructive action in a list of actions ("Delete this policy…"). Its confirmation carries the weight. |

Sizes `sm` 32, `md` 40, `lg` 46 (minimum heights: a long label wraps inside the button rather than running past the screen's edge); `block` for full width; `icon` for icon-only (needs `aria-label`). **States:** hover, active, focus ring (2px gold-700), disabled (45% and not-allowed), **busy** (`busy` keeps the size, shows a spinner and disables). A link that goes somewhere is a `LinkButton` or `.n-link` (inline, gold, `arrow` adds →), never a button. **An arrow always has a space before it** ("Open the case →"): in text, a space; in CSS, `margin-inline-start` on the `::after`, never a leading space in `content`, which a flex box drops (`check:design` fails both).

### Field: `<Field>` with `.n-input`, `.n-select`, `.n-textarea`
Label above (13.5, 600, ink-700) tied to the control by `htmlFor`; optional hint below; an error replaces the hint, in words, with `aria-invalid` on the control. Money fields add `money` (mono, right-aligned). `.n-check` for a checkbox or radio in brand colour. `.n-choices` / `.n-choice` for a choice drawn as cards (the chosen one gets a 2px ink border). `.n-form-grid` lays fields two-up (one-up on a phone). On a phone controls are 16px so iOS doesn't zoom.

### Badge, Count, Mark
- `<Badge tone>`: a short state or category word. Tones `ok`, `warn`, `stop`, `info`, `gold`, `neutral`, and the categories `plum`, `teal`, `rose`, `slate`. `mute` is taken as `neutral`. A badge that holds a figure (a percentage, an amount) takes `className="n-tabular"`: it then never breaks inside the figure, at any text size.
- **States: one meaning, one colour** (`lib/states.ts`, shown at `/design` › Badges). A module keeps its own words for a state but says which meaning it is, with `stateOf(map, key)`: `open` (neutral), `in_progress` (info), `waiting` (gold), `needs_you` (warn), `blocked` (stop), `done` (ok), `cancelled` (neutral), `failed` (stop). So "late" and "needs you" are amber everywhere, and green is only ever done. Shared text spells it "cancelled" (`oneSpelling`).
- `<Count n tone>`: a number beside a label. Amber means work waiting; `quiet` is just a count; `stop` is late.
- `<Mark state>`: the small shape that carries a state. `done` (green tick), `now` (ink: the step's number, or → for "this one next"), `today` (amber clock: due today), `attention` (amber !), `blocked` (brick !: late), `todo` (outlined, numbered), `locked` (lock). Used in queues, step maps, alerts and the module menu's status line. Colour lives only in these small shapes. **Every mark carries a shape that says what it means; never a plain dot** (`check:layout` fails an empty mark). A `todo` without a number is the outline of an unticked box, for a checklist line not done yet. A row that has no state to show has no mark at all. In a queue: late is `blocked`, due today `today`, paid or finished `done`.

### Card: `<Card>`, `<CardHead>`, `<CardBody>`, `<CardFoot>`, `<Band>`, `<DL>`
White, 12px radius, one hairline. A head holds the title (h2, sans 16), an optional line and its actions. `Band` heads a group of rows inside a card. `DL` lays label-over-value pairs in a grid. **Never nest a card in a card.** A side column is never longer than the main column next to it.

### Figure rail: `<Figures>`, and `<Kpi>`
A row of key figures in one white strip split by hairlines (two-up on a phone). Each figure grows to fill its row, so an odd count never leaves one alone in half a row at any width: the last takes the row. A figure that **opens a page** has `href` and shows an arrow; one that **filters the list below** has `onClick` and `pressed`; a plain figure has neither, so each says what it does. `Kpi` is one key figure on its own card, optionally with a meter (a share of a whole, ink fill).

### Table: `<DataTable>`
The one table for registers and money. A table of six columns or fewer keeps a reading width (`--table-max`, 1200px) on a wide screen inside its full-width card, so a row's title, figures and actions stay within one sweep of the eye; a table of more columns (a run's every figure, a schedule) takes the room it is given. `check:layout` fails a row of six cells or fewer, or a queue row, stretched past 1,400px.
- `pageSize` shows the first rows of a long table (hundreds of tenants), then "Showing 100 of 614", Show more and Show all; sorting and the totals row still cover every row. With `showAll="technicians"` there is one button instead, "Show all 25 technicians" (then "Show the first 10"), for a short list held back so what is under it stays near.
- `totalsTop` puts the totals row first, over the rows, where the whole team matters before each person.
- `loading={n}` holds n rows, the totals row and the button open while the rows are read, so nothing under the table moves when they arrive.
- **A table with no rows always says so** (owner, Dec 28 2026: an empty spot looks like the page isn't working). Give `empty` an `<Empty>` with the reason and the next step; without one the table says "Nothing to show here", never headings over nothing.
- **Every column sorts** (click the heading; the order is remembered for the session). Empty values sort last.
- `kind: 'money'` and `'num'` are mono and right-aligned; money uses brackets for negatives.
- **Totals:** `total: 'sum'` on a column and `totalsLabel` show a totals row under a 2px ink rule, summed in cents so it ties to the rows shown.
- `rowHref` makes a row open its record (a click on a link, button or field inside the row does its own thing). `attention` tints a row; `selected` marks it; `groupBy` adds bands.
- `groupBy` with `groupBand(key, rows)` draws each group's band with its own content (a name, counts, badges, actions; Recommendations by property or by letter). `expanded(r)` opens a row in place: what it returns shows under the row, across the table, until it returns null.
- **On a phone each row becomes a card**, every cell labelled by its column (labels written in the markup, never added after load). A card has no columns, so its figures are the body font with tabular digits, not mono. Set `cards={false}` for a comparison of figures, which scrolls inside its panel instead. A column marked `phoneWide` (a select of long names, such as a property's "Counts under") takes the card's whole width there instead of half.
- No vertical gridlines; rows divide with a soft hairline.

### Toolbar, chips
`<Toolbar>`: search first (`.n-search`), then filters, the panel's action at the end. Filters sit on one line at their natural width. Inside a card it is the band under the head. Active filters can show as `.n-chip`s with a remove button. **Filters are remembered for the session** (`useSticky`) while the person moves around that page's sub-pages.

### Tabs, pills, switch
- `<Tabs>` switch which **section** of a page shows: underlined in gold-700, arrow keys move between them. `<TabLinks>` when each section has its own address.
- `<Pills>` **narrow a list**: ink when chosen, with counts. `<PillLinks>` when the filter is in the address.
- `<MultiSelect>` **narrows a list by any number of one kind of thing** (stages, statuses) in a filter bar: a select-looking button saying what is chosen ("Every open stage", "3 stages"), opening a list with "Every …" first. Nothing chosen is every one. A chosen line is highlighted in the gold wash with a small gold check, never a checkbox (owner, Nov 30 2026). The list floats over the page beside its button (fixed to the window, opening upward when there is more room above), so a card that clips, such as a short table's, never cuts it off. Offer only choices that have something under them, with a `count`; keep what is chosen so it can be unticked. An item's `depth` indents it under the line above (a property's parts, level by level), and the list then shows its `short` name while the button keeps the full label; `<PropertyFilter>` does this for parts. A line's `parent` makes the list a tree (owner, Dec 16 2026): ticking a property takes its buildings with it, shown included ("with Maple Court") and not clickable alone; with the property unticked, any of its buildings can be ticked alone.
- `<PropertyFilter>` **is the one way to filter by property** (owner, Dec 15 2026): Location, Portfolio, Property group and Property lists, all from the one property foundation (`loadPropertyFoundation`, `lib/property-foundation.ts`), so every module offers the same choices in the same order. A property includes its parts; a part reads "North Wing — under Maple Court". Each list counts what the others leave and hides itself when it has nothing to offer. Keep the choice with `usePropertyPick(key)` and filter rows with `matchesPick`. Never build a property, portfolio or group drop-down of a page's own (`npm run check:properties`).
- `<PropertyPicker>` **chooses properties in a form** (an agent's properties, the properties left out of showings, an offer's properties) and `<PropertySelect>` **chooses one** (a listing's or a lead's property): Rent Manager properties with their buildings folded in, then the property groups (a condo or block of buildings, outside Insurance), from `formChoices` (`lib/property-foundation.ts`), which keeps what a record already names.
- `<Seg>` switches the **view of the same thing** (By bill / By property).
  A `Seg` may also answer a question with nothing chosen yet (`value` unset: a Yes/No still to answer), be `disabled` while it saves, and give each choice a `title`.

### Alert: `<Alert tone title action>`
A message in the page: what's wrong or right, and the way to deal with it (`action` link on the right). `stop` (blocked, `role=alert`), `warn`, `ok`, `info`. Never a browser `alert()`.
Inside a card that already holds the work (a step card), use `slim`: one line, the title only, its explanation (`children`) opened by clicking the title, and the one thing to do as a real `Button` in `tools` on the right, never a link.

### A problem and its fix: `<Issues>`, `<Issue>` (owner, Dec 8 2026)
"Every error and alert shows properly, explains what the issue is, and tells you how to resolve it … a simple error and fix, without long pages of numbers." What stops a piece of work is a list (`n-issues`), one line each (`n-issue`):
- its **mark** (`stop` blocked, `warn` needs a look, `wait` held with nothing to do yet): the colour lives there only;
- **what is wrong**, in one plain line ("Bills against invoices: doesn’t match");
- **the one thing it concerns** under it: which check, person, property or bill, with a figure only when the figure is the point ("Out by $11.73");
- **one button** on the right (under the words on a phone) that goes to the exact place it is fixed: another page, another step, or the part of this card (the step's own button, a drop box, a list), never "see above";
- `skip`, where an item can be ticked off with a reason, says so in a quiet line; where a whole step can be skipped, the list's `foot` says it once;
- any working behind it folds under **Show the figures**. Never a table of calculations in the list.
Its `title` says what the list is ("What stops this step (3)"). A long list shows its first four and **Show all N** (`max`). Things of one kind with one fix are one line with how many, each listed under Show the figures ("11 lines on the run still need a decision"); a problem is listed one by one only where it is put right, and named once elsewhere ("3 checks don’t match: …"); a step locked behind another says only what it waits for. A pay run's steps say every reason they are not done this way (lib/payroll-issues); an `Alert` stays for a message about the page as a whole.

### Errors in a toast are in words: `plainError` (owner, Dec 8 2026)
A failure toast never shows a database's or library's own words ("duplicate key value violates…", "JWT expired", "fetch failed"): `components/Toast` passes every failure through `lib/plain-error`, which says what happened and what to do, and leaves a message the portal wrote as it is. A file the portal offers that cannot be handed over sends the person back to the page it belongs to with the reason (`lib/download-refused`), never a page of raw JSON.

### A press always shows: `PressFeedback`
Every press that needs the server shows it at once (owner, Nov 24 2026: "every click, no matter what it is"). `PressFeedback` is mounted once in the root layout and watches the whole document: when a button, link, tab, menu item, switch or box is pressed and a request to the server starts because of it (a server action, a page to open, the refresh after a save), the pressed element is marked `data-pending` (and `aria-busy`) until the last answer is back. A `.n-btn` shows its spinner, keeping its size; anything else dims. The pressed element is the only thing that answers: a bar across the top of the window as well was tried and taken out as a distraction (owner, Nov 24 2026). A link to another page is marked from the click until that page is open. Nothing to add on a page, and nothing to remove: a page's own `busy` still works beside it. Which request belongs to which press is in `lib/press.ts` (`npm run test:press`). Under reduced motion the spinner stands still.

### Empty and loading: `<Empty>`, `<Skeleton>`
`Empty` says there is nothing, why if it helps, and the next step (a list for a period points to the last day that has something: "Go to Thursday Dec 24, 2026"); `ok` makes the title green when nothing is the good news ("Nothing needs you today"). `Skeleton` draws placeholders in the shape of what is coming (a shimmer that stops under reduced motion). A document that is loading into a frame (`.n-docframe`) holds the frame's own height with `.n-skel.block.doc`, so the drawer does not jump when the file arrives.

### Queue: `<QueueRow>`
One row of work: its mark (with a count when it stands for several), the title, the instruction (`line`: what to do, one sentence), then where and who on a quieter line of its own (`where={[unit, PM, stage]}`, joined with `·`), how late (a badge) and the way to it ("Open the notice →"). Never run where-and-who on after the instruction in one line. Parts that show text (`QueueRow`, `Figures`, `Kpi`, `Badge`, `DL`) glue a plain string's separators themselves (`glue`), so a line built elsewhere keeps the rule. Grouped under `Band`s by module on Home.

### Timeline: `<Timeline>`
Dated events, newest first: the date in tabular digits, what happened, who (by job).

### Steps: `<DialogSteps>`, `<StepList>`, `<StepFoot>`
- `DialogSteps`: B's step progress across the top of a dialog that works in stages (fill in, review what posts, confirm; read, match, attach).
- `StepList`: the map of a long piece of work (a pay run), always in view: phases, then steps, each with its mark and a tag for where it happens ("In Fingercheck") or who has it ("Waiting").
- `StepFoot`: the foot of a step. **Left:** the way out ("Skip this step", admins, with a reason). **Centre:** "Your progress is saved as you go." **Right:** the step's real action, with the reason it is locked beside it when it is.

### Drawer and dialogs: `<Drawer>`, `<Dialog>`, `<Confirm>`
- **Drawer:** a form or a review opens as a panel from the right (560px, `wide` 880), so the record stays in view. Head: a context line and the serif title; optional `steps`; body; a footer that stays put with a reassuring note on the left and the actions on the right.
- **Dialog:** a short question that needs an answer first, centred.
- **Confirm:** for anything that writes to Rent Manager or Fingercheck, sends email or can't be undone. The button names the action and amount; `typeToConfirm` for the gravest. **Reversible actions don't ask.**
- All three: focus moves in and returns to the opener, Tab stays inside, Escape closes the top one, the page behind doesn't scroll.

### Register beside the record: `<RegList>`
From Direction B. On a record page the register sits on the left (sticky): a filter box, pills with counts, and rows (name, key figure, a line, a short note) with the open record marked. One click moves to the next record. Filter and pill are remembered for the session. It is open from 1440px, where it, the record and the record's side column all fit. Below that (and whenever the person hides it with ×) it folds to a small button above the record, "Policies · 8", that opens it again, so it never squeezes the record; the person's choice is remembered for the session. Below 1100px the register is its own page.

### Header search: Find anything
In the header: one box across every module the person can open (pages, policies by number, carrier or property, claims, cases, move-outs, people), read with their own session. ⌘K / Ctrl K or "/" opens it.

### File drop and fold: `<FileDrop>`, `<Fold>` (added by the Payroll rebuild)
- `FileDrop`: taking in a file. A dashed `.n-drop` area to drop on or click; `compact` makes it one button for a screen where the upload is incidental. What was taken, or why not, is said under it in words. `onFiles` (instead of `onFile`) takes several files at once as `File`s, for a batch the browser uploads itself (Compliance's letters); a file of another kind than `accept` is refused by name.
- `DropZone`: drag-and-drop around an upload that already has its own button (`<DropZone what="the served NTQ" onFile>`): the button still opens the file window; a file dragged over is outlined with what dropping does, and a file of the wrong kind is refused in words. Every PDF upload offers it (Collections, Nov 2026).
  With `compact primary` the button is the page's main action (Payroll's Properties & codes: bring the properties and codes in from the Rent Manager listing).
- `Fold`: a card that says what is in it in one line (`summary`, under the title and left-aligned with it at every width) and opens on a click: a breakdown, the history, the answered items. Inside a card use `flat`: a section between hairlines, since cards never nest.
- Small parts with it: `.n-marks` (a short list of lines, each with its `Mark`: what is open on a step, checks done), `.n-progress` (a bar that fills: steps done, a post running), `.n-thumbs` (a strip of photo thumbnails that scrolls inside itself), `.n-quote` (a note someone wrote, with who and when, and the original language under it), `.n-photo` (a photo shown whole in a drawer), `.n-error` (an error in words outside a field), and the utilities `.n-m0`, `.n-mt-4`, `.n-list`, `.n-nowrap`, `.n-small`, `.n-auto`.
- The Flow template on a phone shows the step in hand first and the map of steps after it.

### File drop, month strip, charts
`.n-drop` for uploads (dashed, gold on hover/drag). `.n-months` the twelve-month strip (gold bars, brick for negatives, hatched for empty months, tabular axis). `.n-chart` bars in ink or gold with a hairline grid; every chart carries its figures as its accessible name, and a legend sits beside it.

### Freshness: `<Freshness>`
When a page's figures were last read from an outside system (Rent Manager, AppWork), the Refresh button for those who may, and, after a Refresh, whether it worked and when (`result`, said on the page as well as in a toast). A failed read says so and that the page shows the last good one (`warn`). Goes in the page head's `actions`.

### Bars: `<BarList>`
Counts as horizontal bars, one row each: label, bar, count and share. Category tones (`rose`, `slate`, `plum`, `teal`), `ink`, `gold`, state tones only for state (`stop`, `warn`), `mute` for "not recorded". `parts` splits a bar (evictions and everyone else); `onPick` makes each row a filter button, pressed when picked. The figures are in the row's words.

### Save bar: `<SaveBar>`
Appears only while something has changed, sticky at the foot of the window. Simple form (`onSave`, `onUndo` or `onDiscard`, `note`): "Unsaved changes", Undo or Discard, and the one primary Save. Draft form (`title`, `line`, `actions`): what is pending and your own actions, such as Discard and Review and apply. Helpers for forms: `.n-with-unit` (a number field with its unit after it), `.n-checks` (a column of `.n-check`), `.n-list` (a plain list of rows split by hairlines).

### Levels and settings: `<Levels>`, `<SettingRow>`
- `Levels`: a level on a scale (None / View / Edit, or None / Allowed), a radio group with arrow keys. Each chosen level reads differently: None quiet, View information blue, Edit ink. `locked` turns a chosen None on something sensitive into a deliberate **No access** with a lock. An option that can't be picked carries the reason (`blocked`), said on hover.
- `SettingRow`: one setting on a settings page: what it is and one line on what it covers on the left, its control on the right, what opens under it (`more`) below. `sub` for a setting inside a group; `.n-setnest` is the quiet inset band that holds such a group.
- Utilities: `.n-narrow-only` (shown only where a `RegList` is hidden, for its stand-in such as a picker), `.n-fieldset` (checkboxes grouped without a box), `.n-bullets` (a plain bulleted list in a card), `.n-break` (long values wrap), `.n-nowrap`. Tabs placed straight in a card (`.n-card > .n-tabs`) switch a section inside it.

### Month strip, charts: `<Months>`, `<BarChart>`, `<RankList>`, `<ShareList>`, `<Spark>` (added by the Insurance rebuild)
- `Months` draws `.n-months`: twelve bars (gold; brick for a negative month, hatched for an empty one) with the months under them: three letters where they fit, one letter (N D J …) where they would collide (a phone, larger text). Its figures are its accessible name.
- `BarChart`: bars over a time axis (years, months) with the figure over each bar; ink, or `gold` for the series that matters. `RankList`: a ranked list (carriers, brokers, cost per unit) with the figure and a meter per row. `ShareList`: shares of a whole, figure and percentage, in place of a pie. `Spark`: a small line in a table cell. No category hues for magnitude; every chart says its figures to a screen reader.

### Tiles, link list, picklist, checklist, menu (added by the Insurance rebuild)
- `.n-tiles` / `.n-tile`: options side by side inside a card to compare and choose one (a renewal's quotes); the chosen one has `aria-current="true"` and the 2px ink ring; `.n-tile-figure` is its figure (body font, tabular digits). Not cards: never a card in a card.
- `.n-linklist`: rows of a side card that each open something (the brokers on a renewal), full-width 44px buttons.
- `.n-picklist`: a list of `.n-check` rows to tick inside a form (the properties a policy covers); the ticked ones are tinted.
- `.n-checklist`: what stands between a record and its next state, a `Mark` per line (a draft before it goes live; a renewal's checklist).
- `.n-menu-wrap` holds a `.n-menu` of rarely needed actions behind a small button (a quote's "⋯").
- `.n-check.n-tap` gives a checkbox in a table cell a 44px target so it can be ticked on a phone. `.n-expanded` is the detail row opened under a row.
- Bare `<input>`, `<select>`, `<textarea>` written inside `.n-field` take the field look without a class; `.n-hint` works outside a field too. Small helpers: `.n-small`, `.n-block`, `.n-nowrap`, `.n-push`, `.n-prewrap`, `.n-bullets`.

### Added by the Collections rebuild
- `<Journey>` (`n-journey`): where a long-running piece of work has got to, against how long it usually takes. A day count, a track (typical milestones as ticks, today as a gold-ringed marker, ink fill), then the milestones by phase: done ones with their day and a pace badge, the step in hand (tinted, "now" or "late"), the road ahead with "around" dates and what to expect. A folded row can hold earlier steps. The fill and the rows arrive in order; reduced motion turns it off. Used for a collections case (NTQ and Legal as one road).
- `<Switch>` (`n-switch`): an on/off setting saved with its form. Gold when on, the word On/Off beside it. `mixed` is for a switch that sets several settings at once when only some are on (Permissions' "Can send emails"): the knob waits halfway, it reads "Some", and switching it turns them all on.
- `<Thumbs>` (`n-thumbs`): a row of photo thumbnails, each a button that opens the photo, with a short caption; scrolls sideways when there are more than fit (the tubs' and unit paints' AppWork photos).
- `<Disclosure>` (`n-disclosure`): something folded until wanted (how a process runs, the notes behind an audit, a call's transcript). `row` draws it as one row of a list inside a card.
- `<Split>` (`n-split`): a list and the chosen record side by side on one page, for deciding items in turn (the monthly review). The record panel stays in view; below 1100px it hides and the page opens the record in a Drawer.
- `fmtCompact` ("$1.2M"): a headline amount in short form. Never alone: the exact amount to the cent goes beside or beneath it.
- Utilities: `.n-affix` (a number with its unit), `.n-docframe` (a letter or email shown in a drawer; `.short` for a short one, `.sig` for an email signature), `.n-code` (an identifier people read and type, such as a docket number: semibold, tabular digits, a size up), `.n-numbered` (a short list of steps done in order, each with its Mark), `.n-inline-form` (one field and its button), `.n-input.auto` (a field at its natural width in a row), `.n-pre` (text kept as written), `.n-indent-1/2` (levels in a breakdown), `.n-mx-auto`.
- Detail beside its register: the record's side column (Needs attention, Actions) sits beside the record whenever the record keeps 560px next to it (a container query on `.n-beside`, so an open or folded register counts), and above its main column otherwise, its cards side by side and the actions in rows. On a desk the register is 260px and the side column 280px, so all three fit at 1440.

### Added by the finish pass
- `<ServerTable>`: `DataTable` for a page rendered on the server, which cannot hand functions to the browser. Each row carries its `id`, the value each column sorts on (`row[key]`) and, where the cell is drawn, the drawing in `row[show]` (a node made on the server). `attention`, `rowClass` and `href` ride on the row. Everything else is DataTable.
- `Conversation`: a back and forth with one person, oldest first: theirs on the left, ours (`mine`) on the right on a gold wash, who and when under each (Leasing's Zillow chat). A record of everything that happened is a `Timeline`.
- `DataTable` `rowClass`: `dim` (a row with nothing in it yet, or one that no longer applies), `strong` (a header row among its lines), `total` (a summary row heading its lines that must catch the eye, such as a town over its properties: tinted and bold), `gone` (a row left out: dim and struck through).
- `ConfirmSpec` (from `@/components/ui`): a confirmation held in state until answered; render it with `<Confirm>`. The old `components/Confirm.tsx` and `components/Modal.tsx` are gone.
- Fields typed straight into a table cell: `.n-input.cell` (a floor on its width, `wide` for names), `.n-input.narrow` (a short figure), `.n-input.changed` (a corrected value, gold edge). `.n-toolbar-form` lays a short form in one wrapping row; `.n-inline-form.n-top` / `.n-wrap` for a textarea or two inputs beside their button.
- Small parts: `.n-formula` (a rule written as a formula), `.n-fig` (a key figure in a card body or cell), `.n-pair` (label and value on one line), `.n-label-field` (a name and a short field beside it), `.n-json` (a raw record from an outside system), `.n-boxed` / `.n-boxed-flush` (a group set apart by a hairline box), `.n-scroll` (a long pick list held short), `.n-band-row` (a band across the top of a card's content; `warn` for what stops the next step), `.n-card.stop`, `.n-card-head.toggle`, `.n-card-body.n-ruled`, `.n-summary`, `.n-tone-ok/warn/stop`, `.n-note`, `.n-hidden`, `.n-row.nowrap`, `.n-row.n-row-loose`, `.n-full`, `.n-pull`, `.n-self-end`, `.n-maxw`, `.n-mt-6`, `.n-pad-y`, `.n-regular`, `.n-dl.n-cols-4/5` (a fixed count of figures across), and column widths `.n-col-xs/sm/md/date` for a hand-built table of fields.
- The not-found page drops `<NotFoundMark />` (components/NotFoundMark.tsx): no module tab is current and no module menu shows.
- Detail beside its register: the record's tabs wrap to a second line rather than scroll.

### Added by the Administration pass
- `<Menu>` (`n-menu-wrap` / `n-menu`): a row's rarely needed actions behind one small "⋯" button, so a table shows its one common action and not a wall of buttons (People: **Access**, then Rename, password reset, and Remove access last, after a rule, in brick). Placed against the window, so a table that scrolls inside its card never cuts it off, and always wholly inside it (`placeMenu`, `components/ui/place.ts`): under the button with their right edges together; where that would run off the left (a phone, where a record's Actions wraps to the left of its head) from the button's left edge instead; above the button when there is no room below; and when there is room on neither side (a phone at large text) it slides over the button so every item still shows. Only a menu taller than the window scrolls inside itself. `check:layout` opens the first few menus on every page on the phones and fails one partly off the screen (rule 15). Escape or a click elsewhere closes it and focus returns to the button; arrow keys move between items. On a phone the button and each item are 44px. With `text` (a record's **Actions**) the button carries a down arrow, and `{ heading }` items name each group (`.n-menu-heading`); its items say what they do, with no "…".
- `<DatePicker>` (`n-datepick-wrap` / `n-datepick`): one day picked from a calendar where only some days can be picked (`available`): the days a record was kept (Collections performance's daily figures). A browser's date field can only limit a range, so the portal has its own. The button shows the day with its weekday (or `text`); the calendar opens under it, placed against the window as `Menu` is. Days that can't be picked stay in the grid, faint and disabled, so the month still reads; the month arrows skip months with nothing to pick. Arrow keys move between days that can be picked, Page Up/Down by month, Enter picks, Escape or a click elsewhere closes it and focus returns to the button. `note` says under the calendar which days can be picked. On a phone each day is 44px.

### Added by the review fixes (Nov 17, 2026)
- `.n-detail.tabbed` (a record with tabs over its main column): the tabs sit in `.n-detail-tabs`, a row of their own above the two columns, so the side column (Before it can go live, Needs attention) starts level with the record's first card. Stacked, the order is tabs, record, side, and the side column still moves above the record where it would. A record's actions go in one **Actions** `Menu` in `.n-detail-tools`, in the tab row over the side column (under the head, above the cards; stacked, first and on the right), not in an open card.
- `<Detail sideFirst>`: the side column comes first in the source, so keyboard focus meets Needs attention and the actions where they are seen above the record (a case beside its register); beside the record, CSS keeps it on the right.
- `<Crumbs label>`: a breadcrumb that is not the page's own (a demo) gets its own landmark name.
- `<AuthLayout specimen>`, `<Standalone specimen>`: the frames drawn inside another page (the gallery) without their own `<main>` and `<header>`.
- `fmtDate(d, { missing })`: the words for a day not recorded, as `fmtMoney` has.
- Named measures in tokens.css (`--w-menu`, `--w-select`, `--w-field-narrow`, `--measure-sm`, `--w-search`, `--w-auth-card`, `--w-auth-pitch`, `--w-findbox`, `--measure-md`, `--measure-lg`) and `--table-max` (1200px): no bare widths in system.css.
- `NoteInput id`: a note box tied to its label.

### Added by the design audit (Nov 2026)

<!-- AUDIT ADDITIONS: signed-out -->
- `.n-auth-aside`: the quiet line of links under a signed-out form ("Forgot your password?", "Back to sign in", "Forgot the password you chose? Reset it"). Each link is a 44px target without pushing the form apart; `end` puts it on the right, under a field. Never a bare link in a row beside an empty spacer.
- In the signed-out door (`.n-auth-card`) the password field's Show/Hide fills the 44px field, so it is a full thumb target.
- Each signed-out page names itself in the browser tab ("Sign in · Nova"), as the standalone pages do; the ones opened from a link are kept out of search engines.
- A signed-out page that is still checking (a reset link's session) shows `<Skeleton>` under its heading rather than a blank door.
<!-- END AUDIT ADDITIONS: signed-out -->
<!-- AUDIT ADDITIONS: shell -->
**Home and the shell**
- `.n-kpis`: the column of key figures beside the work on a dashboard (Home's month). When the dashboard folds to one column the figures sit side by side (two-up on a phone) instead of a tall stack, each growing to fill its row so an odd one out takes the whole row.
- Home's queue is one card per module in `.n-wide-cols c3` under the section heading "Needs you today", with a quiet count in each card head: stacked on a desk, two across from 1600.
- **Touch:** in the touch shell (up to 1000px, phone and tablet) buttons, pills, tabs, segmented switches and a queue row's link are at least 44px.
- **Header at wide:** the module tabs space out and Find anything grows (`--find-w`: 300, 360 from 1600; `--modtab-gap` grows with it), so the header reads as one bar across the window.
- A centred one-question dialog (`.n-modal.center`, `.n-modal-icon`, `.n-countdown`): the idle sign-out warning. A centred dialog's title is `--text-h2-sm` (21).
- Toasts (`components/Toast`, `.n-toasts`) sit above the phone's tab bar; `.n-withheld` is a figure this person is not given ("Hidden"). Any page without its own loading state shows `SkeletonPage` (`app/loading.tsx`).
- Data-driven sizes in the system parts are custom properties the CSS reads: `--w` (a bar or meter's width), `--h` (a bar's height), `--x` (a marker's position), `--c` (a swatch's colour).
- `/design` opens with a contents strip (`PillLinks`) and shows every part `components/ui` exports; whole frames (AuthLayout, Standalone, a loading page) are drawn at half size inside `.n-specimen` (inert).
- The module menu's group labels keep their space above every group but the first. `/design` and its template examples belong to no module: no menu, no current tab.
<!-- END AUDIT ADDITIONS: shell -->
<!-- AUDIT ADDITIONS: insurance -->
#### Insurance
- `<TextButton>` (`.n-link.n-textbtn`): an action that reads as a link, inline in text or a row of a table or timeline (Edit, Remove, Attach a file, a document's name that opens it). It does something on this page; a link that goes somewhere is a `Link` or `LinkButton`. `arrow` adds →, `size="sm"` (or `sm`) a size down; on a phone it keeps a 44px target. Never a raw `<button className="n-link">`.
- `<RowButton>`: one full-width row of a `.n-linklist` (the documents on a claim, the brokers on a renewal). It may share its row (`li.n-row`) with a small `TextButton` such as Remove.
- `.n-meter-fill`: the fill of a `.n-meter` whose length comes from the data, set as `--w` (`style={{ '--w': '40%' }}`), so a page never writes a width of its own.
- `.n-row.tight`: a row of small things that belong together, such as the badges naming what a policy is missing.
- `.n-row.fit`: a row kept on one line within its space, its select or input narrowing rather than pushing out of a narrow window (Performance's day picker: ‹ day ›).
- Every badge stays on one line while it fits and wraps inside its pill when it doesn't, so it is never clipped at the edge of a cell or card (`check:layout` fails clipped text). `.n-badge.wrap` is no longer needed.
- `.n-grid.c2.n-four`: four equal panels, two across on a desk and phone-stacked as `c2` is, all four in a row from 1920px, where the page is at its full width (Analytics' ranked lists).
<!-- END AUDIT ADDITIONS: insurance -->
<!-- AUDIT ADDITIONS: payroll -->
- `.n-progress` reads its fill from `--w` (`style={{ '--w': pct + '%' }}`), so a page sets the share and never a width.
<!-- END AUDIT ADDITIONS: payroll -->
<!-- AUDIT ADDITIONS: collections -->
- **Detail beside its register, strip** (`.n-beside.strip`, with `.n-actions-set`): wherever the record's side column sits above the record (whenever the record would have under 560px beside it; tablet and phone), Needs attention runs across the width and the actions sit in one wrapping row, each group (`.n-actions-set`: its `.n-actions-group` name, then its buttons) kept together, and the side's note moves to the end. The step in hand stays in the first screen instead of under a tall card of stacked buttons beside an empty band. In a side column a set adds nothing. Used by NTQ and Legal case pages.
- **Columns that fit their column** (`.n-fit` > `.n-fit-cols`): a stack of cards that sits two across once its own column is 1080px wide (a container query), not the window. For a record's main column, whose width depends on whether the register and the side column are beside it. `.n-span` takes the row (the step in hand); the case journey and the case's tabs sit side by side on a wide record.
<!-- END AUDIT ADDITIONS: collections -->
<!-- AUDIT ADDITIONS: compliance -->
- `<Chip onRemove removeLabel>` (`n-chip`): a filter in force, or a value picked into a list, as a pill with a × that removes it. `removeLabel` says what the × does ("Show every move-out", "Put Sam back in the ranking"). On a touch screen the chip grows so the × is a 44px target. Without `onRemove` it is a plain pill. Never a raw `<button>` inside `.n-chip`.
- `.n-share` (the small meter beside a figure in a table cell) takes its length from `--w` (`style={{ '--w': '40%' }}`), so no inline width.
- `.n-grid.auto.fit`: a few equal cards (two to four) that share the whole row on a wide screen instead of leaving empty columns after them, and wrap one under another as it narrows (the three ways of counting move-outs on Why they left).
- `<CountSpark values label>`: a sparkline of counts (jobs a week), drawn from zero so a steady 0 and a steady 10 do not look alike; the plain `<Spark>` scales between its own low and high and suits money. `label` names the series ("Jobs done per week, last 12 weeks"); the figures follow it in the accessible name.
<!-- END AUDIT ADDITIONS: compliance -->
<!-- AUDIT ADDITIONS: admin -->
- A list of `SettingRow`s (Permissions, Roles, the invite drawer, the jobs) is **one column at every width**, never two across (owner, Nov 2026: side-by-side columns of levels were hard to track). On Permissions each page's parts and actions sit behind one closed `<Disclosure>` "Fine-tune" under its row.
- `.n-tall` on a card in `.n-form-cols`: the card takes two rows of the side-by-side form (a password card with its rules beside two short cards), so the short card after it sits under the first instead of below a gap. Only from 1600px, where the cards sit side by side.
- Access on a page or a role (Permissions › By person, Roles, an invitation) is one `SettingRow` per page with `Levels`, grouped by module, each module one closed `<Disclosure row>` whose summary says what it opens ("6 of 8 pages · Edit 4 · View 2") and how many settings differ (owner, Dec 16 2026: less scrolling); finding a page opens the modules that hold it. Where the editor allows it, a module opens on a `sub` row "Every page in Insurance" with a `Seg` None / View / Edit that sets them all. On Permissions › By person the person's access is split into `Tabs` (Pages, Switches, Properties, Differences from the role, History) under a summary card, and the property limit chooses with `PropertyPicker` and `MultiSelect` like every other property choice. Opening a page shows its parts and actions as `sub` rows in a `.n-setnest`. A level that can't be had is offered with `blocked` and its reason (a part above its page, an action without the page level it needs, a pay part without Pay and rates). A person's own setting carries a `warn` badge, "Differs from Office editor: role gives View", and a `TextButton` "Back to the role". No new part was needed for it.
- `.n-checkcols`: a long list of `.n-check` rows in newspaper columns of at least 240px, as many as fit; one column on a phone. Use it instead of one tall column beside short ones, and never inside a scroll box.
<!-- END AUDIT ADDITIONS: admin -->

### Added by the time-card review redesign (Nov 18, 2026)
- **Work list** (`DataTable` with `expanded`, plus `<RowToggle>`): many items for a few people. One row per person (name, what they are, what is on their card, the counts to act on) whose name is a `RowToggle` (chevron that turns, `aria-expanded`); the row opens in place to a compact table of their items, one line each. The other view of the same items is one full-width section per rule (`Card` with "What to do" said once under its head, then a sortable table). **Never a grid of cards for more than a few items**: at real volume cards of different heights leave holes (`check:layout` fails a row of cards whose tallest is more than 40% taller than its shortest, and any grid of more than 12 cards; a card made to span two rows, `.n-tall`, is measured against the stack beside it). It follows its own width (`.n-worklist`, a container query): under 1100px the columns that only add context (`.n-col-wide`: position, department, properties, job) drop out, as in a pay run's step. On a phone a person's card keeps the name, what is on the card and the counts to act on (`phoneHide` the rest). Drawn on `/design` (Work list).
- **One main action per item, promoted by rule:** each item shows one button and keeps its whole set of actions under "⋯" (`Menu`). Which action is the button depends on the rule and the state, never the view (the time-card review: an early or late punch → "Not an error…", anything else → "Fixed"; an answer to accept → "Accept").
- `<Crumbs back>` / `<PageHead back>`: a way back that is not the crumb above ("← Back to Step 2 of the run") sits at the end of the crumbs' row after a hairline. Never a lone button at the far right of the head.
- A figure that filters (`Figures` item with `onClick`), when chosen: gold tint, the label in ink, and a 3px ink rule under it.
- **Text is the same size at every desktop width** (owner, Nov 19 2026): the type tokens never step up with the screen; only a phone at a larger text setting changes them.
- `Alert` on a phone puts its action under the words, never beside them in a squeezed column.
- **Panels side by side end together:** `.n-pair-wide`, `.n-wide-cols`, `.n-form-cols` and `.n-grid.n-top` stretch the cards in a row to one height, so a short panel never leaves a hole under it. The colour tokens on `/design` are one list (`.n-swatches`), not a wall of cards.
- **A short table's card ends with it:** a card holding only a table of six columns or fewer (and its toolbar) is no wider than the table's reading width, so a short register never sits in a wide card with an empty right half. The reading width is `--table-max`: 1200px, 1360px from 1600 (rows stay within `check:layout`'s 1,400px).
- In a table on a desk a badge keeps its words on one line (it may wrap again in a phone's card). Identifiers in a table cell (a policy number) take `className: 'n-nowrap'` so they never split at a hyphen.
- On a phone: each toolbar filter takes its own row (two side by side cut their words at larger text), and a figure's value never breaks: a figure too wide for half the row takes the whole row.
- Tab rows wrap to a second line on a phone or tablet (never scroll with a hidden scrollbar), as a record's tabs already did.
- A sortable header sits on the header row's bottom whatever its alignment (a number column's header used to sit 5px high).
- A figure strip inside a card has no box of its own.
- A queue row's badge and its way in sit side by side on a desk (not stacked into a third line).
- A page head whose aside holds only actions lines them up with the title.
- On a phone a segmented switch wraps instead of hiding choices off its edge, and a wrapped crumb keeps its "/" on its first line.
- **A list page's queue card keeps the reading width:** a card of queue rows on a `list` page (documents still to check above a register) is held to `--table-max` and centred, like the short register under it, so a row's link stays beside its title.
- `.n-dash.solo`: a dashboard with nothing beside the work keeps the work at the reading width (`--table-max`), so its queue rows never stretch across the window.
- `.n-mailview`: an email shown in the page as it will arrive (the reviewer's email on View as the reviewer). Built for a mail window, it moves sideways inside its own box on a phone, as a wide table does.

### Calendar (owner, Dec 7 2026, Leasing's showings: "Make the Calendar look more like a calendar")
- **A week by the hour** (`TimeGrid`, `.n-cal` in `.n-cal-wrap`): the days side by side, the hours down the side, each event a block as long as it lasts (`.n-cal-event`, placed by `--top`/`--len` minutes; events at the same time share the day by `--col`/`--cols`), all-day events in a strip above, a red line at the time now. Each person has a category colour (`info`, `plum`, `teal`, `rose`, `gold`, `slate`, named in badges above the grid); `quiet` grey is an event that isn't ours, `free` green dashed an open time, `warn` with a strike one that didn't happen. A block that opens something is a link. The page works out New York days and minutes; the grid does no time-zone arithmetic.
- **A month by the day** (`MonthGrid`, `.n-month`): a square per day from Monday, the date in its corner (today in a dark circle, days of other months on paper), its first few events as chips and "+N more". Both scroll sideways in their own box on a phone. Moving between weeks or changing what is shown keeps the page where it is. Drawn on `/design` (Calendar).

### Day grid (owner, Nov 23 2026, the time card in the portal)
- **A period read day by day** (`.n-daygrid` in `.n-daygrid-wrap`): a column per day, labelled rows down the side in groups (`tr.group`), the labels held still while the days move sideways inside the grid's own box, as Fingercheck's Time Card does. Figures are tabular; an empty cell is blank. Today's column is gold-washed. In-punches read `.in` (ok colour), out-punches `.out` (info colour); something missing or wrong reads `.warn`. A cell that opens its detail is a `<button class="n-daygrid-cell">` (underlined), and the detail opens in a `Dialog` over the grid. Drawn on `/design` (Day grid).
- It opens in a **full-width drawer** (`<Drawer wide="full">`, as wide as the page, `--content-max`): something read across, not filled in.
- A record opened from a cell is **read first**: its window shows the details, with **Edit** for someone who may change it, and the form replaces the details only then (Cancel goes back to them). A day's several lines (its paid hours) are a short table in a wider window (`<Dialog wide>`, 880px).

### Work boards, week plans and empty values (owner, Nov 19 2026, after the make-ready board)
- **Empty is blank or quiet.** A cell with nothing to say is left empty (or a quiet `n-sub` dash in a totals line), never "None", "No items yet", "Nobody yet", "Not recorded" or "—" on row after row. A column that would say the same thing on most rows (the same placeholder, or "Yes" on every row) does not exist: drop it, or say it once above the table ("No crew is set on 103 units"). Rows blank in the same several columns are another list: give them their own table with only the columns that apply (the technicians with nothing completed, owner, Dec 28 2026). `check:layout` fails a column whose cells repeat one placeholder on 60% or more of five or more rows.
- **A tint marks the exception.** A row tinted to draw the eye (late, at risk) is one of a few; when most rows would be tinted the tint says nothing, so the state goes in its own column (a `Badge` or `Mark`) and no row is tinted. `check:layout` fails a table with more than a fifth of its rows tinted.
- **Columns fit their content.** No column is far wider than anything in it while its neighbours wrap; a column of short words is narrow and the wrapping column gets the room. `check:layout` fails a column more than two and a half times (and 200px) wider than its widest content beside a wrapping one.
- **A week plan** shows each crew's (or person's) work on the days it is planned. A day with nothing planned is an empty cell, never "None". Work with no day yet is **its own list under the plan** (or beside it on a wide screen), not a column of the week, and work that is behind is its own list too: the week holds only planned days.
- **A work board** (units being turned, cases moving through stages) is a list of what needs someone, with the counts of what is waiting at its head: the state in one column, the open work in another, and nothing repeated on every row. A unit with no items yet leaves its items cell blank; the flag that matters ("No items after 24 hours") says it where it needs someone. The usual starting state ("Not started") is blank too, so the status column shows only what differs.
- **Tabs and segmented choices** come only from the system (`Tabs`, `TabLinks`, `Seg`, `Pills`): one selected look everywhere, never boxed. `check:design` fails tab markup made by hand (`raw-tabs`); a mouse click never leaves a focus ring (`check:layout` clicks one and fails a ring; only `:focus-visible` shows one).
- **Before a page merges** it has test data at live volume in `scripts/test-data/` and an entry in `docs/design-audit/VISUAL.md` scored after looking at it at 1440, 2752 and a phone at 160% text (`npm run check:gates`, in CI).

### Large screens (owner, Nov 19 2026)
The owner works on a 3440 × 1440 ultrawide at 125% (a 2752px window). A bigger screen adds paper at the sides, never longer rows or bigger type:
- **The header spans the window** at every width: the logo at its left edge, the account at its right. The module menu stays at the left edge, under the logo.
- **The page stops at `--content-max` (1600px)** and sits centred in the room right of the menu: its title and buttons, cards and tables. It never grows on a bigger screen, and no table is wider than it.
- **Nothing scales:** text is the standard size at every desktop width, and spacing and controls are the same on every wide screen.
- **Narrower parts sit centred** in the page: a short table's card (six columns or fewer, held to `--table-max`), a narrow card (`.n-card.n-maxw`), a one-column dashboard (`.n-dash.solo`). A reading page is one column at the measure, its head with it.
- **A list opens its record on a click**, at every width; there is no panel beside a list.
- **Focus** shows only for the keyboard (`:focus-visible`); a mouse click never leaves a ring. The chosen menu item is marked by its weight and a gold bar at its left edge, never a box.
- **In CI** (owner, Nov 19 2026) a pull request checks signed-in pages only where its changes reach: `scripts/layout-scope.mts` follows each changed file through the imports to the pages that use it and adds a smoke set (Home, Policies, a policy, Permissions). A change to a shared design file (the styles, `components/ui`, the shell, `lib/permissions`, `lib/modules`, the check itself) runs the full sweep instead (`.github/workflows/layout-sweep.yml`), split into parts worked out before anything loads at the cost measured in CI (8 s a check behind sign-in, twice the 4 s measured on a healthy day; 4 s for `/design`). The test project's sign-in service stalls when many runners ask it at once, so one sweep runs at a time across every pull request and manual run (the `layout-sweep` lock), and inside it at most four parts run together; the parts fill whole waves of four, each within 16 minutes of checking (`sweepPlan`): today a pull request's sweep is 4 parts in one wave, a manual full run 8 parts in 2. A pull request checks the PR widths (the iPhone at 390 at plain and large text, 768, 1440 and the owner's 2752) without screenshots. Nothing runs on a schedule (owner, Nov 22 2026: the nightly sweep alone used more than the month's free Actions minutes): checks run when something changes, and a full sweep of every page at every width and phone size is a manual run of the Design workflow, for example once after a run of merges. A pull request that changes only documents runs no checks; a newer push cancels the run still going on the same pull request; the sweep's parts reuse the design job's build and a cached Chromium. `--budget-min` refuses a run over its budget before the browser opens. Each run prints the pages it checked and why (`npm run test:layout-scope` proves the choice).
- `check:layout` fails, from a desk up: a header that does not span the window or keeps its logo or account off the edge; a page or any card or table wider than `--content-max`; a page not centred right of the menu; a card or table narrower than its column and not centred in it. Each rule is proved on planted pages (`npm run test:layout-rules`).

### Sections: `<Sections>`, `<PageSection>` (owner, Nov 23 2026)
A long settings page in sections, with the list of sections beside it to jump to: Payroll setup. Its groups are headed in bold ink over a hairline, with their links set in under them, so a heading never reads as one more link. The list stays in view as the page scrolls and marks the section on screen (`aria-current="location"`, a gold bar like the menu's); on a tablet or phone it sits above the sections as a wrapping row of links. Each `<PageSection id title sub actions>` has its own address (`#id`), its title an `h2` over a hairline, and holds the section's cards and tables. Use it on the `form` template when a page has more than five or six subjects that people look for by name; a handful of short subjects stays as cards (`.n-form-cols`).

### Setup pages: `<SetupPage>`, `<SetupCard>`, `orNotSet` (owner, Dec 15 2026: "Make all setup pages match")
Every module's Setup page is one pattern (`components/ui/Setup.tsx`; the inventory behind it is `docs/setup-pages-plan.md`; drawn at `/design/templates/setup`).
- `SetupPage module href lede groups canEditAny actions`: the `form` template, the head (crumbs *Module › Setup*, title "*Module* setup", one sentence), the section list on the left (`Sections`), and, for someone who may change nothing on the page, one line under the head: "You can see this setup but not change it."
- `PageSection` per subject group, as on any `Sections` page.
- `SetupCard id title sub canEdit word onSave onCancel view`: one subject. Closed, its settings read as words (`view`, usually a `DL`; a value not set reads "Not set" in the quiet colour through `orNotSet`). Its one button says what it does: **Add** while nothing is set, **Edit** otherwise, **Change** for a single choice. Open, its fields (`children`, an `.n-form-grid` of `Field`s) with **Cancel** and **Save** on the card. One card is open at a time on the page; Save waits until something changed, runs the action through `useRun` (a `Result`: "Saved." or the action's message as a toast, a refusal in plain English, a `field` error on its field) and closes the card only when it worked.
- **Who may change it** is the card's part: the page passes `canEdit={holds(p, part, 'edit')}`, the same part the action checks with `refusal()` and, on a settings row split into sections, the database trigger (`private.guard_settings_sections`, `lib/*-settings-sections.ts`). Without Edit the card shows its words and a **View only** badge, never a greyed field.
- A list whose rows act on their own (agents, catalog items) is a `SetupCard` with no `onSave`: `actions` holds its Add, each row opens a `Drawer` with its own Save.
- People are picked from who holds the job (`lib/permissions/jobs.ts`), properties with the property foundation (`pickerChoices`, `<PropertyFilter>`), never a typed list. `npm run check:design` (`setup-page`) keeps every Setup page on `SetupPage`; the pages not moved yet are in `scripts/setup-pages-allowlist.json`, which only shrinks.

### Phone pages for the field: `<BigChoices>`, `<QtyStepper>`, `<PhotoField>`, `<UnitPicker>`, `<DoneMark>` (owner, Dec 9 2026, Inventory)
For people who are not comfortable with technology, on a phone: one question per screen, answered by a big choice (at least 56px, a word and a line under it, an icon where it helps; the expected answer can be the gold one). A quantity is `QtyStepper` (− and + at 56px, typing works). A picture is `PhotoField`: the camera opens directly on a phone and the photo is shrunk on the phone (`shrinkPhoto`, ~1600px JPEG) before it is sent. A unit is `UnitPicker`: units used lately first, then a search by the shorthand people use ("73-C06"), each answer with its address in words. Finishing is `DoneMark`: the whole screen turns to a green check with one sentence, then goes home by itself. None of these hold words of their own: the page passes them, so a page can show everything in Spanish.

## Page templates

Every page's root is `<Page template="…">` (`.n-page`, `data-template`) and starts with `<PageHead>`. The template is required (`npm run check:design`); it is what decides how the page uses the screen, so every page scales the same way. Each one is drawn full-size with invented figures at `/design/templates/<template>`.

| Template | Parts | Use for |
|---|---|---|
| **List** | PageHead (title with count, one line, the page's action) → optional Figures → Card with Toolbar and DataTable | Registers: Policies, Claims, NTQ cases, Pay runs, Move-outs |
| **Detail** | Crumbs → PageHead (title + status badge, meta line; the key value in tabular digits on the right with its term) → Figures → Tabs → `<Detail>`: main cards on the left, `<Attention>` and the actions on the right (sticky) | A single record: a policy, claim, renewal, case, employee |
| **Detail beside its register** | `.n-beside`: `<RegList>` on the left, the Detail template on the right | Records worked one after another: Policies, NTQ, Legal, Move-outs |
| **Dashboard** | PageHead → `.n-dash`: the queue or main work on the left, key figures on the right | Home, each module's Today/Overview |
| **Flow** | PageHead (step n of N, process-by date) → Figures → `.n-flow`: StepList on the left, the step in hand on the right ending in StepFoot | Long work with gates: the pay run, a renewal |
| **Form** | PageHead → `.n-form-page` (760px; `.n-form-cols` side by side on a wide screen) of Cards with Fields | Settings pages (My account). Every module's Setup page is the form template through `<SetupPage>` (`/design/templates/setup`) |
| **Reading** | PageHead → `.n-reading` card at the measure | A letter, a long explanation |
| **Signed out** | `<AuthLayout>`: on paper, the headline and the four modules; on white, the one form | Sign in, invitation, password reset, email confirmation |
| **Standalone** | `<Standalone label>`: Nova's header, then the page | The approval link |

### Page templates at every width

Named widths: **phone** ≤680 · **tablet** 681–1000 (the phone shell: compact header, tab bar) · **desk** 1001–1599 · **wide** 1600+. The header and the module menu span the window at every width; the page stops at `--content-max` (1600) and sits centred right of the menu; its padding and the side columns grow a step at wide (tokens above). The checks in `npm run check:layout` run on real phone emulation (Pixel 7 at 360 and 430, iPhone 14 at 390), each at text 100% and 160% (Android's larger text: every type token scaled), then at 768, 1280, 1440, 1920, 2560, 2752 (the owner's 3440 at 125%), 3840 and 5120; `-- --sweep` runs both phones at all three widths at 100%, 130% and 160%. A page must not be laid out wider than the phone (a phone zooms out to fit it), cut text, put anything partly past the screen's edge, start a line with `·`, or leave the end of the page under the tab bar.

| Template (`template=`) | Phone / tablet | Desk | Wide (to `--content-max`) |
|---|---|---|---|
| `list` | Table rows become cards; figures two-up | Full width of the frame | Full width: the table gets the room. Collections of equal cards use `.n-grid.auto` (more columns as it widens); two related panels use `.n-pair-wide` (stacked on a desk, side by side from 1600) |
| `detail` | One column; Needs attention and actions first | Main + `--col-side` (320) | Side grows to 360; long stacks of cards inside the main column may use `.n-wide-cols` (two across from 1600) |
| `beside` | The register is its own page; a picker (`.n-narrow-only`) stands in | 1101–1439: register **folded** to a button above the record ("Cases · 42") that opens it, the record's side column beside it. From 1440: register open (260 → 320) with the record and its side column beside it | Register open; three columns whenever the record keeps 560px. The person's open/fold choice is remembered for the session |
| `dashboard` | One column, the work first | Work + `--col-dash` (340) | Side grows to 380; from 1920 the work keeps a reading width (`--table-max` plus its card's padding) with the key figures right beside it, so a queue's link stays beside its title; the work column may use `.n-wide-cols` or `.n-grid.auto` |
| `flow` | The step in hand first, the map after it | Map (248) + step. A record inside the step (a renewal's `Detail`) puts its side cards (Brokers, Actions) in the map's column, under the step map, so they stay in the first screen | Map 272; step gets the rest; from 1600 a record's side column sits beside the step |
| `form` | One column, 16px fields | One column at `--form-w` (760) under the head | Add `.n-form-cols` on `.n-form-page` when its cards stand alone: they sit two or three across, each still at reading width; `.n-span` for a card that spans. A form that must read top to bottom stays one column, left-aligned with the head |
| `reading` | Full width | The page is one column at `--measure` (72ch), its head with it, centred | Same: text never stretches |
| Signed out (`AuthLayout`) | The door only, logo above | Place and door, half and half | The door keeps a share (min 560px); the pitch sits centred in its half at 620px |
| Standalone (`<Standalone>`) | Full width | Frame width (working pages: shared reports) | Same; `reading` keeps a 1180px column (the approval link) |

No side column is ever wider than the main column beside it, no page scrolls sideways, and a working page uses its full width up to `--content-max`.

**Page head:** the title says what the page is (count first where there is one: "11 current policies"); at most one plain sentence under it; the work starts in the first screen. A record's head passes `lede` as a list of lines (`lede={[who · broker · agent, 'Covers …']}`), each kept on its own line (`.n-head-line`), never one run-on line wrapped by the phone. A list whose lede is more than a line on a phone also passes `short`, shown on a phone in its place, so the list starts in the first screen.

## The shell

- **Header** (white, 60px, sticky): the logo (to Home); a tab per module the person can open (Home first, Administration last); Find anything; the account menu (My account, Administration, Sign out). The current tab is ink 600 with a gold-700 underline.
- **Module menu** (188px, beside the page): the module's state in one line at the top with its mark (`attention` when there is work, `done` when clear; it leads to the work when there is some), the module's pages (current page a white tile with a hairline ring, counts in amber), at the foot, the module's one most-used action (a module-wide start, such as New policy or Add a tenant, drawn with the plus icon). A page's own main action goes at the right of its `PageHead`, which declares it (`data-main-action`); the foot action hides on its own page and on any page that declares a main action, so a page never offers two. The foot action is only ever a create: a link to one record (a run) belongs in the status line. Home, My account and `/design` have no menu; the template examples have a menu of the templates, at the real width.
- **Phone** (below 1000px): a compact header (the mark, where you are, Find, the account) and a **tab bar at the bottom** with Home and the modules; **More** opens the module's pages, Administration and My account in a sheet. When the six labels don't fit (larger text, a narrow phone) only the current tab shows its label; the others show their icon and keep their name for a screen reader. The page always ends above the bar (`check:layout` fails a page whose last row is under it).
- The time-card reviewer sees only her page: no tabs, no search.
- Standalone pages (sign in and its family, the approval link) bring their own frame even when someone is signed in.

## Do's and don'ts

**Do**
- Let text wrap. A word longer than its line breaks (the page sets `overflow-wrap: break-word`); a pill's label, a field in a row and a one-line form's button wrap or shrink to the card. Nothing is cut off with an ellipsis or a box that hides its overflow (a register row, a bar's label, the phone header's page name); a word too long for its column stands on end (a chart's label) or shortens (one-letter months). `check:layout` fails clipped text at 160% text on a phone.
- Build every page from `components/ui` and the `n-` classes; add to the system first when something is missing.
- Keep one gold primary button per screen, and name it for what it does.
- Put what needs action first: the queue on Home, Needs attention on a record, the alert above the table it concerns.
- Show the number: money with cents and brackets, a percentage as a number, zero as $0.00.
- Use the full width for working screens; keep dense screens dense.
- Let every column sort and every filter stay put for the session.
- Write labels for jobs, not people.

**Don't**
- Don't add a page-specific stylesheet, inline colours or font sizes.
- Don't use dark header bands, gradients, glass or decorative motion.
- Don't put a coloured stripe on the side of a card, row or alert.
- Don't use green, amber or red for categories.
- Don't hide information to look clean, or add a click to a common task.
- Don't let a side column run longer than the main one, or put a scroll box inside a panel.
- Don't use browser `alert`/`confirm`, table gridlines, or uppercase letter-spaced labels.

## Words: one term for one thing

Use these words across every module (the full list, with what each replaced, is in `docs/design-audit/LEDGER.md`).

| Say | Means | Not |
|---|---|---|
| Needs you today | The queue on Home, across modules | Inbox, Tasks, To-do |
| Needs attention | What is wrong on a record now (the record's side column) | Issues, Problems |
| Find anything | The header search | Search, Quick find |
| Hidden | A figure this person is not given | N/A, blank, $0.00 |
| Clear filters | Resets a register's filters | Clear |
| Open in Rent Manager / Open in AppWork | The link out to the record in that system | A bare "Rent Manager ↗" |
| Refresh now | Read an outside system again (a plain button; Freshness says when it was last read) | Sync, Reload |
| Access removed | Someone who can no longer sign in; their account and records are kept | Switched off, Deleted |
| Role | The saved set of pages, parts, actions and Pay and rates a person starts from (Permissions, Roles) | Template, Starts from, Admin/Editor/Viewer |
| Differs from the role / Back to the role | A person's own setting, and putting it back to what their role gives | Override, Own setting, Follow template |
| Time-card reviewer | The switch on a person that lets them answer time-card exceptions from the emailed link | Reviewer role |
| Automatic | A change with no person behind it | Import, System |
| Go to sign in | The way back to sign in from a dead end | Back to login, Log in |
| Open runs | Every pay run not yet closed | Open periods |
| Job | A work order or an inspection done in AppWork | Work order only |
| N days overdue / N days left / Expired N days ago | How late, or how long until | Nd overdue, N days expired |
| Judgment | A court's ruling | Judgement |
| Not sent yet | A time-card item the reviewer has not been sent yet (the office's view) | Open |
| With the reviewer | A time-card item sent to the reviewer and not answered yet (the office's view; the reviewer sees "To answer") | Sent, To do |
| Matches the premium / Doesn't match the premium (Matches / Doesn't match; adds up) | Figures that agree to the cent | Ties, does not tie, breakdown ties, breakdown incomplete |

People are named by their job, never by a pronoun that assumes a gender ("the reviewer", "the technician", "they").

## How to add a new page

1. **Pick the template** by the page's job: `list`, `detail`, `beside`, `dashboard`, `flow`, `form` or `reading` (see "Page templates at every width" and `/design/templates/<name>`). Signed-out pages use `AuthLayout`; pages opened from an emailed link use `Standalone`.
2. **Start it** with `<Page template="…">` and `<PageHead>`: a title that says what the page is (count first where there is one), at most one sentence under it, the page's one primary action on the right.
3. **Build only from `components/ui` and the `n-` classes.** Tables are `DataTable`/`ServerTable`, actions are `Button`/`LinkButton`/`TextButton`, dialogs are `Drawer`/`Dialog`/`Confirm`, money is `<Money>`/`fmtMoney`, dates `fmtDate`/`fmtTime`. Nothing inline but a data-driven custom property (`style={{ '--w': pct + '%' }}`).
4. **If a part is missing, add it to the system first:** the component in `components/ui` (exported from `index.ts`), its rules in `system.css` on tokens, an entry in this file, and a drawing on `/design`. Then use it.
5. **States:** loading (`Skeleton`), empty (`Empty`, saying what to do next), error (`Alert` in words), zero shown as a number, a very long name, a huge table (`pageSize`).
6. **Words:** use the terms above; buttons name their action; money with cents and brackets; New York dates; 12-hour times; never N/A.
7. **Check it:** `npm run check:design`, `npm run check:layout -- --signed-in --only <path>` (look at the screenshots at 390 and 390 with 160% text, 1440 and 2560 at least), `npx tsc --noEmit`, `npm run build`, and the module's tests. Fill in the pull request's design checklist.
