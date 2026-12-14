# Leasing: how the team answers prospects today (research for the auto-reply)

Research done Dec 10 2026 to guide the automatic reply described in ARCHITECTURE.md (Leasing, "Automatic replies").
It describes what the leasing team actually does, from the records we could read, and turns that into
rules and templates for the portal. Everything here is a count, a pattern or an **invented** paraphrase:
no prospect, staff member, building or street is named, and every example name below is made up.

## 1. Sources and coverage

| Source | What was read | Period | Notes |
|---|---|---|---|
| Portal `leasing_leads` | 218 leads (all) | Aug 6 to Dec 10 2026 | 119 came in through a showing on a calendar, 88 from Zillow (incl. its rental-manager feed), 9 phone, 1 website, 1 other |
| Portal `leasing_events`, texts | 928 texts (515 in, 413 out) with 75 leads, one leasing line | Aug 18 to Dec 10 2026 | Direction is in `detail.direction` |
| Portal `leasing_events`, email | 287 emails from the leasing inbox (201 out, 84 in) | Oct 2023 to Dec 2026, but 276 of them are 2026 | Older mail is thin: 7 messages before 2026 |
| Portal `leasing_events`, calls | 1,321 Telebroad calls tied to leads; 336 carry an AI summary | Aug 5 to Dec 10 2026 | Summaries read in full for ~120 calls |
| Portal `leasing_calls` | ~1,190 inbound calls to the leasing line or from leads | Aug to Dec 2026 | Used for answer / voicemail / missed rates |
| Portal `leasing_events`, showings | 148 showings booked on the leasing or agents' calendars | Aug to Dec 2026 | Used for lead time and time-of-day |
| Portal units / facts / offers | 1,522 tracked units; 160 vacant, 15 on notice, 13 reserved | current | `leasing_offers` is empty: the $99 offer lives nowhere in the portal yet |
| Telebroad (read-only) | ~45 call summaries from topic searches, 1 full transcript | Aug to Dec 2026 | See gap below |
| Gmail (owner's mailbox) | Internal threads copied to or from the leasing inbox | Feb 2025 to Dec 2026 | Pricing, heat and special decisions; no prospect mail |

**Gaps, honestly.**

- **The 24-month target was not reachable for calls.** Telebroad holds AI transcripts only from January
  2026 (2,926 transcribed calls account-wide), and leasing conversations among them start in August 2026.
  Searches for leasing topics in January to July 2026 returned nothing. So phone findings cover about four
  months, not two years. Broad multi-month Telebroad searches also timed out; narrow ones worked.
- **The leasing inbox itself was not reachable at first.** The Gmail connector is the owner's mailbox; it holds
  internal threads, not prospect mail. **Since then the portal has read the inbox itself: 23 months, January
  2025 to November 2026; see section 11.**
- **Zillow leads are young.** All 88 arrived from Nov 9 2026 on, so their outcomes (applied, moved in)
  are mostly still open. Outcome comparisons below are directional at best.
- Keyword counts are rough (regular expressions over summaries and messages), good for ranking, not for
  exact shares.

## 2. What prospects ask (ranked)

Counts are the share of 336 summarised calls, 515 inbound texts and 88 Zillow messages that mention the
topic. A message can count under several topics.

| Rank | Topic | Calls | Texts in | Zillow | Notes |
|---|---|---|---|---|---|
| 1 | **Is it available / what do you have** | 34% | 3% | ~35% "more information" | The opener on nearly every new call |
| 2 | **Book or change a showing** | 31% | 4% | ~35% "schedule a tour" | Texts are mostly logistics around a showing: "I'm outside", "running late", "which door" |
| 3 | **Where is it / address / area** | ~25% | 2% | rare | Prospects ask for the address again, which building, whether it is near a job, hospital or town |
| 4 | **Price** | 22% | 3% | 2% | Often "how much for a 1-bedroom", or the move-in total |
| 5 | **Application status** | 21% | 2% | – | Callers chasing a decision days or weeks after paying; a top source of frustration |
| 6 | **How to apply** | 19% | 2% | ~10% "send me the application" | Online link, fee, what documents |
| 7 | **Bedrooms / size** | 19% | 5% | 10% | Studio and 1-bedroom dominate; 3 and 4 bedrooms are scarce |
| 8 | **Heat, hot water, utilities** | 11% | 2% | 3% | "Is heat included?", "who pays electric?" |
| 9 | **Income requirement** | 9% | 2% | – | "What do I need to make?"; disputes about how income was counted |
| 10 | **Move-in date and move-in money** | 8% | 3% | 1% | Deposit, first month, pro-rating, money orders |
| 11 | **Deposit** | 7% | 3% | – | |
| 12 | **Parking** | 6% | 1% | – | "Does it have assigned parking?" decided some showings |
| 13 | **$99 first-month special** | 4% | <1% | – | Often "is the special still on?" after seeing an ad |
| 14 | **Vouchers / programs / case workers** | 2–4% | <1% | – | Section 8 and other programs; case workers ask for a W-9 and a landlord packet |
| 15 | **Pets** | 2% | <1% | ~10% flag a pet in Zillow's form | |
| 16 | **Credit** | 2% | <1% | most Zillow forms carry a self-reported range | |
| 17 | Accessibility (elevator, first floor) | a few calls | – | – | Always deserves a person |

Two other things show up on the leasing line and matter for an auto-reply:

- **Current tenants use it too.** About 1 in 9 summarised calls are maintenance, rent or billing from
  existing residents, and several inbound texts are tenant issues (keys, a stove, people in a hallway).
- **Third parties write for someone else:** a daughter for her mother, a case worker for a client, a
  housing program asking for paperwork. They need the same facts, addressed to the helper.

Zillow's own form adds structured data on many leads: self-reported income, credit range, lease
length, pets, and sometimes move-in date and occupants. The message itself is usually Zillow's canned
text ("I would like to schedule a tour", "I'd like more information about ..."), so the listing it came
from is the best clue to what they want.

## 3. How and how fast the team answers

**Channel mix.** The phone carries the real work: most showings are booked on a call. Email and text
are used for the first touch on web leads and for sending lists and links.

- Inbound calls to the leasing line: **89% answered live, 8% voicemail, 3% missed**. Almost all are in
  business hours; the few after-hours and weekend calls mostly go to voicemail or are missed.
- **29% of answered calls are transferred** at least once (to the coordinator, or to the agent who
  covers that part of the city). Several summaries show a transfer ending at an unavailable extension.
- Texts come from one leasing line, mainly one coordinator, weekdays.

**First answer to a Zillow lead** (received to first contact, 79 contacted of 88):

| | Minutes | In hours |
|---|---|---|
| 25th percentile | 88 | 1.5 h |
| **Median** | **749** | **12.5 h** |
| 75th percentile | 2,077 | 35 h |
| 90th percentile | 2,735 | 46 h |

- 16 were answered within the hour, 10 in 1–4 hours, 27 in 4–24 hours, 26 after more than a day, and 9
  have no answer yet.
- **Two thirds of Zillow leads arrive outside office hours** (43% weekday evenings and nights, 24%
  weekends). Nothing answers them until the next business morning, and weekend leads wait until Monday
  (24–48 hours is common).
- Leads that came in through a phone call are answered on that call (median 0 minutes). Leads created
  from a calendar showing have no meaningful first-answer time.

**The first reply is nearly always the same template.** 66 of 79 contacted Zillow leads first got one
standard message (56 by email, 10 by text): thanks for your inquiry, we are happy to help with
availability and pricing, **how many bedrooms are you looking for?** It does not mention the listing
they asked about, its price, or whether it is available, and it offers no showing time.

- Of the 56 who got it by email, 21 (38%) wrote back and 4 (7%) reached a booked showing or further.
- Of the 10 who got it by text, 5 wrote back and 2 progressed. Too few to call, but texts seem to draw
  more replies.

**Follow-up habits.** The team sends 3 messages on average to a Zillow lead (5 when the first was a
text). Common second touches: the availability list for the bedrooms named, a "are you still looking?"
check after a few days, and a call. Follow-up is manual; there is no set cadence, and 11 lost leads are
marked "no answer after several tries".

## 4. Tone and wording

- **Greeting:** "Hello {first name}," or "Good morning / Good afternoon," and often no name at all.
  The staff member introduces themselves on calls and cold texts ("this is {agent} from Nova
  Management").
- **Length:** texts are short (median 52 characters for outbound); emails are template-length (about a
  paragraph plus signature). Replies inside a thread are often one line.
- **Formality:** friendly and plain, sometimes very casual ("Loved", emoji, "ya"), with frequent typos and
  missing punctuation. The canned templates are more formal than everything else.
- **Sign-off:** "Kind regards" or "Best regards" on templates; usually none on texts.
- **Signature shape:** photo, name, title (leasing coordinator / leasing agent), company name, office
  street address, main number with extension, leasing email, website. On texts the signature is
  sometimes pasted as a block on its own, including the word "photo" from the image placeholder.
- **Spanish:** about 5% of inbound texts and several email threads are in Spanish; staff answer in
  Spanish when written to in Spanish, informally, and once mailed a Spanish paper application. A
  denial was sent in Spanish to a Spanish-speaking applicant.
- **Availability lists** are pasted with Markdown marks (`**`, `#`, `-`), which show as raw symbols in a
  text message. Lists mix internal unit codes ("44-B5"), "Price not listed" entries, building nicknames,
  misspellings and units that are not actually ready.

Typical phrasings (invented paraphrases):

- "Hi Jordan, here's our list of one-bedrooms. Let me know if you'd like to schedule a tour."
- "I have you booked for Thursday at 2:30 PM. Please meet {agent} at the building's front door."
- "Good morning, just confirming your showing today at 11 AM."
- "We'll need your two most recent pay stubs if you're paid every two weeks, or four if weekly."
- "Your application was approved. When would you like to come in to sign and pick up keys?"

## 5. When the unit asked about is gone

The team rarely says "no" and stops. In order of how often it happens:

1. **Same building, another unit** ("that one was taken, but there's another studio on the same floor").
2. **Same bedroom count elsewhere in the same city**, usually as the full availability list for that size.
3. **A different size** (a studio instead of a 1-bedroom, or a 1-bedroom when a 2-bedroom isn't
   affordable on their income).
4. **Another part of the portfolio**, by transferring to the agent who covers it.
5. **A waitlist**, mainly for 3- and 4-bedroom voucher holders.

What goes wrong: a prospect booked a showing for a unit that had already taken a deposit; one asked
about a town Nova has no units in and was told plainly; another was told a special had ended after
seeing it advertised. The portal's website and Zillow prices were sometimes out of date, which callers
noticed.

## 6. Showings and applications

**Showings.**

- **The office proposes the time after asking when the prospect is free**; usually it offers "today or
  tomorrow" or one or two specific slots, not a list.
- Stated hours: **Monday to Friday, 9:30 AM to 4:30 PM, no showings 12:30 to 1:30 PM** (lunch). Booked
  showings ran 8:30 AM to 4:30 PM; **none on weekends**. 41% are before noon.
- **Lead time is short:** median 1 day ahead; 24% are same-day and 31% next-day.
- An agent meets the prospect at the building. There is no self-showing. Several prospects view two or
  three units in one trip.
- Confirmations: a text when booked ("I have you booked for ... please meet {agent} at ..."), and the
  agent texts or calls **10–20 minutes before** to confirm. The day-before reminder is not consistent.
- Failures that cost leads: agent not there or at another address, two similar street numbers mixed up,
  the unit not cleaned or a stove missing, a prospect arriving and nobody answering the phone.

**Applications.**

- **Online only** through the screening company's link (Weimark), sent by text or email. Paper
  applications are no longer accepted (one Spanish paper form was mailed as an exception).
- **Fee: $50 per adult**, paid online. Co-signers apply and pay separately.
- Documents: photo ID, Social Security number, pay stubs (**2 if paid every two weeks, 4 if weekly**),
  an offer letter for a new job, the voucher or program packet, an SSI award letter.
- Review is by a manager after credit and background come back; prospects are told "end of day" or
  "tomorrow", but several waited a week or more without news.
- Approval is given by call or text; then the lease is emailed for e-signature; **deposit and first
  month by money order** before keys (card payments only after move-in). Half the deposit within five
  days and the rest by the 1st was allowed at least once.

## 7. Requirements as stated, and how consistently

| Rule | What was said | Consistency |
|---|---|---|
| **Income** | "2.5 times the rent, after taxes (net), combined household income" in the standard screening questions and most calls | **Inconsistent.** An older template (2024) says 3x household income; one call in Nov 2026 described "two times the rent" for a 2-bedroom; prospects dispute whether gross or net is used |
| **Employment** | At least 90 days at the current job | Only in the screening questions |
| **Evictions** | "No evictions" / "no recent evictions" / "have you ever had an eviction filed?" | Wording varies; no time limit is stated |
| **Criminal record** | Screening question: "Have you ever been convicted of a felony?"; 2024 template: "no criminal background"; calls: "no felonies" | Asked before the showing, of everyone. See section 9 |
| **Credit** | "No strict credit score requirement"; 2024 template: deposit "determined by credit score" | Unclear which applies today |
| **Deposit** | Usually one month's rent; quoted on approval with pro-rated first month | Fairly consistent |
| **Co-signer** | Accepted when income falls short; any co-signer (not only homeowners); about one year, then reviewed | Consistent in 2026 calls |
| **Vouchers / programs** | "We accept Section 8 and housing vouchers"; program pays deposit in some cases; W-9 and landlord forms sent to case workers | Consistent "yes", but no statement of which buildings pass inspection |
| **Pets** | "$50 a month pet fee" (one call); "there is a fee for dogs" (a text) | Thin and vague; no statement of which buildings allow pets or breed or size limits |
| **Parking** | First spot free with proof of registration and insurance (one call); some buildings have assigned spots, some none | Building-specific, not written down |
| **Heat and hot water** | Owner decision (Feb 2025): included in every building except one, which is electric. Tenant pays electric and, in some buildings, cooking gas | **Inconsistent in practice:** late-2026 replies still describe a group of 1-bedrooms as "cold flat" |
| **Renters insurance** | Required; $20 a month added to rent | Mentioned rarely |
| **$99 first month** | Feb 2025: all properties, move-in by a date; spring 2026: email template; autumn 2026: marked on specific units; Dec 2026: new for one street group with its own Zillow listing | Starts and stops by message; not in the portal (`leasing_offers` empty) |

## 8. What works and what doesn't

What the data supports:

- **Getting a showing on the calendar is the turning point.** Of the 119 people who came in through a
  booked showing, **61 (51%) reached an application or further** (33 applied, 3 approved, 25 moved in)
  and 29 (24%) were lost.
- **A generic first reply loses most web leads.** 62% of Zillow leads who got the "how many bedrooms?"
  template never wrote back, even though Zillow had already told us the listing (and so the size) they
  wanted. Only 8 of 88 Zillow leads have reached a booked showing so far.
- **Speed alone shows no clear effect yet** in this small, young set (2 of 16 answered within the hour
  progressed, 3 of 26 answered after a day). The bigger problem is that the first reply asks a question
  instead of answering one.
- **Phone callers convert because the agent does three things on one call:** quotes a specific unit
  and price, checks the basics (income, evictions), and books a time.

Lost leads (31 with a reason):

| Reason | Count |
|---|---|
| Not interested any more | 12 |
| No answer after several tries | 11 |
| Not qualified: income or credit | 5 |
| Rented elsewhere | 2 |
| Incomplete application | 1 |

Patterns behind them: slow or missing news after applying (prospects say they have other offers
waiting), missed or muddled showings, prices or specials advertised that no longer apply, and long
lists that don't answer the one unit they asked about.

## 9. Fair Housing observations

Connecticut protects more classes than federal law, including **lawful source of income** (vouchers,
SSI, child support); federal guidance and state rules also constrain how criminal history may be used
in tenant screening. The owner or counsel should confirm the current rules; the points below are what
an auto-reply must not repeat.

Risky things seen in practice (described generally):

- **A blanket felony question before a showing**, and older wording of "no criminal background". HUD
  guidance treats blanket criminal-record bans as likely discriminatory; screening, if any, belongs in
  the application with an individual review, not in a pre-showing chat.
- **Commenting that a person on SSI alone would find it hard to qualify.** Stating the same income rule
  to everyone is fine; singling out a source of income is not.
- **Different income multiples to different people** (2x, 2.5x net, 3x). Inconsistent rules are
  themselves a fair-housing risk.
- **Describing areas** ("good areas", "safer") or steering by who the prospect is. A prospect asked
  "what are some good areas?"; the safe answer is facts (where units are, transit, distance), not
  judgment.
- **Remarks about family makeup or age** ("for you and your son"), and asking about disability status.
  Occupants may be asked as a count, the same way for everyone.
- Discussing a prospect's personal story or circumstances in writing beyond what the application needs.

Good practices seen:

- Accessibility needs answered factually (which units have an elevator or are on the first floor) and
  followed up by a person.
- Vouchers and programs accepted and said so plainly; case workers helped with paperwork.
- Answering in Spanish when written to in Spanish.
- Giving the reason for a denial (income) rather than silence.

## 10. Recommendations for the auto-reply

**Do:**

1. **Answer the question in the first message.** Name the listing they asked about, say whether it is
   available now (checked live), its rent, beds, and whether heat and hot water are included.
2. **Offer three real showing times** in the next two business days, inside showing hours (Mon–Fri,
   9:30 AM–4:30 PM, not 12:30–1:30 PM), from the agent who covers that building.
3. **Reply within a minute, at any hour.** Two thirds of web leads arrive after hours; a night or weekend
   lead should get facts and times right away, with the booking confirmed for a business day.
4. If the unit is gone, say so in one line and offer **up to three** close matches: same building
   first, then the same size nearby, then one size smaller. Never paste the whole list.
5. Use the facts on file for requirements and say them **the same way to everyone**: income multiple,
   fee, documents, deposit, voucher acceptance, pets, parking. If a fact is missing, say a teammate
   will confirm.
6. Reply on the channel the lead used (Zillow reply, text, email). Plain text for SMS (no Markdown),
   under 320 characters where possible.
7. Match the prospect's language (English or Spanish), with a reviewed Spanish template.
8. Confirm a booking with date, time, address and the agent's first name; remind the day before and
   about an hour before; give one way to move or cancel.
9. Use the Zillow form's data (move-in date, pets, occupants) instead of asking again.
10. Hand to a person: current tenants, accessibility or reasonable-accommodation requests, anything about
    criminal or eviction history, application status, money disputes, complaints, and anything unclear.
11. Follow up on a set cadence if there's no answer (for example next day, day 3, day 7), then close as
    "no answer after several tries".

**Don't:**

- Ask "how many bedrooms?" when the listing already tells us.
- Ask about felonies, evictions, disability, family makeup or source of income before a showing.
- Describe neighbourhoods as good, bad or safe, or suggest who a unit suits.
- Promise approval, a move-in date, or a special that isn't on the unit's offer record with an end date.
- Quote a price, heat inclusion or a special from memory or an old list.
- Send unit codes, "Price not listed", or units that are not ready.
- Sign as a real person unless that person is the assigned agent; use the office signature otherwise.

**Email reply (invented template):**

```
Subject: {listing_title}: available, and times to see it

Hi {first_name},

Thanks for asking about the {beds}-bedroom at {building_area}. It's available now for
{rent} a month{heat_line}.{offer_line}

Would one of these times work to see it?
  - {slot_1}
  - {slot_2}
  - {slot_3}
Just reply with the one you'd like, or tell us a better time (we show Monday to Friday,
9:30 AM to 4:30 PM).

To rent with us: household income of {income_rule}, a {fee} application fee per adult
(online), photo ID and recent pay stubs. We accept housing vouchers and programs.

{agent_first_name}
Leasing, Nova Management
{office_phone} | {leasing_email} | {website}
```

When the unit is gone, the second paragraph becomes: "That one has just been rented, but we have
{n} similar homes: {match_1}, {match_2}, {match_3}." and the times are for the first match.

**Text reply (invented template):**

```
Hi {first_name}, this is {agent_first_name} with Nova Management. The {beds}-bed
{building_area} is available, {rent}/mo{heat_short}. Can you see it {slot_1}, {slot_2}
or {slot_3}? Reply 1, 2 or 3, or tell me a better time.
```

Booking confirmation text: "You're booked for {day} at {time}. {agent_first_name} will meet you at
{address}. Reply C to change." Reminder: "Reminder: your showing is today at {time} at {address}.
{agent_first_name} will text when they arrive."

Spanish versions should be written once and reviewed by a fluent staff member, not translated on the
fly.

## 11. Two years of the leasing inbox (read Dec 11 2026)

The portal's own reading of the leasing inbox (Leasing setup › Learn from the inbox, `lib/leasing-research.ts`)
covered January 2025 to November 2026. December 2026 was left unread when the reading reached its $15 limit,
and the portal's own data covers that month (sections 1–10). Code counted every conversation. Claude read
those where someone outside wrote, with names, emails, phones and addresses taken out first, and kept only
categories. Everything below is a count. As the reading kept no wording, the examples in section 10 remain
invented.

**Volume.** 18,053 conversations in 23 months. In 7,318 of them someone outside wrote, and 2,785 of those were
people looking to rent (about 120 a month). The rest were tenants, vendors, agencies and internal mail. Of the
renters, 860 came through Zillow's emails, and 182 were a case worker or relative writing for someone.
Spanish: 55 (2%).

**Answers by email.** The team answered **32%** of renters in the inbox itself (894 of 2,785). Many others
were answered by phone or in Zillow, which the inbox doesn't show. In 2026 that rose to 45%, from 20% in 2025.
When an email reply came, the first one took a median of **100 minutes** (a quarter within 17 minutes, a
quarter after 21 hours, a tenth after 3 days). It took **45 minutes** when the renter wrote in office hours and
**16 hours** when they wrote out of hours, which was 38% of renters.

**What renters ask about** (share of the 2,785; one conversation can count several times):

| Topic | Share | Topic | Share |
|---|---|---|---|
| Availability | 56% | Price | 17% |
| A showing | 45% | Application status | 12% |
| How to apply | 22% | Location | 12% |
| Size / bedrooms | 19% | Lease length | 11% |
| Income | 19%* | Pets | 10% |
| Move-in date | 17% | Vouchers / programs | 5% |
| Credit | 14%* | The move-in special | 4% |

\* Zillow's inquiry form carries "Credit score" and "Yearly income" fields, which raise these two. Renters ask
about them less often than the table shows.

**How the team writes.** It is brief: 81% of renters' conversations were marked brief, and 44% of the team's
replies were marked templated. Replies greet by first name in 36% of cases, "Hi there" in 20%, and not at all
in 20%. **68% of replies have no sign-off or signature**; 10% carry a full signature and 9% the agent's name.

**When the unit asked about was gone** (129 conversations): a list of other units was sent 33% of the time,
**nothing else was offered 29% of the time**, the same building 16%, and the same city or another city 12%.
Asking what the renter needs came 7% of the time.

**Showings — this is what works.** Of renters the team answered, the share who went on to book or apply:

| How the reply handled the showing | Replies | Booked or applied |
|---|---|---|
| Booked a time in the conversation | 52 | **73%** |
| **Offered specific times** | 99 | **16%** |
| No showing mentioned | 611 | 6% |
| Asked the renter for their times | 61 | 5% |
| "Call to book" | 73 | 3% |

Offering times converts about three times better than asking for the renter's times, and five times better
than telling them to call. A templated reply did slightly worse than a written one: 10% against 12% booked or
applied, and twice as often followed by silence (5% against 2%).

**Speed.** Renters answered within an hour, within four hours, within a day or later booked or applied at much
the same rate (about 10%). Speed changes whether they go quiet: 9% under an hour, 3% after a day. Unanswered
renters almost never reached a showing by email (0.1%). The reply's content (specific times, a direct answer)
mattered more here than its speed, but **an answer of any kind is the difference between a lead and nothing**.

**Rules as written to renters.** Income was stated as "2.5 times the rent" (11 times, 7 of them on the net) and
never as 2 or 3 times in email. Vouchers: 10 replies said they were accepted, and 16 limited them (a unit or
building that can't take one, or an inspection). Background and eviction rules came up in 45 replies, often
with "you can still apply". The $50 application fee appears once in writing. Pets appear twice. Most rules
were said on the phone, not by email.

**What Claude flagged most often as not working** (from its one-line notes):
- Replying to a full question with only "how many bedrooms?" or "call us".
- Sending a long availability list without answering the questions asked: price, utilities, parking,
  move-in date.
- Saying the unit is gone without offering another.
- Applicants waiting days or weeks with no status update.
- Two replies quoting different rents or deposits.
- Renters writing in Spanish and getting an English one-liner.

**What worked:** a direct answer with prices, a gone unit paired with two nearby ones, specific showing times
around the renter's work hours, and one clear next step (an application link after the showing, or exact
money-order amounts and a time).

**What this changes in the auto-reply** (`AUTOREPLY_SYSTEM`):
- It already offers specific times, says when the unit is gone, offers up to three alternatives and adds a
  signature, which the numbers above support.
- It now also answers every question the renter asked, in order, before anything else, and never replies
  with a question alone.

## 12. Open questions for the owner

**Decided by the owner on Dec 10 2026:**
- No pets, with assistance animals welcome.
- Income, credit and vouchers are left to a person, and so is anyone who asks for a person.
- The $99 first month applies to one listing's property only, as recorded in the portal's offers.
- Showings follow each agent's hours in setup and the leasing calendar.
- A sent automatic reply counts as Contacted.

The questions below are kept as they were asked.

1. **Income rule:** is it 2.5x rent **net** for everyone, or 3x gross, or different by building or
   bedroom count? Combined household income always?
2. **Criminal and eviction screening:** what is the actual policy (look-back period, individual review),
   and should anything about it be said before an application at all?
3. **Application fee:** quote the $50 per adult up front in the first message, or only when asked?
4. **Vouchers:** accepted in every building and unit size? Any building that cannot pass a program
   inspection (for example while an elevator is down)?
5. **Pets:** which buildings allow them, what fee (monthly, one-time, per pet), and any limits?
6. **Heat and hot water:** is it now included everywhere except the one electric building, or are some
   buildings still "cold flat"? The unit facts should say per building.
7. **$99 special:** which units or buildings, for whom (new applicants only?), and end date. Will the
   office record it in the portal's offers so the reply can quote it?
8. **Credit:** is there a minimum score, and does the deposit vary with credit?
9. **Deposit terms:** always one month's rent? Can it be split, and can it be paid by card?
10. **Parking:** which buildings have spots, and is the first one free everywhere?
11. **Showing hours and weekends:** confirm Mon–Fri 9:30–4:30 with a lunch gap; any evening or weekend
    slots for people who work days (several asked for after 5 PM)?
12. **Who signs** the automatic reply: the covering agent by first name, or "the leasing office"?
13. **Spanish:** reply automatically in Spanish when the prospect writes in Spanish?
14. **Tenants on the leasing line:** should the auto-reply route them to maintenance or property
    management, and with what message?
15. **Lost leads:** how many follow-ups before a lead is closed as "no answer", and over how many days?

## 13. What the first reading left out, and the second (Dec 14 2026)

The owner's aim for the reading was wider than §11: "see how and what we answer and learn more about the properties and what is included." The first reading took every street address out before Claude read a conversation, so it could count how the team answers but could learn nothing about a building. The second reading:

- keeps the building's street in the team's and Zillow's words (never a unit number, never a renter's own street) and keeps the links the team sends (an application link), so it can learn what each building comes with;
- reads only conversations a renter wrote in and the team answered: what the team said is what is learned;
- keeps, for each, the facts the team stated about a building (heat, hot water, parking, laundry, appliances and the rest) and about renting with Nova (how to apply, the fee, the deposit, money to move in, documents, lease length, showings, office hours), never income, credit, vouchers, background checks or pets;
- puts them together, building by building and topic by topic, newest first, into one sentence each, saying when older emails said something else;
- shows them on Units › What renters are told, where a person confirms each, rewrites it or sets it aside. A reply says only what is confirmed.

What a draft got wrong on Dec 14 2026, and what changed:

| The draft said | Why | Now |
|---|---|---|
| It couldn't confirm whether the office's street address was available | Zillow's community listing (113 of the last 121 Zillow leads) lists several buildings under the office's address | A community listing is read as one: what is open in its sizes, one line per size first |
| "I don't have the application in front of me" | Nothing in the portal said how to apply | How to apply and the fee are facts a person confirms once; the draft gives them |
| Offered a one-bedroom when the renter had already said "the studio" | The draft read only their first message | Every draft reads the conversation so far and answers their latest message |
| Listed three identical one-bedrooms at one address | One line per unit | Alike units at a building are one line with a count |
| An email to someone who texted | Replies were email only | A reply goes the way they last reached us; a text goes through Telebroad |
