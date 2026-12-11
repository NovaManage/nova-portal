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
import type { SupabaseClient } from '@supabase/supabase-js';
import { ask, aiSettings, AiUnavailable } from '@/lib/ai';
import { loadLeasingSettings, type LeasingSettings } from '@/lib/leasing-data';
import { googleConfigured } from '@/lib/google-workspace';
import { busyTimes, calendarConfigured } from '@/lib/leasing-calendar';
import { sendFromInbox } from '@/lib/leasing-mail-send';
import { checkEmail } from '@/lib/leasing-mail';
import { offerFor, withCovers } from '@/lib/leasing-closing-core';
import { cleanHours, cleanEmail, nyDay } from '@/lib/leasing-contacts-core';
import { stampFirstContact, type Stage } from '@/lib/leasing-core';
import {
  alternatives, askedPlace, askedStatus, autoReplyDue, bedroomsAsked, checkDraft, factAmounts, forAPerson, listingAddress, phoneWords, pickSlots,
  signatureText, signed, slotWords, unitFact, type Place, type ReplyFacts, type Unit,
} from '@/lib/leasing-autoreply-core';

/** At most this many leads are drafted in one sync run: the rest wait five minutes. */
const PER_RUN = 8;

/* ------------------------------------------------------------------ the voice */

/**
 * How Nova answers renters, from reading the team's own emails, texts and calls (docs/leasing-autoreply-research.md).
 * Kept here, not in setup: changing it changes every reply, so it goes through a pull request and its tests.
 */
export const AUTOREPLY_SYSTEM = `You write the first email reply from Nova Realty Management's leasing team to someone who just asked about renting an apartment. A person on the team may read it before it is sent, or it may be sent as you write it.

Write the way the team writes: warm, short and direct, like a helpful leasing agent, not a brochure. Plain sentences, no marketing words, no emojis, no exclamation marks beyond one in the greeting at most. Greet them by first name when it is given ("Hi Jordan,"), else "Hi there,". Thank them for reaching out in a few words. Use American English. If their message is in Spanish, write the reply in Spanish.

Say only what the FACTS say. Never invent a unit, a price, a fee, a date, a time, an amenity, a rule or a requirement. Write each rent exactly as given in the facts (for example $1,250). If something they asked is not in the facts, say the agent will answer it, and set needs_person to true with what it is in "why".

What to cover, in this order, as short paragraphs:
1. Their questions: answer every question they asked, in the order they asked, when the facts answer it. Never reply with only a question (such as how many bedrooms) or only "call us": two years of the team's mail show those replies go nowhere.
2. The unit they asked about: if facts.asked.status says it is available (or available from a date), say so with its rent. If it is "not available", say so plainly and without any reason (never mention another applicant or a tenant). If it is "unknown", don't claim either way.
3. Alternatives: when facts.alternatives is not empty and the unit isn't available, or they asked generally, offer them as a short list, one line each: bedrooms and bathrooms, the street and city, the rent, and when it is available. If a first-month offer is given for a unit, mention it on that unit's line ("first month $99"). Say "nearby" only for units marked nearby or same building, and name the other city for units in another city.
4. A showing: if facts.slots has times, offer them as a short list and ask which works, or for another time that suits them. If there are none, ask what days and times suit them for a showing.
5. One line inviting them to reply to this email or call with any questions.

Never write a signature, a sign-off or the agent's name: the portal adds the signature.

Fair Housing: never mention or suggest anything about race, colour, religion, national origin, sex, sexual orientation, gender identity, marital status, familial status (children, families, pregnancy), age, disability, or source of income. Never say who a home is "perfect for". Never describe a neighbourhood's people, safety, crime or schools.

Left to a person (owner, Dec 10 2026): income, credit, co-signers, vouchers, Section 8 and any housing program, and background or eviction checks. Never state a rule about any of them and never accept or refuse anything about them: say the agent will go over it with them personally, and set needs_person to true. If they ask to speak with a person, or to be called, say an agent will call or write to them shortly, and set needs_person to true.

Pets (owner, Dec 10 2026): no pets are allowed. If pets come up, say so kindly, and in the same sentence that assistance animals (service and support animals) are not pets and are welcome.

Subject: "Re: " followed by what they asked about (the listing or "your apartment inquiry"), under 80 characters.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['subject', 'body', 'needs_person', 'why'],
  properties: {
    subject: { type: 'string', description: 'The email subject.' },
    body: { type: 'string', description: 'The email body, with no signature or sign-off.' },
    needs_person: { type: 'boolean', description: 'True when they asked something the facts do not answer, or the lead is not someone looking to rent.' },
    why: { type: 'string', description: 'When needs_person: what the person must answer or check, in one sentence. Else empty.' },
  },
};

/* ------------------------------------------------------------------ the facts */

type LeadForReply = { id: string; name: string | null; email: string | null; source: string; stage: Stage; message: string | null; about: Record<string, string> | null;
  property_id: string | null; agent_id: string | null; received_at: string; first_contact_at: string | null; listing_name: string | null };

/** Everything the reply may state, worked out from the portal's data. */
export async function factsFor(db: SupabaseClient, lead: LeadForReply, settings: LeasingSettings, now: Date):
  Promise<{ facts: ReplyFacts & { renter: { first_name: string | null; message: string; source: string } }; agent: { id: string | null; name: string | null } }> {
  const today = nyDay(now.toISOString());
  const [{ data: unitRows }, { data: placeRows }, { data: offers }, { data: props }, { data: first }] = await Promise.all([
    db.from('leasing_units').select('id, name, property_id, place_id, kind, bedrooms, bathrooms, den, rent_cents, status, move_out_date, facts:leasing_unit_facts(offer)').is('gone_at', null),
    db.from('leasing_places').select('id, street, city, state, zip, lat, lng, neighbourhood'),
    db.from('leasing_offers').select('property_id, unit_id, first_month_cents, starts_on, ends_on').gte('ends_on', today),
    db.from('properties').select('id, parent_property_id'),
    db.from('leasing_events').select('email, body').eq('lead_id', lead.id).in('kind', ['zillow', 'email']).order('at').limit(1),
  ]);
  const covered = withCovers((offers ?? []) as any[], (props ?? []) as any[]);
  const hidden = new Set(settings.hidden_property_ids);
  const units: Unit[] = ((unitRows ?? []) as any[]).filter((u) => !hidden.has(u.property_id)).map((u) => {
    const f = Array.isArray(u.facts) ? u.facts[0] : u.facts;
    const o = offerFor(covered as any[], { id: u.id, property_id: u.property_id }, today) as any;
    return { id: u.id, name: u.name, property_id: u.property_id, place_id: u.place_id, kind: u.kind, bedrooms: u.bedrooms === null ? null : Number(u.bedrooms),
      bathrooms: u.bathrooms === null ? null : Number(u.bathrooms), den: u.den, rent_cents: u.rent_cents, status: u.status, move_out_date: u.move_out_date,
      offer: f?.offer === true, first_month_cents: o ? o.first_month_cents : null };
  });
  const places: Place[] = ((placeRows ?? []) as any[]).map((p) => ({ ...p, lat: p.lat === null ? null : Number(p.lat), lng: p.lng === null ? null : Number(p.lng) }));
  const firstText = String(first?.[0]?.email?.text ?? '');
  const addr = listingAddress(firstText) ?? listingAddress(lead.listing_name);
  const asked = askedPlace(addr, places, units, lead.property_id);
  const bedrooms = bedroomsAsked(lead.about, lead.message);
  const placeOf = (u: Unit | null) => (u?.place_id ? places.find((p) => p.id === u.place_id) ?? null : null);
  const askedUnit = asked.unit ? unitFact(asked.unit, placeOf(asked.unit), today, 'asked') : null;
  const alts = alternatives({ asked: { ...asked, bedrooms }, units, places, today, max: 3 });

  // The agent: the lead's own, else the first active agent covering the property asked about.
  let agentId = lead.agent_id;
  if (!agentId && asked.property_id) {
    const { data } = await db.from('leasing_agent_properties').select('agent_id, leasing_agents!inner(active, sort, removed_at)').eq('property_id', asked.property_id);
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
  const message = cleanEmail(lead.message || firstText, 3000);
  return {
    facts: {
      renter: { first_name: String(lead.name ?? '').trim().split(/\s+/)[0] || null, message, source: lead.source },
      asked: { unit: askedUnit, status: askedStatus(asked.unit, today), street: addr?.street ?? placeOf(asked.unit)?.street ?? null, city: addr?.city ?? null, bedrooms },
      alternatives: alts,
      slots,
      amounts: factAmounts([askedUnit, ...alts]),
    },
    agent: { id: agent?.id ?? null, name: agent?.name ?? null },
  };
}

/** The facts as Claude reads them: rents in dollars, nothing it doesn't need (no ids, no coordinates). */
function factsForModel(f: Awaited<ReturnType<typeof factsFor>>['facts']) {
  const money = (c: number | null) => (c === null ? null : `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0 })}`);
  const unit = (u: ReturnType<typeof unitFact> | null) => u && {
    bedrooms: u.bedrooms === 0 ? 'studio' : u.bedrooms, bathrooms: u.bathrooms, rent: money(u.rent_cents), first_month_offer: money(u.first_month_cents),
    street: u.street, city: u.city, neighbourhood: u.neighbourhood, available: u.available, where: u.where, miles_away: u.miles,
  };
  return {
    renter: f.renter,
    asked: { ...f.asked, unit: unit(f.asked.unit) },
    alternatives: f.alternatives.map(unit),
    showing_times: f.slots.map((s) => s.words),
  };
}

/* ------------------------------------------------------------------ drafting */

const LEAD_COLS = 'id, name, email, source, stage, message, about, property_id, agent_id, received_at, first_contact_at, listing:leasing_listings(name)';
const leadShape = (r: any): LeadForReply => ({ ...r, listing_name: r.listing?.name ?? null });

/**
 * One lead's draft: the facts, Claude's words, the checks. Saved once per lead (a second draft of the same
 * lead replaces the first only while it is unsent). `by` is the person who asked for it, null for the sync.
 */
export async function draftFor(db: SupabaseClient, leadId: string, o: { by?: string | null; now?: Date; settings?: LeasingSettings; aiDb?: any } = {}):
  Promise<{ ok: true; id: string; status: 'draft' | 'held'; flags: string[] } | { ok: false; error: string }> {
  const now = o.now ?? new Date();
  const settings = o.settings ?? await loadLeasingSettings(db);
  const { data: row } = await db.from('leasing_leads').select(LEAD_COLS).eq('id', leadId).maybeSingle();
  if (!row) return { ok: false, error: 'No such lead.' };
  const lead = leadShape(row);
  if (!lead.email) return { ok: false, error: 'The lead has no email address.' };
  const { data: had } = await db.from('leasing_autoreplies').select('id, status').eq('lead_id', leadId).maybeSingle();
  if (had && !['draft', 'held', 'failed', 'discarded'].includes(had.status)) return { ok: false, error: 'This lead’s automatic reply has already gone.' };

  const { facts, agent } = await factsFor(db, lead, settings, now);
  const ai = await aiSettings(o.aiDb ?? db);
  let out: { subject: string; body: string; needs_person: boolean; why: string };
  let model: string;
  try {
    const r = await ask<typeof out>({
      purpose: 'leasing_autoreply', system: AUTOREPLY_SYSTEM, schema: SCHEMA, model: ai.model_read, maxTokens: 1500, effort: 'low',
      content: [{ type: 'text', text: `FACTS (the only things you may state):\n${JSON.stringify(factsForModel(facts), null, 2)}\n\nTHEIR MESSAGE:\n${facts.renter.message || '(no message: they asked about the listing)'}` }],
      ref: { table: 'leasing_leads', id: leadId }, db: o.aiDb ?? db,
    });
    out = r.data; model = r.model;
  } catch (e: any) {
    return { ok: false, error: e instanceof AiUnavailable ? e.message : `The reply couldn’t be written: ${String(e?.message ?? e).slice(0, 200)}` };
  }
  const subject = String(out.subject ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  const body = String(out.body ?? '').trim().slice(0, 10_000);
  const flags = checkDraft({ subject, body }, facts);
  // What only a person answers (asking for a person, vouchers, income and credit, background checks), from their own
  // words only: Zillow's form fields ("Credit score", "Yearly income") are in every inquiry and say nothing about what they asked.
  flags.unshift(...forAPerson(lead.message));
  if (out.needs_person) flags.unshift(out.why?.trim() ? `For a person: ${out.why.trim()}` : 'Claude asked for a person to check it.');
  const status: 'draft' | 'held' = flags.length ? 'held' : 'draft';
  const iso = now.toISOString();
  const record = { lead_id: leadId, status, to_email: lead.email, subject, body, flags, model, drafted_at: iso, updated_at: iso, updated_by: o.by ?? null, error: null,
    facts: { ...facts, agent_id: agent.id, agent_name: agent.name } };
  const saved = had
    ? await db.from('leasing_autoreplies').update(record).eq('id', had.id).in('status', ['draft', 'held', 'failed', 'discarded']).select('id')
    : await db.from('leasing_autoreplies').upsert(record, { onConflict: 'lead_id', ignoreDuplicates: true }).select('id');
  const id = saved.data?.[0]?.id;
  if (!id) return { ok: false, error: saved.error ? `The draft wasn’t saved: ${saved.error.message}` : 'This lead already has its automatic reply.' };
  await db.from('leasing_events').insert({ lead_id: leadId, at: iso, kind: 'autoreply', source: o.by ? 'person' : 'portal', by: o.by ?? null, body: null,
    detail: { title: status === 'held' ? 'Automatic reply drafted, held for a person' : 'Automatic reply drafted', autoreply: id, flags } });
  return { ok: true, id, status, flags };
}

/**
 * The sync's step: every lead due a reply gets a draft; with "Send without approval" on, a draft that passed
 * every check is sent at once. Stops at `until`.
 */
export async function draftAutoReplies(db: SupabaseClient, o: { until?: number; now?: Date } = {}) {
  const now = o.now ?? new Date();
  const settings = await loadLeasingSettings(db);
  if (!settings.autoreply_draft) return { ok: true, drafted: 0, sent: 0, held: 0, off: true };
  if (!settings.mailbox || !googleConfigured()) return { ok: false, error: 'The leasing inbox isn’t connected, so no reply can be sent.', setup: true };
  const since = new Date(Math.max(+now - 24 * 3_600_000, settings.autoreply_since ? Date.parse(settings.autoreply_since) : 0)).toISOString();
  const { data: leads, error } = await db.from('leasing_leads').select('id, source, stage, email, received_at, first_contact_at, replies:leasing_autoreplies(id)')
    .eq('stage', 'new').is('first_contact_at', null).not('email', 'is', null).in('source', settings.autoreply_sources)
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
  return { ok: true, drafted, sent, held, ...(problems.length ? { problems: problems.slice(0, 5) } : {}) };
}

/* ------------------------------------------------------------------ sending */

/**
 * Sends a draft from the leasing inbox, signed. A person may send it as edited (`subject`, `body`); the sync
 * sends only an unchanged, unheld draft. The row is claimed first (only one sender can), so it never goes twice.
 */
export async function sendDraft(db: SupabaseClient, id: string, o: { by: string | null; auto: boolean; subject?: string; body?: string; settings?: LeasingSettings; now?: Date }):
  Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const settings = o.settings ?? await loadLeasingSettings(db);
  if (!settings.mailbox || !googleConfigured()) return { ok: false, error: 'The leasing inbox isn’t connected: set it in Leasing setup.' };
  const from = o.auto ? ['draft'] : ['draft', 'held', 'failed'];
  const iso = (o.now ?? new Date()).toISOString();
  const { data: claimed } = await db.from('leasing_autoreplies').update({ status: 'sending', updated_at: iso, updated_by: o.by, error: null })
    .eq('id', id).in('status', from).select('id, lead_id, to_email, subject, body, facts').maybeSingle();
  if (!claimed) return { ok: false, error: 'This reply was already sent, or is being sent, or was discarded.' };
  const back = (status: 'draft' | 'held' | 'failed', error: string) =>
    db.from('leasing_autoreplies').update({ status, error: error.slice(0, 500), updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'sending');

  const c = checkEmail({ subject: o.subject ?? claimed.subject, text: o.body ?? claimed.body });
  if (c.ok === false) { await back(o.auto ? 'draft' : 'held', c.error); return { ok: false, error: c.error }; }
  const { data: lead } = await db.from('leasing_leads').select('id, stage, first_contact_at, email, agent_id, agent:leasing_agents(name)').eq('id', claimed.lead_id).maybeSingle();
  const to = String(lead?.email ?? claimed.to_email ?? '').trim();
  if (!lead || !to) { await back('held', 'The lead has no email address.'); return { ok: false, error: 'The lead has no email address.' }; }
  // The sync never answers a lead someone has answered since the draft was made.
  if (o.auto && (lead.stage !== 'new' || lead.first_contact_at)) {
    await back('held', 'Someone answered the lead before it was sent.');
    return { ok: false, error: 'Someone answered the lead first; the draft was kept for a person.' };
  }
  const agentName = (lead as any).agent?.name ?? claimed.facts?.agent_name ?? null;
  const text = signed(c.text, signatureText({ ...settings, signature_phone: phoneWords(settings.signature_phone) }, agentName));
  let sent: { gmailId: string | null; messageId: string };
  try {
    sent = await sendFromInbox(settings.mailbox, { to, subject: c.subject, text });
  } catch (e: any) {
    const why = `The email wasn’t sent: ${String(e?.message ?? e).slice(0, 300)}`;
    await back('failed', why);
    return { ok: false, error: why };
  }
  const at = new Date().toISOString();
  await db.from('leasing_autoreplies').update({ status: 'sent', sent_at: at, sent_by: o.by, sent_auto: o.auto, subject: c.subject, body: c.text,
    gmail_id: sent.gmailId, message_id: sent.messageId, updated_at: at, updated_by: o.by }).eq('id', id);
  await db.from('leasing_events').insert({
    lead_id: lead.id, at, kind: 'email', source: 'inbox', by: o.by, gmail_id: sent.gmailId, ext_id: `msg:${sent.messageId}`, body: text,
    email: { from: settings.mailbox, to, subject: c.subject, text },
    detail: { title: o.auto ? 'Automatic reply sent' : 'Automatic reply sent, approved by a person', direction: 'out', subject: c.subject, portal: true, autoreply: id, auto: o.auto },
  });
  // An answer like any other: a new lead is Contacted, its first answer stamped, and "wrote again" cleared.
  const patch: Record<string, unknown> = { last_activity_at: at, updated_at: at, waiting_since: null, ...(o.by ? { updated_by: o.by } : {}) };
  if (lead.stage === 'new') {
    patch.stage = 'contacted';
    patch.first_contact_at = stampFirstContact(lead as any, 'contacted', at);
    await db.from('leasing_events').insert({ lead_id: lead.id, at, kind: 'stage', source: o.by ? 'person' : 'portal', by: o.by, detail: { from: 'new', to: 'contacted' } });
  }
  await db.from('leasing_leads').update(patch).eq('id', lead.id);
  return { ok: true, message: 'Reply sent.' };
}
