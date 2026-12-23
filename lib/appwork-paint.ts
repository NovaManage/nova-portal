/**
 * Unit paints for a run (owner, Dec 8 2026): the painters' Paint tasks on AppWork's make-ready
 * board, as the board's read keeps them (compliance_mr_items, with each task's Cost and the card's
 * unit and Rent Manager unit type), priced from the unit type and coats, decided by a person, and
 * handed to the run's bills as the tubs are. Rules in lib/appwork-paint-core (npm run test:paint).
 *
 * The board's copy is read here, never changed: the make-ready board's tables are Compliance's.
 * Callers pass a client that may read them (the service-role client, after their own check of
 * Tubs and unit paints), and write the decisions (appwork_paint_jobs) with the person's own.
 *
 * Nothing shows and nothing is paid until a painter is chosen on the page (appwork_paint_painters).
 */

import {
  decidePaint, paintRatesFrom, samePaintUnitFlag, unitTypesIn, unitTypeIn, rmUnitTypeOf, withPaintAcceptances, paintBlocker, paintComment,
  isPaintCategory, woPaintItem, paintRef, type UnitType, type Coats, type PaintFlag, type PaintRates,
} from '@/lib/appwork-paint-core';
import { unitKey, nyDay, nyWhen } from '@/lib/appwork-tubs-core';
import { periodLabel } from '@/lib/payroll';
import { readAll } from '@/lib/supabase/read-all';
import { cachedTranslations, translateAll, type Translation } from '@/lib/translate';
import { fmtMoney } from '@/components/ui/format';

export const SETTING_PAINTERS = 'appwork_paint_painters';
export const SETTING_PAINT_SINCE = 'appwork_paint_since';
/** A run that takes paints finished after its period, and until which day (owner, Dec 8 2026: the first run
    of the paints took the ones finished in the days after it, once). JSON: { "<run id>": "YYYY-MM-DD" }. */
export const SETTING_PAINT_RUN_UNTIL = 'appwork_paint_run_until';

/** A painter: who the task is assigned to in AppWork (kind and id), by name; and their Fingercheck number, for the pay check. */
export type Painter = { kind: 'tech' | 'vendor' | 'admin'; id: number; name: string; fcNumber: string | null };

const readJson = (v: unknown) => { try { return JSON.parse(String(v ?? '')); } catch { return null; } };
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const usd = (iso: string) => `${String(iso).slice(5, 7)}/${String(iso).slice(8, 10)}/${String(iso).slice(0, 4)}`;
const money = (n: number) => fmtMoney(n);

export async function paintSettings(db: any) {
  const { data } = await db.from('payroll_settings').select('key, value').in('key', [SETTING_PAINTERS, SETTING_PAINT_SINCE, SETTING_PAINT_RUN_UNTIL]);
  const get = (k: string) => (data ?? []).find((r: any) => r.key === k)?.value ?? null;
  const list = readJson(get(SETTING_PAINTERS));
  const painters: Painter[] = (Array.isArray(list) ? list : []).filter((p: any) => ['tech', 'vendor', 'admin'].includes(p?.kind) && Number.isFinite(Number(p?.id)))
    .map((p: any) => ({ kind: p.kind, id: Number(p.id), name: String(p.name ?? '').trim(), fcNumber: p.fcNumber ? String(p.fcNumber).trim() : null }));
  const extra = readJson(get(SETTING_PAINT_RUN_UNTIL));
  const runUntil: Record<string, string> = {};
  if (extra && typeof extra === 'object') for (const [k, v] of Object.entries(extra)) if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) runUntil[k] = String(v);
  return { painters, since: String(get(SETTING_PAINT_SINCE) ?? '2026-12-01').slice(0, 10), runUntil };
}

/** AppWork's assign list, as the make-ready board last read it: who can be chosen as a painter. */
export async function assignList(db: any): Promise<Array<{ kind: Painter['kind']; id: number; name: string; role: string | null }>> {
  const { data } = await db.from('compliance_mr_state').select('people').eq('id', true).maybeSingle();
  return (Array.isArray(data?.people) ? data.people : []).filter((p: any) => p?.id != null && p?.name)
    .map((p: any) => ({ kind: p.kind, id: Number(p.id), name: String(p.name), role: p.role ?? null }));
}

export async function paintRatesOn(db: any, day: string): Promise<PaintRates> {
  const { data } = await db.from('payroll_rates').select('kind_key, value, effective_from')
    .like('kind_key', 'paint_%').lte('effective_from', day).order('effective_from', { ascending: false });
  return paintRatesFrom(data ?? []);
}

export type PaintStatus = 'open' | 'included' | 'excluded' | 'paid' | 'elsewhere' | 'elsewhere_run' | 'declined';
/** A note as written, and in English when it was written in Spanish (the tubs' translator). */
export type PaintNote = { by: string | null; when: string; text: string; english: string | null };
/** A photo on a paint task, by AppWork's id; `image` false is a file (a PDF), offered as a download. */
export type PaintPhoto = { uuid: string; type: string; at: string | null; by: string | null; image: boolean };
export type PaintJob = {
  itemId: number; cardId: number; awPropertyId: number; awUnitId: number | null;
  photos: PaintPhoto[];
  propertyName: string; unitNumber: string; painter: string; completedDay: string;
  /** What was typed on the task: the Cost, the description and the comments. */
  cost: number | null; description: string | null; descriptionEnglish: string | null; notes: PaintNote[];
  /** The unit types written on the task, and Rent Manager's for the unit (as kept, and as read). */
  typesWritten: UnitType[]; rmTypeText: string | null; rmType: UnitType | null;
  type: UnitType | null; typeChosen: boolean; coats: Coats; coatsChosen: boolean;
  price: { pay: number | null; bill: number | null };
  unit: { code: string | null; confirmed: boolean; byPortal: boolean; shortName: string | null; rmUnit: string | null };
  flags: PaintFlag[]; toAccept: number; blocker: string | null; beforePeriod: boolean;
  status: PaintStatus; statusText: string;
  decision: { decision: string | null; note: string | null; by: string | null; at: string | null } | null;
};

/**
 * The painters' finished Paint tasks from `since` to the end of the run's period, laid out for the
 * run. `db` must read the board's tables, the settings and the rates (see the head of the file).
 */
export async function loadPaint(db: any, runId: string, opts: { translate?: boolean } = {}) {
  const { data: run } = await db.from('payroll_runs').select('id, status, run_type, payroll_periods(starts_on, ends_on, process_on)').eq('id', runId).maybeSingle();
  const per = (run as any)?.payroll_periods;
  if (!run || !per) return null;
  const s = await paintSettings(db);
  const until = per.ends_on as string;
  const rates = await paintRatesOn(db, until);
  const base = {
    runId, closed: run.status === 'closed', regular: run.run_type === 'regular',
    period: { startsOn: per.starts_on as string, endsOn: until, label: periodLabel(per) },
    since: s.since, painters: s.painters, rates, translateError: null as string | null,
  };
  const empty = { ...base, jobs: [] as PaintJob[], readAt: null as string | null, readOk: null as boolean | null,
    totals: { included: 0, pay: 0, bill: 0, waiting: 0, ready: 0, flagged: 0, byPainter: [] as Array<{ name: string; fcNumber: string | null; jobs: number; pay: number }> } };
  const { data: st } = await db.from('compliance_mr_state').select('read_at, read_ok, categories').eq('id', true).maybeSingle();
  empty.readAt = st?.read_at ?? null; empty.readOk = st?.read_ok ?? null;
  if (!s.painters.length) return empty;

  const paintIds = new Set<number>((Array.isArray(st?.categories) ? st.categories : []).filter((c: any) => isPaintCategory(c?.name)).map((c: any) => Number(c.id)));
  const last = s.runUntil[runId] > until ? s.runUntil[runId] : until;
  const { data: itemRows } = await db.from('compliance_mr_items')
    .select('item_id, card_id, aw_property_id, category_id, name, status, completed, comments, assignee, assignee_kind, assignee_id, cost, description, photos')
    .in('assignee_id', s.painters.map((p) => p.id)).gte('completed', s.since).lte('completed', last);
  const painterOf = (i: any) => s.painters.find((p) => p.id === Number(i.assignee_id) && p.kind === i.assignee_kind) ?? null;
  /* A paint task, finished (any status but N/A), by a painter: N/A is not done and not paid. */
  const items = (itemRows ?? []).filter((i: any) => painterOf(i) && (paintIds.has(Number(i.category_id)) || isPaintCategory(i.name))
    && !/^n\s*\/?\s*a$/i.test(String(i.status ?? '').trim()) && i.completed);

  /* The painters' finished paint work orders too (owner, Dec 9 2026), as the tubs' read of AppWork
     keeps them (appwork_tub_orders, kind 'paint'), each laid out as a task under minus its order id
     (lib/appwork-paint-core woPaintItem). The unit type is the board's, from a card for the same unit. */
  const techIds = s.painters.filter((p) => p.kind === 'tech').map((p) => p.id);
  const { data: woRows } = techIds.length
    ? await db.from('appwork_tub_orders').select('order_id, property_id, property_name, unit_id, unit_number, category, subcategory, description, assigned_to, assigned_to_id, completed_at, events, cost')
      .eq('kind', 'paint').in('assigned_to_id', techIds).gte('completed_at', `${addDays(s.since, -1)}T00:00:00Z`).lt('completed_at', `${addDays(last, 2)}T00:00:00Z`)
    : { data: [] };
  const woUnitIds = [...new Set((woRows ?? []).map((r: any) => r.unit_id).filter((x: any) => x != null).map(Number))];
  const { data: typeRows } = woUnitIds.length
    ? await db.from('compliance_mr_cards').select('aw_property_id, unit_id, rm_unit_type').in('unit_id', woUnitIds).not('rm_unit_type', 'is', null)
    : { data: [] };
  const typeOf = (r: any) => (typeRows ?? []).find((c: any) => Number(c.aw_property_id) === Number(r.property_id) && Number(c.unit_id) === Number(r.unit_id))?.rm_unit_type ?? null;
  const fromOrders = (woRows ?? []).map((r: any) => woPaintItem(r, typeOf(r)))
    .filter((x) => painterOf(x.item) && x.item.completed >= s.since && x.item.completed <= last);
  items.push(...fromOrders.map((x) => x.item));
  if (!items.length) return empty;

  const cardIds = [...new Set(items.map((i: any) => Number(i.card_id)))];
  const itemIds = items.map((i: any) => Number(i.item_id));
  const [{ data: cards }, { data: jobRows }, { data: mapRows }] = await Promise.all([
    db.from('compliance_mr_cards').select('card_id, aw_property_id, property_name, unit_id, unit_number, rm_unit_type').in('card_id', cardIds),
    db.from('appwork_paint_jobs').select('*').in('item_id', itemIds),
    readAll<any>(() => db.from('appwork_rm_units').select('*').order('aw_property_id').order('aw_unit_id')),
  ]);
  const cardOf = new Map<number, any>((cards ?? []).map((c: any) => [Number(c.card_id), c]));
  for (const x of fromOrders) cardOf.set(x.card.card_id, x.card);
  const jobs = new Map<number, any>((jobRows ?? []).map((j: any) => [Number(j.item_id), j]));
  const maps = new Map<string, any>((mapRows ?? []).map((m: any) => [`${m.aw_property_id}|${m.aw_unit_id}`, m]));

  /* The portal's unit for each card: a confirmed match on the AppWork unit list (shared with the
     tubs), else the one unit on the codes list with this name at a property Rent Manager calls by
     the same name (matched by the portal, kept when the job is included), else none. */
  const names = [...new Set((cards ?? []).map((c: any) => unitKey(c.unit_number)).filter(Boolean))];
  const confirmedCodes = [...new Set([...maps.values()].filter((m) => m.confirmed_at && m.unit_code).map((m) => m.unit_code))];
  const [{ data: byName }, { data: byCode }] = await Promise.all([
    names.length ? db.from('payroll_units').select('code, code_norm, rm_unit, short_name, is_property, rm_property, active').in('code_norm', names).eq('active', true) : { data: [] },
    confirmedCodes.length ? db.from('payroll_units').select('code, rm_unit, short_name, is_property').in('code', confirmedCodes) : { data: [] },
  ]);
  const fold = (x: unknown) => String(x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const unitFor = (c: any) => {
    const m = c ? maps.get(`${c.aw_property_id}|${c.unit_id}`) : null;
    if (m?.confirmed_at && m.unit_code) {
      const u = (byCode ?? []).find((x: any) => x.code === m.unit_code);
      return { code: m.unit_code, confirmed: Boolean(u), byPortal: !m.confirmed_by, shortName: u?.short_name ?? null,
        rmUnit: u ? (u.is_property ? null : (u.rm_unit || u.code)) : null };
    }
    const same = (byName ?? []).filter((u: any) => c && unitKey(u.code_norm) === unitKey(c.unit_number) && fold(u.rm_property) === fold(c.property_name));
    const u = same.length === 1 && same[0].short_name ? same[0] : null;
    return { code: u?.code ?? null, confirmed: Boolean(u), byPortal: Boolean(u), shortName: u?.short_name ?? null,
      rmUnit: u ? (u.is_property ? null : (u.rm_unit || u.code)) : null };
  };

  /* Runs other paints were decided in, and whether those have been paid. */
  const otherRuns = [...new Set([...jobs.values()].map((j) => j.run_id).filter((x) => x && x !== runId))];
  const runInfo = new Map<string, { label: string; paid: boolean; paidOn: string | null }>();
  if (otherRuns.length) {
    const [{ data: rs }, { data: gs }] = await Promise.all([
      db.from('payroll_runs').select('id, status, payroll_periods(starts_on, ends_on, process_on)').in('id', otherRuns),
      db.from('payroll_run_guide').select('run_id, processed:state->processed').in('run_id', otherRuns),
    ]);
    for (const r of rs ?? []) {
      const g = (gs ?? []).find((x: any) => x.run_id === r.id);
      runInfo.set(r.id, { label: periodLabel(r.payroll_periods), paid: r.status === 'closed' || Boolean(g?.processed),
        paidOn: g?.processed?.at ?? r.payroll_periods?.process_on ?? null });
    }
  }
  const acceptedOf = (j: any) => (Array.isArray(j?.accepted_flags) ? j.accepted_flags : []);
  const deciders = [...new Set([...jobs.values()].flatMap((j) => [j.decided_by, ...acceptedOf(j).map((a: any) => a.by)]).filter(Boolean))];
  const { data: profs } = deciders.length ? await db.from('profiles').select('id, full_name').in('id', deciders) : { data: [] };
  const nameOf = (id: string | null) => (profs ?? []).find((x: any) => x.id === id)?.full_name ?? null;

  /* The painters write in Spanish ("En proceso 2 cuartos"): each note is shown in English with the
     original beneath, as the tubs' are (owner, Dec 10 2026). Sent to the translator and kept
     (appwork_translations) only when someone who may decide the paints opens the page
     (opts.translate); otherwise the kept translations are shown and the rest as written. */
  const texts: string[] = items.flatMap((i: any) => [i.description, ...(Array.isArray(i.comments) ? i.comments.map((c: any) => c?.text) : [])])
    .filter((t: any) => t && String(t).trim()).map(String);
  const tr = opts.translate ? await translateAll(db, texts)
    : { map: await cachedTranslations(db, texts) as Map<string, Translation>, sent: 0, error: null as string | null };
  const en = (t: unknown): string | null => {
    const x = t ? tr.map.get(String(t).trim()) : null;
    return x && x.translated.trim() !== String(t).trim() ? x.translated : null;
  };

  const out: PaintJob[] = items.map((i: any) => {
    const c = cardOf.get(Number(i.card_id));
    const j = jobs.get(Number(i.item_id)) ?? null;
    const p = painterOf(i)!;
    const comments: any[] = Array.isArray(i.comments) ? i.comments : [];
    // The unit type is read from what was typed on the task: its description and every comment.
    const written = [i.description, ...comments.map((x) => x?.text)].filter(Boolean).join('\n');
    const typesWritten = unitTypesIn(written);
    const rmTypeText = c?.rm_unit_type ?? null;
    const rmType = rmUnitTypeOf(rmTypeText);
    const unit = unitFor(c);
    const beforePeriod = String(i.completed) < per.starts_on;
    const d = decidePaint({ cost: i.cost == null ? null : Number(i.cost), typesWritten, rmType, rmTypeText,
      chosenType: (j?.unit_type as UnitType) ?? null, chosenCoats: (j?.coats as Coats) ?? null, rates, beforePeriod, unitMatched: unit.confirmed });

    let status: PaintStatus = 'open', statusText = '';
    if (j?.decision === 'paid_elsewhere') { status = 'elsewhere'; statusText = 'Paid outside the portal'; }
    else if (j?.decision === 'decline') { status = 'declined'; statusText = 'Not a unit paint'; }
    else if (j?.decision === 'include' && j.run_id === runId) { status = 'included'; statusText = 'In this run'; }
    else if (j?.decision === 'exclude' && j.run_id === runId) { status = 'excluded'; statusText = 'Left out of this run'; }
    else if (j?.decision === 'include' && j.run_id) {
      const r = runInfo.get(j.run_id);
      if (r?.paid) { status = 'paid'; statusText = `Paid with the ${r.label} run${r.paidOn ? ` (${usd(r.paidOn)})` : ''}`; }
      else { status = 'elsewhere_run'; statusText = `In the ${r?.label ?? 'other'} run, not processed yet`; }
    }
    if (status === 'open' && j?.decision === 'exclude' && j.run_id && j.run_id !== runId) {
      statusText = `Left out of the ${runInfo.get(j.run_id)?.label ?? 'earlier'} run`;
    }
    return {
      itemId: Number(i.item_id), cardId: Number(i.card_id), awPropertyId: Number(i.aw_property_id), awUnitId: c?.unit_id ?? null,
      propertyName: c?.property_name ?? '', unitNumber: c?.unit_number ?? `Card ${i.card_id}`, painter: p.name || i.assignee || 'Painter',
      completedDay: String(i.completed).slice(0, 10),
      cost: i.cost == null ? null : Number(i.cost), description: i.description ?? null, descriptionEnglish: en(i.description),
      photos: (Array.isArray(i.photos) ? i.photos : []).filter((x: any) => x?.uuid)
        .map((x: any) => ({ uuid: String(x.uuid), type: String(x.type ?? ''), at: x.at ?? null, by: x.by ?? null,
          image: !x.type || /^image\//i.test(String(x.type)) })),
      notes: comments.filter((x) => x?.text).map((x) => ({ by: x.by ?? null, when: x.at ? nyWhen(x.at) : '', text: String(x.text), english: en(x.text) })),
      typesWritten, rmTypeText, rmType, type: d.type, typeChosen: Boolean(j?.unit_type), coats: d.coats, coatsChosen: j?.coats != null,
      price: d.price, unit, flags: d.flags, toAccept: 0, blocker: null, beforePeriod, status, statusText,
      decision: j ? { decision: j.decision, note: j.note ?? null, by: nameOf(j.decided_by), at: j.decided_at } : null,
    };
  });

  /* Two paint tasks in one unit are usually one painting written up twice: each open one says so. */
  const unitOf = (j: PaintJob) => `${j.awPropertyId}|${j.awUnitId ?? unitKey(j.unitNumber)}`;
  for (const j of out) {
    if (j.status !== 'open') continue;
    const others = out.filter((x) => x.itemId !== j.itemId && x.status !== 'declined' && unitOf(x) === unitOf(j));
    if (others.length) j.flags.push(samePaintUnitFlag(others.map((o) => ({ itemId: o.itemId, completedDay: o.completedDay }))));
  }
  for (const j of out) {
    const a = withPaintAcceptances(j.flags, acceptedOf(jobs.get(j.itemId)), nameOf);
    j.flags = a.flags;
    j.toAccept = a.toAccept;
    j.blocker = paintBlocker({ type: j.type, price: j.price, unitMatched: j.unit.confirmed, flags: j.flags });
  }
  out.sort((a, b) => a.completedDay.localeCompare(b.completedDay) || a.unitNumber.localeCompare(b.unitNumber));

  const included = out.filter((j) => j.status === 'included');
  const waiting = out.filter((j) => j.status === 'open');
  const byPainter = s.painters.map((p) => {
    const mine = included.filter((j) => j.painter === (p.name || j.painter));
    return { name: p.name, fcNumber: p.fcNumber, jobs: mine.length, pay: round2(mine.reduce((t, j) => t + (j.price.pay ?? 0), 0)) };
  });
  return {
    ...empty, jobs: out, translateError: tr.error,
    totals: {
      included: included.length,
      pay: round2(included.reduce((t, j) => t + (j.price.pay ?? 0), 0)),
      bill: round2(included.reduce((t, j) => t + (j.price.bill ?? 0), 0)),
      waiting: waiting.length,
      ready: waiting.filter((j) => !j.flags.length && !j.blocker).length,
      flagged: waiting.filter((j) => j.flags.length || j.blocker).length,
      byPainter,
    },
  };
}
export type PaintView = NonNullable<Awaited<ReturnType<typeof loadPaint>>>;

/**
 * Where the unit paints stand, for the run's Step 3 and the page: done when no painter is chosen
 * (nothing to pay), or when every paint finished up to the period's last day is decided and the
 * board was read after that day.
 */
export function paintStep(view: PaintView) {
  const t = view.totals;
  const end = usd(view.period.endsOn);
  const readAfter = Boolean(view.readOk && view.readAt && nyDay(view.readAt) > view.period.endsOn);
  if (!view.painters.length) return { status: 'done' as const, done: true, text: 'No painters chosen: no unit paints to pay', reasons: [] as string[] };
  const unbillable = view.jobs.filter((j) => j.status === 'included' && j.blocker);
  const reasons: string[] = [];
  if (t.waiting) reasons.push(`${t.waiting} unit paint${t.waiting === 1 ? '' : 's'} not decided`);
  if (unbillable.length) reasons.push(`${unbillable.length} included paint${unbillable.length === 1 ? ' has' : 's have'} no matched unit or no rate`);
  if (!readAfter) reasons.push(`paints finished up to ${end} come in on the make-ready board's reads, so a read after ${end} settles it`);
  const done = reasons.length === 0;
  /* Paints paid outside the portal (the first run's, paid with the payroll and back-charged before the
     portal paid them) are said, so a run with nothing to pay does not look like one with nothing done. */
  const outside = view.jobs.filter((j) => j.status === 'elsewhere').length;
  const outsideText = outside ? `; ${outside} paid outside the portal already` : '';
  const status: 'needs_you' | 'working' | 'done' = done ? 'done' : t.waiting || unbillable.length ? 'needs_you' : 'working';
  const text = done
    ? (t.included ? `Done: ${t.included} unit paint${t.included === 1 ? '' : 's'} included, ${money(t.pay)} to pay and ${money(t.bill)} to bill${outsideText}`
      : `Done: no unit paints to pay this run${outsideText}`)
    : t.waiting ? `Needs you: ${t.waiting} unit paint${t.waiting === 1 ? '' : 's'} to decide`
    : unbillable.length ? `Needs you: ${unbillable.length} included paint${unbillable.length === 1 ? '' : 's'} cannot be billed yet`
    : `Up to date: nothing to decide. Paints finished up to ${end} come in on the board's reads`;
  return { status, done, text, reasons };
}

/* ------------------------------------------------------------------ into the run */

export type PaintLine = {
  orderId: number; unitCode: string; rmUnit: string | null; shortName: string | null; location: string | null;
  type: UnitType; coats: Coats; painter: string; painterId: number; pay: number | null; bill: number | null; comment: string; problem: string | null;
};

/**
 * The paints included in this run, as the bills read them: only what a person decided — the unit
 * type and coats stored when it was included, the unit matched, and the rates of the run's date.
 * `orderId` carries the task's id, so the bill lines sort and read like the tubs'.
 */
export async function paintLinesForRun(db: any, runId: string, rates: any[]): Promise<PaintLine[]> {
  const { data: jobs } = await db.from('appwork_paint_jobs').select('item_id, card_id, aw_property_id, unit_type, coats')
    .eq('run_id', runId).eq('decision', 'include');
  if (!jobs?.length) return [];
  const pr = paintRatesFrom(rates);
  const woIds = jobs.filter((j: any) => Number(j.item_id) < 0).map((j: any) => -Number(j.item_id));
  const [{ data: boardCards }, { data: boardItems }, { data: maps }, { data: wos }] = await Promise.all([
    db.from('compliance_mr_cards').select('card_id, aw_property_id, unit_id, unit_number').in('card_id', jobs.map((j: any) => j.card_id)),
    db.from('compliance_mr_items').select('item_id, assignee, assignee_id').in('item_id', jobs.map((j: any) => j.item_id)),
    readAll<any>(() => db.from('appwork_rm_units').select('*').order('aw_property_id').order('aw_unit_id')),
    woIds.length ? db.from('appwork_tub_orders').select('order_id, property_id, unit_id, unit_number, assigned_to, assigned_to_id').in('order_id', woIds) : { data: [] },
  ]);
  /* A paint from a work order (a negative id) takes its unit and painter from the kept order. */
  const cards = [...(boardCards ?? []), ...(wos ?? []).map((o: any) => ({ card_id: -o.order_id, aw_property_id: o.property_id, unit_id: o.unit_id, unit_number: o.unit_number }))];
  const items = [...(boardItems ?? []), ...(wos ?? []).map((o: any) => ({ item_id: -o.order_id, assignee: o.assigned_to, assignee_id: o.assigned_to_id }))];
  const codes = [...new Set((maps ?? []).map((m: any) => m.unit_code).filter(Boolean))];
  const { data: units } = codes.length ? await db.from('payroll_units').select('code, rm_unit, short_name, is_property').in('code', codes) : { data: [] };
  return jobs.map((j: any) => {
    const c = (cards ?? []).find((x: any) => Number(x.card_id) === Number(j.card_id));
    const it = (items ?? []).find((x: any) => Number(x.item_id) === Number(j.item_id));
    const m = (maps ?? []).find((x: any) => c && Number(x.aw_property_id) === Number(c.aw_property_id) && Number(x.aw_unit_id) === Number(c.unit_id));
    const u = m?.confirmed_at && m.unit_code ? (units ?? []).find((x: any) => x.code === m.unit_code) : null;
    const type = j.unit_type as UnitType;
    const coats = (Number(j.coats) === 2 ? 2 : 1) as Coats;
    const base = type ? pr.pay[type] : null;
    const pay = base == null || (coats === 2 && pr.secondCoat == null) ? null : base + (coats === 2 ? pr.secondCoat! : 0);
    const bill = pay == null || pr.upcharge == null ? null : pay + pr.upcharge;
    let problem: string | null = null;
    if (!type) problem = `Paint ${paintRef(Number(j.item_id))} was included without a unit type`;
    else if (!u) problem = `Paint ${paintRef(Number(j.item_id))}: its unit (${c?.unit_number ?? '?'}) is not matched to the portal’s list`;
    else if (pay == null || bill == null) problem = `Paint ${paintRef(Number(j.item_id))}: no paint rate for this on this run’s date`;
    const unitCode = u?.code ?? c?.unit_number ?? '';
    return { orderId: Number(j.item_id), unitCode, rmUnit: u ? (u.is_property ? null : (u.rm_unit || u.code)) : null,
      shortName: u?.short_name ?? null, location: null, type, coats, painter: it?.assignee ?? '', painterId: Number(it?.assignee_id ?? 0),
      pay, bill, comment: type ? paintComment({ unitCode, type, coats, itemId: Number(j.item_id) }) : '', problem };
  });
}
