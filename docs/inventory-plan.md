# Inventory: flooring, appliances, smoke detectors and door locks (plan, Dec 9 2026)

A module for what Nova buys and puts into units: what came in, where each piece went, who took it, and
the back-charge to the owner, posted to Rent Manager by the portal. It replaces the flooring Google
form, its response sheet, and the appliance / locks / smoke detector sheet. Nothing about it lives in
a spreadsheet afterwards.

Built like Leasing: **a prototype first**, shown to the operations team and the office, shaped by what
they say, then the tables (a migration is applied once and never edited).

## What we start from (read from Rent Manager and the sheets, Dec 9 2026)

- **Rent Manager already holds the items** in Nova South: Flooring (by case), Door Locks, Smoke Detector,
  generic appliance items (Stove 20/24/30" electric and gas, 9.8 / 14 / 16.6 / 18 CF fridge), each with
  an income charge type, an expense GL and a markup. Inventory is kept under Nova's own property there.
- **Buying** is a purchase order tied to a bill (Nova's account or card). Flooring comes about every two to
  four weeks, usually a pallet of 240 cases; locks in tens; appliances in bulk when needed.
- **Flooring out**: the bilingual Google form → the response sheet → the office enters a work order in
  Nova South that takes the cases out of inventory, and an invoice to the portfolio's customer account in
  Nova South (charge type "FLOOR - Inventory Flooring Materials", one invoice per unit, cost + 10%). Then
  a bill in the property's own location, a check, and the check deposited to Nova against that invoice.
- **Appliances, locks and smoke detectors out**: a shared sheet with a tab per delivery
  (unit × size grid), a Locks tab and a Smoke Detectors tab, typed by hand. Back-charge is cost + $25
  delivery for appliances.

### What goes wrong today (seen in the sheets)

- Addresses and units are typed ("73 sumner", "Apart A8", "A1 B1 B3" on one line), so the office has to
  guess the Rent Manager unit. Quantity is free text ("3 back", blank). The name is often blank.
- A row has to be marked "added" by hand; nothing says what was missed.
- Appliances meant for one unit go to another in an emergency and nobody tells the office, so the
  wrong owner is charged, or nobody is.
- Locks and smoke detectors have no dates on many rows and no quantity rule.
- Nothing compares what was bought with what was billed, so stock leaks without anyone seeing it.
- The flooring markup is taken on the item's stored cost ($34.20), not on what the pallet cost
  ($34.35 on most recent POs), so each case is billed slightly short.

## Should we use an open-source tool instead?

Asset trackers like Snipe-IT and Shelf already do QR labels, check-in/check-out and a history per serial
number. They solve the "where is this fridge" part, but not the rest: they don't know Rent Manager's
properties and units, don't back-charge owners, don't post to Rent Manager, and would be a second system
with its own logins. That is the opposite of one place. **We borrow their ideas** (a label per piece,
scan to see its history, every move recorded with who and when) and build them into the portal, where
units, people, permissions and Rent Manager posting already exist.

## The model

Two kinds of item, one record of every movement:

| | Counted stock | Tracked one by one |
|---|---|---|
| What | Flooring (cases), smoke detectors, door locks | Appliances (stoves, fridges) |
| Identity | Item + quantity | A portal tag (QR sticker) per appliance, plus the maker's serial and model, scanned from its label |
| Comes in | Received from the Rent Manager PO (read, not typed) | Received from the PO; each box is tagged and scanned at the warehouse |
| Goes out | "Took N cases/pieces to unit X" | "Installed tag #… in unit X" (and "Removed old one: kept / scrapped") |
| Cost to bill | Actual purchase cost of the stock used (oldest first), + markup | That appliance's own purchase cost, + $25 |

**Every movement is one row**: what, how many or which tag, from where, to which Rent Manager unit (picked
from a list, never typed), who, when, a photo, and the reason (make-ready, emergency, tenant request).
"On hand" is never typed: it is received minus taken. Scanning an appliance's tag shows its whole life:
which PO and bill, which unit it was meant for, where it actually went, who moved it, what was charged.

**An appliance's intended unit is only a plan.** The charge follows where it was installed. If it goes
to a different unit (the emergency case), the install scan says so, the plan for the first unit is
reopened, and the office sees it at once instead of finding out later.

## The phone page (replaces the form)

- English and Spanish, switched with one tap; the choice is remembered per person. Everything stored and
  shown to the office is in English (choices come from lists, so nothing needs translating; a free-text
  note is kept as written and marked with its language).
- Property and unit from Rent Manager's list (search by "73-C06" style shorthand, the way the team writes it).
- Quantity is a number; a take larger than what's on hand is refused with what's on hand.
- A photo is required (the installed floor or the appliance's serial label).
- Scan with the phone camera: the portal tag, or the maker's barcode.
- Works on a weak signal: an entry saved without signal is sent when the phone is back online.

## The office part becomes the portal's job

For each take (counted or tracked), the portal prepares and, once trusted, posts by itself:

1. **Nova South**: the work order / invoice line on the portfolio's customer account, with the inventory
   item (so Rent Manager's own stock goes down), the right charge type and the amount (cost + markup).
2. **The property's own location**: the bill from Nova for the same amount, with that location's expense
   account and the unit, found in that location (never carried from another location).
3. **Settlement**: the bill paid and the payment applied to the Nova South invoice.

It goes through the same kind of logged path as payroll's posting: a job, a ledger row per document
(unique, so nothing posts twice), read back from Rent Manager to confirm, `RM_ENABLE_POSTING` required,
a closed period never overridden. Posting runs on a schedule (batched, see questions) and what it posted
is listed per owner.

**Shadow first**: for the first weeks the portal prepares the postings and the office keeps entering as
today; the portal compares the two and shows every difference. Posting is switched on only when they agree.

## Enforcement (the part that was missing)

- **Exceptions list**, on the module's Today page and in a morning email to whoever holds the job:
  - an appliance received but not installed after N days, or assigned but installed elsewhere;
  - a make-ready on AppWork's board with flooring or an appliance done, and no take recorded for that unit;
  - a take with no photo, or one Rent Manager refused to post;
  - stock below the reorder point (Rent Manager already has a reorder quantity per item).
- **Counts**: a monthly count of the warehouse (on the phone page). The difference between counted and
  expected is shown in money and must be explained before the month closes.
- **Who took it** is always known: every entry is a signed-in person (see questions).

## Phases

0. **Prototype** (next): the phone page in English and Spanish and the office's view, with invented data,
   for the operations team and the office to try.
1. **Counted stock**: flooring, smoke detectors, door locks. Receiving read from Rent Manager POs, takes from
   the phone page, on hand, history, and a one-time import of the flooring sheet's history (units matched
   to Rent Manager, rows that can't be matched shown for a decision). The Google form is closed.
2. **Appliances by tag**: labels printed from the portal, receiving, assign, install, move, remove,
   scan for history. The appliance sheet is retired.
3. **Rent Manager**: shadow, then posting (above).
4. **Enforcement**: exceptions, morning email, counts, reorder, per-owner monthly statement.

## Questions for the owner

1. **Markup base**: 10% on flooring on the actual purchase cost, or on a set price? Appliances: actual cost
   + $25. Door locks: Rent Manager has a flat $45 on top of about $40; is that right? Smoke detectors:
   $25 each with no markup?
2. **Field staff logins**: does everyone who takes stock get their own portal login (recommended: it's
   how "who took it" is known), or a shared phone link with a name picked from a list?
3. **Appliance serials**: does the appliance vendor list serial numbers on the invoice or packing list, or
   do we scan each box when it arrives?
4. **The check**: today a check is printed and deposited. Can the bill be settled inside Rent Manager
   (paid from the property's account and recorded as received in Nova South) so nobody prints anything?
5. **Cadence**: post each take the same day, or one batch per week per location?
6. **Used appliances** (the sheet's "Used appliances" tab): when a working appliance is taken out, does it
   come back to stock, and is the next owner charged for it? At what price?
7. **Where stock sits**: one warehouse, or also vans and property basements?
