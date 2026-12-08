/**
 * Leasing: reading Rent Manager's prospects (outcomes) and Telebroad's calls into leads (owner,
 * Dec 7 2026). Server only, with the service-role client: the cron route checks CRON_SECRET.
 *
 * Both only read: Rent Manager with GET, Telebroad's call records. What they find goes on the lead's
 * timeline once (leasing_events.ext_id), and moves the lead forward, never back:
 *   - a prospect that applied, was approved or became a tenant moves the lead to Applied, Approved or
 *     Moved in (lib/leasing-sync-core.ts outcomeOf);
 *   - a call with a lead's phone is on its timeline; a conversation is a contact (a new lead becomes
 *     Contacted, its first contact stamped); a missed call from a lead shows it waiting.
 * Calls through a leasing queue from a number that is no lead wait on Today.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { summarizeCalls, summarizeLineCalls } from '@/lib/leasing-summaries';
import { withRm, rmConfigured } from '@/lib/rm-client';
import { tb, telebroadConfigured } from '@/lib/telebroad';
import { STAGE_LABEL, type Stage } from '@/lib/leasing-core';
import { chargeOf, closingStage, leaseFromPackets, offerFor, packetOf, paymentsFrom, withCovers, type Offer } from '@/lib/leasing-closing-core';
import { todayNY } from '@/lib/dates';
import {
  advance, callOf, callTitle, leadForCall, matchProspects, outcomeOf, prospectOf, spoke, type Call, type MatchLead, type Prospect, type TbCallRow,
} from '@/lib/leasing-sync-core';

type Job = 'phone' | 'outcomes';
export type SyncResult = { ok: true; counts: Record<string, any> } | { ok: false; error: string; setup?: boolean };

async function running(db: SupabaseClient, job: Job, trigger: 'schedule' | 'person') {
  const { data } = await db.from('leasing_job_runs').insert({ job, trigger, status: 'running' }).select('id').single();
  return async (status: 'done' | 'failed', counts: any, error: string | null) => {
    if (data) await db.from('leasing_job_runs').update({ status, counts, error, finished_at: new Date().toISOString() }).eq('id', data.id);
  };
}

/** Every lead, paged, with what matching needs. */
async function allLeads(db: SupabaseClient) {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('leasing_leads').select('id, name, email, phone, stage, received_at, property_id, first_contact_at, waiting_since, last_activity_at, lost_reason')
      .order('received_at').range(from, from + 999);
    if (error) throw new Error(`The leads could not be read: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Each portal property's Rent Manager location: its own, or the one of the property it is part of. */
async function locationsOf(db: SupabaseClient): Promise<Map<string, number>> {
  const { data } = await db.from('properties').select('id, parent_property_id, rm_location_id');
  const byId = new Map((data ?? []).map((p: any) => [p.id, p]));
  const out = new Map<string, number>();
  for (const p of data ?? []) {
    let q: any = p;
    for (let i = 0; q && i < 10; i++, q = q.parent_property_id ? byId.get(q.parent_property_id) : null) {
      if (q.rm_location_id) { out.set(p.id, Number(q.rm_location_id)); break; }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ outcomes */

/** How far back prospects are read: leads older than this are settled. */
const OUTCOME_DAYS = 180;

/**
 * `until` (a clock time in ms): Rent Manager is read no later than this, and its one login handed back by
 * then however the read went (the five-minute sync gives it one, so a run Vercel stops can't leave the
 * login held for payroll to wait on). Locations not read by then are said in the problems; the next read
 * reads them.
 */
export async function readOutcomes(db: SupabaseClient, o: { trigger: 'schedule' | 'person'; now?: Date; until?: number }): Promise<SyncResult> {
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected (RM_* settings in Vercel).', setup: true };
  const now = o.now ?? new Date();
  const finish = await running(db, 'outcomes', o.trigger);
  const counts = { prospects: 0, matched: 0, applied: 0, approved: 0, moved: 0, problems: [] as string[] };
  try {
    const since = new Date(+now - OUTCOME_DAYS * 86_400_000).toISOString();
    const [leads, locOf, { data: props }] = await Promise.all([allLeads(db), locationsOf(db),
      db.from('properties').select('id, rm_location_id, rm_property_id').not('rm_location_id', 'is', null).is('parent_property_id', null)]);
    // A Rent Manager property (its location and its own ID there) to the portal's property.
    const portalProp = new Map((props ?? []).filter((p: any) => p.rm_property_id != null).map((p: any) => [`${p.rm_location_id}:${p.rm_property_id}`, p.id as string]));
    const recent = leads.filter((l) => l.received_at >= since && (l.email || l.phone));
    const locations = [...new Set((props ?? []).map((p: any) => Number(p.rm_location_id)))];
    const prospects: Prospect[] = [];
    const sinceDay = since.slice(0, 10);
    await withRm(async (rm) => {
      for (const loc of locations) {
        if (o.until && Date.now() > o.until) { counts.problems.push(`Location ${loc}: not read in this run's time; the next read reads it.`); continue; }
        try {
          const stages = new Map<number, string>();
          for (const s of await rm.getAll('ProspectStages', loc, {})) stages.set(Number(s.ProspectStageID), String(s.Name ?? '').trim());
          const rows = await rm.getAll('Prospects', loc, {
            fields: 'ProspectID,PropertyID,ProspectStatus,CurrentProspectStageID,ApplicationDate,CreateDate,Contacts',
            embeds: 'Contacts.PhoneNumbers', filters: `CreateDate,gt,${sinceDay}`,
          });
          prospects.push(...rows.map((p: any) => prospectOf(p, loc, stages)));
        } catch (e: any) {
          counts.problems.push(`Location ${loc}: prospects could not be read (${String(e?.message ?? e).slice(0, 140)}).`);
        }
      }
    }, { patient: o.trigger === 'schedule', until: o.until });
    counts.prospects = prospects.length;

    const mleads: MatchLead[] = recent.map((l) => ({ id: l.id, email: l.email, phone: l.phone, received_at: l.received_at,
      location_id: l.property_id ? locOf.get(l.property_id) ?? null : null }));
    const matches = matchProspects(mleads, prospects);
    const byId = new Map(leads.map((l) => [l.id, l]));
    const seenAt = now.toISOString();
    for (const m of matches) {
      const l = byId.get(m.lead_id);
      const p = m.prospect;
      counts.matched++;
      await db.from('leasing_lead_rm').upsert({ id: l.id, rm_location_id: p.location_id, rm_prospect_id: p.prospect_id, matched_by: m.by,
        rm_stage: p.stage, rm_status: p.status, applied_on: p.applied, created_on: p.created, seen_at: seenAt }, { onConflict: 'id' });
      const out = outcomeOf(p);
      const next = advance(l.stage as Stage, out.stage);
      // Moved in (owner, Dec 8 2026: "If a lead moves in the portal should fill in the missing info from RM and close
      // that lead"): the name, email and phone it lacks, from Rent Manager; when it moves in now, the property it
      // moved into, which may be another building than the one asked about.
      if (next === 'moved' || l.stage === 'moved') {
        const fill: Record<string, unknown> = {};
        if (!l.name && p.name) fill.name = p.name;
        if (!l.email && p.email) fill.email = p.email;
        if (!l.phone && p.phones[0]) fill.phone = p.phones[0];
        const into = portalProp.get(`${p.location_id}:${p.property_id}`);
        if (next === 'moved' && into && into !== l.property_id) fill.property_id = into;
        if (Object.keys(fill).length) { await db.from('leasing_leads').update(fill).eq('id', l.id); Object.assign(l, fill); }
      }
      if (!next) continue;
      // Written once per lead and stage, however often this runs.
      const ext = `rm:${p.location_id}:${p.prospect_id}:${next}`;
      const at = next === 'applied' && p.applied ? `${p.applied}T12:00:00Z` : next === 'moved' && p.moved_on ? `${p.moved_on}T12:00:00Z` : seenAt;
      const ev = await db.from('leasing_events').insert({ lead_id: l.id, at, kind: 'stage', source: 'rm', ext_id: ext,
        body: out.denied ? 'Rent Manager shows the application denied.' : null,
        detail: { from: l.stage, to: next, rm_stage: p.stage, rm_status: p.status, title: `Rent Manager: ${STAGE_LABEL[next]}` } });
      if (ev.error) { if (!/duplicate/i.test(ev.error.message)) counts.problems.push(ev.error.message); continue; }
      const patch: Record<string, unknown> = { stage: next, last_activity_at: seenAt > l.last_activity_at ? seenAt : l.last_activity_at, updated_at: seenAt, updated_by: null };
      if (l.stage === 'lost') patch.lost_reason = null;
      if (next === 'moved') patch.waiting_since = null;
      await db.from('leasing_leads').update(patch).eq('id', l.id);
      l.stage = next;
      counts[next as 'applied' | 'approved' | 'moved']++;
    }

    // From approval to the keys (owner, Dec 8 2026): the lease's signing packet, and the deposit and first month.
    const closing = await readClosing(db, matches.map((m) => ({ lead: byId.get(m.lead_id)!, p: m.prospect }))
      .filter((x) => ['approved', 'lease_sent', 'lease_signed', 'paid'].includes(x.lead.stage)), now, o.trigger, counts.problems, o.until);
    Object.assign(counts, closing);
    await finish('done', counts, counts.problems.length ? counts.problems.join(' ') : null);
    return { ok: true, counts };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await finish('failed', counts, msg);
    return { ok: false, error: msg };
  }
}

/**
 * Lease sent, lease signed and payments received, for the leads Rent Manager shows approved or past it.
 * Read per location: the prospects' signing packets (SignableDocumentPackets, by AccountID: a prospect's
 * account is its ProspectID) and their charges, with each charge type named from its own location's list.
 * What was seen is kept on leasing_lead_rm.closing (the lead page shows it); a lead moves forward only.
 */
async function readClosing(db: SupabaseClient, items: { lead: any; p: any }[], now: Date, trigger: 'schedule' | 'person', problems: string[], until?: number) {
  const counts = { lease_sent: 0, lease_signed: 0, paid: 0 };
  if (!items.length) return counts;
  const today = todayNY();
  const { data: offerRows } = await db.from('leasing_offers').select('id, property_id, unit_id, first_month_cents, starts_on, ends_on').gte('ends_on', today);
  const { data: props } = await db.from('properties').select('id, parent_property_id');
  const offers = withCovers((offerRows ?? []) as Offer[], (props ?? []) as any[]);
  // The unit a lead is renting: the one on its latest showing.
  const { data: shows } = await db.from('leasing_showings').select('lead_id, unit_id, starts_at').in('lead_id', items.map((x) => x.lead.id)).not('unit_id', 'is', null)
    .order('starts_at', { ascending: false });
  const unitOf = new Map<string, string>();
  for (const sh of shows ?? []) if (!unitOf.has(sh.lead_id)) unitOf.set(sh.lead_id, sh.unit_id);
  // The property each of those units is filed under, so an offer on its building or its property finds it.
  const { data: unitRows } = unitOf.size ? await db.from('leasing_units').select('id, property_id').in('id', [...new Set(unitOf.values())]) : { data: [] as any[] };
  const unitProp = new Map((unitRows ?? []).map((u: any) => [u.id, u.property_id as string]));
  const byLoc = new Map<number, { lead: any; p: any }[]>();
  for (const x of items) byLoc.set(x.p.location_id, [...(byLoc.get(x.p.location_id) ?? []), x]);
  const seenAt = now.toISOString();
  // The outcomes' time to stop holds here too: the login is handed back by it (the five-minute sync's plan).
  await withRm(async (rm) => {
    for (const [loc, list] of byLoc) {
      if (until && Date.now() > until) { problems.push(`Location ${loc}: leases and payments not read in this run's time; the next read reads them.`); continue; }
      try {
        const ids = [...new Set(list.map((x) => Number(x.p.prospect_id)))];
        const types = new Map<number, string>();
        for (const t of await rm.getAll('ChargeTypes', loc, { fields: 'ChargeTypeID,Name' })) types.set(Number(t.ChargeTypeID), String(t.Name ?? ''));
        const packets: any[] = [], charges: any[] = [];
        for (let i = 0; i < ids.length; i += 100) {
          const chunk = ids.slice(i, i + 100).join(',');
          packets.push(...await rm.getAll('SignableDocumentPackets', loc, { filters: `AccountID,in,(${chunk})` }));
          charges.push(...await rm.getAll('Charges', loc, { fields: 'ChargeID,AccountID,ChargeTypeID,Amount,AmountAllocated,TransactionDate',
            filters: `AccountID,in,(${chunk})` }));
        }
        for (const { lead, p } of list) {
          const pid = Number(p.prospect_id);
          const lease = leaseFromPackets(packets.filter((x) => Number(x.AccountID) === pid).map(packetOf));
          const unit = unitOf.get(lead.id) ?? null;
          const offer = offerFor(offers, { id: unit, property_id: [unit ? unitProp.get(unit) ?? null : null, lead.property_id] }, today);
          const pay = paymentsFrom(charges.filter((c) => Number(c.AccountID) === pid)
            .map((c) => chargeOf({ ...c, ChargeTypeName: types.get(Number(c.ChargeTypeID)) ?? '' })), offer?.first_month_cents ?? null);
          await db.from('leasing_lead_rm').update({ closing: { lease, pay, offer_cents: offer?.first_month_cents ?? null, read_at: seenAt } }).eq('id', lead.id);
          const next = closingStage(lead.stage as Stage, lease, pay);
          if (!next) continue;
          const at = next === 'lease_sent' && lease.sent_at ? new Date(`${lease.sent_at}${/Z|[+-]\d\d:?\d\d$/.test(lease.sent_at) ? '' : '-05:00'}`).toISOString()
            : next === 'lease_signed' && lease.signed_at ? new Date(`${lease.signed_at}${/Z|[+-]\d\d:?\d\d$/.test(lease.signed_at) ? '' : '-05:00'}`).toISOString() : seenAt;
          const ev = await db.from('leasing_events').insert({ lead_id: lead.id, at: Number.isNaN(Date.parse(at)) ? seenAt : at, kind: 'stage', source: 'rm',
            ext_id: `rm:${loc}:${pid}:${next}`, detail: { from: lead.stage, to: next, title: `Rent Manager: ${STAGE_LABEL[next]}` } });
          if (ev.error) { if (!/duplicate/i.test(ev.error.message)) problems.push(ev.error.message); continue; }
          await db.from('leasing_leads').update({ stage: next, last_activity_at: seenAt > lead.last_activity_at ? seenAt : lead.last_activity_at, updated_at: seenAt, updated_by: null }).eq('id', lead.id);
          counts[next as 'lease_sent' | 'lease_signed' | 'paid']++;
          lead.stage = next;
        }
      } catch (e: any) {
        problems.push(`Location ${loc}: leases and payments could not be read (${String(e?.message ?? e).slice(0, 140)}).`);
      }
    }
  }, { patient: trigger === 'schedule', until });
  return counts;
}

/* ------------------------------------------------------------------ calls */

/** Calls are read up to two minutes ago (Telebroad writes a record when the call ends), with ten minutes of overlap. */
const LAG_MS = 2 * 60_000, OVERLAP_MS = 10 * 60_000, FIRST_READ_MS = 2 * 86_400_000;

async function callsBetween(start: string, end: string, filters: Record<string, unknown> = {}): Promise<TbCallRow[]> {
  const out: TbCallRow[] = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const r = await tb<any>('query_calls', { start, end, filters: { directions: ['incoming', 'outgoing'], ...filters },
      limit: 100, offset, timeZone: 'America/New_York', sort: 'time', sortDirection: 'asc' });
    const rows = (r?.calls ?? []) as TbCallRow[];
    out.push(...rows);
    if (rows.length < 100 || out.length >= Number(r?.total ?? 0)) break;
  }
  return out;
}

/** The account's leasing queues, found by name: Telebroad routes the leasing line through them. */
async function leasingQueues(): Promise<string[]> {
  const r = await tb<any>('find_entities', { type: 'queue', query: 'leasing' }).catch(() => null);
  const list: any[] = r?.entities ?? r?.results ?? r?.queues ?? (Array.isArray(r) ? r : []);
  return list.filter((q) => /leasing/i.test(String(q?.name ?? ''))).map((q) => String(q.id)).filter(Boolean);
}

export async function readCalls(db: SupabaseClient, o: { trigger: 'schedule' | 'person'; now?: Date; history?: HistoryPace; until?: number }): Promise<SyncResult> {
  if (!telebroadConfigured()) return { ok: false, error: 'Telebroad is not connected (TELEBROAD_API_KEY in Vercel).', setup: true };
  const now = o.now ?? new Date();
  const finish = await running(db, 'phone', o.trigger);
  const counts: Record<string, any> = { calls: 0, onLeads: 0, contacts: 0, leasingLine: 0, newNumbers: 0 };
  try {
    const { data: s } = await db.from('leasing_settings').select('phone_read_until').eq('id', 1).maybeSingle();
    const until = new Date(+now - LAG_MS);
    const from = new Date(s?.phone_read_until ? Date.parse(s.phone_read_until) - OVERLAP_MS : +until - FIRST_READ_MS);
    const queues = await leasingQueues();
    const [all, viaQueue] = await Promise.all([
      callsBetween(from.toISOString(), until.toISOString()),
      queues.length ? callsBetween(from.toISOString(), until.toISOString(), { queues }) : Promise.resolve([] as TbCallRow[]),
    ]);
    const queued = new Set(viaQueue.map((c) => String(c.id)));
    const calls = all.map(callOf).filter((c): c is Call => !!c);
    counts.calls = calls.length;
    const { data: known } = await db.from('leasing_calls').select('tb_call_id').in('tb_call_id', calls.map((c) => c.tb_call_id).slice(0, 1000));
    const already = new Set((known ?? []).map((k) => k.tb_call_id));
    const leads = (await allLeads(db)).filter((l) => l.phone && l.stage !== 'moved'); // a lead that moved in is done

    for (const c of calls) {
      if (already.has(c.tb_call_id)) continue;
      const lead = leadForCall(leads, c);
      const onQueue = queued.has(c.tb_call_id);
      if (!lead && !(onQueue && c.direction === 'incoming')) continue;
      const made = await saveCall(db, c, lead, onQueue);
      if (made === 'seen') continue;   // read already by an overlapping run
      if (onQueue) counts.leasingLine++;
      if (made === 'number') { counts.newNumbers++; continue; }
      counts.onLeads++;
      if (made === 'contact') counts.contacts++;
    }
    await db.from('leasing_settings').update({ phone_read_until: until.toISOString() }).eq('id', 1);
    // Then the earlier calls of a few leads not looked up yet.
    counts.history = await readCallHistory(db, now, o.history ?? (o.until ? { limit: HISTORY_PER_RUN, until: o.until - 25_000 } : undefined));
    // Telebroad's AI summaries of the calls on leads, once it has made them (lib/leasing-summaries.ts).
    const sum = await summarizeCalls(db, { now, until: o.history?.until ?? o.until });
    // And the calls from numbers that aren't leads, shown on Today with what was said.
    const line = await summarizeLineCalls(db, { now, until: o.history?.until ?? o.until });
    counts.summaries = sum.found + line.found;
    const notes = [queues.length ? null : 'No Telebroad queue named for leasing was found; calls are matched to leads by phone only.', sum.error ?? line.error ?? null].filter(Boolean);
    await finish('done', counts, notes.length ? notes.join(' ') : null);
    return { ok: true, counts };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await finish('failed', counts, msg);
    return { ok: false, error: msg };
  }
}

/** When the outcomes were last read: every two hours in the office's day (6 AM to 8 PM New York). */
export async function outcomesDue(db: SupabaseClient, now = new Date()): Promise<boolean> {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(now));
  if (hour < 6 || hour >= 20) return false;
  const { data } = await db.from('leasing_job_runs').select('started_at').eq('job', 'outcomes').order('started_at', { ascending: false }).limit(1);
  return !data?.[0] || +now - Date.parse(data[0].started_at) > 115 * 60_000;
}

type CallLead = { id: string; stage: string; first_contact_at: string | null; waiting_since: string | null; last_activity_at: string };
/**
 * One call kept, and on its lead's timeline: a conversation is a contact (a new lead becomes Contacted,
 * its first contact stamped, and a lead waiting on us is answered); a missed call from a lead being
 * worked shows it waiting, except when reading a lead's history (`history`), where an old missed call
 * says nothing about now. Returns what it did: 'seen' (kept already), 'number' (no lead), 'call', 'contact'.
 */
export async function saveCall(db: SupabaseClient, c: Call, lead: CallLead | null, onQueue: boolean, o: { history?: boolean } = {}): Promise<'seen' | 'number' | 'call' | 'contact'> {
  const ins = await db.from('leasing_calls').insert({ ...c, leasing_queue: onQueue, lead_id: lead?.id ?? null });
  if (ins.error) return 'seen';
  if (!lead) return 'number';
  await db.from('leasing_events').insert({ lead_id: lead.id, at: c.at, kind: 'call', source: 'telebroad', ext_id: `tb:${c.tb_call_id}`,
    detail: { title: callTitle(c), direction: c.direction, status: c.status, talk_sec: c.talk_sec, agent: c.agent_name, leasing_queue: onQueue } });
  const patch: Record<string, unknown> = {};
  if (c.at > lead.last_activity_at) patch.last_activity_at = c.at;
  const open = lead.stage !== 'moved' && lead.stage !== 'lost';
  const talked = spoke(c);
  if (talked) {
    if (lead.waiting_since && lead.waiting_since <= c.at) patch.waiting_since = null;
    if (lead.stage === 'new') {
      patch.stage = 'contacted';
      if (!lead.first_contact_at) patch.first_contact_at = c.at;
      await db.from('leasing_events').insert({ lead_id: lead.id, at: c.at, kind: 'stage', source: 'telebroad', ext_id: `tb:${c.tb_call_id}:stage`,
        detail: { from: 'new', to: 'contacted' } });
    } else if (lead.first_contact_at && c.at < lead.first_contact_at) {
      patch.first_contact_at = c.at;   // history: an earlier answer than the one stamped
    }
  } else if (!o.history && c.direction === 'incoming' && open && !lead.waiting_since && lead.stage !== 'new') {
    // A lead who called and wasn't answered is waiting for a call back, like one who wrote again.
    patch.waiting_since = c.at;
  }
  if (Object.keys(patch).length) {
    await db.from('leasing_leads').update(patch).eq('id', lead.id);
    Object.assign(lead, patch);
  }
  return talked ? 'contact' : 'call';
}

/** How many leads' call history is looked up a run: each is one Telebroad search. */
const HISTORY_PER_RUN = 15;
/** "Read everything now" on Leasing setup looks up as many leads as it can before `until` (epoch ms). */
export type HistoryPace = { limit: number; until: number };

/**
 * Every call with a lead's phone from a day before it came in until now, once per lead (owner, Dec 7
 * 2026: "Check all older leads for phone calls"). A few leads a run, oldest first, so the leads that came
 * in before the reader ran fill in over the first hour, and every new lead gets its earlier calls too.
 */
export async function readCallHistory(db: SupabaseClient, now = new Date(), pace?: HistoryPace): Promise<{ leads: number; calls: number }> {
  const counts = { leads: 0, calls: 0 };
  if (!telebroadConfigured()) return counts;
  const { data } = await db.from('leasing_leads').select('id, phone, stage, received_at, first_contact_at, waiting_since, last_activity_at')
    .is('history_calls_at', null).neq('stage', 'moved').not('phone', 'is', null).order('received_at').limit(pace?.limit ?? HISTORY_PER_RUN);
  const leads = (data ?? []) as any[];
  const all = (await allLeads(db)).filter((l) => l.phone && l.stage !== 'moved');
  for (const l of leads) {
    if (pace && Date.now() > pace.until) break;
    const start = new Date(Date.parse(l.received_at) - 86_400_000).toISOString();
    const rows = await callsBetween(start, now.toISOString(), { search: l.phone });
    for (const c of rows.map(callOf).filter((x): x is Call => !!x && x.outside_number === l.phone)) {
      // The call goes to whichever of the person's leads it belongs to (leadForCall), as a live read would.
      const owner = leadForCall(all, c) ?? l;
      const made = await saveCall(db, c, owner, false, { history: true });
      if (made === 'call' || made === 'contact') counts.calls++;
    }
    await db.from('leasing_leads').update({ history_calls_at: now.toISOString() }).eq('id', l.id);
    counts.leads++;
  }
  return counts;
}
