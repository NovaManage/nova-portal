/**
 * Leasing: drafting and sending the automatic reply to a new lead (owner, Dec 10 2026). Server only.
 *
 * The five-minute leasing sync (/api/cron/leasing-sync, CRON_SECRET) calls `draftAutoReplies` with the
 * service client; a person reaches `draftFor` and `sendDraft` only through lib/leasing-autoreply-actions.ts,
 * which checks Edit on Leads first. Every fact the reply states (the unit asked about, whether it is offered,
 * alternatives and their rents, showing times) is worked out in lib/leasing-autoreply-core.ts; Claude, through
 * `ask` (purpose `leasing_autoreply`, under the monthly cap, every call logged), writes only the words, and the
 * draft is checked against the facts before it can go. Off until Leasing setup turns drafting on; drafts are
 * sent by themselves only when "Send without approval" is also on and the draft passed every check.
 *
 * Never sent twice: one row per lead (leasing_autoreplies.lead_id is unique), and a send first claims the row
 * (draft → sending, one update that only one sender can win). A send whose outcome is unknown stays
 * "sending" and is never retried by the sync.
 */
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { nodeOf, withParts } from '@/lib/property-foundation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ask, aiSettings, AiUnavailable } from '@/lib/ai';
import { loadLeasingSettings, type LeasingSettings } from '@/lib/leasing-data';
import { googleConfigured } from '@/lib/google-workspace';
import { busyTimes, calendarConfigured } from '@/lib/leasing-calendar';
import { LEASING_LOGO_CID, sendFromInbox } from '@/lib/leasing-mail-send';
import { checkEmail, checkText } from '@/lib/leasing-mail';
import { sendSms, TelebroadError } from '@/lib/telebroad';
import { noProrationTerms, offerFor, withCovers } from '@/lib/leasing-closing-core';
import { cleanHours, cleanEmail, nyDay } from '@/lib/leasing-contacts-core';
import { normPhone, stampFirstContact, type Stage } from '@/lib/leasing-core';
import {
  alternatives, askedHowMany, budgetInWords, contactAsk, contactAskDue, isZillowRelay, zillowRelay, otherStreetInWords, placeInWords, townInWords, askedPlace, askedStatus, autoReplyDue, bedroomsAsked, checkDraft, conversationOf, emailHtml, factAmounts, forAPerson, knownFacts, lastInbound,
  listingAddress, listingRange, pickSlots, replyChannel, signatureText, signed, slotWords, textSignOff, unitFact,
  type Channel, type KnowledgeRow, type Place, type ReplyFacts, type Said, type Signer, type Unit,
} from '@/lib/leasing-autoreply-core';
import { fmtMoney } from '@/components/ui/format';

/** At most this many leads are drafted in one sync run: the rest wait five minutes. */
const PER_RUN = 8;

/* ------------------------------------------------------------------ the voice */

/**
 * How Nova answers renters, from reading the team's own emails, texts and calls (docs/leasing-autoreply-research.md).
 * Kept here, not in setup: changing it changes every reply, so it goes through a pull request and its tests.
 */
export const AUTOREPLY_SYSTEM = `You write a reply from Nova Realty Management's leasing team to someone looking to rent an apartment. CHANNEL says whether it is an email or a text message. A person on the team may read it before it is sent, or it may be sent as you write it.

Write the way the team writes: warm, short and direct, like a helpful leasing agent, not a brochure. Plain sentences, no marketing words, no emojis, at most one exclamation mark. Greet them by first name when it is given ("Hi Jordan,"), else "Hi there,". Use American English. If they write in Spanish, reply in Spanish.

CONVERSATION is what was said so far, oldest first. When it has messages from us already, this is the next message in it: answer their latest message, use what they told us since (a size, a date, a building), don't thank them again for reaching out and don't repeat what we already said. When it is their first message, thank them for reaching out in a few words.

Your aim is to help them rent with us, even when we don't have exactly what they asked for (owner, Dec 16 2026). Never end on a no. When what they asked about isn't available, or we have nothing on the street (facts.asked.street_not_ours), in the size, or at the price they want (an alternative marked over_their_budget), say so plainly in a few words and go straight to the closest we have from the alternatives: nearby first, then the same town, then the nearest towns, and say how it is close to what they want. Then ask one or two short questions to match them better, only about what the facts don't already tell us: how many bedrooms (facts.asked.bedrooms), the most they want to pay (facts.asked.budget), when they want to move in, and the towns or areas that work for them. Sound glad to help, never pushy.

Say only what the FACTS say. Never invent a unit, a price, a fee, a date, a time, an amenity, a rule, a link or a requirement. Write each amount exactly as given (for example $1,250). If something they asked is not in the facts, say the agent will follow up on it, and set needs_person to true with what it is in "why". Never write that you don't have something "in front of you" and never ask them which property they mean when the facts already list what is available: two years of the team's mail show those replies go nowhere.

What to cover, in this order, as short paragraphs:
1. Their questions: answer every question they asked, in order, from the facts. KNOWN lists what the team confirmed about every building and about the buildings in the facts (heat, parking, laundry, how to apply, the application fee...): use it. Asked how to apply, give the steps or link in KNOWN; if KNOWN has none, say the agent will send the application.
2. What they asked about: if facts.asked.listing.community is true, the listing covers several buildings: say what is available now in the sizes they want (or the listing's sizes) from the alternatives; never call the listing's address a unit. Else, if facts.asked.status says the unit is available (or from a date), say so with its rent. If it is "not available", say so plainly and without any reason (never mention another applicant or a tenant). If "unknown" and alternatives are given, lead with the alternatives instead.
3. Alternatives: a short list, one line each: bedrooms and bathrooms, the street and city, the rent and when it is available. Never say how many units of a kind there are ("2 available", "several", "a few left") unless a unit's facts give count, which they do only when the renter asked how many: then say it. Add heat included or the parking from the unit's facts when given. A first-month offer goes on its unit's line ("first month $99"). A unit marked over_their_budget is said to be a little above what they mentioned. Say "nearby" only for units marked nearby or same building; name the other city for units in another city.
4. A showing: if facts.booked_showings lists one, it stands: say it is booked for that time and don't offer others unless they asked to change it. Else, if facts.showing_times has times, offer them and ask which works, or another time that suits them; if none, ask what days and times suit them. Never say a showing is confirmed, booked, scheduled or set unless booked_showings lists it: when they choose a time, thank them and say the agent will confirm it shortly.
5. A move-in special: if a unit in the reply has move_in_special, tell them about it once, in its own words and with its conditions (for a text, in one short line), as a reason to come see it soon.
6. For an email, one line inviting them to reply or call with any questions.

A TEXT is at most 600 characters: no subject, the greeting, two to four short lines, the showing times on one line, no list of more than three units, no closing line. Never write a signature, a sign-off or the agent's name: the portal adds it.

Fair Housing: never mention or suggest anything about race, colour, religion, national origin, sex, sexual orientation, gender identity, marital status, familial status (children, families, pregnancy), age, disability, or source of income. Never say who a home is "perfect for". Never describe a neighbourhood's people, safety, crime or schools.

Left to a person (owner, Dec 10 2026): income, credit, co-signers, vouchers, Section 8 and any housing program, and background or eviction checks. Never state a rule about any of them and never accept or refuse anything about them: say the agent will go over it with them personally, and set needs_person to true. If they ask to speak with a person, or to be called, say an agent will call or write to them shortly, and set needs_person to true.

Pets (owner, Dec 10 2026): no pets are allowed. If pets come up, say so kindly, and in the same sentence that assistance animals (service and support animals) are not pets and are welcome.

Subject (email only): "Re: " followed by what they asked about (the listing or "your apartment inquiry"), under 80 characters. For a text, the subject is empty.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['subject', 'body', 'needs_person', 'why'],
  properties: {
    subject: { type: 'string', description: 'The email subject; empty for a text.' },
    body: { type: 'string', description: 'The email or text, with no signature or sign-off.' },
    needs_person: { type: 'boolean', description: 'True when they asked something the facts do not answer, or the lead is not someone looking to rent.' },
    why: { type: 'string', description: 'When needs_person: what the person must answer or check, in one sentence. Else empty.' },
  },
};

/* ------------------------------------------------------------------ the facts */

type LeadForReply = { id: string; name: string | null; email: string | null; phone: string | null; source: string; stage: Stage; message: string | null;
  about: Record<string, string> | null; property_id: string | null; agent_id: string | null; received_at: string; first_contact_at: string | null; listing_name: string | null };
export type FullFacts = ReplyFacts & { renter: { first_name: string | null; message: string; source: string }; conversation: Said[] };

/** A date as a renter reads it: "December 28". */
const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

/** Parking as a renter may be told it, from the unit's own facts on Units. */
const parkingWords = (f: any) => (f?.parking_included === true ? `parking included${f.parking_type ? ` (${f.parking_type})` : ''}` : f?.parking_type ? String(f.parking_type) : null);

/** Everything the reply may state, worked out from the portal's data, and the conversation so far. */
export async function factsFor(db: SupabaseClient, lead: LeadForReply, settings: LeasingSettings, now: Date):
  Promise<{ facts: FullFacts; agent: { id: string | null; name: string | null }; lastIn: Said['how'] | null }> {
  const today = nyDay(now.toISOString());
  const [{ data: unitRows }, { data: placeRows }, { data: offers }, foundation, { data: events }, known] = await Promise.all([
    db.from('leasing_units').select('id, name, property_id, place_id, kind, bedrooms, bathrooms, den, rent_cents, status, move_out_date, heat_included, facts:leasing_unit_facts(offer, parking_included, parking_type)').is('gone_at', null),
    db.from('leasing_places').select('id, street, city, state, zip, lat, lng, neighbourhood'),
    db.from('leasing_offers').select('property_id, unit_id, kind, first_month_cents, move_in_from, starts_on, ends_on').gte('ends_on', today),
    loadPropertyFoundation(db),
    db.from('leasing_events').select('at, kind, body, detail, email').eq('lead_id', lead.id).in('kind', ['zillow', 'zillow_reply', 'email', 'text', 'call'])
      .order('at', { ascending: false }).limit(40),
    db.from('leasing_knowledge').select('place_id, topic, answer, status').eq('status', 'confirmed'),
  ]);
  const covered = withCovers((offers ?? []) as any[], foundation);
  // A hidden property's parts are hidden too: a unit sits in a part of the Rent Manager property (it
  // used to be only the exact property, so a unit in a part of one could be offered; Dec 15 2026).
  const hidden = withParts(foundation, settings.hidden_property_ids);
  const units: Unit[] = ((unitRows ?? []) as any[]).filter((u) => !hidden.has(u.property_id)).map((u) => {
    const f = Array.isArray(u.facts) ? u.facts[0] : u.facts;
    const o = offerFor(covered as any[], { id: u.id, property_id: u.property_id }, today) as any;
    const np = offerFor(covered as any[], { id: u.id, property_id: u.property_id }, today, 'no_proration') as any;
    return { id: u.id, name: u.name, property_id: u.property_id, place_id: u.place_id, kind: u.kind, bedrooms: u.bedrooms === null ? null : Number(u.bedrooms),
      bathrooms: u.bathrooms === null ? null : Number(u.bathrooms), den: u.den, rent_cents: u.rent_cents, status: u.status, move_out_date: u.move_out_date,
      offer: f?.offer === true, first_month_cents: o ? o.first_month_cents : null, heat_included: u.heat_included ?? null, parking: parkingWords(f),
      special: np ? noProrationTerms(np, longDay) : null };
  });
  const places: Place[] = ((placeRows ?? []) as any[]).map((p) => ({ ...p, lat: p.lat === null ? null : Number(p.lat), lng: p.lng === null ? null : Number(p.lng) }));
  const evs = ((events ?? []) as any[]);
  const conversation = conversationOf(evs, 10);
  const inquiry = evs.filter((e) => e.kind === 'zillow' || e.kind === 'email').sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  const firstText = String(inquiry?.email?.text ?? '');
  const range = listingRange(firstText);
  const addr = listingAddress(firstText) ?? listingAddress(lead.listing_name);
  // A community listing's address is the office's: it names no one building, so nothing is matched to it.
  // The size they want: Zillow's details, else their own words, latest first ("The studio apartment").
  const theirWords = [...conversation].reverse().filter((c) => c.who === 'them').map((c) => c.words).join('\n');
  let asked = range?.community ? { place: null, unit: null, property_id: lead.property_id } : askedPlace(addr, places, units, lead.property_id);
  // No listing named a building: the street they wrote ("one bedrooms on Sumner Street").
  if (!range?.community && !asked.place && !asked.unit) {
    const named = placeInWords([theirWords, lead.message].filter(Boolean).join('\n'), places, units);
    if (named) asked = { place: named, unit: null, property_id: units.find((u) => u.place_id === named.id)?.property_id ?? asked.property_id };
  }
  const bedrooms = bedroomsAsked(lead.about, theirWords || lead.message);
  // What else they told us they want, to match them as closely as we can (owner, Dec 16 2026): the town, the most they
  // can pay, and a street of theirs that isn't ours (then the reply says so and offers what is closest).
  const allTheirs = [theirWords, lead.message].filter(Boolean).join('\n');
  const town = asked.place || asked.unit ? null : townInWords(allTheirs, places);
  const budget = budgetInWords(allTheirs);
  // Never the listing's own street: a listing of ours whose address wasn't matched is not "a street we don't have".
  const notOurs = asked.place || asked.unit || range?.community || addr ? null : otherStreetInWords(allTheirs, places);
  const placeOf = (u: Unit | null) => (u?.place_id ? places.find((p) => p.id === u.place_id) ?? null : null);
  const askedUnit = asked.unit ? unitFact(asked.unit, placeOf(asked.unit), today, 'asked') : null;
  const alts = alternatives({ asked: { ...asked, bedrooms, city: town, budget_cents: budget }, units, places, today, max: range?.community ? 5 : 3, range });

  // What the team confirmed: every building's, and the buildings this reply names.
  const named = new Set([askedUnit, ...alts].filter(Boolean).map((u) => units.find((x) => x.id === u!.id)?.place_id).filter(Boolean) as string[]);
  if (asked.place) named.add(asked.place.id);
  const knownNow = knownFacts(((known as any).data ?? []) as KnowledgeRow[], places.filter((p) => named.has(p.id)));

  // The agent: the lead's own, else the first active agent covering the property asked about.
  let agentId = lead.agent_id;
  const propertyId = asked.property_id ?? (alts[0] ? units.find((u) => u.id === alts[0].id)?.property_id ?? null : null);
  if (!agentId && propertyId) {
    // An agent covering the property, or a property it is part of (a unit sits in a part).
    const { data } = await db.from('leasing_agent_properties').select('agent_id, leasing_agents!inner(active, sort, removed_at)')
      .in('property_id', nodeOf(foundation, propertyId)?.path ?? [propertyId]);
    agentId = ((data ?? []) as any[]).filter((r) => r.leasing_agents?.active && !r.leasing_agents?.removed_at)
      .sort((a, b) => (a.leasing_agents.sort ?? 0) - (b.leasing_agents.sort ?? 0))[0]?.agent_id ?? null;
  }
  const { data: agent } = agentId ? await db.from('leasing_agents').select('id, name, hours, active').eq('id', agentId).maybeSingle() : { data: null };

  // Their free times this week: hours, less their booked showings and the leasing calendar's busy times.
  let slots: ReplyFacts['slots'] = [];
  if (agent?.active && agent.hours) {
    const to = new Date(+now + 8 * 86_400_000).toISOString();
    const { data: shows } = await db.from('leasing_showings').select('starts_at, ends_at').eq('agent_id', agent.id).eq('status', 'booked')
      .gte('ends_at', now.toISOString()).lte('starts_at', to);
    const busy = ((shows ?? []) as any[]).map((s) => ({ start: s.starts_at, end: s.ends_at }));
    const cal = settings.calendar ?? settings.mailbox;
    if (cal && calendarConfigured()) {
      try { busy.push(...await busyTimes(cal, now.toISOString(), to)); } catch { /* offered from hours and showings alone */ }
    }
    slots = pickSlots(cleanHours(agent.hours), busy, { now, minutes: settings.showing_minutes }).map((s) => ({ start: s.start, words: slotWords(s) }));
  }
  // Their own booked showings from now on: only these may be called booked or confirmed (Dec 16 2026: a draft told a
  // renter who picked a time that the showing was confirmed, with nothing booked and no agent expecting them).
  const { data: mine } = await db.from('leasing_showings').select('starts_at, ends_at').eq('lead_id', lead.id).eq('status', 'booked')
    .gte('ends_at', now.toISOString()).order('starts_at');
  const booked = ((mine ?? []) as any[]).map((b) => ({ start: b.starts_at, words: slotWords({ start: b.starts_at, end: b.ends_at }) }));
  const message = cleanEmail(lead.message || firstText, 3000);
  const listing = range ? { ...range, name: lead.listing_name } : null;
  return {
    facts: {
      renter: { first_name: String(lead.name ?? '').trim().split(/\s+/)[0] || null, message, source: lead.source },
      conversation,
      asked: { unit: askedUnit, status: range?.community ? 'several buildings' : askedStatus(asked.unit, today),
        street: range?.community ? null : addr?.street ?? asked.place?.street ?? placeOf(asked.unit)?.street ?? null,
        city: addr?.city ?? asked.place?.city ?? town ?? null, bedrooms, listing, budget_cents: budget, street_not_ours: notOurs },
      alternatives: alts,
      slots,
      booked,
      known: knownNow,
      amounts: factAmounts([askedUnit, ...alts], knownNow, range, budget),
    },
    agent: { id: agent?.id ?? null, name: agent?.name ?? null },
    lastIn: lastInbound(conversation),
  };
}

/** The facts as Claude reads them: rents in dollars, nothing it doesn't need (no ids, no coordinates). */
function factsForModel(f: FullFacts) {
  // How many alike units there are is said only when they asked (owner, Dec 15 2026): the team chooses what to push.
  const howMany = askedHowMany([f.renter.message, ...f.conversation.filter((c) => c.who === 'them').map((c) => c.words)]);
  const money = (c: number | null | undefined) => (c == null ? null : fmtMoney(c / 100, { whole: c % 100 === 0 }));
  const unit = (u: ReturnType<typeof unitFact> | null) => u && {
    bedrooms: u.bedrooms === 0 ? 'studio' : u.bedrooms, bathrooms: u.bathrooms, rent: money(u.rent_cents), first_month_offer: money(u.first_month_cents),
    street: u.street, city: u.city, neighbourhood: u.neighbourhood, available: u.available, where: u.where, miles_away: u.miles,
    count: howMany && u.count && u.count > 1 ? u.count : undefined, heat_included: u.heat_included === true ? true : undefined, parking: u.parking ?? undefined,
    move_in_special: u.special ?? undefined, over_their_budget: u.over_budget ? true : undefined,
  };
  const l = f.asked.listing;
  const size = (n: number | null) => (n === null ? null : n === 0 ? 'studio' : `${n} bedroom`);
  return {
    renter: { first_name: f.renter.first_name, source: f.renter.source },
    asked: { ...f.asked, unit: unit(f.asked.unit), budget_cents: undefined, budget: money(f.asked.budget_cents), street_not_ours: f.asked.street_not_ours ?? undefined,
      listing: l ? { name: l.name, community: l.community, rent_from: money(l.rent_from_cents), sizes: l.beds_min === null ? null : [size(l.beds_min), size(l.beds_max)].filter((x, i, a) => x && a.indexOf(x) === i).join(' to ') } : null },
    alternatives: f.alternatives.map(unit),
    showing_times: f.slots.map((s) => s.words),
    booked_showings: (f.booked ?? []).map((b) => b.words),
  };
}

/* ------------------------------------------------------------------ drafting */

const LEAD_COLS = 'id, name, email, phone, source, stage, message, about, property_id, agent_id, received_at, first_contact_at, lead_key, listing:leasing_listings(name)';
const leadShape = (r: any): LeadForReply => ({ ...r, listing_name: r.listing?.name ?? null });

/**
 * One lead's draft: the facts, Claude's words, the checks. Saved once per lead (a second draft of the same
 * lead replaces the first only while it is unsent). By email or by text: `channel`, else the way they last
 * reached us. `by` is the person who asked for it, null for the sync.
 */
export async function draftFor(db: SupabaseClient, leadId: string, o: { by?: string | null; now?: Date; settings?: LeasingSettings; aiDb?: any; channel?: Channel } = {}):
  Promise<{ ok: true; id: string; status: 'draft' | 'held'; flags: string[] } | { ok: false; error: string }> {
  const now = o.now ?? new Date();
  const settings = o.settings ?? await loadLeasingSettings(db);
  const { data: row } = await db.from('leasing_leads').select(LEAD_COLS).eq('id', leadId).maybeSingle();
  if (!row) return { ok: false, error: 'No such lead.' };
  const lead = leadShape(row);
  const { data: had } = await db.from('leasing_autoreplies').select('id, status').eq('lead_id', leadId).maybeSingle();
  if (had && !['draft', 'held', 'failed', 'discarded', 'sent'].includes(had.status)) return { ok: false, error: 'This lead’s reply is being sent.' };
  // The sync answers a lead once; a person may draft the next message in the conversation after that one went.
  if (had?.status === 'sent' && !o.by) return { ok: false, error: 'This lead’s automatic reply has already gone.' };

  const { facts, agent, lastIn } = await factsFor(db, lead, settings, now);
  // Never into a Zillow chat (owner, Dec 17 2026): a reply goes by email to their own address or by text. A lead with only
  // Zillow's relay address is asked for a phone or email instead (contactAsk), and has no reply drafted.
  const mailTo = lead.email;
  const channel = o.channel && (o.channel === 'email' ? mailTo : lead.phone) ? o.channel : replyChannel({ ...lead, email: mailTo }, lastIn);
  if (!channel) return { ok: false, error: 'The lead has no email address or phone number yet.' };
  const ai = await aiSettings(o.aiDb ?? db);
  let out: { subject: string; body: string; needs_person: boolean; why: string };
  let model: string;
  const said = facts.conversation.map((c) => `${c.who === 'us' ? 'US' : 'THEM'} (${c.how}, ${slotWords({ start: c.at, end: c.at })}): ${c.words}`).join('\n');
  try {
    const r = await ask<typeof out>({
      purpose: 'leasing_autoreply', system: AUTOREPLY_SYSTEM, schema: SCHEMA, model: ai.model_read, maxTokens: 1500, effort: 'low',
      content: [{ type: 'text', text: [
        `CHANNEL: ${channel === 'text' ? 'a text message' : 'an email'}`,
        `FACTS (the only things you may state):\n${JSON.stringify(factsForModel(facts), null, 2)}`,
        `KNOWN (confirmed by the team):\n${JSON.stringify(facts.known ?? {}, null, 2)}`,
        `CONVERSATION (oldest first):\n${said || '(none)'}`,
        `THEIR FIRST MESSAGE:\n${facts.renter.message || '(no message: they asked about the listing)'}`,
      ].join('\n\n') }],
      ref: { table: 'leasing_leads', id: leadId }, db: o.aiDb ?? db,
    });
    out = r.data; model = r.model;
  } catch (e: any) {
    return { ok: false, error: e instanceof AiUnavailable ? e.message : `The reply couldn’t be written: ${String(e?.message ?? e).slice(0, 200)}` };
  }
  const subject = channel === 'text' ? '' : String(out.subject ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  const body = String(out.body ?? '').trim().slice(0, 10_000);
  const flags = checkDraft({ subject, body }, facts, channel, askedHowMany([facts.renter.message, ...facts.conversation.filter((c) => c.who === 'them').map((c) => c.words)]));
  // What only a person answers (asking for a person, vouchers, income and credit, background checks), from their own
  // words only: Zillow's form fields ("Credit score", "Yearly income") are in every inquiry and say nothing about what they asked.
  const theirs = facts.conversation.filter((c) => c.who === 'them' && c.how !== 'zillow').map((c) => c.words).join('\n');
  flags.unshift(...forAPerson([lead.message, theirs].filter(Boolean).join('\n')));
  if (out.needs_person) flags.unshift(out.why?.trim() ? `For a person: ${out.why.trim()}` : 'Claude asked for a person to check it.');
  const status: 'draft' | 'held' = flags.length ? 'held' : 'draft';
  const iso = now.toISOString();
  const record = { lead_id: leadId, status, channel, to_email: channel === 'email' ? mailTo : null, to_phone: channel === 'text' ? lead.phone : null,
    subject, body, flags, model, drafted_at: iso, updated_at: iso, updated_by: o.by ?? null, error: null, sent_at: null, sent_by: null, sent_auto: false,
    gmail_id: null, message_id: null, sms_id: null, facts: { ...facts, agent_id: agent.id, agent_name: agent.name } };
  const saved = had
    ? await db.from('leasing_autoreplies').update(record).eq('id', had.id).in('status', ['draft', 'held', 'failed', 'discarded', ...(o.by ? ['sent'] : [])]).select('id')
    : await db.from('leasing_autoreplies').upsert(record, { onConflict: 'lead_id', ignoreDuplicates: true }).select('id');
  const id = saved.data?.[0]?.id;
  if (!id) return { ok: false, error: saved.error ? `The draft wasn’t saved: ${saved.error.message}` : 'This lead already has its automatic reply.' };
  const what = channel === 'text' ? 'Text reply drafted' : 'Reply drafted';
  await db.from('leasing_events').insert({ lead_id: leadId, at: iso, kind: 'autoreply', source: o.by ? 'person' : 'portal', by: o.by ?? null, body: null,
    detail: { title: status === 'held' ? `${what}, held for a person` : what, autoreply: id, flags, channel } });
  return { ok: true, id, status, flags };
}

/**
 * The sync's step: every lead due a reply gets a draft; with "Send without approval" on, a draft that passed
 * every check is sent at once. Stops at `until`.
 */
export async function draftAutoReplies(db: SupabaseClient, o: { until?: number; now?: Date } = {}) {
  const now = o.now ?? new Date();
  const settings = await loadLeasingSettings(db);
  // First, a new Zillow chat lead with no phone or email is asked for one (owner, Dec 17 2026), whatever the reply settings:
  // it is a fixed message, and without it the lead can't be reached any way we answer.
  const asked = await askNewZillowLeads(db, settings, now, o.until);
  if (!settings.autoreply_draft) return { ok: true, drafted: 0, sent: 0, held: 0, off: true, ...asked };
  const since = new Date(Math.max(+now - 24 * 3_600_000, settings.autoreply_since ? Date.parse(settings.autoreply_since) : 0)).toISOString();
  const { data: leads, error } = await db.from('leasing_leads').select('id, source, stage, email, phone, received_at, first_contact_at, replies:leasing_autoreplies(id)')
    .eq('stage', 'new').is('first_contact_at', null).in('source', settings.autoreply_sources)
    .gte('received_at', since).order('received_at').limit(50);
  if (error) return { ok: false, error: error.message };
  let drafted = 0, sent = 0, held = 0;
  const problems: string[] = [];
  for (const l of (leads ?? []) as any[]) {
    if (drafted >= PER_RUN || (o.until && Date.now() > o.until)) break;
    const has = Array.isArray(l.replies) ? l.replies.length > 0 : Boolean(l.replies);
    if (!autoReplyDue(l, settings, now, has).due) continue;
    const d = await draftFor(db, l.id, { now, settings });
    if (d.ok === false) { problems.push(d.error); if (/cap|switched off|API key/i.test(d.error)) break; continue; }
    drafted++;
    if (d.status === 'held') { held++; continue; }
    if (settings.autoreply_send) {
      const s = await sendDraft(db, d.id, { by: null, auto: true, settings });
      if (s.ok === false) problems.push(s.error); else sent++;
    }
  }
  return { ok: true, drafted, sent, held, ...asked, ...(problems.length ? { problems: problems.slice(0, 5) } : {}) };
}

/* ------------------------------------------------------------------ asking a Zillow chat lead for a phone or email */

/** The sync's step: each new Zillow chat lead with no phone or email gets `contactAsk`, once. */
async function askNewZillowLeads(db: SupabaseClient, settings: LeasingSettings, now: Date, until?: number): Promise<{ asked: number; askProblems?: string[] }> {
  if (!settings.mailbox || !googleConfigured()) return { asked: 0 };
  const since = new Date(+now - 24 * 3_600_000).toISOString();
  const { data } = await db.from('leasing_leads').select('id, lead_key, phone, email, stage, received_at')
    .like('lead_key', 'zrelay:%').is('phone', null).is('email', null).not('stage', 'in', '(lost,moved)').gte('received_at', since).limit(20);
  let asked = 0;
  const problems: string[] = [];
  for (const l of (data ?? []) as any[]) {
    if (until && Date.now() > until) break;
    const r = await sendContactAsk(db, l.id, { by: null, settings, now });
    if (r.ok === true) asked++; else if (!r.skipped) problems.push(r.error);
  }
  return { asked, ...(problems.length ? { askProblems: problems.slice(0, 3) } : {}) };
}

/**
 * Sends `contactAsk` to a lead's Zillow chat (their relay address), from the leasing inbox, signed like any email: by the
 * person who pressed it, else by the lead's agent. Once per lead: a lead asked already is skipped. On the timeline as
 * "Asked for a phone or email on Zillow", which counts as contacting them.
 */
export async function sendContactAsk(db: SupabaseClient, leadId: string, o: { by: string | null; settings?: LeasingSettings; now?: Date }):
  Promise<{ ok: true; message: string } | { ok: false; error: string; skipped?: boolean }> {
  const now = o.now ?? new Date();
  const settings = o.settings ?? await loadLeasingSettings(db);
  if (!settings.mailbox || !googleConfigured()) return { ok: false, error: 'The leasing inbox isn’t connected: set it in Leasing setup.' };
  const { data: lead } = await db.from('leasing_leads').select('id, name, lead_key, phone, email, stage, received_at, first_contact_at, agent_id, listing:leasing_listings(name)')
    .eq('id', leadId).maybeSingle();
  if (!lead) return { ok: false, error: 'No such lead.' };
  const to = zillowRelay(lead.lead_key);
  if (!to) return { ok: false, error: 'This lead didn’t write through a Zillow chat.', skipped: true };
  if (lead.phone || lead.email) return { ok: false, error: 'We have a phone or email for them: call, text or email them instead.', skipped: true };
  const { data: before } = await db.from('leasing_events').select('id').eq('lead_id', leadId).eq('detail->>ask', 'contact').limit(1);
  const due = contactAskDue(lead as any, Boolean(before?.length), now);
  // A person may ask a lead that came in before the window; never twice.
  if (due.due === false && (before?.length || !o.by)) return { ok: false, error: due.why, skipped: true };
  const listing = Array.isArray((lead as any).listing) ? (lead as any).listing[0]?.name : (lead as any).listing?.name;
  const m = contactAsk({ name: lead.name, listing_name: listing ?? null });
  const signer = await signerFor(db, { userId: o.by, agentId: lead.agent_id ?? null });
  const whole = signed(m.body, signatureText(settings, signer));
  let sent: { gmailId: string | null; messageId: string };
  try {
    sent = await sendFromInbox(settings.mailbox, { to, subject: m.subject, text: whole, html: emailHtml(m.body, settings, signer, `cid:${LEASING_LOGO_CID}`) });
  } catch (e: any) {
    return { ok: false, error: `It wasn’t sent: ${String(e?.message ?? e).slice(0, 300)}` };
  }
  const at = new Date().toISOString();
  await db.from('leasing_events').insert({ lead_id: leadId, at, kind: 'email', source: 'inbox', by: o.by, gmail_id: sent.gmailId, ext_id: `msg:${sent.messageId}`,
    body: whole, email: { from: settings.mailbox, to, subject: m.subject, text: whole },
    detail: { title: 'Asked for a phone or email on Zillow', direction: 'out', subject: m.subject, portal: true, via: 'zillow', ask: 'contact', auto: !o.by } });
  const patch: Record<string, unknown> = { last_activity_at: at, updated_at: at, waiting_since: null, ...(o.by ? { updated_by: o.by } : {}) };
  if (lead.stage === 'new') {
    patch.stage = 'contacted';
    patch.first_contact_at = stampFirstContact(lead as any, 'contacted', at);
    await db.from('leasing_events').insert({ lead_id: leadId, at, kind: 'stage', source: o.by ? 'person' : 'portal', by: o.by, detail: { from: 'new', to: 'contacted' } });
  }
  await db.from('leasing_leads').update(patch).eq('id', leadId);
  return { ok: true, message: 'Asked them on Zillow for a phone number or email.' };
}

/* ------------------------------------------------------------------ who signs */

/**
 * Who an email or text is signed by (owner, Dec 14 2026: "with the user's info"): the person sending, when they
 * are on the leasing team (their agent row, matched by their sign-in email: name, title, extension), else their
 * name in the portal; sent by the portal on its own, the lead's agent.
 */
export async function signerFor(db: SupabaseClient, o: { userId?: string | null; agentId?: string | null; agentName?: string | null }): Promise<Signer> {
  const cols = 'name, title, phone_ext';
  // Before the agents' title and extension columns, the name alone.
  const agentRow = async (col: 'email' | 'id', v: string): Promise<Signer | null> => {
    const q = (c: string) => { const b = db.from('leasing_agents').select(c).is('removed_at', null); return (col === 'email' ? b.ilike('email', v) : b.eq('id', v)).limit(1); };
    let { data, error } = await q(cols);
    if (error) ({ data, error } = await q('name'));
    return error ? null : ((data?.[0] as any) ?? null);
  };
  if (o.userId) {
    const { data: p } = await db.from('profiles').select('full_name, email').eq('id', o.userId).maybeSingle();
    const email = String(p?.email ?? '').toLowerCase();
    const a = email ? await agentRow('email', email) : null;
    if (a?.name) return a;
    if (p?.full_name) return { name: p.full_name };
  }
  if (o.agentId) {
    const a = await agentRow('id', o.agentId);
    if (a?.name) return a;
  }
  return { name: o.agentName ?? null };
}

/* ------------------------------------------------------------------ sending */

/**
 * Sends a draft, signed: an email from the leasing inbox, or a text through Telebroad from the line they last
 * texted on (else the leasing text line). A person may send it as edited (`subject`, `body`); the sync sends only
 * an unchanged, unheld draft. The row is claimed first (only one sender can), so it never goes twice.
 */
export async function sendDraft(db: SupabaseClient, id: string, o: { by: string | null; auto: boolean; subject?: string; body?: string; settings?: LeasingSettings; now?: Date }):
  Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const settings = o.settings ?? await loadLeasingSettings(db);
  const { data: peek } = await db.from('leasing_autoreplies').select('channel').eq('id', id).maybeSingle();
  const channel: Channel = peek?.channel === 'text' ? 'text' : 'email';
  if (channel === 'email' && (!settings.mailbox || !googleConfigured())) return { ok: false, error: 'The leasing inbox isn’t connected: set it in Leasing setup.' };
  const from = o.auto ? ['draft'] : ['draft', 'held', 'failed'];
  const iso = (o.now ?? new Date()).toISOString();
  const { data: claimed } = await db.from('leasing_autoreplies').update({ status: 'sending', updated_at: iso, updated_by: o.by, error: null })
    .eq('id', id).in('status', from).select('id, lead_id, to_email, to_phone, subject, body, facts').maybeSingle();
  if (!claimed) return { ok: false, error: 'This reply was already sent, or is being sent, or was discarded.' };
  const back = (status: 'draft' | 'held' | 'failed', error: string) =>
    db.from('leasing_autoreplies').update({ status, error: error.slice(0, 500), updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'sending');

  const { data: lead } = await db.from('leasing_leads').select('id, stage, first_contact_at, email, phone, agent_id').eq('id', claimed.lead_id).maybeSingle();
  if (!lead) { await back('held', 'The lead is gone.'); return { ok: false, error: 'The lead is gone.' }; }
  // The sync never answers a lead someone has answered since the draft was made.
  if (o.auto && (lead.stage !== 'new' || lead.first_contact_at)) {
    await back('held', 'Someone answered the lead before it was sent.');
    return { ok: false, error: 'Someone answered the lead first; the draft was kept for a person.' };
  }
  const signer = await signerFor(db, { userId: o.by, agentId: lead.agent_id ?? claimed.facts?.agent_id ?? null, agentName: claimed.facts?.agent_name ?? null });
  const sent = channel === 'text'
    ? await sendText(db, settings, { lead, body: o.body ?? claimed.body, signer, back, auto: o.auto })
    : await sendEmail(settings, { lead, to: claimed.to_email, subject: o.subject ?? claimed.subject, body: o.body ?? claimed.body, signer, back, auto: o.auto });
  if (sent.ok === false) return sent;
  const at = new Date().toISOString();
  await db.from('leasing_autoreplies').update({ status: 'sent', sent_at: at, sent_by: o.by, sent_auto: o.auto, subject: sent.subject, body: sent.body,
    gmail_id: sent.gmailId ?? null, message_id: sent.messageId ?? null, sms_id: sent.smsId ?? null, updated_at: at, updated_by: o.by }).eq('id', id);
  const title = o.auto ? 'Automatic reply sent' : 'Reply sent, approved by a person';
  await db.from('leasing_events').insert(channel === 'text'
    ? { lead_id: lead.id, at, kind: 'text', source: 'telebroad', by: o.by, body: sent.whole, ext_id: sent.smsId ? `tbsms:${sent.smsId}` : null,
      detail: { title: `${title} (text)`, direction: 'out', line: sent.line, portal: true, autoreply: id, auto: o.auto } }
    : { lead_id: lead.id, at, kind: 'email', source: 'inbox', by: o.by, gmail_id: sent.gmailId, ext_id: `msg:${sent.messageId}`, body: sent.whole,
      email: { from: settings.mailbox, to: sent.to, subject: sent.subject, text: sent.whole },
      detail: { title, direction: 'out', subject: sent.subject, portal: true, autoreply: id, auto: o.auto } });
  // An answer like any other: a new lead is Contacted, its first answer stamped, and "wrote again" cleared.
  const patch: Record<string, unknown> = { last_activity_at: at, updated_at: at, waiting_since: null, ...(o.by ? { updated_by: o.by } : {}) };
  if (lead.stage === 'new') {
    patch.stage = 'contacted';
    patch.first_contact_at = stampFirstContact(lead as any, 'contacted', at);
    await db.from('leasing_events').insert({ lead_id: lead.id, at, kind: 'stage', source: o.by ? 'person' : 'portal', by: o.by, detail: { from: 'new', to: 'contacted' } });
  }
  await db.from('leasing_leads').update(patch).eq('id', lead.id);
  return { ok: true, message: channel === 'text' ? 'Text sent.' : 'Reply sent.' };
}

type Back = (status: 'draft' | 'held' | 'failed', error: string) => PromiseLike<unknown>;
type Sent = { ok: true; subject: string; body: string; whole: string; to?: string; gmailId?: string | null; messageId?: string; smsId?: string | null; line?: string };

/** The email, signed with the team's signature as text and as HTML with the logo. */
async function sendEmail(settings: LeasingSettings, x: { lead: any; to: string | null; subject: string; body: string; signer: Signer; back: Back; auto: boolean }):
  Promise<Sent | { ok: false; error: string }> {
  const c = checkEmail({ subject: x.subject, text: x.body });
  if (c.ok === false) { await x.back(x.auto ? 'draft' : 'held', c.error); return { ok: false, error: c.error }; }
  // The address chosen when it was drafted, else their email now; never a Zillow chat (owner, Dec 17 2026), even on a
  // draft saved before replies stopped going there.
  const to = [x.to, x.lead.email].map((a) => String(a ?? '').trim()).find((a) => a && !isZillowRelay(a)) ?? '';
  if (!to) { await x.back('held', 'The lead has no email address.'); return { ok: false, error: 'The lead has no email address.' }; }
  const whole = signed(c.text, signatureText(settings, x.signer));
  try {
    const r = await sendFromInbox(settings.mailbox!, { to, subject: c.subject, text: whole, html: emailHtml(c.text, settings, x.signer, `cid:${LEASING_LOGO_CID}`) });
    return { ok: true, subject: c.subject, body: c.text, whole, to, gmailId: r.gmailId, messageId: r.messageId };
  } catch (e: any) {
    const why = `The email wasn’t sent: ${String(e?.message ?? e).slice(0, 300)}`;
    await x.back('failed', why);
    return { ok: false, error: why };
  }
}

/** The text, ending with the agent's first name and the company, from the line they last texted on. */
async function sendText(db: SupabaseClient, settings: LeasingSettings, x: { lead: any; body: string; signer: Signer; back: Back; auto: boolean }):
  Promise<Sent | { ok: false; error: string }> {
  const whole = `${String(x.body ?? '').trim()}\n${textSignOff(x.signer, settings.signature_company)}`;
  const c = checkText(whole);
  if (c.ok === false) { await x.back(x.auto ? 'draft' : 'held', c.error); return { ok: false, error: c.error }; }
  const phone = normPhone(x.lead.phone);
  if (!phone) { await x.back('held', 'The lead has no phone number.'); return { ok: false, error: 'The lead has no phone number.' }; }
  const { data: last } = await db.from('leasing_events').select('detail').eq('lead_id', x.lead.id).eq('kind', 'text').not('detail->>line', 'is', null)
    .order('at', { ascending: false }).limit(1);
  const line = normPhone(last?.[0]?.detail?.line) ?? settings.text_line;
  if (!line) { await x.back('held', 'No text line is set in Leasing setup.'); return { ok: false, error: 'No text line is set: choose the leasing text line in Leasing setup.' }; }
  try {
    const r = await sendSms(line, phone, c.text);
    return { ok: true, subject: '', body: String(x.body ?? '').trim(), whole: c.text, smsId: r.id, line };
  } catch (e: any) {
    const why = e instanceof TelebroadError ? e.message : `Telebroad didn’t send it: ${String(e?.message ?? e).slice(0, 300)}`;
    await x.back('failed', why);
    return { ok: false, error: why };
  }
}
