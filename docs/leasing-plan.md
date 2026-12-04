# Leasing: from inquiry to tenant (plan, Dec 3 2026)

A fifth module for the leasing team: every inquiry in one place, worked to a showing, an application
and a move-in, with the numbers that show where leads are lost. It replaces the inquiries sheet (a tab
per property per year, filled by an Apps Script that reads the leasing inbox) and brings the phone and
the leasing calendar onto the same record.

The owner is not on the leasing team, so it is built as a **prototype first**, shown to the team, and
shaped by what they say before the tables are made (a migration is applied once and never edited).

## What we start from

- **Zillow is the only listing site today** (Apartments.com, Facebook and others were used before and
  may come back). The listings are free, so Zillow's lead delivery API, which posts each lead to an
  endpoint, is not offered: **the leasing inbox is the only source**.
- Zillow emails the leasing inbox in two families (`lib/leasing-zillow.ts` reads both):
  the community contact ("New Zillow Group Rentals Contact: <community>", name, email, phone) and
  Rental Manager's single-unit emails (a message, an About section with credit score, income, pets,
  lease length, bedrooms and occupants, and a link to the conversation in Zillow's inbox; no email or
  phone). Rental Manager also emails each later message in a conversation; those are kept on the lead.
- Showings are booked on the **leasing Google Calendar** (one event per showing, the agent invited).
- Applications go through the screening service, which pushes the applicant into **Rent Manager as a
  prospect**. So the portal never creates Rent Manager prospects (they would be duplicates) and, before
  a unit is chosen, wouldn't know which location to put one in.
- Calls and texts go through **Telebroad**, which the portal already reads for Collections (`lib/telebroad.ts`).

## The record

One **lead** per person per listing, with a timeline: each Zillow email and Zillow message, each call
and text, each email sent, each showing, each stage change, each note, with who and when.

Stages: **New → Contacted → Showing booked → Showed → Applied → Approved → Moved in**, or **Lost** with
a reason chosen from a list (no answer after N tries, not interested, rented elsewhere, doesn't qualify,
unit not suitable, duplicate…), never free text. *Applied*, *Approved* and *Moved in* are filled from
Rent Manager (below), not typed, so the funnel counts what happened.

## Phases

0. **Prototype** (now): a clickable page with invented data, for the leasing team's feedback.
1. **Intake.** The portal reads the leasing inbox every few minutes, turns each Zillow email into a lead or
   a timeline entry (merged by Zillow's conversation, else email, else phone, per listing), and then
   **archives** the email under a label (`Portal/Imported`): out of the inbox, still searchable, never
   deleted. An email it can't read stays in the inbox and is flagged in the portal. A one-time import
   brings in the sheet's history so the reports start with real numbers. Setup ties each Zillow listing
   name to a portal property (Rent Manager location + property).
2. **Working the lead.** A queue of what needs someone now (new and not contacted, follow-ups due,
   today's showings), the lead page with its timeline, the welcome email sent once from the leasing
   address, and a button to answer in Zillow's inbox (Rental Manager has no way to send from outside).
3. **Phone.** Calls and texts to and from the leasing lines, matched to the lead by phone number, land on
   its timeline, so *contacted* and *time to first contact* are measured, not typed.
4. **Calendar.** Book a showing from the lead: the portal writes it to the leasing Google Calendar with
   the agent invited, and shows each agent's free and busy time next to the booking, so the coordinator
   sees everyone in one place. The calendar stays the agents' calendar (on their phones); the portal is a
   view of it, not a second calendar to keep in step.
5. **Available units.** Which units can be offered: vacant or on notice in Rent Manager, ready date from
   the make-ready board, asking rent and unit type from Rent Manager, and what Rent Manager doesn't hold
   kept in the portal (floor, elevator, accessible, *offer it / hold it back*). Needed before any reply
   offers a unit by itself.
6. **Outcomes.** Each lead is matched to Rent Manager's prospects and new tenants by email, then phone,
   in its own property's location only: *Applied*, *Approved* and *Moved in* follow from there.
7. **Reports.** By property, source, month and agent: time to first contact; inquiry → showing →
   application → move-in; why leads are lost; leads per available unit.
8. **Automation**, as far as the team wants it after the prototype: a first reply within minutes with
   the units that fit and the times free to see them, follow-up reminders, and drafts for the agent to
   send. Every renter gets the same answers on the same facts (fair housing); nothing screens or ranks
   people, and AI only drafts through `lib/ai.ts`.

## Setup needed from Nova

- **Access to the leasing mailbox and calendar** for the server. Recommended: a Google Workspace service
  account with domain-wide delegation, limited to the leasing address and to the Gmail (read and label)
  and Calendar scopes; one credential for phases 1 and 4. An app password for IMAP is the fallback for
  the inbox alone.
- **Telebroad:** which lines are the leasing lines, and whether the API key may read texts.
- Later, if leasing moves to its own address, the reader follows the setting; nothing names it in code.

## Privacy

Prospects' names, numbers and messages live only in the database, under row level security, like
tenants'. The repository is public: tests and the seed use invented people only.

## Questions for the leasing team (from the prototype)

1. Who works a new lead: one coordinator, or the agent for the property? Who books showings?
2. What counts as *contacted*: any call, a call that connected, or a reply?
3. How many tries before a lead is lost for no answer, and over how many days?
4. What should the first reply say, and should it offer units and times by itself?
5. Which unit details do renters ask about most (floor, elevator, parking, utilities, pets)?
6. Do showings happen at set times per property, or whenever an agent is free?
