# Compliance: city violations and Section 8 failed inspections (plan, Dec 9 2026)

A tracker in the Compliance module for two kinds of outside orders that mean work in a unit:

- **City violations**: a city or the state orders a condition corrected by a date, and may fine the owner.
- **Section 8 failed inspections**: a housing authority's inspector fails a unit. The authority stops
  paying its share of the rent (the HAP is **abated**) if the unit doesn't pass by its date, and in the
  end cancels the contract.

Each one becomes a **case**. The letter is read by AI from a scan, a person checks what it read, the
work goes to a technician as an **AppWork work order**, and the office follows it to the end: until
the city closes it or the unit passes. The office team and the property managers keep the case
current. It replaces the "Failures/Abated Section 8 Units" sheet and its Apps Script.

Built in one go (owner, Dec 9 2026: "build this in one go and not in phases"), with the owner's answers to the
questions at the end (see **The owner's answers**). The phases below were the first plan and are kept for the record.

## What we start from

### The old sheet and script

- **Scope.** The sheet tracked only Section 8 failures.
  - One row per unit, grouped by portfolio.
  - Columns: unit, first failed inspection date, a link to the report, contractor, work completed (a
    tick), date of completion, inspection ordered (a tick), date requested, date of inspection, result,
    notes, last update to notes, agency, agency payments (Passed / Abatement / On Hold), and status
    (In Progress / Work Completed / Inspection Ordered / Inspection Passed).
- **The script.** It did four things:
  - hid passed rows;
  - stamped the date and the person on each tick and each note;
  - turned a pasted link into "Report";
  - showed a pop-up of each agency's inspection contacts.
- **Why it stopped being kept up.** Everything depended on someone typing into the sheet:
  - nothing came from the letters themselves;
  - nothing came from AppWork, so "contractor" and "work completed" were retyped from it;
  - nothing said what was late.
- **Lessons for the portal:**
  - fill everything that can be read (the letter, AppWork, Rent Manager);
  - leave people only the decisions;
  - show plainly what is late and what is waiting on whom.

### The letters

About 60 real letters were read from the owner's mailbox, from every issuer found.

**City and state issuers**

| Issuer | Documents |
|---|---|
| Hartford Housing Code Enforcement | Notice of Violation with an Inspection Field Sheet (the most common); Housing Code Citation; Notice of Municipal Fines and Lien; handwritten field notices |
| Hartford Rental Licensing Program | Notice of violation and late fee; citation; enforcement emails |
| Hartford Licenses & Inspections, Building | Emergency order to abate (handwritten) |
| Hartford Public Works | Solid waste citation with an invoice |
| Waterbury Fire Marshal | Fire safety abatement order: a case cover and one page per item |
| Waterbury blight task force | Checkbox notice |
| Bridgeport anti-blight office | Notice of violation |
| State Bureau of Boilers | Notice of violation |

**Section 8 administrators**

| Administrator | Inspection firm | Documents |
|---|---|---|
| Housing Authority of the City of Hartford | its own firm | 24-hour and 30-day fail reports, re-inspection notices, abatement notices |
| Imagineers (City of Hartford vouchers) | — | fail letters, re-inspection letters, a recoupment letter |
| J. D'Amelia & Associates (State Department of Housing / RAP) | its own firm | fail letters the owner signs and returns, abatement notices, rent adjustments noting a pass |
| New Britain HA | — | the full HUD inspection form, abatement notices |
| Waterbury HA | — | instant pass/fail emails from the inspection firm |
| Park City Communities (Bridgeport) | — | annual, fail, no-entry and quality-control notices |

What the letters teach, and the design must respect:

1. **Almost all are scans with no text.** Only the state boiler notice has a text layer. Some are
   handwritten carbon forms, phone photos, red paper, pages in reverse order, or blank backs.
   - The AI reads the page images: the portal already sends scans to Claude, with no separate OCR.
2. **One PDF often holds several documents.**
   - A citation arrives with the original notice and the field sheet re-attached.
   - The public works citation starts with an invoice.
   - A batch of mailed letters scanned together runs to 18 pages of unrelated documents (recertifications,
     HAP contracts, court papers).
   - So the reader first **splits and sorts** the pages, then reads each document.
3. **A case has items, and items have their own deadlines.**
   - Hartford's letter says "within 21 days of receipt", but each field-sheet item says 24 hours,
     5 days, 21 days or 30 days.
   - Housing authority reports tag items "(24Hr Violation)".
   - So **Due by is per item**, and the case's Due by is the earliest open item.
4. **Deadlines are often relative**, for example "21 days of receipt" or "30 days from the date of this
   letter".
   - The receipt date is not on the letter. It is the day the office logged it, which a person can change.
   - The portal stores the rule as written and works out the date from it, so the date can be checked.
5. **Threatened fines are not assessed fines.**
   - Notices threaten "$100 per day up to $7,500".
   - Only the lien notice, the rental license late fee and the public works citation state an amount owed.
   - Bridgeport's "will be fined $250 per day… total $2,500" is ambiguous.
   - So *Fine assessed* is yes only on assessment wording or an invoice, with the amount in cents and the
     document it came from. A threat is kept as text and never counted.
6. **The inspector is not the signer.**
   - Hartford letters are signed by a deputy director. The inspector is in the contact sentence and the
     field sheet.
   - Rental license letters name a program manager.
7. **The caseworker and the inspector are different people** at the housing authorities.
   - The caseworker (often called an occupancy specialist) is on Hartford's emails and on New Britain's
     form.
   - Most fail letters name only the inspector or the inspection firm.
   - So Caseworker is often **not on the letter** and is kept per tenant: once known, it carries to that
     tenant's next case.
8. **Section 8 items say who is responsible**: (owner), (tenant) or (owner/tenant).
   - Some items are paperwork, not repairs, for example "provide a copy of the current boiler
     certificate".
   - "Passed items with comments" sit right under the failures and are not failures.
9. **Follow-up letters must join the case, not open a new one.**
   - City documents carry the case number (HCE-…, ENF-RLP-…, the fire marshal's number), and one
     building can have two open cases in the same week.
   - Housing authority letters mostly carry no ID that repeats. They join by authority, unit, tenant and
     the original inspection date ("8/13 & (not fixed) 9/9").
   - The same letter is often forwarded two or three times.
   - A reading is kept by the file's fingerprint, so a duplicate is caught.
10. **Email subjects and file names are unreliable.**
    - "101 vine violation" was 107 Vine.
    - A "120 Hillside" email held a 170 Hillside letter.
    - The portal reads the document, never the subject.
11. **Addresses come in many forms**: "#APT 8", "Unit: B4", "120 Hillside Avenue (AKA 117 Pine
    Street)", "#ENTIRE BLD", or the unit on its own line.
    - Each must land on a **Rent Manager property and unit**, never free text.
    - A whole-building case is allowed, on the property.
12. **Look-alikes that are not cases**: court summonses for injury suits, lender inspection
    questionnaires, rental license document checklists, insurance carrier recommendations and AppWork
    move-out inspections.
    - The reader says *not a violation or inspection* and files nothing.

### The portal

- **Compliance** already reads AppWork's work orders every morning (`compliance_work_orders`: the
  technician, status, created and completed dates, timers). It also ties AppWork properties to the
  portal's properties (`property_links`) and AppWork units to Rent Manager units by name.
- **AppWork's public API can create a work order** (`POST /orders`: property, unit, description, due date,
  priority) and add a note with an attachment (`POST /orders/{id}/notes`, `POST /uploads`).
  - It **cannot assign** a technician or set a category.
  - Assignment stays in AppWork, as it is today, and the portal reads it back.
  - AppWork can call the portal when an order changes (order webhooks), so the case can show the
    technician and the completion within minutes instead of the next morning.
- `lib/ai.ts` `ask()` already takes PDFs and images, enforces the monthly cap, logs every call and holds
  the answer to a schema. Reading a scan costs about a few cents a page.
- **Rent Manager** has the units, the tenants, the property manager per unit, and the Section 8 subsidy per
  tenant (Collections already reads it).
- **Uploads**: the browser stores the file in Supabase Storage first (this dodges Vercel's 4.5 MB limit) and
  a server action reads it. This is the pattern Collections uses for court papers.

## The record

### A case

| | City violation | Section 8 failed inspection |
|---|---|---|
| Kind | Housing code, Fire, Blight, Building, Boiler (state), Sanitation, Rental license, Other | Annual, Initial (move-in), Re-inspection, Complaint, Quality control, Special |
| Issuer | City or state department (a list kept in Setup) | Housing authority or administrator (a list kept in Setup, with its inspection firm and contacts: the old pop-up) |
| Their number | Case / reference number | Inspection ID when there is one |
| Person on their side | **Inspector**: name, email, phone | **Caseworker**: name, email, phone (carried from the tenant's last case). The **inspector** is kept too. |
| Address | Rent Manager property and unit, or the whole building | Rent Manager property and unit |
| Tenant | — | From Rent Manager (the lease on the unit), never typed |
| Date created | The letter's date. Also kept: the inspection date and the day the office received it. | Same |
| Due by | Earliest open item. Each item has its own. | Earliest open item; the re-inspection date beside it |
| Description | The items | The items |
| Assigned to | The AppWork technician on the work order, read from AppWork | Same |
| Followed by | The office person responsible (see the questions at the end) | Same |
| Fine | Assessed yes/no, amount, the document it came from, paid on | — |
| Payment at stake | — | Abated from (date); contract ends (date); HAP per month from Rent Manager |
| Documents | Every letter on the case, each with what was read from it | Same |
| Timeline | Every change, with who and when: the sheet's stamps, done properly | Same |

### An item

One deficiency, as the letter lists it:

- the code or item number;
- the description and corrective action;
- the room or location;
- the comply-within rule and its date;
- for Section 8, who is responsible: owner or tenant;
- paperwork or repair;
- its work order;
- its state: *Open → Fixed → Accepted by the inspector*, or *Not fixed* when a re-inspection lists it again.

### Stages

These are worked out from the facts, not picked from a list, so they cannot drift:

- **City:**
  1. Needs a work order
  2. Work ordered
  3. Work done (every repair item's order complete in AppWork)
  4. Re-inspection scheduled
  5. Closed (complied), or **Cited** (a follow-up citation)
  6. Fined (an amount assessed)
- **Section 8:**
  1. Needs a work order
  2. Work ordered
  3. Work done
  4. Re-inspection requested
  5. Re-inspection scheduled
  6. **Passed**, or **Failed again**: back to stage 1 for the items not fixed
- **Section 8 flags beside the stage:**
  - **Abated** from a date, until it passes;
  - **Contract ending** on a date.

**Late** means an open item past its date, or a re-inspection date passed with no result. It is the one
rule Today, Home and the menu all count with.

## How a letter comes in

1. **Add letters**: drop one or many PDFs or photos onto the page. A mixed batch is fine.
2. The portal **reads** each file (Claude, from the page images):
   - it splits the file into documents;
   - it sorts each one: city notice, citation, fine or lien, Section 8 fail, re-inspection notice,
     abatement, pass, or *not ours*;
   - it reads the fields and items, saying which page each came from.
3. It **matches**:
   - the address to a Rent Manager property and unit (the street forms above, the property's buildings,
     the unit names);
   - the document to an open case: by their case number, else by issuer, unit, tenant and inspection date.
4. **A person checks it**, on one screen:
   - the scan on one side, the fields on the other;
   - anything unsure is marked (a cut-off case number, a field sheet ending "continued", a unit that
     matched two places, a date with no year) and must be answered.
   - A new letter becomes a new case. A follow-up is added to its case and moves it on:
     - a citation sets Cited and marks the items still open;
     - a lien sets the fine;
     - an abatement notice sets Abated;
     - a pass closes the case.
5. Nothing is saved as a case until a person confirms it. The reading is kept by the file's
   fingerprint, so the same letter forwarded twice is caught, not read twice.

**Optional, later:** a mailbox (for example a violations address that letters are forwarded to) read
every few minutes by the same reader, which lands each letter in the same check screen.

## How the work gets done (AppWork)

- On a confirmed case, **Create work order** sends one AppWork work order per unit:
  - the items for the technician (repair items only, owner-responsible only), with the due date;
  - the letter attached as a note.
- Or the case **links an order already made** at that unit.
- The technician is **assigned in AppWork**, as today; the API cannot do it.
- AppWork's order webhook tells the portal when an order is assigned, started or completed. The morning
  read catches anything missed. The case shows the technician, the status and the timers.
- When every repair order is complete, the case moves to *Work done* and asks the office for the next
  step:
  - request the re-inspection (Section 8);
  - or wait for the city's follow-up.
- Every write to AppWork needs `APPWORK_ENABLE_ORDERS=true` and is logged (who, what was sent, AppWork's
  answer). It is never retried blindly: a failed create is read back first, so no order is made twice.

## The pages (Compliance)

- **Violations** (`/compliance/violations`). Tabs **City** and **Section 8**; within each, open first:
  - Late
  - Due this week
  - Needs a work order
  - Work done, needs re-inspection
  - Abated
  - All open
  - Closed
  - Columns follow your lists: Inspector or Caseworker, Date created, Due by, Address, Assigned to,
    Description, and Fine for city.
  - Filters for issuer, property, portfolio and the person following.
- **A case** (`/compliance/violations/[id]`):
  - the items and their state;
  - the work orders;
  - the documents (open the scan);
  - the timeline and notes;
  - the next step as the one main action.
- **Add letters**: the drop and check screen above.
- **Today** (`/compliance`): late and due-soon cases beside the move-outs.
  - Home and the menu badge count late cases.
  - Abated units show the HAP being lost each month.
- **Setup**: the issuers and housing authorities with their contacts and inspection firms, the default
  comply-within rules, and who follows cases.

A property manager limited to some properties sees and works only their cases, as everywhere in the
portal (row level security).

## Data, security and rules

- **Tables:**
  - `compliance_cases`
  - `compliance_case_items`
  - `compliance_case_docs` (each document and what was read from it)
  - `compliance_case_events` (the timeline)
  - `compliance_case_orders` (case ↔ AppWork order)
  - `compliance_issuers` (cities, state offices, housing authorities, their contacts)
  - `compliance_order_writes` (the AppWork write log)
- **Rules for the tables:**
  - Each table belongs to a part in `lib/permissions/pages.ts`, with row level security scoped by property.
  - The files go in a new private bucket, `compliance-docs`, scoped like `collections-docs`.
  - Money (fines, HAP) is integer cents.
  - Dates are New York days.
- **Personal data:**
  - Tenant names come from Rent Manager by ID; inspector and caseworker names and emails are data rows,
    never in code.
  - The test data and the AI's test letters are invented. The real letters are used only to check
    accuracy on a private machine, never committed.
- **Reading is held to a schema.** A field the reader is unsure of comes back as unsure with its reason,
  never a guess.
- **Tests** (`npm run test:violations`):
  - due-date rules (relative, per item, 24 hours, business vs calendar days as each issuer states);
  - stages and *late*;
  - follow-up matching (case number; Section 8 without an ID; the same building with two cases);
  - address-to-unit matching on every form above;
  - fine-assessed vs threatened;
  - owner vs tenant items;
  - the AppWork write log and no double create.
- **AI accuracy is measured before it ships.**
  - **Locally:** every real letter collected here (about 60) is read, and each field is scored against
    what a person reads. The measure is kept, without names, in the PR.
  - **In the repo:** invented letters in each issuer's layout cover the same cases.
- **Gates:** test data at live volume for every page (`scripts/test-data/`), the visual review at three
  sizes, and the permission and database checks.

## Phases

1. **Cases by hand and the AppWork link.** Pages, tables, stages, late, Today and Home counts. Linking
   and creating work orders, with the webhook. Bringing over the sheet's open rows.
2. **Reading letters.** Upload, split and sort, read, match, the check screen, follow-ups joining
   cases. Measured on the real letters before it is turned on.
3. **Money and reminders.**
   - The HAP lost to abatement, from Rent Manager.
   - Fines owed and paid.
   - A morning email to whoever follows each case, listing what is late or due.
4. **Optional:** the forwarding mailbox.

Each phase is its own pull request, through CI, and shown to the office team before the next.

## The owner's answers (Dec 9 2026)

1. **Scope:** anything that needs maintenance and has to be followed up: housing code, fire marshal,
   sprinklers, fire extinguishers, elevators, boilers and the like. Rental licenses are tracked apart, in a
   tracker built later; a rental-license letter is offered as *set aside* when it is read.
2. **Section 8:** failures only.
3. **Tenant items:** tracked only. When there is a work order for the unit anyway, they are written into it
   so the technician checks whether the tenant complied.
4. **Who follows a case:** chosen per case.
5. **Work orders:** the portal creates them, one per unit (`APPWORK_ENABLE_ORDERS`); an existing order can
   be linked instead.
6. **Fines:** recorded only.
7. **Abatement money:** shown, from Rent Manager's subsidy.
8. **Letters:** upload first; a mailbox later.
9. **The old sheet:** not brought over.
10. **Morning email:** built, and off until the owner turns it on in Compliance setup. It goes to the
    addresses set there, with others in copy.

## Questions for the owner

1. **Which city and state orders count?**
   - Housing code is clear.
   - Do fire marshal orders, blight notices, boiler notices, building orders and public works citations
     go in too?
   - Do rental license matters go in? They are paperwork for the office, with no technician.
2. **Which Section 8 letters?**
   - Only failures, as the sheet did?
   - Or also the scheduled-inspection notices, so the unit is checked before the inspector comes?
3. **Tenant-responsible items** on a Section 8 failure: track them only, or also make a work order?
   Should the tenant be told, and by whom?
4. **Assigned to vs followed by.**
   - Assigned to is the AppWork technician.
   - Who follows each case in the office: one person for all (the office coordinator), the unit's
     property manager from Rent Manager, or a choice per case?
5. **Work orders.**
   - Should the portal create the AppWork order (one click after checking)?
   - Or should the office keep making them in AppWork and link them?
   - Is one order per unit right, or one per item?
6. **Fines.**
   - Is recording the amount and when it was paid enough?
   - Or is a fine charged back to the owner through Rent Manager? That would be a later, separate write.
7. **Abatement money.** Show the HAP lost per month from Rent Manager's subsidy: yes or no?
8. **Where letters arrive.**
   - Is upload enough to start?
   - Should there be a violations mailbox the owners, the mail service and the authorities send to?
9. **The old sheet.** Bring over its open rows (about 15 units, most with no letter attached)?
10. **Reminders.**
    - Should there be a morning email of late and due cases?
    - To whom: the person following each case, the maintenance lead, the owner?
