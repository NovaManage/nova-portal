# Leasing: the portal answering leads itself

A plan, not built yet (owner, Dec 8 2026): "I have a future plan to have the portal communicate with the
leads, the initial contact, and provide availability according to what they are looking for, schedule
showings based on agent availability. What I want is the plan how this can work in a way that it will be
100% accurate and we can rely on it completely, we need this to make sure we retain all prospects."

## The rule that makes it reliable

**The portal never makes up a fact.** Everything it tells a renter comes from a record it can point to:

| What it says | Where it comes from |
|---|---|
| A unit is available, its rent, beds and baths | Rent Manager, read again at the moment of writing (not the two-hourly copy), and the unit's "offered" switch on Units |
| Heat included, parking, floor, elevator, pets, voucher policy, application fee | The unit's and property's facts on Units, and a short list of approved answers per property (written once by the office, below) |
| A showing time | The covering agents' working hours, less their showings and every event on the leasing calendar and their own calendars, checked again with Google at the moment of booking |
| The $99 first month | The offer set on the property or unit, with its end date (below) |

The language model only does two things: **reads** what the renter wrote into a fixed form (what they
want, which time they picked, what they asked), and **words** a reply from facts the portal has already
chosen. It never decides what is true. When it is unsure what the renter meant, or they ask something
the approved answers don't cover, the portal does not guess: it hands the lead to a person (below) and
tells the renter a teammate will answer shortly.

## How a conversation goes

1. **A lead comes in** (Zillow email, a text or a call to the leasing line, a web form). Within one minute
   the portal answers on the channel it came from: Zillow's reply address, a text from the leasing
   line, or an email from the leasing inbox.
2. **The first message** thanks them for asking about that listing, says whether it is still available
   (checked in Rent Manager just then), and if it isn't, offers the closest matches it does have: same
   property first, then same beds and rent range nearby. It asks only what the office needs to place
   them: move-in date, how many bedrooms, and whether a program pays part of the rent. Then it offers
   **three real showing times** in the next three days, from agents who cover that property.
3. **The renter answers.** The portal reads the answer into one of: picked a time, asked for another
   time, asked a question, gave their details, not interested, stop. Anything else goes to a person.
4. **Booking** happens in one step that either completes or does nothing: the agent's calendar is
   checked again, the showing is written in the portal and on the leasing calendar with the agent
   invited, and only then is the confirmation sent, with the address, the agent's first name, and how
   to move or cancel. Two renters can never be given the same slot: the slot is held in the database
   while it is being booked.
5. **Reminders**: the evening before and two hours before, asking them to reply to confirm. No answer
   to the two-hour reminder tells the agent before they drive out.
6. **After the showing**: the same day, the application link; a day later, a follow-up if they haven't
   applied; then the steps already in the portal (Applied, Approved, Lease sent, Lease signed,
   Payments received).

## When a person takes over

A lead goes to a person, on Leasing today at the top, the moment any of these happens:

- the renter asks something the approved answers don't cover, complains, or is upset;
- the reading of their message is not confident (the model must give its confidence, and the bar is set high);
- the renter asks for a person, or calls;
- something failed: Rent Manager or Google couldn't be read, a message didn't send;
- anything about a protected class, an accommodation request or a legal question.

The portal says so to the renter ("A teammate will answer you shortly") and stops writing to that lead
until a person sends the next message or hands it back. Every lead keeps a switch: "The portal answers"
on or off.

## Why it can be relied on

- **Shadow mode first.** For the first weeks, the portal writes every reply as a draft on the lead page;
  agents send it, change it, or write their own. The portal counts how often a draft was sent as
  written. It is switched on for real only when that is above an agreed bar (say 98% over 300 replies),
  and first only for first answers, then for booking, then for reminders.
- **Every message is a record.** What it was sent, on which channel, the facts it used, what the model
  read, and why it chose what it did, all on the lead's timeline, so any reply can be checked later.
- **Nothing is sent twice or lost.** Messages go through an outbox in the database: each has one key,
  is sent once, retried only when the service says it never arrived, and one that fails is shown on
  Leasing today. A lead that waits more than five minutes for its first answer alerts the office.
- **Live checks, not copies.** Availability, rent and the calendar are read again at the moment they are
  used. If a read fails, nothing is promised.
- **Quiet hours and opt-out.** Texts only between 8 AM and 8 PM New York time; STOP, UNSUBSCRIBE and the
  like end all texts to that number at once and for good; HELP gets the office's number. The leasing
  line needs Telebroad's 10DLC registration for business texting before any automatic text goes out.
- **Fair housing.** Every renter gets the same answers from the same list; the portal never steers by
  who someone seems to be, never asks about family, origin, religion, disability or the like, and
  hands any accommodation request to a person.
- **Kill switches.** One for each channel and one for all of it, on Leasing setup, taking effect at once.
- **A daily report**: leads answered by the portal and by people, time to first answer, showings booked,
  hand-offs and why, drafts changed by agents, and any message that failed.

## What the office provides once

- For each property: the approved answers (pets, parking, heat and utilities, application fee and
  link, voucher programs accepted, income rule) and which properties are offered at all (already on
  Leasing setup as "Properties not shown").
- Agents' working hours (now several times a day) and the properties they cover, kept current.
- The wording of the first message, the confirmation and the reminders, approved before shadow mode.

## The $99 first month

Turned on per property or per unit, with an end date (owner, Dec 8 2026):

- **Shown** on Units beside the rent, and said in the portal's messages while it lasts ("first month
  $99 if you move in by …").
- **Used by the Payments received step**: it expects the full security deposit and $99 for the first
  month, instead of the full rent.
- **In Rent Manager**: to be settled with the office before it is built: whether the first month's rent
  is charged in full with a concession credit for the difference (the lease rent stays as it is,
  which is how most offices record it), or charged at $99.

## The order to build it

1. Outbox and timeline records for every message (built partly: texts and emails from the lead page).
2. Approved answers per property, and the $99 offer.
3. Drafts of first answers on the lead page (shadow mode), with the agreement count.
4. Slot holds and one-step booking from a reply; reminders.
5. Switch on, channel by channel, once the counts clear the bar.
