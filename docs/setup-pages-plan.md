# Every Setup page works and looks the same (workstream B7)

Owner (Dec 15 2026): "Make all setup pages match, I keep on bumping in to not matching setup pages."

This is part of the consistency plan (`docs/portal-consistency-plan.md`). It has three parts: what each Setup page does today, the one pattern they all move to, and the order they move in.

## 1. The pages today

Read from the code on `main` at abb4206 (Dec 15 2026).

| Page | Template, layout | How a section saves | Saved / errors | Who may edit; what View-only sees | Empty states | People, properties | Wording |
|---|---|---|---|---|---|---|---|
| **Collections** `/collections/setup` | form; `Sections` + a card per subject | Edit / Add on each card, one card open at a time, Cancel + **Save** on the card. One `saveSettings` call for the whole row, then `savePmContacts`. Testing and the sheet import have their own buttons | `useAct` from Collections (a toast only when the action sends a message) | One part per section (`lib/collections-settings-sections.ts`), and the same split in the database (`guard_settings_sections`). View-only: the buttons are hidden and a Footnote says "You can see these settings but not change them" | `<Empty>` for the import; elsewhere hand-written ("None left out.", "Nobody copied.") | Emails are typed (inputs, a local `Chips` list). PM email and phone are typed into a table. Properties come from a local `pick()` select with chips, grouped by location. Locations are a checkbox list | "Collections setup … Pick a section on the left to jump to it." |
| **Compliance** `/compliance/setup` | form; `.n-form-cols` cards, **no section list** | One form with a `SaveBar` ("Save changes" / Undo). Violations has its own "Save these" / Undo. Issuers save in a Dialog | `useAct` (Collections') + toast | One `canEdit` on `compliance.settings`. `COMPLIANCE_SECTIONS` exists but nothing reads it, although the database guard splits by section. View-only: an info `<Alert>` and greyed inputs | None | Violations emails are one comma-separated text box. Technicians to leave out are chips + a select. Templates are checkboxes | "The rules the move-out and technician pages work by…" |
| **Inventory** `/inventory/setup` | form; `Sections` + cards | Edit / Add / Change cards, one at a time, Cancel + Save. Catalog items and places save from their own rows and Drawer | Its own `act()` (toast + refresh), not `useRun` | Three parts (`inventory.setup.catalog`, `.general`, `.rm`), passed from the server. View-only: buttons hidden, Footnote | `<Empty>` | Rent Manager accounts are picked by name from that location. Places are a tree of Switches over `properties` read directly | "Inventory setup … Pick a section on the left to jump to it." |
| **Leasing** `/leasing/setup` | form; `Sections` + cards | Edit / Add / Change cards, one at a time, Cancel + Save. Listings use "Assign a property" / Done. Agents are a table with a Drawer | Leasing's own `useAct` copy | `leasing.settings.general`, `.listings`, `.agents`. **Every** settings card is gated by `general` alone. View-only: buttons hidden, Footnote "You can see this setup but not change it. Ask an admin." | Partly `<Empty>` | The inbox and the voicemail mailbox are typed emails. Hidden properties are a checkbox fieldset from `loadPropertyChoices` | "Leasing setup … Pick a section on the left to jump to it." |
| **Payroll** `/payroll/setup` (codes, diagnostics, employees, myctsavings, rent-manager now only redirect to anchors) | form; `Sections` | **No Edit cards.** Each row opens a Drawer: "Save", "Save changes", "Save the rule", "Save the period", "Add it", "Assign". Single fields have their own buttons ("Save the addresses", "Save the code"). The People table **saves when a select changes** | `useRun` | Checked in the browser with `useCan`, with a different key per panel (`payroll.setup`, `.setup.emails`, `payroll.manage_settings`, `.setup.payroll_rates.value`, `payroll.map_rm`, `payroll.confirm_ctsavings`). View-only: buttons hidden and inputs greyed, **no note** | `<Empty>` throughout | Employees, properties and short names are picked from the page's own selects. Emails are typed (an input, and a textarea) | "Everything a pay run reads, on one page… Pick a section on the left to jump to it." |
| **Insurance** `/manage` (menu: Setup) | form; `Sections` | Lists, properties and groups are table rows with a Drawer. Reminders and the recommendation default are small forms ("Save settings", "Save"). Standards say "Save" | Lists use their own busy state + toast + refresh; the rest use `useRun` | `useCan` with seven keys (`insurance.lists`, `.lists.types`, `.lists.properties`, `admin.properties`, `insurance.renewals.standards`, `insurance.renewal_settings`, `insurance.recommendations.settings`). View-only: row clicks off. Reminders' Save stays visible but disabled. **No note** | `<Empty>` | Reminder recipients are one comma-separated box. The recommendations' default assignee is **free text** ("A name"). Group members are a checkbox list | "Insurance setup — Every insurance setting and list on one page…" |
| **Administration: People** `/users` | list | Drawers per person ("Save their access", "Save the name") | `useRun` | `admin.people`, `admin.invite`, `admin.deactivate` | `<Empty>` | Invitations take a typed email | "{n} people with access" |
| **Administration: Permissions** `/users/permissions` (Jobs is a tab) | `beside`, `list` or `form` depending on the tab; `TabLinks` | The permissions are a draft with a `SaveBar`, then "Review and apply". **Jobs save as soon as a select changes**; someone without an account is typed, then "Save the {job}" | `useRun` | `can_manage_permissions` | — | Jobs choose from people with accounts | "Permissions … Changes are a draft until you review and apply them." |
| **Administration: Roles** `/users/roles` | beside | `SaveBar`, then a review Drawer ("Save the role" / "Save for N people") | `useRun` | Same as Permissions | `<Empty>` "No roles yet" | — | "Each person starts from a role…" |
| **Administration: Properties** `/users/properties` | list | "Confirm" / "Save change" on rows | `useTransition` with its own `msg`, shown as an inline `<Alert>`, **not a toast** | `admin.properties` | — | Rent Manager properties tied up one by one | — |

### What differs, in short

- **Three layouts:**
  - Sections with Edit cards: Collections, Leasing, Inventory.
  - Sections with a Drawer per row: Payroll, Insurance.
  - Loose cards with one SaveBar: Compliance.
- **Five ways to run a save:**
  - `useRun`: Payroll, most of Insurance, Administration.
  - Collections' `useAct`: Collections, Compliance.
  - Leasing's `useAct`.
  - Inventory's `act()`.
  - `useTransition` with inline messages: Administration › Properties.
- **Three ways to say "you can only look":** a Footnote (Collections, Leasing, Inventory), an info Alert with greyed fields (Compliance), or nothing (Payroll, Insurance).
- **Where permissions are checked for the page:** passed from the server (`holds`) in four modules, checked in the browser (`useCan`) in two.
- **Section maps:** only Collections uses its `*-settings-sections` map on the page. Compliance has one and doesn't use it. Leasing gates every settings card by one part.
- **Eight Save words:** Save, Save changes, Save these, Save settings, Save the code / the addresses / the rule / the period, Add it, Assign, Done, Review and apply.
- **Saving without a button:** the Payroll People table and the Permissions Jobs selects save on change. Nothing else does.
- **People:** emails are typed everywhere except Jobs, and the Insurance default assignee is free text. Only Payroll and Inventory have jobs on Permissions › Jobs (`lib/permissions/jobs.ts`).
- **Properties:** no Setup page uses the property foundation's picker. Each builds its own select, checkbox list or switch tree.

## 2. The one pattern (added to the design system first)

The pattern is `components/ui/Setup.tsx`. It is drawn at `/design/templates/setup` and written up in DESIGN.md under "Setup pages". It is what Collections, Leasing and Inventory already do by hand, made into one part so it can't drift.

- **Page.** `<SetupPage module href lede groups canEditAny actions>`:
  - the `form` template (no new template, so `check:layout` already covers it);
  - the crumbs *Module › Setup* and the title "*Module* setup";
  - one sentence;
  - the section list on the left.
  - Someone who may change nothing sees one line under the head: "You can see this setup but not change it. Ask an admin for Edit on the part you need."
  - The page's own non-setting action, such as Read Rent Manager now, goes at the right of the head.
- **Sections.** `PageSection` per subject group, as today.
- **Card.** `<SetupCard id title sub canEdit word onSave onCancel view>` is one subject: its title and one line on what it sets.
  - **Closed:** its settings read as words (`view`, a `DL`; a value not set reads "Not set" through `orNotSet`).
  - **One button:** Add while nothing is set, Edit otherwise, Change for a single choice.
  - **Open:** its fields (`.n-form-grid` of `Field`s), with **Cancel** and **Save**.
  - **One card open at a time** across the page.
  - **Save** waits until something changed. It runs the action through `useRun`:
    - a toast says "Saved." or the action's own message;
    - a refusal is said in plain English;
    - a `field` error shows on its field.
  - The card closes only when the save worked.
- **List cards.** A list whose rows act on their own (agents, catalog items, Payroll's codes, Insurance's lists) is a `SetupCard` without `onSave`. Its Add sits on the card, and each row opens a `Drawer` whose button is **Save**.
- **Who may edit.** The page passes `canEdit={holds(p, part, 'edit')}` from the server, per card, for the card's own part. That is the part the action already checks with `refusal()`. Where one settings row is split into sections, the database trigger checks the same part too (`private.guard_settings_sections` and the `lib/*-settings-sections.ts` maps). Without Edit, a card shows its words and a **View only** badge: never a greyed field and never a hidden card.
- **No saving on change.** A select that saves by itself goes into a card with Save.
- **Empty.** A list with nothing in it uses `<Empty>`, saying what will be there and how to add it.
- **People.** Picked from whoever holds the job (`lib/permissions/jobs.ts`) where the module has a job for it. A typed address is kept only for someone outside the portal (an attorney, a marshal), with `type="email"`.
- **Properties.** Picked with the property foundation (`loadPropertyFoundation`, `pickerChoices`, `<PropertyFilter>`). A switch tree of places reads the foundation, not `properties` directly.
- **Words.** The head is "*Module* setup", and the lede has no "Pick a section on the left": the list shows it.
  - Buttons: Add / Edit / Change, Cancel, Save. A Drawer's button is Save; a new row's button is "Add {thing}".
  - "View only" for someone without Edit.
- **Kept by.** `npm run check:design`'s rule `setup-page`: any `app/…/setup/page.tsx`, and Insurance's `/manage`, is built on `<SetupPage>`. Pages that only redirect are left out. The pages not moved yet are listed in `scripts/setup-pages-allowlist.json`, which only shrinks.

## 3. Order

Phase 1 (this branch, after the Leasing/Inventory PR merges):

1. Inventory setup and Leasing setup move to `SetupPage` / `SetupCard` / `useRun`.
   - Leasing's settings cards get the parts they belong to; today all are on `general`.
2. Administration.
   - Properties moves from inline messages to `useRun`.
   - Jobs stops saving on change.
   - See question 1 for the rest.

Phase 2 (each after that module's own sweep PR merges, on the parent session's word):

- **Collections.**
- **Compliance:**
  - cards per section from `COMPLIANCE_SECTIONS`, with no SaveBar;
  - `canEdit` per section;
  - the section list.
- **Payroll:**
  - `useCan` becomes server `holds`;
  - single-field and on-change saves become cards.
- **Insurance:**
  - Lists move to `useRun`;
  - Reminders and the default assignee move into cards;
  - the assignee becomes a person picker (B1).

## 4. Progress

- Dec 15 2026: the pattern, the template example and the check are in the design system. Inventory setup and Leasing setup are moved, and are off `scripts/setup-pages-allowlist.json`.
- Dec 15–16 2026: Collections, Compliance, Payroll and Insurance setup are moved too. Every Setup page is built on `SetupPage`, and `scripts/setup-pages-allowlist.json` is empty.
  - Compliance: each card is changed by its own section's part.
  - Payroll: nothing saves on change any more. The run notices and the employees table save with their card's Save.
- Still to do: Administration › Properties moves to `useRun`, and Permissions › Jobs into Setup cards. Both are a follow-up now that #86 has merged.
- The parent session's answers: Administration's pages keep their own templates and take only the shared wording, toasts and empty states. Properties moves to `useRun` and Jobs into Setup cards, after the Properties editor work (#86) merges. Leasing stays under one part, *General*.

## 5. Questions for the owner

1. **Collections' people** (the lead, the supervisor, the attorney, the marshal) are typed emails. Should the lead and the supervisor become jobs on Permissions › Jobs, as Payroll's and Inventory's people are? The attorney and the marshal are outside the portal and stay typed.
