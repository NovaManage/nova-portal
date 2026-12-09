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

### 3.2 Appliances: one record each, a tag on each

- **Tags**: the office prints sheets of QR stickers from Setup › Labels (letter-size sticker sheets, 30 a
  sheet). Each tag is a short number printed under its QR code, and the QR opens `portal/i/<that number>`.
  Scanning needs no app: the phone's own camera opens the link (signed-in).
- **Arrival**: the receiver scans a blank tag on the box. The page asks "Which appliance is this?":
  they photograph the serial label, the portal reads model and serial from the photo (`ask()`, small
  model), and finds the expected appliance from open purchases (by serial if the document had it, else
  by type and size). Tag, serial and model are attached; status **in stock**. If nothing matches, the
  page says so and the office sees it on Today.
- **Assign** (office or operations): an appliance in stock can be set aside for a unit (optional).
- **Install** (field): scan the tag → "Installed in..." → property and unit picked from Rent Manager's list
  (search "73-C06"); a photo of it installed; was an old one taken out (yes / no). If the unit is not the
  intended one, the page asks why (emergency, the other unit no longer needs it, other + note), the
  appliance's plan for the first unit is reopened, and the office is told on Today. **The charge always
  follows where it was installed.**
- **Move** (rare, D7): scan → new unit → reason. See billing for a move after billing (Q2).
- **Damaged / returned to vendor**: office only, with a reason; its cost is Nova's, not billed.
- **History**: the tag's page (and the appliance's page in the office) shows everything: purchase, document,
  serial, model, who received it, planned unit, where installed, by whom, photos, what was billed and when,
  the Rent Manager invoice and bill.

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
  - flat price (door locks, if Q1 says so);
  - no markup (smoke detectors).
- **Rent Manager, per portfolio (customer) and location, each week**:
  1. **Nova South invoice** to the portfolio's customer account: one line per unit and item, with the Rent
     Manager inventory item, quantity, unit cost, markup, the unit in the comment ("Flooring (by case)
     30-307"), the income charge type of the item. Lines of the same piece price are one line.
  2. **Bill in the property's location** from Nova Realty Management, reference = the invoice number, one
     detail line per unit and item on the unit, to that location's expense account for the item's
     category, pay method Check, the location's usual bank; the week's statement (a PDF the portal makes:
     each line, who, when, photos' links) attached.
  3. **A person prints the check** in Rent Manager as today (D5).
  4. **The portal records the deposit**: it reads the location's bills; when ours is paid it finds the
     check (to Nova Realty Management, in that location, printed, the bills' amount) and posts the payment
     in Nova South on the customer's account, reference "ECK - <check number>", allocated to that invoice.
     If the check also pays other bills (payroll's), see Q3.
- **Review first, then automatic** (Q4): the run is prepared, the office looks at it on Billing and presses
  **Post** (one click) for the first weeks; Setup's "Post the weekly run by itself" then makes it
  automatic. Either way the inventory lead gets the run's summary by email.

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
  say it's right (purchase order + bill, invoice, location bill, payment), as payroll does for its first
  bill per location. The payload shapes come from the office's own documents read back on Dec 9; this
  pause is where they're proven live.
- A closed period is never overridden: said on the run, posted when reopened.
- The client's write scope gets an `inventory` list: `PurchaseOrders`, `Bills`, `Invoices`, `Payments`,
  `Payments/{id}/Allocations`, and the bill attachment upload. Nothing else.

### 3.6 Appliance types and sizes (D9)

The catalog in Setup, seeded from Rent Manager's active generic items:

| Type | Sizes | Matching rule from a description |
|---|---|---|
| Range, electric | 20", 24", 30" | width in inches; "electric", "elements", "coil", "glass top" |
| Range, gas | 20", 24", 30" | width; "gas", "burners", "natural gas", "LP" |
| Fridge | 9.8 CF, 14 CF, 16.6 CF, 18 CF | cubic feet to the nearest size class: up to 11.9 → 9.8; 12-15.9 → 14; 16-17.4 → 16.6; 17.5 and up → 18 |

A new size is added in Setup (with its Rent Manager item). A line that can't be classed is left for the
reviewer to pick, never guessed.

### 3.7 Enforcement

- **Today** (office) lists what needs someone, each with one fix:
  - uploads waiting for review, and documents that don't add up;
  - appliances received but not tagged;
  - appliances in stock over 14 days, or set aside for a unit over 14 days without install;
  - installed somewhere other than planned this week;
  - entries without the required photo;
  - stock below the reorder point;
  - a Rent Manager post that stopped or waits for its first check;
  - a paid bill whose check couldn't be matched.
- **Monthly count** (field, on the phone): count each counted item; scan every appliance in stock.
  The difference from what the portal expects is shown in money and must have a reason before the month's
  count is closed. Missing appliances are listed by tag and serial.
- **Morning email** to whoever holds the new **Inventory lead** job (Permissions › Jobs), only when there's
  something on Today that wasn't there the day before; and the weekly run's summary.
- **Who** is always a signed-in person; the office sees each person's entries.

### 3.8 Spanish (D3)

- Every field page (Field today, Take, Tag pages, Count, My entries) has every word in English and Spanish
  (`lib/inventory-words.ts`, one dictionary; a test fails if a key lacks either language). A switch
  **EN / ES** at the top; the choice is saved on the person (`profiles.language`), so it follows them to any
  phone.
- Lists (items, reasons, units) are stored as keys and shown in the person's language; the office sees
  English. A free-text note is kept as written; if it looks Spanish the office sees it translated to
  English under the original (the leasing translation, `lib/translate.ts`, when it's set up).

### 3.9 The old sheets

A one-time import brings the flooring sheet's rows and the appliance / locks / smoke tabs in as **history
only** (marked "from the old sheet, billed outside the portal"), each row matched to a Rent Manager unit
where it can be; rows that can't be matched stay as written. Nothing from the import is billed. After
go-live the form is closed and the sheets are made read-only.

**Go-live day**: count the warehouse (flooring, locks, detectors) in the portal and tag every appliance on
the shelf; that count, at the latest cost per item, is the opening stock.

---

## 4. The build, piece by piece

### 4.1 Database (one migration, `scripts/sql/2026-12-10-inventory.sql`, then `check-security.sql`)

All money in integer cents; all tables RLS on, `anon` nothing, `authenticated` grants matching policies,
change-log triggers, views `security_invoker`.

| Table | What it holds | Owner part |
|---|---|---|
| `inventory_items` | catalog: kind (counted / tracked), category, name, Spanish name, unit word, size, Rent Manager item id, billing rule (percent bp / add cents / flat price cents / none), photo required, reorder point, active | setup.catalog |
| `inventory_vendor_lines` | learned matches: Rent Manager vendor + normalised model / SKU / wording → item | purchases |
| `inventory_documents` | uploaded file path, sha256, reading (json), status, vendor, number, date, totals | purchases |
| `inventory_purchases`, `inventory_purchase_lines` | the saved purchase, its lines, extras' shares, cost per piece (two prices at most), pay source | purchases |
| `inventory_lots` | counted stock layers for FIFO (from purchase lines, opening count, count gains) | purchases |
| `inventory_pieces` | one appliance: tag, item, purchase line, serial, model, brand, colour, cost, status, intended unit, current unit | appliances |
| `inventory_tags` | printed codes, batch, assigned piece | appliances |
| `inventory_moves` | **every movement**: kind, item, piece, signed quantity, property / unit, reason, note (+ language), photos, who, when, client id (so an entry sent twice from a phone is kept once) | field |
| `inventory_move_costs` | which lots a take used and their cost (money; not readable by field staff) | billing |
| `inventory_counts`, `inventory_count_lines` | monthly counts, differences, reasons | field (lines) / stock (closing) |
| `inventory_runs`, `inventory_run_lines` | weekly runs, each line's cost, markup, price, customer, location | billing |
| `inventory_rm_postings` | the Rent Manager ledger (3.5) | billing / purchases |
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
`/i/[code]`). Actions: `inventory.post_rm` ("Post to Rent Manager", group rm), `inventory.read_now`.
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
| `/inventory/appliances` | list | every appliance: tag, type, serial, status, unit; search |
| `/inventory/appliances/[id]` | detail | an appliance's whole history |
| `/inventory/activity` | list | every movement; filter by unit, property, person, item, week |
| `/inventory/billing` | list | weekly runs |
| `/inventory/billing/[id]` | detail | a run: lines by portfolio, Post, Rent Manager documents, checks and deposits |
| `/inventory/setup` | form | catalog and billing rules, sizes, Rent Manager mapping, banks, labels, switches |

Field (phone first, English / Spanish):

| Route | Template | What |
|---|---|---|
| `/inventory/field` | flow | big buttons: Take, Install / scan, Count, My entries |
| `/inventory/field/take` | flow | take or bring back counted stock |
| `/inventory/field/count` | flow | monthly count |
| `/inventory/field/mine` | list | my entries this month |
| `/i/[code]` | flow | the tag's page: assign, receive, install, move, history |

New system parts (added to `components/ui` and `/design` first): **PhotoField** (camera on phones, file on
desk, shrinks the photo to ~1600 px JPEG before upload), **QtyStepper** (big − / +), **UnitPicker** (search
Rent Manager units by "73-C06" shorthand or address), **LangSwitch** (EN / ES).

Header search finds appliances by tag or serial and purchases by vendor document number.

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
| `inventory-labels.ts` | pure + pdf-lib | tag sheets as PDF |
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

- `scripts/test-data/seed-inventory.mts`: invented vendors, a year of purchases at live volume (flooring
  every three weeks, appliances monthly), ~150 appliances in every status, ~1,200 takes, weekly runs posted
  and one waiting, counts; invented people; all on the test project's location 900 properties.
- VISUAL.md entries for all 15 pages at 1440, 2752 and a phone at 160% text, in English and Spanish.
- ARCHITECTURE.md (module row, money rules, external writes, scheduling), CLAUDE.md test table.

### 4.7 Order of work (ECC loop on each step: test red → code → green → review → verify)

1. Migration + permissions + empty pages behind the module switch (module off for everyone).
2. Money core and its tests.
3. Catalog, Setup, Rent Manager mapping proposal (read only).
4. Upload → reading → review → purchase (no Rent Manager yet).
5. Field: words, Take, tags, receive, install, count, mine.
6. Office lists and histories.
7. Weekly run (prepare, review), statement PDF.
8. Rent Manager posting, look-alikes, first-document pause, payments and checks.
9. Today, emails, Jobs.
10. Import of the old sheets (history only), labels.
11. Seed, screenshots, docs, full verification, PR.

Go-live (after merge, by the owner): confirm the Rent Manager mapping in Setup; invite the field staff;
print tags; go-live count; turn the module on; first purchase and first run with the first-document pauses.

---

## 5. Questions before the build starts

1. **Door locks**: the office bills **$45 a lock flat**; Rent Manager's item says **cost + $45**. Which one?
2. **An appliance moved after it was billed** (rare): credit the first owner what they paid and bill the new
   unit's owner cost + $25?
3. **The check and the deposit**: so the portal can record the deposit by itself, the weekly inventory bills
   should be paid on **their own check** (only them ticked when paying bills to Nova Realty Management in
   that location). If a check also pays payroll bills, the portal lists it for the office to record by hand.
   OK?
4. **First weeks**: the run waits for one click on Monday before posting, then automatic once you switch it.
   OK, and who should press it (the Inventory lead)?
5. **Paying the vendor** (Nova paying the flooring or appliance company) stays as today in Rent Manager:
   the portal enters the PO and bill with the right account or card, and a person pays it. OK?
6. **QR labels**: one small library to draw QR codes (`qrcode`, MIT) is needed; the labels print on standard
   30-per-sheet letter sticker sheets. OK?
7. **Field staff logins** need an email each (any email they read). Does everyone have one?

Not in this build, proposed next: checking AppWork's make-ready board for flooring or appliance work with no
entry in the portal (it reads another module's data, so it gets its own small change).
