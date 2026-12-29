# Inventory: the full build plan (Dec 9 2026)

One module for what Nova buys and puts into units: **flooring, smoke detectors, door locks and appliances**.
The portal drives everything; Rent Manager is written to by the portal, not typed into. It replaces the
bilingual flooring Google form, its response sheet, and the appliance / locks / smoke detector sheet.

This is the whole build, planned before any code (the ECC method: plan, wait for the owner's go-ahead,
then test first, review, verify). Nothing here is built until the owner confirms the plan and answers
the questions at the end.

---

## 1. What we found (read from Rent Manager, the sheets and the bills' attachments, Dec 9 2026)

**Buying (Nova South, Nova's own property there).**
- Every purchase is a purchase order with a bill tied to it, the vendor's document attached to the bill.
  Flooring: a pallet of 240 cases every two to four weeks. Locks: 10-36 at a time from a home-improvement
  store or an online store. Smoke detectors: 30 at a time. Appliances: in bulk, or one at a time for a unit.
- The documents differ a lot: a sales order with a **shipping line** (cases at $33.10 + $300 shipping =
  $34.35 a case), an estimate with **tax** on every line, an online order with a **multibuy discount and
  tax**, a store invoice with the **serial number and the unit it was delivered to**, an order-confirmation
  email. The office already spreads every extra over the items and splits a line when the pennies don't
  divide (22 detectors at $15.31 + 8 at $15.32 = $459.38). The portal does exactly this.
- Rent Manager already has the inventory items: Flooring (by case), Door Locks, Smoke Detector and
  **generic appliance items by type and size** (Stove 20/24/30" electric and gas; 9.8, 14, 16.6, 18 CF
  fridge), each with its income charge type and expense account. Older brand-and-colour items are inactive.

**Billing the owner (today's office work).**
- **Nova South invoice** to the portfolio's customer account (each portfolio is one customer account in
  Nova South), lines with the inventory item, quantity, unit cost and
  markup, the unit in the comment.
  - Flooring: 10% markup, on the item's stored cost ($34.20), not the actual $34.35.
  - Appliances: actual cost + $25 (a $731.48 stove billed $756.48).
  - Door locks: **$45 each, flat** (unit cost 45, markup 0), although Rent Manager's item says cost + $45.
  - Smoke detectors: no invoices found.
- **A bill in the property's own location** from "Nova Realty Management", on the unit, to that location's
  own expense account (e.g. "Flooring Expense (UT)" 6055 in SBM Portfolio), its reference the Nova South
  invoice number.
- **A printed check** in that location pays the bill; Nova South records it as a payment on the customer's
  account, reference "ECK - <check number>", against the invoice.

**Where it breaks.** Units typed by hand ("73 sumner", "A1 B1 B3" on one line); quantities as text; the
taker's name often blank; rows marked "added" by hand; appliances meant for one unit installed in another
("(50-N419 in May was sent to 34-S313)" on an invoice); nothing ties what was bought to what was billed.

**Open-source tools** (Snipe-IT, Shelf) do labels and check-out history but know nothing of Rent Manager
units, owners or billing. We take their ideas (a label per appliance, scan for its history, every move
recorded) and build them here.

---

## 2. Decisions already made by the owner (Dec 9 2026)

| # | Decision |
|---|---|
| D1 | Flooring: **10% on the actual cost** (what the pallet really cost, shipping and tax included). Other items follow Rent Manager's settings; changeable later in Setup. |
| D2 | Smoke detectors: **actual cost, no markup**. |
| D3 | **Everyone gets a portal login.** Field staff can switch everything they see to **Spanish**; what's stored and what the office sees is English. |
| D4 | **Serial numbers**: read from the vendor's document when it shows them; otherwise scanned (photographed) when the appliance arrives. |
| D5 | **The check is printed** by a person in Rent Manager, as today. |
| D6 | **Billing runs once a week** (changeable in Setup). |
| D7 | Used appliances stay in their unit; nothing comes back to stock. No used-appliance buying. |
| D8 | **One stock location** (the warehouse). |
| D9 | **Appliance types are simple: type + size** (e.g. "Range 30" gas", "Fridge 14 CF"). Brand, model, colour and serial are details of each appliance, not separate types. |
| D10 | **The portal is the driving factor**: purchases are entered by uploading the document; the portal writes Rent Manager. |
| D11 | **Upload the sales order / bill / receipt** (PDF or photo); the portal reads vendor, products, quantities, prices, serials, tax, shipping, discounts and fees, and **divides the extras over the items**. |
| D12 | **No stickers or QR codes**: an appliance is found by **photographing its own serial sticker**. |
| D13 | An appliance moved after billing: **refund the owner who paid**, bill the new unit's owner. |
| D14 | **One check per item type, never over $5,000**: the weekly bills are cut that way. |
| D15 | **Deposits are created by ePay**; the portal doesn't post payments. |
| D16 | The first weekly runs **wait for the Inventory lead's click** before posting. |
| D17 | **Paying the vendor stays a person's job** in Rent Manager. |
| D18 | **Door locks: $45 flat** per lock. |
| D19 | Field staff log in **by email** (phone number if ever needed); their pages must be **as simple as possible and self-explanatory**: they are not comfortable with technology. |

---

## 3. How it works, end to end

### 3.1 Buying: upload the document

1. Anyone with Edit on Purchases drops the vendor's PDF or a photo of a receipt on **Purchases › Add**.
   The file goes straight to storage (the portal's usual way, so large files work), then is read.
2. **The reading** (`ask()` in `lib/ai.ts`, the monthly cap and log as everywhere): text first, the file
   itself only for scans and photos. It returns, in a strict schema: vendor name, document kind and number,
   date, ship-to address, payment hint (e.g. "card ending 1234"), each line (description, model, SKU,
   quantity, unit price, line total, serial numbers), and every extra (tax, shipping, delivery, discount,
   card fee, other) with its amount. Money in integer cents. The same file is never read twice
   (sha256), and the same vendor + document number can't be entered twice.
3. **The check, before anyone sees it**: lines + extras must equal the document's total to the penny;
   if not, the screen says by how much and where, and it can't be saved until fixed.
4. **The review screen** (one screen, everything pre-filled):
   - Vendor, matched to Rent Manager's vendors in Nova South (by name, then by what this vendor was
     matched to before). If the vendor isn't in Rent Manager the screen says so; it is added there once.
   - Each line matched to a catalog item: the portal remembers how each vendor's model / SKU / wording was
     matched before, so after the first time it's automatic. Appliances are matched by type and size from
     the description ("Midea 14.2-cu ft Top-Freezer Refrigerator" → Fridge 14 CF; see 3.6). A line that
     isn't stock (e.g. a haul-away fee) can be marked "not inventory": its cost is spread like an extra.
   - Serial numbers on the document are attached to the appliances, one each.
   - A unit on the document (a store delivering straight to "390 Farmington Ave C2") becomes the
     appliance's **intended unit**.
   - Paid from: Nova's bank account or Nova's card (Rent Manager's banks in Nova South, chosen in Setup;
     guessed from the document's payment line).
   - The cost per piece, after extras, is shown for every line.
5. **Save** creates the purchase in the portal: counted stock goes on hand at once; each appliance becomes
   one record ("ordered" until it is scanned in, "in stock" after). It queues the Rent Manager posting
   (3.5): the purchase order, received, with the bill tied to it and the document attached.

**Dividing the extras (exact rule, `lib/inventory-money.ts`).** Extras (tax, shipping, delivery, fees,
minus discounts, plus any "not inventory" lines) are spread over the inventory lines in proportion to each
line's amount, by the largest-remainder method, so the shares add up to the extras to the penny. Within a
line, the line's total cost is spread over its pieces: each piece gets the total divided by the quantity
rounded down, and the leftover cents go one each to the first pieces (so a line has at most two piece
prices, like the office's 22 × $15.31 + 8 × $15.32). The pieces' costs add up to the document's total,
always. Tested on the real shapes above with invented figures.

### 3.2 Appliances: one record each, found by its own serial number (D12)

No stickers of our own: **the appliance's serial number is its identity** (owner, Dec 9 2026). Every
appliance carries a rating sticker with its model and serial (inside a fridge on the side wall; on a range
behind the storage drawer or on the frame by the oven door; also on the box). The phone page shows where to
look, with a picture, in the person's language.

- **Finding an appliance** ("Find" on the phone): **take a picture of the sticker**. The portal reads the
  brand, model and serial from the photo (`ask()`, the small model) and opens that appliance. A misread
  character (0 / O, 1 / I, 5 / S, 8 / B) is forgiven: the serial is compared with the appliances the portal
  knows, and if exactly one is a near match it opens; if more than one, it shows them to pick from; if none,
  it offers "Type the last 4 characters" and, failing that, "It's not in the portal" (the office is told).
- **Arrival**: the receiver takes a picture of each box's sticker. If the vendor's document listed serials
  (D4), the appliance is already known and is marked **in stock**; if not, the portal matches the box to an
  appliance still expected from open purchases by type and size, records its serial and model, and marks it
  in stock. A box that matches nothing is flagged on Today.
- **Set aside for a unit** (office or operations, optional): the appliance's **intended unit**.
- **Install** (field): Find → "I installed it" → property and unit from Rent Manager's list (search
  "73-C06") → a picture of it installed → "Did you take an old one out?" (yes / no). If the unit is not the
  intended one, one more question: why (emergency, the other unit doesn't need it now, other); the plan for
  the first unit is reopened and the office is told on Today. **The charge always follows where it was
  installed.**
- **Move** (rare, D7): Find → "I moved it" → new unit → why. If the first unit was already billed, the
  first owner is refunded what they paid (D13) and the new unit's owner is billed.
- **Damaged / returned to vendor**: office only, with a reason; its cost is Nova's, not billed.
- **History**: the appliance's page shows everything: purchase and document, serial, model, who received it,
  planned unit, where installed and by whom, pictures, what was billed and refunded and when, the Rent
  Manager invoice and bill.

### 3.3 Flooring, smoke detectors, door locks: counted stock

- **On hand** is never typed: received − taken + returned ± count adjustments.
- **Take** (field): item → how many (whole cases / pieces) → property and unit (or "common area" of a
  property) → reason (make-ready, repair, tenant request, other) → photo (required by default; Setup can
  change per item) → note. More units? "Add another unit" on the same screen: one entry per unit.
- A take larger than what's on hand is refused, saying what's on hand.
- **Return** leftovers to stock: the same screen, "Bring back"; before billing it simply reduces the take,
  after billing it is credited on the next run.
- **Cost of what's taken**: oldest stock first (FIFO), piece by piece, so the owner pays what those cases
  actually cost.

### 3.4 Billing: once a week, automatic

- **The week** is Monday to Sunday (New York days). The run is prepared on **Monday at 7:41 AM**.
- **What is billed**: every take and every install of the week not billed before, minus returns.
- **Price per piece** (`inventory_items` billing rule, in cents):
  - percent markup on actual cost (flooring 10%), the markup worked out **per piece and rounded to the
    cent**, so Rent Manager's quantity × (unit cost + markup) equals the line exactly;
  - flat amount added to actual cost (appliances + $25);
  - flat price (door locks, $45 each, D18);
  - no markup (smoke detectors).
- **Rent Manager, each week, per location and item type (D14)**: the week's lines are grouped by the
  property's location, the portfolio's customer account and the item type (flooring, door locks, smoke
  detectors, appliances), then cut into **bills of at most $5,000** (the cap is in Setup): whole unit lines
  are filled in order (property, unit); a single unit line over the cap is split by quantity. For each group:
  1. **Nova South invoice** to the portfolio's customer account: one line per unit, with the Rent Manager
     inventory item, quantity, unit cost, markup, the unit in the comment ("Flooring (by case) 30-307"),
     the item's income charge type. Pieces of one unit at different costs are separate lines.
  2. **Bill in the property's location** from Nova Realty Management, reference = that invoice number,
     comment "Inventory · Flooring · week of Dec 7 · 1 of 2", one detail line per unit on the unit, to that
     location's expense account for the item type, pay method Check, the location's usual bank; the week's
     statement for that bill (a PDF: each line, who, when) attached.
  3. **A person prints the check** in Rent Manager as today (D5): one check per bill, so one check per item
     type, never over $5,000.
  4. **The deposit is made by ePay** (D15), as today; the portal doesn't post payments. It reads the bills
     and invoices back and shows each as paid when Rent Manager does.
- **Refunds** (D13): an appliance moved after it was billed is refunded to the owner who paid. The refund
  is listed on the next run for the office with every figure filled in (customer, invoice, amount, the
  location's bill to reverse), and marked done with the Rent Manager reference. It is rare; it becomes
  automatic once the first one has been done by hand and its documents are known.
- **Review first, then automatic** (D16): the run is prepared Monday morning and the **Inventory lead**
  (Permissions › Jobs) is emailed to look at it on Billing and press **Post** (one click). Setup's "Post the
  weekly run by itself" later makes it automatic. Either way the lead gets the run's summary.

### 3.5 Writing Rent Manager safely

Same discipline as payroll's posting, its own code (`lib/inventory-rm.ts`), its own ledger:
- `RM_ENABLE_POSTING` must be `true`; every write names its location; IDs, accounts, charge types, vendors
  and banks are looked up **in that location** and confirmed by a person in Setup before first use (the
  mapping, like Payroll setup › Rent Manager); nothing is carried from one location to another.
- Ledger `inventory_rm_postings`, unique on the document's key (purchase or run + kind + location +
  customer): claim before writing; `posting` / `unknown` stop further posts until "Check Rent Manager
  again" settles them by reading back; a look-alike search before each write (same account, date,
  amount, reference) so a document posted by hand isn't posted twice; every document read back and tied
  line by line.
- **The first document of each kind in each location pauses** for a person to open it in Rent Manager and
  say it's right (purchase order + bill, invoice, location bill), as payroll does for its first
  bill per location. The payload shapes come from the office's own documents read back on Dec 9; this
  pause is where they're proven live.
- A closed period is never overridden: said on the run, posted when reopened.
- The client's write scope gets an `inventory` list: new `PurchaseOrders`, new `Bills`, new `Invoices`, and
  the attachment upload on a bill the portal posted. Nothing else (no payments: ePay makes the deposits).
- **Paying the vendor** stays a person's job in Rent Manager (D17): the portal enters the PO and bill with
  the bank or card it was paid from.

### 3.6 Appliance types and sizes (D9)

The catalog in Setup, seeded from Rent Manager's active generic items:

| Type | Sizes | Matching rule from a description |
|---|---|---|
| Range, electric | 20", 24", 30" | width in inches; "electric", "elements", "coil", "glass top" |
| Range, gas | 20", 24", 30" | width; "gas", "burners", "natural gas", "LP" |
| Fridge | 9.8 CF, 14 CF, 16.6 CF, 18 CF | cubic feet to its size class: up to 11.9 → 9.8; 12-15.9 → 14; 16-17.4 → 16.6; 17.5 and up → 18; but never a class more than half a cubic foot bigger than the fridge (an 8.6 or a 13 is a size of its own) |

A line that can't be classed is left for the reviewer to pick, never guessed. An appliance whose type is
clear but whose size the catalog doesn't have (an 8.6 cu ft fridge, a 36" range) is flagged on the review
with what it is, and someone who can edit the catalog adds it from there in one click (owner, Dec 29 2026:
an 8.6 cu ft fridge was taken for the 9.8). Adding it makes the inventory item in the billing location
first ("8.6 CF Fridge", set up like the catalog's other appliances of that type there: charge type,
expense account, markup; one of that name already there is used instead), then the catalog item ("Fridge
8.6 CF", priced like them). A size can also be added this way on a line the reader didn't class.

### 3.7 Enforcement

- **Today** (office) lists what needs someone, each with one fix:
  - uploads waiting for review, and documents that don't add up;
  - boxes that arrived and match no appliance expected;
  - appliances in stock over 14 days, or set aside for a unit over 14 days without install;
  - installed somewhere other than planned this week;
  - entries without the required photo;
  - stock below the reorder point;
  - a Rent Manager post that stopped or waits for its first check;
  - a paid bill whose check couldn't be matched.
- **Monthly count** (field, on the phone): count each counted item; scan every appliance in stock.
  The difference from what the portal expects is shown in money and must have a reason before the month's
  count is closed. Missing appliances are listed by type and serial.
- **Morning email** to whoever holds the new **Inventory lead** job (Permissions › Jobs), only when there's
  something on Today that wasn't there the day before; and the weekly run's summary.
- **Who** is always a signed-in person; the office sees each person's entries.

### 3.8 Spanish (D3)

- Every field page (Field today, Take, Find, Count, My entries) has every word in English and Spanish
  (`lib/inventory-words.ts`, one dictionary; a test fails if a key lacks either language). A switch
  **EN / ES** at the top; the choice is saved on the person (`profiles.language`), so it follows them to any
  phone.
- Lists (items, reasons, units) are stored as keys and shown in the person's language; the office sees
  English. A free-text note is kept as written; if it looks Spanish the office sees it translated to
  English under the original (the leasing translation, `lib/translate.ts`, when it's set up).

### 3.9 Built for the maintenance techs (D19)

- **One screen, one question.** Big pictures of each item, big buttons (at least 56 px), one decision per
  screen, a step counter ("2 of 4"), a big Back. No menus, no tables, no money, no abbreviations.
- **The home screen has three buttons**: *I took flooring, locks or detectors* · *Appliance* (take a
  picture of its sticker) · *What I did* (and *Count* only while a count is open).
- **Picking the unit**: the units they used recently first, then search by the shorthand they already use
  ("73-C06", "217 B10"); the answer shows the address in words so they can see it's right.
- **Pictures** open the camera directly; the photo is made small on the phone before it's sent.
- **No signal?** The entry is kept on the phone and sent when it's back; the screen says so in plain words.
- **They stay signed in** on their phone, and the page can be added to the home screen as an icon
  ("Nova Inventory"), so it opens like an app. The invitation email (or a text) has one link and a
  two-step "set your password" page.
- **Done means done**: a full-screen green check, "Saved. Thank you." / "Guardado. Gracias.", and back home.

### 3.10 The old sheets

A one-time import brings the flooring sheet's rows and the appliance / locks / smoke tabs in as **history
only** (marked "from the old sheet, billed outside the portal"), each row matched to a Rent Manager unit
where it can be; rows that can't be matched stay as written. Nothing from the import is billed. After
go-live the form is closed and the sheets are made read-only.

**Go-live day**: count the warehouse (flooring, locks, detectors) in the portal and photograph the sticker of every appliance on
the shelf; that count, at the latest cost per item, is the opening stock.

---

## 4. The build, piece by piece

### 4.1 Database (one migration, `scripts/sql/2027-01-10-inventory.sql`, named after the newest migration so it sorts last, then `check-security.sql`)

All money in integer cents; all tables RLS on, `anon` nothing, `authenticated` grants matching policies,
change-log triggers, views `security_invoker`.

| Table | What it holds | Owner part |
|---|---|---|
| `inventory_items` | catalog: kind (counted / tracked), category, name, Spanish name, unit word, size, Rent Manager item id and its name (picked from the billing location's Rent Manager items), billing rule (percent bp / add cents / flat price cents / none), photo required, reorder point, active | setup.catalog |
| `inventory_vendor_lines` | learned matches: Rent Manager vendor + normalised model / SKU / wording → item | purchases |
| `inventory_documents` | uploaded file path, sha256, reading (json), status, vendor, number, date, totals | purchases |
| `inventory_purchases`, `inventory_purchase_lines` | the saved purchase, its lines, extras' shares, cost per piece (two prices at most), pay source | purchases |
| `inventory_lots` | counted stock layers for FIFO (from purchase lines, opening count, count gains) | purchases |
| `inventory_pieces` | one appliance: item, purchase line, serial (unique with the brand), model, brand, colour, cost, status, intended unit, current unit | appliances |
| `inventory_moves` | **every movement**: kind, item, piece, signed quantity, property / unit, reason, note (+ language), photos, who, when, client id (so an entry sent twice from a phone is kept once) | field |
| `inventory_move_costs` | which lots a take used and their cost (money; not readable by field staff) | billing |
| `inventory_counts`, `inventory_count_lines` | monthly counts, differences, reasons | field (lines) / stock (closing) |
| `inventory_runs`, `inventory_run_lines` | weekly runs, each line's cost, markup, price, customer, location | billing |
| `inventory_rm_postings` | the Rent Manager ledger (3.5) | billing / purchases |
| `inventory_rm_plan` | one row: Nova's vendor by name and each category's expense account by number, found in each location (Dec 23 2026) | setup.rm |
| `inventory_rm_map` | per location: customer account (with per-property overrides), Nova Realty Management vendor, bank, expense account per category; Nova South charge types; confirmed by whom, when | setup.rm |
| `inventory_settings` | week start, run time, auto-post, reorder emails | setup |
| `rm_units` | **shared**: every Rent Manager unit (location, unit, property, name), read each morning with the properties | reference |

Plus: `profiles.language` (`en` / `es`, default `en`); the Jobs constraint gains `inventory_lead`; a private
storage bucket `inventory-files` (documents, photos, statements) with policies by part; `cron_call`'s list
gains `/api/cron/inventory-weekly` and `/api/cron/inventory-watch`.

**Field staff see no money**: costs live only in tables the field part can't read (`inventory_purchase_lines`,
`inventory_move_costs`, `inventory_run_lines`, `inventory_rm_postings`); field pages read items, on-hand
counts (a view without cost), pieces (no cost column; cost is in purchase lines), and their own moves.

### 4.2 Permissions (`lib/permissions/pages.ts`, roles, snapshot)

Pages and parts: `inventory.today`, `inventory.purchases`, `inventory.stock`, `inventory.appliances`,
`inventory.activity`, `inventory.billing`, `inventory.setup`, and `inventory.field` (all field pages and
`/inventory/field/find`). Actions: `inventory.post_rm` ("Post to Rent Manager", group rm), `inventory.read_now`, `inventory.bill_planned` ("Bill an appliance to its planned unit", given by name: bills the owner before it is installed or its serial is in; without it, an appliance that has arrived needs its serial before anything else is done with it). Each expected appliance has its own planned unit (on the review form and the purchase page), and Weekly runs › Bill now bills everything waiting up to today as a run of its own (Dec 23 2026).
New built-in role **Field staff**: Field only (Edit), nothing else. Office editor: Edit on the office pages;
Read only: View. `Access change:` line in the PR.

### 4.3 Pages

Office (English, desk and phone):

| Route | Template | What |
|---|---|---|
| `/inventory` | dashboard | Today: the list in 3.7, on hand, this week's run |
| `/inventory/purchases` | list | purchases, uploads to review; Add |
| `/inventory/purchases/[id]` | detail | the review screen / the saved purchase, its Rent Manager documents |
| `/inventory/stock` | list | each item: on hand, value, reorder; counts |
| `/inventory/appliances` | list | every appliance: type, brand, serial, status, unit; search |
| `/inventory/appliances/[id]` | detail | an appliance's whole history |
| `/inventory/activity` | list | every movement; filter by unit, property, person, item, week |
| `/inventory/billing` | list | weekly runs |
| `/inventory/billing/[id]` | detail | a run: lines by portfolio, Post, Rent Manager documents, checks and deposits |
| `/inventory/setup` | form | catalog and billing rules, sizes, Rent Manager mapping, banks, $5,000 cap, switches |

Field (phone first, English / Spanish):

| Route | Template | What |
|---|---|---|
| `/inventory/field` | flow | big buttons: Take, Install / scan, Count, My entries |
| `/inventory/field/take` | flow | take or bring back counted stock |
| `/inventory/field/count` | flow | monthly count |
| `/inventory/field/mine` | list | my entries this month |
| `/inventory/field/find` | flow | picture of the sticker → the appliance: receive, install, move, history |

New system parts (added to `components/ui` and `/design` first): **PhotoField** (camera on phones, file on
desk, shrinks the photo to ~1600 px JPEG before upload), **QtyStepper** (big − / +), **UnitPicker** (search
Rent Manager units by "73-C06" shorthand or address), **LangSwitch** (EN / ES).

Header search finds appliances by serial and purchases by vendor document number.

### 4.4 Server code (`lib/inventory-*.ts`, each under 800 lines, functions under 50)

| File | Pure? | What |
|---|---|---|
| `inventory-money.ts` | pure | spread extras, piece costs, FIFO, markup rules, run lines, credits |
| `inventory-read.ts` | pure + `ask` | document schema, prompt, normalising, total check, size classes, line matching |
| `inventory-rm.ts` | pure builders + client | payloads, tie, look-alikes, posting state machine |
| `inventory-rm-map.ts` | reads RM | propose the per-location mapping |
| `inventory-run.ts` | db | prepare a weekly run; post it; read payments; match checks |
| `inventory-actions.ts` | server actions | every write from the pages, each with its `refusal…` check |
| `inventory-data.ts` | db | page loaders |
| `inventory-words.ts` | pure | English / Spanish dictionary |
| `inventory-serial.ts` | pure | serial normalising and near-match (0/O, 1/I, 5/S, 8/B) |
| `inventory-statement.ts` | pdf-lib | the weekly statement attached to each bill |

Routes: `app/api/inventory/read/route.ts` (reads an upload; 120 s), `app/api/cron/inventory-weekly`,
`app/api/cron/inventory-watch` (every two hours: stopped posts, paid bills → checks → deposits, Today's
email), the photo/document download route (signed URLs, by part).

### 4.5 Tests (test first, each rule a case; `npm run test:inventory`)

- Money: the five real document shapes (invented figures), every rounding edge (1 piece, primes, discount
  larger than a line, zero-cost line, negative extras), FIFO across lots, returns before / after billing,
  markups per rule, the run's grouping by customer and location, and that every total ties to the penny.
- Reading: schema refusals, total mismatch, size classing table, learned matches, duplicates.
- Rent Manager: payloads for each document, tie, look-alike, ledger states, first-document pause, closed
  period, scope refusals (with the fake Rent Manager of `test-rm-batch`).
- Words: every key in both languages; no English left on a Spanish page (rendered check).
- Permissions: field can't read cost tables (`scripts/sql/test-permissions-access.sql` additions).
- Coverage of `lib/inventory-*` cores ≥ 80% (Node's built-in coverage; no new tool).
- Plus the repo's gates: `check:permissions`, `check:design`, `check:layout`, `check:gates`,
  `check:private`, `tsc`, `build`.

### 4.6 Test data, screenshots, docs

- `scripts/test-data/seed-inventory.mts` (as built): three invented vendors, about 32 purchases over twelve
  weeks (flooring weekly, hardware every other week, appliances most weeks, three fridges ordered and not
  arrived), 43 appliances in every status, takes at live weekly volume with a credit week and two voided
  takes, 12 weekly runs (10 posted, one stopped on a closed period, one prepared) with their postings and
  statements, four documents to check, five flags, an October count closed and November open; three
  properties with their own Rent Manager customers and 165 units; all on location 900. `--remove` clears it.
- VISUAL.md entries for every page at 1440, 2752 and a phone at 160% text.
- ARCHITECTURE.md (module row, money rules, external writes, scheduling), CLAUDE.md test table.

### 4.7 Order of work (ECC loop on each step: test red → code → green → review → verify)

1. Migration + permissions + empty pages behind the module switch (module off for everyone).
2. Money core and its tests.
3. Catalog, Setup, Rent Manager mapping proposal (read only).
4. Upload → reading → review → purchase (no Rent Manager yet).
5. Field: words, Take, Find by sticker, receive, install, count, mine.
6. Office lists and histories.
7. Weekly run (prepare, review), statement PDF.
8. Rent Manager posting, look-alikes, first-document pause, payments and checks.
9. Today, emails, Jobs.
10. Import of the old sheets (history only).
11. Seed, screenshots, docs, full verification, PR.

Go-live (after merge, by the owner): confirm the Rent Manager mapping in Setup; invite the field staff;
go-live count (and a picture of each appliance on the shelf); turn the module on; first purchase and first run with the first-document pauses.

---

## 5. Answers (owner, Dec 9 2026) and what's left

All seven questions are answered (D12-D19 above). Also from the owner: appliances may have been paid
straight from owners' accounts in past months; the December order in Nova South from the appliance
supplier (16 appliances, not yet billed to owners) becomes the first appliances in the portal on go-live,
at their real cost from that bill (subtotal + tax spread).

Not in this build, proposed next: checking AppWork's make-ready board for flooring or appliance work with no
entry in the portal (it reads another module's data, so it gets its own small change); automatic refunds
after the first one is done by hand.

Built and not yet proven live: the attachment upload (`Bills/{id}/UploadAttachment`, a form upload like the
history-note one Collections uses). Rent Manager's bills carry attachments (seen in Nova South), but no file
has been sent to one from the portal yet; the first location's first attachment waits for someone to open
it in Rent Manager and confirm it, like the first of each other kind.

**Dec 10 2026 (owner):** locations are shown by Rent Manager's display name, not the database's; and any
location, property or unit can be left out of Inventory (Setup › Places). A place left out isn't offered
to the field and gets no new stock or appliance; what already happened there stays and is billed.

**Dec 11 2026 (owner: "simplify the Rent Manager setup"; "match all others including the field's edits"):**
Setup is one page of sections with an Edit button per card, like the other setups. A location's accounts
are picked by name from lists read from that location itself, with a suggestion where exactly one name fits;
each number is checked against that location's lists when it is saved, and its name is kept to show. Saving
a location with everything it needs is the person's confirmation (3.5); one still missing something is kept
unconfirmed and nothing posts for it. Moving the billing location unconfirms every location, since their
customer accounts are in it. Places also shows inactive properties and the Rent Manager entries marked "not
a real building" in Administration › Properties, which are not in the portal and so not in Inventory.

**Dec 29 2026 (owner, the first real invoice):** Rent Manager refused the first purchase order ("Unable to
find the specified request user"): a purchase order names the user who requested it. The billing location's
card in Setup now has "Requested by", picked from that location's active users, and a purchase doesn't post
without it. A saved purchase can be edited (the review form again, filled with what was saved; saving
replaces it in one transaction) or deleted, with its lines, appliances, counted stock and document, while
nothing from it has gone anywhere: none of it in Rent Manager (a posting whose answer was lost is looked for
there first), no appliance received, placed or billed, none of its stock used. Once something has, the
purchase page says what, and it is changed in Rent Manager or voided. The database decides
(`inventory_purchase_lock`, `inventory_delete_purchase`, `inventory_save_purchase` with `replace_id`).
