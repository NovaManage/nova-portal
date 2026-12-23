/**
 * The collections jobs: what runs by itself each morning, and what the buttons
 * run on demand. Both go through here so a button and the schedule can never
 * do the same thing two different ways.
 *
 * Every morning (pg_cron → /api/cron/collections):
 *  1. On the review day (the 15th, moved off a weekend or a Friday), pull the delinquency
 *     list and tell the lead; the weekday after, the Section 8 run, for attorney intakes.
 *  2. Tenants someone chose to wait on come back on their date, figures fresh.
 *  3. Open cases are read again from Rent Manager, and their steps ticked.
 *  4. Three days before a quit date, the call list goes to the supervisor.
 *  5. On the quit date, the PMs' outreach is audited from the history notes.
 *  6. The lead gets one short email of what is due, on weekdays.
 *
 * Nothing here contacts a tenant, posts to Rent Manager or files anything.
 * It reads, works out, and tells the people who act.
 */

import { OUT_OF_TIME, withRm } from '@/lib/rm-client';
import { MORNING_MS, leftOver, openMorning, runMorning, type MorningState, type MorningStep } from '@/lib/collections-morning';
import { mailerConfigured, sendMail } from '@/lib/mailer';
import { pullLocation, refreshLocationCases, NOTE_DAYS, type Candidate } from '@/lib/collections-rm';
import { readNotes, readSignedNtq, readAttachment } from '@/lib/collections-ai';
import { AiUnavailable } from '@/lib/ai';
import { scanAll, fixRows } from '@/lib/collections-alloc';
import { syncCalls, tenantPhones, callsAsNotes, callsDb } from '@/lib/collections-calls';
import { issuePending, expireCases, closeLowBalanceEvictions } from '@/lib/collections-issue';
import {
  DEFAULT_SETTINGS, addDays, monthStart, todayNY, caseDay, recommend, isDecisionDay, quitDate, stageOf,
  auditOutreach, fmtDay, money, PREQUIT_SCRIPT, qualifies, checkPromise, distinctPromises, filePromise, promiseCameIn, reviewDateFor, section8DateFor, brokenSinceKept, owesCheckFor,
  digestGroup, casesToday, digestItems, loadOpenCases, type LifeEvent, type DigestGroup, type DigestItem, type StageKey,
  type CollectionsSettings, type CaseRow, type NoteLite, type ReviewKind, type Promise_,
} from '@/lib/collections';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { ccFor } from '@/lib/collections-cc';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { type Foundation } from '@/lib/property-foundation';
import { unitLeftOut } from '@/lib/collections';
import { once } from '@/lib/collections-once';

type Db = any;

export async function loadSettings(db: Db): Promise<CollectionsSettings> {
  /* A read that failed is not "no settings saved". Falling back to the defaults on an
     error switched automation and the automatic allocation fix back on, and put every
     location and excluded property back in, for whoever had turned them off. */
  const { data, error } = await db.from('collections_settings').select('*').maybeSingle();
  if (error) throw new Error(`The collections settings could not be read (${error.message}).`);
  /* No row is the same mistake in another form: someone who may not read the settings gets
     none back, and the defaults would quietly set the quit days, the letter's signer and the
     fees for what they do. There is always a saved row, so none means it was not readable. */
  if (!data) throw new Error('The collections settings could not be read. Ask whoever manages permissions to check your access to Collections setup.');
  return { ...DEFAULT_SETTINGS, ...data };
}

async function locationNames(): Promise<Map<number, string>> {
  // Names as Rent Manager has them; the IDs are what everything keys on.
  return withRm(async (rm) => {
    const r = await rm.request('GET', 'Locations', { query: { fields: 'LocationID,Name,FriendlyName' } });
    return new Map((Array.isArray(r.data) ? r.data : []).map((l: any) => [Number(l.LocationID), String(l.FriendlyName || l.Name)]));
  }, { patient: true });
}

export const event = (db: Db, row: { case_id?: string | null; review_id?: string | null;
  kind: string; text?: string; by?: string | null; undo?: Record<string, any> | null; undo_rm?: string | null }) => db.from('collections_events').insert(row);

/* ---------------------------------------------------------- the review */

/** Each candidate's notes plus their stored phone calls (with Telebroad's summaries), newest first. */
async function withCalls(db: Db, today: string, items: { key: string; location_id: number; tenant_id: number; notes: NoteLite[] }[]) {
  const out: { key: string; notes: any[] }[] = [];
  for (const c of items) {
    const { data: calls } = await (await callsDb(db)).from('collections_calls').select('*').eq('location_id', c.location_id).eq('tenant_id', c.tenant_id)
      .gte('at', addDays(today, -NOTE_DAYS)).order('at', { ascending: false }).limit(15);
    out.push({ key: c.key, notes: [...callsAsNotes(calls ?? []), ...c.notes]
      .sort((a, b) => String(b.at).localeCompare(String(a.at))) });
  }
  return out;
}

const keyOf = (r: { location_id: number; tenant_id: number }) => `${r.location_id}:${r.tenant_id}`;

/** Earlier review rows of these tenants, newest first: their file readings and last month's skip. */
async function earlierRows(db: Db, cands: { location_id: number; tenant_id: number }[], cols: string) {
  const ids = [...new Set(cands.map((c) => c.tenant_id))];
  const want = new Set(cands.map(keyOf));
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from('collections_reviews').select(`location_id, tenant_id, refreshed_at, ${cols}`)
      .in('tenant_id', ids.slice(i, i + 200)).order('refreshed_at', { ascending: false });
    out.push(...(data ?? []).filter((r: any) => want.has(keyOf(r))));
  }
  return out;
}

/** At most this many files are read in one run, newest first, a few a tenant; the rest wait for the next read. */
const FILES_PER_RUN = 60;
const FILES_PER_TENANT = 4;

/**
 * The files attached to each tenant's notes in the three months, read and judged
 * relevant or not. A file is read once: an earlier month's reading of the same file
 * (same location, same file) is kept. Only relevant files are brought into the review.
 */
async function readFiles(db: Db, s: CollectionsSettings, cands: Candidate[], read: boolean) {
  const known = new Map<string, any>();
  for (const r of await earlierRows(db, cands, 'attachments')) {
    for (const a of (r.attachments ?? []) as any[]) {
      const k = `${r.location_id}:${a.file_id}`;
      if (a.read_at && !known.has(k)) known.set(k, a);
    }
  }
  let budget = read && s.ai_on ? FILES_PER_RUN : 0;
  let stopped: string | null = null;
  const out = new Map<string, any[]>();
  for (const c of [...cands].sort((a, b) => b.owed - a.owed)) {
    const list: any[] = [];
    let mine = 0;
    for (const f of c.files ?? []) {
      const base = { file_id: f.file_id, note_id: f.note_id, at: f.at, name: f.name };
      const was = known.get(`${c.location_id}:${f.file_id}`);
      if (was) { list.push({ ...was, ...base }); continue; }
      if (!f.url || budget <= 0 || mine >= FILES_PER_TENANT || stopped) { list.push({ ...base, pending: true }); continue; }
      budget--; mine++;
      try {
        const r = await readAttachment(db, f.url);
        list.push({ ...base, ...r, read_at: new Date().toISOString() });
      } catch (e: any) {
        // Out of budget or switched off: stop reading files this run; they are read next time.
        if (e instanceof AiUnavailable) stopped = e.message;
        list.push({ ...base, pending: true, error: String(e?.message ?? e).slice(0, 160) });
      }
    }
    out.set(keyOf(c), list);
  }
  return { files: out, stopped };
}

/** Why each tenant was skipped last month, if they were: shown when they come back. */
async function skippedLastMonth(db: Db, today: string, cands: Candidate[]) {
  const last = monthStart(addDays(monthStart(today), -1));
  const { data: cyc } = await db.from('collections_cycles').select('id, month').eq('month', last);
  const ids = (cyc ?? []).map((c: any) => c.id);
  const out = new Map<string, any>();
  if (!ids.length || !cands.length) return out;
  const tids = [...new Set(cands.map((c) => c.tenant_id))];
  const want = new Set(cands.map(keyOf));
  for (let i = 0; i < tids.length; i += 200) {
    const { data } = await db.from('collections_reviews').select('location_id, tenant_id, decision_note, decided_at, decided_by, rec_reason')
      .in('cycle_id', ids).eq('decision', 'skip').in('tenant_id', tids.slice(i, i + 200));
    for (const r of data ?? []) if (want.has(keyOf(r))) out.set(keyOf(r), r);
  }
  const people = [...new Set([...out.values()].map((r) => r.decided_by).filter(Boolean))];
  const { data: names } = people.length ? await db.from('profiles').select('id, full_name').in('id', people) : { data: [] as any[] };
  const nameOf = new Map((names ?? []).map((p: any) => [p.id, p.full_name]));
  return new Map([...out].map(([k, r]) => [k, { month: last, note: r.decision_note || null,
    by: r.decided_by ? nameOf.get(r.decided_by) ?? null : null, at: r.decided_at ?? null }]));
}

/** Builds the reviewed rows for candidates: recommendation, PM, AI reading, promises checked, files read. */
async function toRows(db: Db, s: CollectionsSettings, today: string, cands: Candidate[], opts: { readFiles?: boolean } = {}) {
  const { data: open } = await db.from('collections_cases_seen').select('location_id, tenant_id').eq('status', 'open');
  const inCase = new Set((open ?? []).map((c: any) => keyOf(c)));

  const { files, stopped } = await readFiles(db, s, cands, opts.readFiles !== false);
  const skipped = await skippedLastMonth(db, today, cands);
  // A relevant file is brought in as a note of its own, so it is read with the notes and shown with them.
  const fileNotes = (c: Candidate): NoteLite[] => (files.get(keyOf(c)) ?? []).filter((f) => f.relevant)
    .map((f) => ({ at: String(f.at), category: 'Attachment', text: `${f.name}: ${f.summary}`.slice(0, 600) }));
  const notesOf = (c: Candidate) => [...fileNotes(c), ...c.notes].sort((a, b) => String(b.at).localeCompare(String(a.at)));

  const { readings, error } = s.ai_on
    ? await readNotes(db, today, await withCalls(db, today, cands.map((c) => ({ key: keyOf(c), location_id: c.location_id, tenant_id: c.tenant_id, notes: notesOf(c) }))))
    : { readings: new Map(), error: undefined };

  const rows = cands.map((c) => {
    const key = keyOf(c);
    const ai = readings.get(key) ?? null;
    const aiPromise = ai?.promise_date ? { date: ai.promise_date, amount: ai.promise_amount, text: ai.promise_what || ai.summary,
      noted_on: ai.promise_noted_on ?? null, full: Boolean(ai.promise_full) && ai.promise_amount == null } : null;
    // Every promise in the three months, checked against what was actually paid.
    const filePromises = (files.get(key) ?? []).map((f) => filePromise(f)).filter((p): p is Promise_ => Boolean(p));
    const check = (p: Promise_) => checkPromise(p, c.payments ?? [], today, c.ledger);
    /* A letter's promise (a program's check on the way) is a reason to wait until its date, while
       the money has not come in. Before Dec 2026 it was only listed, never waited on, so 100-312's
       assistance letter "check to follow within 15-30 business days" still suggested a NTQ.
       A promise whose exact amount has come in is done, wherever it was read: no reason to wait. */
    const done = (p: Promise_ | null) => promiseCameIn(p, c.payments ?? [], today, c.ledger);
    const fileOpen = filePromises.filter((p) => p.date && p.date >= today && check(p).status !== 'kept')
      .sort((a, b) => b.date!.localeCompare(a.date!))[0] ?? null;
    const aiNow = aiPromise && aiPromise.date! >= addDays(today, -3) && !done(aiPromise) ? aiPromise : null;
    const promise = aiNow ?? (done(c.promise) ? null : c.promise) ?? fileOpen;
    const checks = distinctPromises([...(c.promises ?? []), ...(aiPromise ? [aiPromise] : []), ...filePromises])
      .map(check)
      .sort((a, b) => String(b.date ?? b.noted_on ?? '').localeCompare(String(a.date ?? a.noted_on ?? '')));
    // Paid late counts too: a promise kept after its date was not kept (owner, Nov 2026); but only
    // since the last promise kept (owner, Dec 2026: brokenSinceKept).
    const broken = brokenSinceKept(checks);
    const life = lifeOf(ai, c.life);
    const rec = recommend({ rent: c.rent, owed: c.owed, paidThisMonth: c.paid_this_month,
      onTime6: c.on_time_6, doNotNtq: c.do_not_ntq, promise, inCase: inCase.has(key),
      rmEvictionSince: c.rm_eviction ? c.rm_eviction.start_on ?? '' : null, threshold: Number(s.paid_threshold ?? 1000),
      broken, section8: c.s8_tenant, life, movedIn: c.move_in }, today);
    const { notes, rm_open_eviction, unit_id, rm_property_id: _p, manager, promises, payments, files: _f, past_review, ledger, life: _l, move_in: _m, ...rest } = c;
    return {
      ...rest, promise, ai, notes: notesOf(c).slice(0, 40),
      // Rent Manager's UnitID, kept so the case can be joined to its unit and placed in its part (owner, Dec 15 2026).
      rm_unit_id: unit_id ?? null,
      // From Rent Manager only: the unit's Property Manager field, else the property's manager.
      manager_name: manager ?? null,
      in_case: inCase.has(key),
      recommendation: rec.action, rec_reason: rec.reason,
      rec_wait_until: rec.waitUntil,
      promise_checks: checks, attachments: files.get(key) ?? [], skipped_before: skipped.get(key) ?? null,
      life_event: life,
      // Listed by this read: back on the list if an earlier read had taken them off.
      left_on: null, left_reason: null,
      refreshed_at: new Date().toISOString(),
    };
  });
  return { rows, aiError: [error, stopped ? `files not read: ${stopped}` : null].filter(Boolean).join(' · ') || undefined };
}

/** The model's reading of a death, a move-out or a notice, else the rule's. */
function lifeOf(ai: any, byRule: LifeEvent | null | undefined): LifeEvent | null {
  if (ai?.life_event && ai.life_event !== 'none') {
    return { kind: ai.life_event, noted_on: ai.life_event_noted_on ?? null, on: ai.life_event_on ?? null, text: ai.summary ?? '' };
  }
  // The model said none: a rule's death or move-out still stands only if the model was not asked.
  return ai ? (byRule?.kind === 'notice_to_vacate' ? byRule : null) : byRule ?? null;
}

/**
 * Rent Manager properties marked not managed (`active = false`, owner Dec 15 2026: Hartford Towers), as
 * "location:PropertyID": left out of the read the way Setup's left-out properties are, so nobody at them
 * is reviewed, rechecked or counted. From the one property foundation, not a list of Collections' own.
 */
async function notManaged(db: Db, f?: Foundation): Promise<string[]> {
  f ??= await loadPropertyFoundation(db);
  return f.properties.filter((p) => !p.active && !p.isPart && p.locationId != null && p.rmPropertyId != null)
    .map((p) => `${p.locationId}:${p.rmPropertyId}`);
}

/** Reads every location for one run. A location Rent Manager would not give up is named, not hidden. */
async function pullAll(db: Db, settings: CollectionsSettings, today: string, kind: ReviewKind | 'both') {
  const f = await loadPropertyFoundation(db);
  const s = { ...settings, excluded_properties: [...(settings.excluded_properties ?? []), ...await notManaged(db, f)] };
  const names = await locationNames();
  const cands: Candidate[] = [];
  const failed: string[] = [];
  const failedIds: number[] = [];
  await withRm(async (rm) => {
    for (const loc of s.location_ids) {
      try { cands.push(...await pullLocation(rm, loc, names.get(loc) ?? `Location ${loc}`, s, today, undefined, kind)); }
      catch (e: any) { failed.push(`${names.get(loc) ?? loc}: ${e?.message ?? e}`); failedIds.push(loc); }
    }
  }, { patient: true });
  /* A unit left out of Collections (module_exclusions; owner, Dec 21 2026: a condo unit Nova neither owns nor
     manages, where it only collects the HOA fee and can never issue an NTQ) is never listed. */
  return { cands: cands.filter((c) => !unitLeftOut(f, c)), failed, failedIds };
}

/**
 * One month's run: the 15th's review (`regular`), or the Section 8 run the weekday after
 * (`section8`), where every tenant goes to the attorney as an intake. A second read
 * refreshes the figures and keeps every decision. Anyone no longer on the list (paid, an
 * open case, evicted) and not yet decided leaves it.
 */
export async function pullReview(db: Db, opts: { today?: string; by?: string | null; kind?: ReviewKind } = {}) {
  const today = opts.today ?? todayNY();
  const kind: ReviewKind = opts.kind ?? 'regular';
  const s = await loadSettings(db);
  const { cands: all, failed, failedIds } = await pullAll(db, s, today, kind);

  const month = monthStart(today);
  const { data: cycle, error: ce } = await db.from('collections_cycles')
    .upsert({ month, kind, pulled_at: new Date().toISOString(), pulled_by: opts.by ?? null,
      tenant_count: all.length, note: failed.length ? failed.join(' · ').slice(0, 500) : null },
      { onConflict: 'month,kind' }).select('id').single();
  if (ce) throw new Error(ce.message);

  const { rows: built, aiError } = await toRows(db, s, today, all);
  /* A tenant with an open case in the portal is already in the process: not on the list (Nov 2026).
     Nor one whose case was closed this month by a decision (paid, withdrawn, a check on the way):
     the month's NTQ was already decided for them (owner, Nov 2026: Paige Gentry, 100-312, closed
     Nov 25, was put straight back on the list by the next read). A NTQ that ran out, or one closed
     to be issued again, does not keep the tenant off. */
  const closedNow = await closedThisMonth(db, today);
  const rows = built.filter((r) => !r.in_case && !closedNow.has(keyOf(r)));
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from('collections_reviews')
      .upsert(rows.slice(i, i + 200).map((r) => ({ ...r, cycle_id: cycle.id })),
        { onConflict: 'cycle_id,location_id,tenant_id' });
    if (error) throw new Error(error.message);
  }
  /* Tenants this read did not list leave the list: paid down, an open case, evicted, moved to
     the Section 8 run. Whatever was decided (a skip, a wait) — only a NTQ or an intake, which
     made a case, stays as it is. Nothing is deleted: the row keeps its history and says why it
     left (Nov 2026: tenants who paid between the morning read and the review stayed listed).
     A location that failed to read keeps its rows as they were. */
  const keep = new Set(rows.map((r) => keyOf(r)));
  const caseOf = new Set(built.filter((r) => r.in_case).map((r) => keyOf(r)));
  const { data: before } = await db.from('collections_reviews').select('id, location_id, tenant_id, decision, left_on')
    .eq('cycle_id', cycle.id).is('left_on', null);
  const gone = (before ?? []).filter((r: any) => !keep.has(keyOf(r)) && !failedIds.includes(r.location_id)
    && !['ntq', 'intake'].includes(r.decision));
  let removed = 0;
  for (const r of gone) {
    const why = caseOf.has(keyOf(r)) ? 'has an open case' : closedNow.has(keyOf(r)) ? `case closed ${fmtDay(closedNow.get(keyOf(r))!)} this month`
      : 'no longer owes enough to be listed, or is past the review in Rent Manager';
    const { data: upd } = await db.from('collections_reviews').update({ left_on: today, left_reason: why, wait_until: null })
      .eq('id', r.id).is('left_on', null).select('id');
    if (upd?.length) {
      removed++;
      await event(db, { review_id: r.id, kind: 'recheck', text: `Left the list on the read of ${fmtDay(today)}: ${why}` });
    }
  }
  const { count: listed } = await db.from('collections_reviews').select('id', { count: 'exact', head: true }).eq('cycle_id', cycle.id);
  if (listed != null) await db.from('collections_cycles').update({ tenant_count: listed }).eq('id', cycle.id);
  return { cycleId: cycle.id as string, kind, count: rows.length, failed, aiError, removed,
    ntq: rows.filter((r) => r.recommendation === 'ntq').length,
    intake: rows.filter((r) => r.recommendation === 'intake').length,
    wait: rows.filter((r) => r.recommendation === 'wait').length };
}

/** Tenants whose portal case was closed this month by a decision, with the day: kept off this month's review. */
export async function closedThisMonth(db: Db, today: string): Promise<Map<string, string>> {
  const { data } = await db.from('collections_cases_seen').select('location_id, tenant_id, closed_on, outcome')
    .eq('status', 'closed').gte('closed_on', monthStart(today)).not('outcome', 'in', '(expired,reissued)');
  return new Map((data ?? []).map((c: any) => [keyOf(c), c.closed_on]));
}

/**
 * What the next review would list if it ran now: the same Rent Manager read and the same
 * suggestion rules, saved only as a preview, Section 8 tenants marked. Nothing is decided,
 * no review is created and nothing is written to Rent Manager. Notes and files are not read
 * by AI here (that costs money); the real run reads them and may turn a suggestion to Wait.
 */
export async function previewReview(db: Db, by: string | null) {
  const today = todayNY();
  const s = await loadSettings(db);
  const { cands, failed } = await pullAll(db, s, today, 'both');
  const { rows: built } = await toRows(db, { ...s, ai_on: false }, today, cands, { readFiles: false });
  // Everything the suggestion was based on, so a person can see why.
  const keep = built.filter((r) => !r.in_case).map(({ ai, refreshed_at, ...r }: any) => r);
  await db.from('collections_previews').delete().lt('run_at', new Date(Date.now() - 7 * 86400_000).toISOString());
  const { data, error } = await db.from('collections_previews').insert({ run_by: by, rows: keep, failed }).select('id').single();
  if (error) throw new Error(error.message);
  return { id: data.id as string, count: keep.length, failed };
}

/** Tenants whose wait is over: read again, and put back in front of a person. */
export async function recheckDue(db: Db, today: string) {
  const { data: due } = await db.from('collections_reviews').select('*')
    .eq('decision', 'wait').is('left_on', null).lte('wait_until', today).limit(300);
  if (!due?.length) return { rechecked: 0, cleared: 0 };
  const s = await loadSettings(db);
  const names = await locationNames();
  const byLoc = new Map<number, any[]>();
  for (const r of due) byLoc.set(r.location_id, [...(byLoc.get(r.location_id) ?? []), r]);

  const fresh: Candidate[] = [];
  await withRm(async (rm) => {
    for (const [loc, rs] of byLoc) {
      fresh.push(...await pullLocation(rm, loc, names.get(loc) ?? '', s, today, rs.map((r) => r.tenant_id)));
    }
  }, { patient: true });
  const { rows } = await toRows(db, s, today, fresh);

  let cleared = 0;
  for (const r of due) {
    const f = rows.find((x) => x.location_id === r.location_id && x.tenant_id === r.tenant_id);
    const c = fresh.find((x) => x.location_id === r.location_id && x.tenant_id === r.tenant_id);
    if (!f) continue;
    // Paid down, evicted or given a case while waiting: off the list, with the reason.
    const why = !qualifies(f.owed, f.rent, s.min_balance) ? `owes ${money(f.owed)}, below the line`
      : c?.past_review ? c.past_review : f.in_case ? 'has an open case' : null;
    if (why) cleared++;
    await db.from('collections_reviews').update({
      ...f, rechecks: (r.rechecks ?? 0) + 1, wait_until: null,
      ...(why ? { left_on: today, left_reason: why } : { decision: null }),
    }).eq('id', r.id);
    await event(db, { review_id: r.id, kind: 'recheck',
      text: why ? `Rechecked: ${why} — left the list` : `Rechecked: owes ${money(f.owed)}, back to decide` });
  }
  return { rechecked: due.length, cleared };
}

/* --------------------------------------------------------------- cases */

/** The open cases, by the one loader (lib/collections loadOpenCases). */
export const openCases = (db: Db): Promise<any[]> => loadOpenCases(db);

/** Every open case read again from Rent Manager: ticks, balance, quit date, audit. */
export async function refreshCases(db: Db, today: string, onlyId?: string, until?: number) {
  const s = await loadSettings(db);
  // One case asked for by name is read whatever its status: a closed case still shows its put-back ticks.
  const cases = onlyId
    ? ((await db.from('collections_cases_seen').select('*').eq('id', onlyId)).data ?? [])
    : await openCases(db);
  if (!cases.length) return { refreshed: 0, audited: 0 };
  const byLoc = new Map<number, any[]>();
  for (const c of cases) byLoc.set(c.location_id, [...(byLoc.get(c.location_id) ?? []), c]);

  let audited = 0;
  await withRm(async (rm) => {
    for (const [loc, cs] of byLoc) {
      const facts = await refreshLocationCases(rm, loc, s, today, cs.map((c) => ({
        tenant_id: c.tenant_id, approved_on: c.approved_on, issued_on: c.issued_on,
        sent_marshal_on: c.sent_marshal_on, rm_eviction_id: c.rm_eviction_id,
        notes_from: c.prequit_sent_on ?? (c.quit_on ? addDays(c.quit_on, -s.prequit_days) : c.approved_on),
      })));
      for (const c of cs) {
        const f = facts.get(c.tenant_id);
        if (!f) continue;
        const patch: Record<string, any> = {
          // Rent only when Rent Manager has one: c.rent is hidden (null) from someone without Balances and ledger.
          owed_now: f.owed, ...(f.rent ? { rent: f.rent } : {}), refreshed_at: new Date().toISOString(),
          // A case opened before the unit was kept gets it from the morning read (2027-01-26-collections-unit-parts.sql).
          ...(!c.rm_unit_id && f.unit_id ? { rm_unit_id: f.unit_id } : {}),
          auto: { ...(c.auto ?? {}), ...f.auto, paid: f.owed <= 0,
            // A served NTQ uploaded in the portal counts as much as one found in RM.
            served_ntq: f.auto.served_ntq || c.signed_ntq?.source === 'portal',
            served_doc_on: f.served_doc_on ?? (c.signed_ntq?.source === 'portal' ? c.signed_ntq.uploaded_on : null),
            paid_since_ntq: f.paidSince, last_paid_on: f.lastPaidOn, history_notes: f.history, rm_stage: f.rm_stage, rm_eviction_closed: f.rm_eviction_closed,
            ntq_checked: c.signed_ntq?.ok ?? false },
        };
        // Letters RM printed and saved in history; a new file clears the "printed" mark.
        const keep = (k: 'ntq' | 'reinstatement') => {
          const now = f.letters?.[k] ?? null; const was = c.letters?.[k];
          if (was?.source === 'portal') return was;   // made by the portal: it stays
          return now && was && was.file_id === now.file_id ? { ...now, printed_at: was.printed_at ?? null } : now;
        };
        patch.letters = { ntq: keep('ntq'), reinstatement: keep('reinstatement') };
        // An intake's eviction start is not a NTQ Nova issued: the attorney's dates are theirs.
        if (!c.issued_on && f.issued_on && !c.intake) {
          patch.issued_on = f.issued_on; patch.rm_eviction_id = f.rm_eviction_id;
          await event(db, { case_id: c.id, kind: 'auto', text: `Rent Manager shows the NTQ issued ${fmtDay(f.issued_on)}` });
        }
        // The served NTQ, read once per file: signed, the marshal's return and its date.
        if (c.signed_ntq?.source === 'portal') { /* uploaded in the portal: already read */ }
        else if (f.served_doc && f.served_doc.url && c.signed_ntq?.file_id !== f.served_doc.file_id && s.ai_on) {
          try {
            const r = await readSignedNtq(db, f.served_doc.url, c.id);
            const ok = r.is_ntq && r.signed && r.marshal_return;
            patch.signed_ntq = { ...r, ok, file_id: f.served_doc.file_id, note_id: f.served_doc.note_id, uploaded_on: f.served_doc.uploaded_on,
              title: f.served_doc.title, read_at: new Date().toISOString() };
            patch.auto.ntq_checked = ok;
            await event(db, { case_id: c.id, kind: 'auto', text: ok
              ? `Served NTQ checked: signed, served ${fmtDay(r.served_on)}`
              : `Signed NTQ in RM is not complete: ${r.problems || 'see the case'}` });
            /* The date is read off a scan by the model, and it starts a clock: the quit date,
               the reminder, and in time the case expiring and its eviction closing in Rent
               Manager. So it is taken only when it is a real date that can be true — on or
               after the NTQ was issued, and not in the future. Anything else is left for a
               person to enter. */
            const served = String(r.served_on ?? '');
            const from = c.issued_on ?? c.approved_on ?? null;
            const plausible = /^\d{4}-\d{2}-\d{2}$/.test(served) && !Number.isNaN(Date.parse(`${served}T12:00:00Z`))
              && served <= today && (!from || served >= from);
            if (served && !c.served_on && plausible) {
              patch.served_on = served;
              await event(db, { case_id: c.id, kind: 'auto', text: `Served date ${fmtDay(served)} read from the marshal's return` });
            } else if (served && !c.served_on) {
              await event(db, { case_id: c.id, kind: 'auto',
                text: `A served date of “${served.slice(0, 20)}” was read from the marshal's return but cannot be right `
                  + '(before the NTQ was issued, or in the future). Enter the served date by hand.' });
            }
          } catch (e: any) {
            patch.signed_ntq = { ok: false, file_id: f.served_doc.file_id, note_id: f.served_doc.note_id, uploaded_on: f.served_doc.uploaded_on,
              title: f.served_doc.title, problems: String(e?.message ?? e).slice(0, 200), read_at: new Date().toISOString() };
          }
        } else if (f.served_doc && !c.signed_ntq) {
          patch.signed_ntq = { ok: false, file_id: f.served_doc.file_id, note_id: f.served_doc.note_id, uploaded_on: f.served_doc.uploaded_on,
            title: f.served_doc.title, problems: 'Not read yet' };
        }
        const q = quitDate({ ...c, ...patch }, s, c.quit_overridden);
        if (q !== c.quit_on) patch.quit_on = q;
        const st = stageOf({ ...c, ...patch } as CaseRow, s, caseDay(c, today));
        if (st === 'quit_review' || st === 'attorney_prep') {
          const a = auditOutreach(f.notesSince, f.owed);
          // Telebroad's own log of the same days, shown beside the notes. The rule stays: only notes count.
          const from = c.prequit_sent_on ?? (c.quit_on ? addDays(c.quit_on, -s.prequit_days) : c.approved_on);
          const { data: tbCalls } = await (await callsDb(db)).from('collections_calls').select('direction, status, talk_sec, at')
            .eq('location_id', c.location_id).eq('tenant_id', c.tenant_id).gte('at', from);
          const outCalls = (tbCalls ?? []).filter((x: any) => x.direction === 'out');
          (a as any).phone = { office_calls: outCalls.length, answered: outCalls.filter((x: any) => /answer/i.test(x.status) && x.talk_sec > 0).length,
            tenant_calls: (tbCalls ?? []).filter((x: any) => x.direction === 'in').length,
            unlogged: Math.max(0, outCalls.length - a.calls) };
          patch.audit = a; patch.audit_ok = a.ok; patch.audit_at = new Date().toISOString();
          if (!c.audit_at) audited++;
        }
        /* The server's client: owed now and rent come from Rent Manager, and the database lets a
           signed-in session write them only with Edit on Balances and ledger
           (2026-11-20-collections-balance-writes.sql). The case was read with the caller's own client. */
        await (supabaseAdmin() ?? db).from('collections_cases').update(patch).eq('id', c.id);
      }
    }
  }, { patient: true, until });
  return { refreshed: cases.length, audited };
}

/* -------------------------------------------------------------- emails */

export const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');

/**
 * The collections email: Nova's dark header (the logo is made for it), a clear
 * heading, a table that reads at a glance, and — only for people who use the
 * portal — a button into it.
 */
/** One table in the portal's emails. */
export function mailTable(head: string[], rows: string[][]) {
  const th = head.map((h, i) => `<th align="left" style="padding:10px 12px;font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;
    color:#8a7a6e;font-weight:700;background:#faf7f2;border-bottom:1px solid #ece5da;${i === 0 ? 'border-top-left-radius:8px;' : ''}">${h}</th>`).join('');
  const tr = rows.map((r, ri) => `<tr>${r.map((c, ci) => `<td style="padding:11px 12px;font-size:13.5px;color:#241408;line-height:1.4;
    border-bottom:1px solid #f1ece4;${ci === 0 ? 'font-weight:600;' : ''}${ri % 2 ? 'background:#fdfcfa;' : ''}">${c}</td>`).join('')}</tr>`).join('');
  return rows.length ? `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;
    border:1px solid #ece5da;border-radius:8px;overflow:hidden;margin:4px 0 6px">${th ? `<tr>${th}</tr>` : ''}${tr}</table>` : '';
}

export function mailHtml(heading: string, intro: string, head: string[], rows: string[][], after = '',
  opts: { cta?: { label: string; href: string } | null; eyebrow?: string } = {}) {
  const table = mailTable(head, rows);
  const cta = opts.cta ? `<table cellpadding="0" cellspacing="0" style="margin:22px 0 4px"><tr><td style="background:#8a6a22;border-radius:8px">
    <a href="${opts.cta.href}" style="display:inline-block;padding:12px 22px;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px">${opts.cta.label}</a></td></tr></table>` : '';
  return `<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f0ea;padding:28px 12px;font-family:'Source Sans 3',Segoe UI,Arial,sans-serif">
  <tr><td align="center">
    <table width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#ffffff;border:1px solid #e9e2d6;border-radius:12px;overflow:hidden">
      <tr><td style="background:#240c04;padding:20px 28px">
        <table width="100%" cellpadding="0" cellspacing="0"><tr>
          <td><img src="cid:novalogo" alt="Nova Management" width="160" style="display:block;border:0;width:160px;height:auto" /></td>
          <td align="right" style="color:#d9b75a;font-size:11px;letter-spacing:.14em;text-transform:uppercase;font-weight:700">${opts.eyebrow ?? 'Collections'}</td>
        </tr></table>
      </td></tr>
      <tr><td style="padding:28px 28px 8px">
        <h1 style="margin:0 0 10px;font-size:21px;line-height:1.3;color:#240c04;font-weight:600">${heading}</h1>
        <p style="margin:0 0 18px;font-size:14.5px;line-height:1.6;color:#4a352b">${intro}</p>
        ${table}${after}${cta}
      </td></tr>
      <tr><td style="padding:18px 28px 22px;font-size:11.5px;color:#8a7a6e;border-top:1px solid #f2ede5">Nova Management &middot; Collections</td></tr>
    </table>
  </td></tr>
</table>`;
}

const pill = (text: string, bg: string, fg: string) =>
  `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${bg};color:${fg};font-size:11.5px;font-weight:700">${text}</span>`;

/**
 * Whether these recipients may get links into the portal: only when every one of them has an active
 * portal login that can open a Collections page. Anyone else (a supervisor or PM without a login,
 * the marshal, the attorney) gets the email without links. The database answers (portal_readers,
 * scripts/sql/2026-11-25-permissions-portal-readers.sql), with the same rules as everything else;
 * if it can't, no links.
 */
export async function portalReaders(db: Db, recipients: string): Promise<boolean> {
  const list = recipients.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter((x) => x.includes('@'));
  if (!list.length) return false;
  // Asked by the server only: who has a login is not for any signed-in person to look up (review L1).
  const { data, error } = await (supabaseAdmin() ?? db).rpc('portal_readers', { p_emails: list, p_module: 'collections' });
  return !error && data === true;
}

/** Sends an email once, really once (lib/collections-once.ts). */
export { once };

export const reviewSubject = (count: number, kind: ReviewKind = 'regular') => kind === 'section8'
  ? `Section 8 run is ready — ${count} tenants for an attorney intake` : `Collections review is ready — ${count} tenants`;
/** The 15th (or the Section 8 run the weekday after): the list is ready. */
export function reviewEmail(r: { count: number; ntq: number; wait: number; intake?: number; kind?: ReviewKind; failed?: string[] }, origin: string, links = true) {
  /* A location Rent Manager would not give up is said here: the list below is short by
     everyone in it, and "the review is ready" on its own would never say so. */
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const short = r.failed?.length
    ? ` <b style="color:#a23b2a">Not read, so its tenants are missing from this review:</b> ${r.failed.map((f) => esc(f).slice(0, 160)).join('; ')}.`
    : '';
  if (r.kind === 'section8') {
    return mailHtml(r.failed?.length ? 'The Section 8 run is ready — with a location missing' : 'The Section 8 run is ready',
      `Rent Manager was read this morning. <b>${r.count}</b> Section 8 tenants owe more than a month of their own rent. Nova does not serve them a NTQ: each one goes to the attorney as an intake.${short}`,
      ['Suggested', 'Tenants'], [['Attorney intake', String(r.intake ?? 0)], ['Wait', String(r.wait)]], '',
      { cta: links ? { label: 'Open the Section 8 run', href: `${origin}/collections/review?run=section8` } : null });
  }
  return mailHtml(r.failed?.length ? 'The monthly review is ready — with a location missing' : 'The monthly review is ready',
    `Rent Manager was read this morning. <b>${r.count}</b> tenants owe more than a month’s rent (without Section 8). The review starts this month’s NTQs.${short}`,
    ['Suggested', 'Tenants'], [['NTQ', String(r.ntq)], ['Wait', String(r.wait)]], '',
    { cta: links ? { label: 'Open the review', href: `${origin}/collections/review` } : null });
}

export const owesCheckSubject = (day: string) => `Collections: check who still owes this month (the ${Number(day.slice(8, 10))}th)`;
/**
 * The 11th and the 14th (owner, Dec 15 2026): the supervisor goes through who still has this month's rent
 * open on Performance, so the PMs call them before the monthly review. The list itself lives on the
 * page (one place, so the email and the page never disagree); the button opens it narrowed to open rent.
 */
export function owesCheckEmail(day: string, origin: string, links = true) {
  return mailHtml('Who still owes this month',
    `This is the ${Number(day.slice(8, 10))}th’s check: please go through the tenants who still have this month’s rent open on Performance › Who still owes, and have each PM call theirs before the monthly review. Switch the list to “Open charges from this month” to see every charge, not only rent.`,
    [], [], links ? '' : '<p style="font-size:13px;color:#4a352b">Open Collections › Performance in the portal to see the list.</p>',
    { cta: links ? { label: 'Open who still owes', href: `${origin}/collections/performance?owes=rent` } : null });
}

export const digestSubject = (n: number) => `Collections today — ${n} to do`;
/**
 * Weekday mornings: what is due today or late — each name opens its case. Sorted into three
 * lists (owner, Nov 2026): NTQ cases, legal cases, and stipulations, each by due date.
 */
export function digestEmail(due: Array<{ c: any; n: any; st?: StageKey }>, origin: string, links = true) {
  const late = due.filter((x) => x.n.late).length;
  const groups: Array<[DigestGroup, string]> = [['ntq', 'NTQ'], ['legal', 'Legal'], ['stip', 'Stipulation']];
  const sections = groups.map(([g, title]) => {
    const mine = due.filter((x) => digestGroup(x.c, x.st ?? 'approved') === g)
      .sort((a, b) => String(a.n.due ?? '9').localeCompare(String(b.n.due ?? '9')));
    if (!mine.length) return '';
    const lateHere = mine.filter((x) => x.n.late).length;
    const path = g === 'ntq' ? 'cases' : 'court';
    return `<h2 style="margin:22px 0 8px;font-size:16px;color:#240c04;font-weight:600">${title} <span style="font-weight:400;color:#8a7a6e">(${mine.length}${lateHere ? `, ${lateHere} late` : ''})</span></h2>`
      + mailTable(['Tenant', 'Unit', 'Next', 'Due'], mine.map(({ c, n }) => [
        links && c.id ? `<a href="${origin}/collections/${path}/${c.id}" style="color:#8a6a22;text-decoration:none">${esc(c.name)}</a>` : esc(c.name),
        esc(`${c.property_short ?? ''} ${c.unit ?? ''}`),
        `${n.late ? pill('Late', '#fbe4df', '#a23b2a') + ' ' : ''}${esc(n.text)}`, fmtDay(n.due)]));
  }).join('');
  return mailHtml('Today in collections',
    `${due.length} case${due.length === 1 ? '' : 's'} need${due.length === 1 ? 's' : ''} something today${late ? `, <b style="color:#a23b2a">${late} late</b>` : ''}. NTQ, legal and stipulation cases are listed apart; each line is one case and its next step.`,
    [], [], sections, { cta: links ? { label: 'Open collections', href: `${origin}/collections` } : null });
}

export const prequitSubject = (n: number) => `Collections: last calls before the quit date (${n})`;

/** The pre-quit call list, grouped by PM, with what to say. */
export function prequitEmail(cases: any[], origin: string, links = true) {
  const rows = [...cases].sort((a, b) => String(a.manager_name).localeCompare(String(b.manager_name)))
    .map((c) => [esc(c.manager_name ?? '—'),
      links && c.id ? `<a href="${origin}/collections/cases/${c.id}" style="color:#8a6a22;text-decoration:none">${esc(c.name)}</a>` : esc(c.name),
      esc(`${c.property_short ?? ''} ${c.unit ?? ''}`), money(c.owed_now ?? c.balance_at_ntq), fmtDay(c.quit_on)]);
  const script = `<div style="margin:18px 0 0;padding:14px 16px;background:#faf7f2;border:1px solid #ece5da;border-radius:8px">
    <div style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#8a6a22;font-weight:700;margin:0 0 6px">What the PMs say</div>
    <ol style="margin:0;padding-left:18px;color:#4a352b;font-size:13.5px;line-height:1.6">${PREQUIT_SCRIPT.map((l) => `<li>${esc(l)}</li>`).join('')}</ol>
    <p style="margin:8px 0 0;font-size:12.5px;color:#8a7a6e">The calls are checked on the quit date, from the history notes.</p></div>`;
  return mailHtml(`Last calls before the quit date`,
    `Please have each property manager call every tenant below before their quit date (${cases.length} tenant${cases.length === 1 ? '' : 's'}).`,
    ['PM', 'Tenant', 'Unit', 'Owes', 'Quit date'], rows, script,
    { cta: links ? { label: 'Open in the portal', href: `${origin}/collections/cases` } : null });
}

export async function sendPrequit(db: Db, today: string, origin: string, opts: { dryRun?: boolean; ids?: string[] } = {}) {
  const s = await loadSettings(db);
  // A test case's call list goes only to the person testing (sendPrequitNow), never in the real email.
  // A tenant who owes nothing is not called (owner, Nov 2026): never on the list.
  const owes = (c: any) => Number(c.owed_now ?? 1) > 0;
  const cases = (await openCases(db)).filter((c) => owes(c) && (opts.ids ? opts.ids.includes(c.id) && !c.is_test
    : !c.is_test && !c.prequit_sent_on && stageOf(c, s, today) === 'pre_quit'));
  if (!cases.length) return { sent: 0, reason: 'No one is due a last call.' };
  if (!s.supervisor_email) return { sent: 0, reason: 'No supervisor email in Setup.' };
  if (!mailerConfigured) return { sent: 0, reason: 'Email is not configured.' };
  if (opts.dryRun) return { sent: 0, reason: `Would send ${cases.length}` };
  const to = [s.supervisor_email, s.lead_email].filter(Boolean).join(', ');
  // Whoever Setup › People copies on the call list (owner, Dec 9 2026); links only if every one of them may open them.
  const cc = ccFor(s.email_cc, 'prequit', to);
  await sendMail(to, prequitSubject(cases.length), prequitEmail(cases, origin, await portalReaders(db, [to, cc].filter(Boolean).join(', '))), [], cc);
  for (const c of cases) {
    await db.from('collections_cases').update({ prequit_sent_on: today }).eq('id', c.id);
    await event(db, { case_id: c.id, kind: 'prequit', text: `Call list sent to ${s.supervisor_email}${cc ? `, copied to ${cc}` : ''}` });
  }
  return { sent: cases.length };
}

/**
 * What the lead's morning email lists: what needs a person today, by the one sorting Collections today,
 * Home and the menu use (lib/collections casesToday and digestItems), so all four say the same number.
 */
export async function digestDue(db: Db, today: string): Promise<DigestItem[]> {
  const s = await loadSettings(db);
  return digestItems(casesToday(await loadOpenCases(db), s, today), s, today);
}

/* ---------------------------------------------------------- phone calls */

/**
 * Reads phone calls for the tenants that need them: every open case each day,
 * then the review's undecided tenants every other day, largest balance first —
 * a capped number a run, so the morning job stays short. Tenants with new
 * call summaries get their review re-read.
 *
 * The cases read longest ago go first. They came in no order until Dec 23 2026, and with more open cases than
 * the day's number some had not been read since mid November, and some never.
 *
 * `morning` (the scheduled run) stops at its time and leaves the AI's reading of the calls to the end of the
 * morning (`readNewCalls`), after the emails; a person's button does it all at once.
 */
export async function syncDueCalls(db: Db, today: string, cap: number, only?: { kind: 'case' | 'review'; id: string },
  morning?: { until: number }) {
  const s = await loadSettings(db);
  const picks: { kind: 'case' | 'review'; id: string; location_id: number; tenant_id: number; since: string }[] = [];
  if (only) {
    const t = only.kind === 'case' ? 'collections_cases' : 'collections_reviews';
    const { data } = await db.from(t).select('*').eq('id', only.id).single();
    if (data) picks.push({ kind: only.kind, id: data.id, location_id: data.location_id, tenant_id: data.tenant_id,
      since: only.kind === 'case' ? addDays(data.approved_on, -30) : addDays(today, -NOTE_DAYS) });
  } else {
    const { data: cases } = await db.from('collections_cases_seen').select('id, location_id, tenant_id, approved_on, calls_synced_at')
      .eq('status', 'open').or(`calls_synced_at.is.null,calls_synced_at.lt.${today}`).order('calls_synced_at', { ascending: true, nullsFirst: true });
    for (const c of cases ?? []) picks.push({ kind: 'case', id: c.id, location_id: c.location_id, tenant_id: c.tenant_id, since: addDays(c.approved_on, -30) });
    const { data: cyc } = await db.from('collections_cycles').select('id').eq('month', monthStart(today));
    if (cyc?.length) {
      const { data: revs } = await db.from('collections_reviews').select('id, location_id, tenant_id, calls_synced_at, owed')
        .in('cycle_id', cyc.map((c: any) => c.id)).eq('in_case', false).is('left_on', null).or('decision.is.null,decision.eq.wait')
        .or(`calls_synced_at.is.null,calls_synced_at.lt.${addDays(today, -1)}`).order('owed', { ascending: false });
      for (const r of revs ?? []) picks.push({ kind: 'review', id: r.id, location_id: r.location_id, tenant_id: r.tenant_id, since: addDays(today, -NOTE_DAYS) });
    }
  }
  const batch = picks.slice(0, Math.max(1, cap));
  if (!batch.length) return { tenants: 0 };
  const byLoc = new Map<number, typeof batch>();
  for (const p of batch) byLoc.set(p.location_id, [...(byLoc.get(p.location_id) ?? []), p]);
  let calls = 0; let summaries = 0; const notes = new Set<string>();
  // Rent Manager only for the phone numbers, then its login is handed back: Telebroad takes minutes.
  const phones = new Map<number, Map<number, string[]>>();
  await withRm(async (rm) => {
    for (const [loc, ps] of byLoc) phones.set(loc, await tenantPhones(rm, loc, ps.map((p) => p.tenant_id)));
  }, { patient: !only, until: morning?.until });
  const reached: typeof batch = [];
  for (const [loc, ps] of byLoc) {
    const r = await syncCalls(db, phones.get(loc) ?? new Map(), loc, ps.map((p) => ({ tenant_id: p.tenant_id, since: p.since })), morning?.until);
    calls += r.calls; summaries += r.summaries; if (r.note) notes.add(r.note);
    const read = ps.filter((p) => r.done.includes(p.tenant_id));
    reached.push(...read);
    const now = new Date().toISOString();
    const caseIds = read.filter((p) => p.kind === 'case').map((p) => p.id);
    const revIds = read.filter((p) => p.kind === 'review').map((p) => p.id);
    if (caseIds.length) await db.from('collections_cases').update({ calls_synced_at: now }).in('id', caseIds);
    if (revIds.length) await db.from('collections_reviews').update({ calls_synced_at: now }).in('id', revIds);
  }
  const reviewIds = reached.filter((p) => p.kind === 'review').map((p) => p.id);
  const result = { tenants: reached.length, waiting: Math.max(0, picks.length - reached.length), calls, summaries, note: [...notes].join(' ') || undefined };
  if (morning) return { ...result, reread: summaries ? reviewIds : [] };
  // Each new transcript is read against the stage's script (rules, what was said, promises).
  if (s.ai_on) {
    const { reviewCalls } = await import('@/lib/collections-call-review');
    await reviewCalls(db, reached.filter((p) => p.kind === 'case').map((p) => p.id), only ? 15 : 40).catch(() => 0);
  }
  // New summaries change what the notes say: read those review tenants again.
  if (summaries && s.ai_on && reviewIds.length) await rereadReviews(db, today, reviewIds).catch(() => null);
  return result;
}

/**
 * The AI's reading of what the morning's calls brought: review tenants with new summaries, then the calls of the
 * cases read today against their stage's script. Returns false when it stopped at its time.
 */
async function readNewCalls(db: Db, today: string, state: MorningState, until: number): Promise<boolean> {
  if (!(await loadSettings(db)).ai_on) return true;
  if (state.reread?.length) {
    await rereadReviews(db, today, state.reread).catch(() => null);
    state.reread = [];
  }
  const { data } = await db.from('collections_cases_seen').select('id').eq('status', 'open').gte('calls_synced_at', today);
  const { reviewCalls } = await import('@/lib/collections-call-review');
  await reviewCalls(db, (data ?? []).map((c: any) => c.id), 40, until).catch(() => 0);
  return Date.now() < until;
}

/** Re-reads review rows with their notes and calls: the AI reading and the suggestion. */
async function rereadReviews(db: Db, today: string, ids: string[]) {
  const { data: rows } = await db.from('collections_reviews').select('*').in('id', ids).is('decision', null).is('left_on', null);
  if (!rows?.length) return;
  const items: { key: string; notes: any[] }[] = [];
  for (const r of rows) {
    const { data: calls } = await (await callsDb(db)).from('collections_calls').select('*').eq('location_id', r.location_id).eq('tenant_id', r.tenant_id)
      .gte('at', addDays(today, -NOTE_DAYS)).order('at', { ascending: false }).limit(15);
    items.push({ key: r.id, notes: [...callsAsNotes(calls ?? []), ...(r.notes ?? [])].sort((a, b) => String(b.at).localeCompare(String(a.at))) });
  }
  const { readings } = await readNotes(db, today, items);
  const s = await loadSettings(db);
  for (const r of rows) {
    const ai = readings.get(r.id);
    if (!ai) continue;
    const promise = ai.promise_date && ai.promise_date >= addDays(today, -3)
      ? { date: ai.promise_date, amount: ai.promise_amount, text: ai.promise_what || ai.summary, noted_on: ai.promise_noted_on ?? null } : r.promise;
    const broken = brokenSinceKept((r.promise_checks ?? []) as any[]);
    const life = lifeOf(ai, r.life_event);
    // A move-in skip is from Rent Manager's lease, not the notes: a new reading of the notes leaves it as it is.
    if (r.recommendation === 'skip' && /^Moved in /.test(String(r.rec_reason ?? ''))) {
      await db.from('collections_reviews').update({ ai, promise, life_event: life }).eq('id', r.id);
      continue;
    }
    const rec = recommend({ rent: Number(r.rent), owed: Number(r.owed), paidThisMonth: Number(r.paid_this_month), onTime6: r.on_time_6,
      doNotNtq: r.do_not_ntq, promise, inCase: r.in_case, threshold: Number(s.paid_threshold ?? 1000), broken, section8: Boolean(r.s8_tenant), life }, today);
    await db.from('collections_reviews').update({ ai, promise, life_event: life, recommendation: rec.action, rec_reason: rec.reason, rec_wait_until: rec.waitUntil }).eq('id', r.id);
  }
}

/* ---------------------------------------------------------- the morning */

/** The most the morning spends on Telebroad's calls (60 tenants took 2 minutes 40 on Dec 23 2026). */
const CALLS_MS = 100_000;

/**
 * Each part is a step (lib/collections-morning): a step starts only with its time left, what is finished is kept,
 * and the schedule's next call carries on. The time a step needs is what it has taken, with room.
 */
export async function runDaily(db: Db, opts: { origin: string; dryRun?: boolean; today?: string; startedAt?: number }) {
  const endsAt = (opts.startedAt ?? Date.now()) + MORNING_MS;
  const today = opts.today ?? todayNY();
  const out: Record<string, any> = { today };
  /* The morning writes to Rent Manager and sends mail on what Setup says. It runs on
     the saved settings or not at all — never on the built-in defaults. */
  const { data: saved, error: settingsError } = await db.from('collections_settings').select('*').maybeSingle();
  if (settingsError || !saved) {
    return { ...out, skipped: settingsError
      ? `The collections settings could not be read (${settingsError.message}). Nothing was run.`
      : 'No collections settings are saved yet. Nothing was run.' };
  }
  const s = await loadSettings(db);
  if (!s.automation_on) return { ...out, skipped: 'Automation is switched off in Setup.' };
  // A dry run keeps no record: it only works out what would be sent.
  const { state, save } = opts.dryRun
    ? { state: { done: [], started: [], tries: 1 } as MorningState, save: async () => {} } : await openMorning(db, today);
  const steps: MorningStep[] = [];
  /** A step whose answer is kept under its own name; its failure is `<error>Error`, which fails the call. */
  const errorKeys = new Map<string, string>();
  const step = (key: string, error: string, needMs: number, run: MorningStep['run'], optional = false) => {
    errorKeys.set(key, error); steps.push({ key, needMs, run, optional });
  };
  const readCalls = async (cap: number, until: number) => {
    const { reread, ...r }: any = await syncDueCalls(db, today, cap, undefined, { until });
    state.reread = [...(state.reread ?? []), ...(reread ?? [])];
    state.callsLeft = r.waiting ? Math.max(0, cap - r.tenants) : 0;
    return r;
  };
  const weekday = ![0, 6].includes(new Date(today + 'T12:00:00Z').getUTCDay());

  /* 1. The review, on its day: the 15th, or the Monday after when the 15th is a weekend (or a
        Friday, per Setup); then the Section 8 run the weekday after it. Each runs once, on its
        day or the first morning after it within three days. */
  const month = monthStart(today);
  const { data: cycles } = await db.from('collections_cycles').select('id, kind').eq('month', month);
  const has = (k: ReviewKind) => (cycles ?? []).some((c: any) => (c.kind ?? 'regular') === k);
  const runs: Array<[ReviewKind, string]> = [['regular', reviewDateFor(month, s)], ['section8', section8DateFor(month, s)]];
  for (const [kind, on] of runs) {
    const [name, error] = kind === 'regular' ? ['review', 'reviewError'] : ['section8', 'section8Error'];
    /* Its month's row is made before the tenants are read, so one begun this morning and cut off is run again
       though the row is there. */
    if ((has(kind) && !state.started.includes(name)) || today < on || today > addDays(on, 3) || opts.dryRun) continue;
    // About three and a half minutes in Dec 2026, so it has a call to itself.
    step(name, error, 230_000, async () => {
      const r = await pullReview(db, { today, kind });
      out[name] = r;
      if (r.failed.length) out[error] = `Not read: ${r.failed.join(' · ')}`.slice(0, 600);
      if (s.lead_email && mailerConfigured) {
        const cc = ccFor(s.email_cc, 'review', s.lead_email);
        const links = await portalReaders(db, [s.lead_email, cc].filter(Boolean).join(', '));
        await once(db, `${kind === 'regular' ? 'review' : 'review-s8'}:${month}`, s.lead_email, () => sendMail(s.lead_email!,
          reviewSubject(r.count, kind), reviewEmail(r, opts.origin, links), [], cc));
      }
    });
  }

  // 2–3. Waits that are over; every open case read fresh.
  if (!opts.dryRun) {
    /* Tenants whose wait is over come back to decide only on a NTQ day: the review day (the 15th)
       or the last Monday of the month (owner, Nov 2026: NTQs go out twice a month so the marshals
       are not swamped and new cases do not come in every day). A wait that ended in between waits
       for the next NTQ day. */
    if (isDecisionDay(today, s)) {
      step('recheck', 'recheckError', 100_000, async () => { out.recheck = await recheckDue(db, today); });
    } else out.recheck = { skipped: 'not a NTQ day (the review day or the last Monday)' };
    step('holds', 'holdsError', 15_000, async () => {
      /* A hold that ended: said once in the case's history. The hold's date stays on the case: a
         step that fell due while it was held is due from the day it came back, not late (owner,
         Nov 2026: a case pushed off for a reason is not late). Until Nov 2026 the date was cleared
         here, and the case came back already late on its old date. */
      const { data: holds } = await db.from('collections_cases_seen').select('id, hold_until, checks').eq('status', 'open').lte('hold_until', today);
      for (const h of holds ?? []) {
        if (h.checks?.hold_back === h.hold_until) continue;
        await db.from('collections_cases').update({ checks: { ...(h.checks ?? {}), hold_back: h.hold_until } }).eq('id', h.id);
        await event(db, { case_id: h.id, kind: 'hold', text: h.checks?.paid_close?.until === h.hold_until
          ? 'A week after the payment: close as paid if it did not come back'
          : h.checks?.paid_recheck?.until === h.hold_until
          ? 'The 11th: back to check the balance (paid after the NTQ)' : 'Hold date reached — back in the process' });
      }
    });
    // Any approved NTQ not yet issued (a bulk decision cut short, an RM hiccup) is issued now.
    step('issue', 'issueError', 60_000, async () => { out.issued = await issuePending(db, s, null, 'the morning run'); });
    step('expire', 'expireError', 40_000, async () => { out.expired = await expireCases(db, s, today); });
    step('lowBalance', 'lowBalanceError', 40_000, async () => { out.lowBalanceClosed = await closeLowBalanceEvictions(db, today); });
    // Stipulation payments that came due yesterday or before: checked in Rent Manager, missed ones flagged.
    step('stip', 'stipError', 40_000, async () => {
      const { checkStipPayments } = await import('@/lib/collections-stip'); out.stip = await checkStipPayments(db, { today });
    });
    // Stipulations not yet in the tenant's history in Rent Manager (saved before Dec 14 2026, or a post that failed).
    step('stipRm', 'stipRmError', 40_000, async () => {
      const { postMissingStipulations } = await import('@/lib/collections-stip-rm'); out.stipRm = await postMissingStipulations(db);
    });
    // Phone calls first, so the case read and its audit see them.
    step('calls', 'callsError', 60_000, async () => {
      // At most this long, leaving the cases, the payments and the emails theirs: the rest of the day's number is read after the emails.
      out.calls = await readCalls(s.calls_per_run ?? 60, Math.min(Date.now() + CALLS_MS, endsAt - 30_000));
    });
    step('cases', 'casesError', 60_000, async () => { out.cases = await refreshCases(db, today, undefined, endsAt); });
    // Online payments this month, checked against "this month's rent first", then fixed in RM.
    step('allocations', 'allocationsError', 80_000, async () => {
      const names = await locationNames();
      out.allocations = await scanAll(db, s.location_ids.map((l) => ({ id: l, name: names.get(l) ?? `Location ${l}` })),
        { refs: s.online_refs, s8: s.excluded_codes, lookback: s.alloc_lookback_days, until: endsAt });
      if (s.alloc_auto_fix !== false) {
        const { data: todo } = await db.from('collections_alloc_groups').select('*').eq('status', 'proposed');
        // No tenant's payments are started in the last 30 seconds: one under way is always finished.
        const res = await fixRows(db, todo ?? [], null, endsAt - 30_000);
        out.allocationsFixed = { fixed: res.filter((r) => r.ok).length, problems: res.filter((r) => !r.ok && !r.waits).length };
        // One that waits on an earlier month stays in To fix, and is planned again by the next check.
        return res.length === (todo ?? []).length;
      }
    });
  }

  // 4. The call list, three days before each quit date.
  step('prequit', 'prequitError', 20_000, async () => { out.prequit = await sendPrequit(db, today, opts.origin, { dryRun: opts.dryRun }); });

  // 6. One email to the lead of what is due.
  if (weekday && s.lead_email && mailerConfigured) step('digest', 'digestError', 20_000, async () => {
    const due = await digestDue(db, today);
    out.due = due.length;
    if (due.length && !opts.dryRun) {
      const cc = ccFor(s.email_cc, 'digest', s.lead_email);
      const links = await portalReaders(db, [s.lead_email, cc].filter(Boolean).join(', '));
      await once(db, `digest:${today}`, s.lead_email, () => sendMail(s.lead_email!,
        digestSubject(due.length), digestEmail(due, opts.origin, links), [], cc));
    }
  });

  // 7. The 11th and the 14th (or the Monday after): the supervisor checks who still owes this month.
  const owesDay = owesCheckFor(today);
  if (weekday && owesDay) {
    if (!s.supervisor_email) out.owesCheck = 'No supervisor email in Setup.';
    else if (!mailerConfigured) out.owesCheck = 'Email is not configured.';
    else if (!opts.dryRun) step('owesCheck', 'owesCheckError', 20_000, async () => {
      const cc = ccFor(s.email_cc, 'owes_check', s.supervisor_email);
      const links = await portalReaders(db, [s.supervisor_email, cc].filter(Boolean).join(', '));
      out.owesCheck = await once(db, `owes-check:${owesDay}`, s.supervisor_email, () => sendMail(s.supervisor_email!,
        owesCheckSubject(owesDay), owesCheckEmail(owesDay, opts.origin, links), [], cc)) ? 'sent' : 'already sent';
    });
  }

  // Last, after everything someone waits for: the rest of the day's calls, then the AI's reading of the new ones.
  // Unfinished, neither is a failure: who isn't reached is first tomorrow.
  if (!opts.dryRun) step('moreCalls', 'moreCallsError', 30_000, async () => {
    if (!state.callsLeft) return;
    out.moreCalls = await readCalls(state.callsLeft, endsAt - 25_000);
    return !state.callsLeft;
  }, true);
  if (!opts.dryRun) step('readCalls', 'readCallsError', 30_000, () => readNewCalls(db, today, state, endsAt - 25_000), true);

  const left = await runMorning(steps, state, { endsAt, save,
    onError: (key, e) => { out[errorKeys.get(key)!] = String(e?.message ?? e); }, outOfTime: (e) => e?.message === OUT_OF_TIME });
  if (left.length) out.left = left;
  const unfinished = leftOver(steps, left, state.tries);
  if (unfinished) out.leftError = unfinished;
  return out;
}
