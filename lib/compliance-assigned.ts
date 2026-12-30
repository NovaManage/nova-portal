/**
 * Assigned vs. completed, per technician (owner, Dec 22 2026). Pure: the page and its tests use it alike.
 *
 * Every number is worked out from each work order's history as AppWork kept it
 * (compliance_order_assignments): who it was given to, taken back from, completed by, cancelled, and given
 * again after it was completed (AppWork shows a reopen as a new "assigned" after "completed"). Days are New
 * York days. These are job counts, not effort: a five-minute job and a two-day job count the same.
 *
 * Per technician and period:
 *   open at start + assigned + reopened - completed - moved away = open at end
 * - Cancelled orders are in no number here (owner, Dec 30 2026: a cancellation is a technical matter and says
 *   nothing about the technician). An order cancelled now is left out whole, whoever held it; one cancelled and
 *   brought back counts as if it had never been cancelled.
 * - Assigned: distinct orders given to him in the period. Given again while he holds it: not again. Taken
 *   back and given back the same minute (AppWork writes both together): nothing. Given back after it moved
 *   away in the period: that move away is undone, not a second Assigned.
 * - Reopened: an order he completed, given back to him. Given to someone else when reopened: Assigned for them,
 *   nothing more for him (it already left him when he completed it).
 * - Completed: every completion in the period while he held it (a job completed, reopened and completed
 *   again counts twice), with how many of those were reopened later. Only the holder at completion gets it.
 * - Moved away: taken from him and given to someone else (or to no one) while open. AppWork can leave an order
 *   with no technician and write no "revoked" for it (live, Dec 30 2026: eight orders): the order as it is now
 *   decides, and it moved away at its last event, the latest day known.
 * - Of the orders assigned in the period, what became of each as of now: completed by him (the last
 *   completion was his and it is completed now), still open with him, or moved away (someone else holds it
 *   or completed it, or no one holds it). The three add up to Assigned.
 *
 * An order not read in full yet has no history: it counts as given to whoever holds it now, when AppWork says
 * it was assigned (else created), completed when it says, and is counted in `byHolder` so the page can say how
 * many were counted that way.
 */
import { nyDay } from '@/lib/compliance-core';

export type HistKind = 'created' | 'assigned' | 'revoked' | 'completed' | 'cancelled' | 'reopened' | 'status';
export type HistEvent = { id: number; at: string; kind: HistKind; techId: number | null; techName?: string | null };
export type HistOrder = {
  id: number; state: 'open' | 'completed' | 'cancelled' | string;
  holderId: number | null; holderName?: string | null;
  createdAt: string | null; assignedAt: string | null; completedAt: string | null;
  events: HistEvent[] | null;
};

type Step =
  | { t: 'move'; at: string; from: number | null; to: number | null }
  | { t: 'reopen'; at: string; closer: number | null; to: number | null }
  | { t: 'complete'; at: string; by: number | null };

/** Taken back and given on within this long is one handover (AppWork writes both in the same minute). */
const HANDOVER_MS = 2 * 60_000;
const ms = (iso: string) => Date.parse(iso);

/**
 * An order's history as steps, oldest first: who held it, and when it was completed and opened again. A
 * cancelled order has none, and a cancellation later undone is passed over (cancelled orders are not counted). From its
 * events; with none (not read in full yet), from the order itself. `fromHolder` says which.
 */
export function stepsOf(o: HistOrder): { steps: Step[]; fromHolder: boolean } {
  if (o.state === 'cancelled') return { steps: [], fromHolder: false };
  const ev = (o.events ?? []).filter((e) => e && e.at && !Number.isNaN(ms(e.at)))
    .slice().sort((a, b) => ms(a.at) - ms(b.at) || a.id - b.id);
  const useful = ev.some((e) => e.kind === 'assigned' || e.kind === 'completed' || e.kind === 'reopened');
  if (!useful) {
    const steps: Step[] = [];
    const given = o.assignedAt ?? o.createdAt ?? o.completedAt;
    if (o.holderId != null && given) steps.push({ t: 'move', at: given, from: null, to: o.holderId });
    if (o.state === 'completed' && o.completedAt) steps.push({ t: 'complete', at: o.completedAt, by: o.holderId });
    return { steps, fromHolder: true };
  }
  const steps: Step[] = [];
  let open = true, holder: number | null = null, closer: number | null = null, last = ev[0].at;
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    last = e.at;
    if (e.kind === 'assigned') {
      if (!open) { steps.push({ t: 'reopen', at: e.at, closer, to: e.techId }); open = true; holder = e.techId; }
      else if (e.techId !== holder) { steps.push({ t: 'move', at: e.at, from: holder, to: e.techId }); holder = e.techId; }
    } else if (e.kind === 'revoked') {
      if (!open) continue;
      // Taken back and, in the same minute, given on: one handover. Taken back with a cancellation later undone: no move.
      const next = ev.slice(i + 1).find((x) => x.kind === 'assigned' || x.kind === 'cancelled' || x.kind === 'completed' || x.kind === 'revoked');
      if (next && (next.kind === 'assigned' || next.kind === 'cancelled') && ms(next.at) - ms(e.at) <= HANDOVER_MS) continue;
      if (holder != null) { steps.push({ t: 'move', at: e.at, from: holder, to: null }); holder = null; }
    } else if (e.kind === 'completed') {
      if (!open) continue;
      steps.push({ t: 'complete', at: e.at, by: holder }); open = false; closer = holder;
    } else if (e.kind === 'reopened') {
      if (open) continue;
      /* AppWork writes "reopen" and then, seconds to an hour later, "assigned" to whoever gets it (live, Dec 22
         2026: all 19 reopens). That "assigned" says who: back to whoever completed it is Reopened, to someone
         else is Assigned for them, not Moved away for the first (owner, Dec 22 2026). */
      const next = ev.slice(i + 1).find((x) => x.kind === 'assigned' || x.kind === 'cancelled' || x.kind === 'completed' || x.kind === 'revoked');
      if (next?.kind === 'assigned') continue;
      steps.push({ t: 'reopen', at: e.at, closer, to: holder }); open = true;
    }
  }
  /* The order as AppWork has it now decides where its history ends: a completion not in the events kept, an
     order open again with no event saying so, or one now with someone else or with no one. */
  if (o.state === 'completed' && open && o.completedAt) steps.push({ t: 'complete', at: o.completedAt, by: holder });
  else if (o.state === 'open' && !open) steps.push({ t: 'reopen', at: last, closer, to: o.holderId });
  else if (o.state === 'open' && open && o.holderId !== holder) steps.push({ t: 'move', at: last, from: holder, to: o.holderId });
  return { steps, fromHolder: false };
}

export type TechFlow = {
  techId: number; name: string;
  openStart: number; assigned: number; reopened: number; completed: number; completedReopenedLater: number;
  movedAway: number; openEnd: number;
  /** Of the orders assigned in the period, as of now. */
  ofAssigned: { completed: number; open: number; movedAway: number };
  /** Orders behind each number. */
  orders: { openStart: number[]; assigned: number[]; reopened: number[]; completed: number[]; movedAway: number[]; openEnd: number[];
    ofAssigned: { completed: number[]; open: number[]; movedAway: number[] } };
  /** Orders in his numbers counted by who holds them now (not read in full yet). */
  byHolder: number;
};

const emptyFlow = (techId: number, name: string): TechFlow => ({
  techId, name, openStart: 0, assigned: 0, reopened: 0, completed: 0, completedReopenedLater: 0, movedAway: 0, openEnd: 0,
  ofAssigned: { completed: 0, open: 0, movedAway: 0 },
  orders: { openStart: [], assigned: [], reopened: [], completed: [], movedAway: [], openEnd: [],
    ofAssigned: { completed: [], open: [], movedAway: [] } },
  byHolder: 0,
});

/** Does it balance? open at start + assigned + reopened - completed - moved away = open at end. */
export const balances = (f: TechFlow) => f.openStart + f.assigned + f.reopened - f.completed - f.movedAway === f.openEnd;

/**
 * Each technician's numbers for the New York days from..to (inclusive), from every order that touches them.
 * `names` gives a technician's name by id (the newest seen); one with no name is shown by id.
 */
export function assignedVsCompleted(orders: HistOrder[], from: string, to: string, names: Map<number, string> = new Map()): {
  techs: TechFlow[]; totalAssigned: number; byHolder: number;
} {
  const flows = new Map<number, TechFlow>();
  const flow = (id: number) => flows.get(id) ?? flows.set(id, emptyFlow(id, names.get(id) ?? `Technician ${id}`)).get(id)!;
  const day = (iso: string) => nyDay(iso) ?? '';
  const inside = (iso: string) => { const d = day(iso); return d >= from && d <= to; };
  const before = (iso: string) => day(iso) < from;
  let byHolderAll = 0;
  for (const o of orders) {
    const { steps, fromHolder } = stepsOf(o);
    if (!steps.length) continue;
    const touched = new Set<number>();
    // Who holds it (open) just before the period, and at its end.
    const holdAt = (until: (iso: string) => boolean) => {
      let open = true, holder: number | null = null;
      for (const s of steps) {
        if (!until(s.at)) break;
        if (s.t === 'move') holder = s.to;
        else if (s.t === 'reopen') { open = true; holder = s.to; }
        else { open = false; }
      }
      return open ? holder : null;
    };
    const atStart = holdAt(before);
    const atEnd = holdAt((iso) => day(iso) <= to);
    if (atStart != null) { const f = flow(atStart); f.openStart++; f.orders.openStart.push(o.id); touched.add(atStart); }
    if (atEnd != null) { const f = flow(atEnd); f.openEnd++; f.orders.openEnd.push(o.id); touched.add(atEnd); }

    const given = new Set<number>();          // given to him in the period (Assigned once)
    const away = new Map<number, number>();   // moved away from him in the period, not given back yet
    const reopen = (id: number) => {
      const f = flow(id); touched.add(id);
      f.reopened++; f.orders.reopened.push(o.id);
    };
    const enter = (id: number) => {
      const f = flow(id); touched.add(id);
      if (!given.has(id)) { given.add(id); f.assigned++; f.orders.assigned.push(o.id); return; }
      const n = away.get(id) ?? 0;
      if (n > 0) { away.set(id, n - 1); f.movedAway--; f.orders.movedAway.splice(f.orders.movedAway.lastIndexOf(o.id), 1); return; }
      // Given to him again after it closed in between (reopened to someone else, then handed to him).
      reopen(id);
    };
    steps.forEach((s, i) => {
      if (!inside(s.at)) return;
      if (s.t === 'move') {
        if (s.from != null) { const f = flow(s.from); f.movedAway++; f.orders.movedAway.push(o.id); away.set(s.from, (away.get(s.from) ?? 0) + 1); touched.add(s.from); }
        if (s.to != null) enter(s.to);
      } else if (s.t === 'reopen') {
        if (s.to == null) return;
        if (s.to === s.closer) reopen(s.to);
        else enter(s.to);
      } else {
        if (s.by == null) return;
        const f = flow(s.by); f.completed++; f.orders.completed.push(o.id); touched.add(s.by);
        if (steps.slice(i + 1).some((x) => x.t === 'reopen')) f.completedReopenedLater++;
      }
    });

    // What became of each order assigned in the period, as of now.
    if (given.size) {
      let open = true, holder: number | null = null, lastCloser: number | null = null;
      for (const s of steps) {
        if (s.t === 'move') holder = s.to;
        else if (s.t === 'reopen') { open = true; holder = s.to; }
        else { open = false; lastCloser = s.by; }
      }
      for (const id of given) {
        const f = flow(id);
        const fate = open ? (holder === id ? 'open' : 'movedAway') : lastCloser === id ? 'completed' : 'movedAway';
        f.ofAssigned[fate]++; f.orders.ofAssigned[fate].push(o.id);
      }
    }
    if (fromHolder && touched.size) { byHolderAll++; for (const id of touched) flow(id).byHolder++; }
  }
  const techs = [...flows.values()].filter((f) => f.openStart || f.assigned || f.reopened || f.completed || f.movedAway || f.openEnd)
    .sort((a, b) => b.assigned - a.assigned || a.name.localeCompare(b.name));
  return { techs, totalAssigned: techs.reduce((n, f) => n + f.assigned, 0), byHolder: byHolderAll };
}

/** Of the orders assigned, those left with him: not moved away. Completed by him or still open with him. */
export const keptOf = (f: TechFlow) => f.assigned - f.ofAssigned.movedAway;
/** Completed of kept, the main share (owner, Dec 23 2026): a job given to someone else was not his to finish. */
export const keptShare = (f: TechFlow) => { const kept = keptOf(f); return kept ? Math.round((f.ofAssigned.completed / kept) * 1000) / 10 : 0; };

/**
 * The whole team's numbers: each technician's counts added up, so a share of them is worked out from the
 * summed counts, never an average of percentages (owner, Dec 23 2026). An order moved between two
 * technicians is in both their counts, so it is in the total twice; the page says so.
 */
export function teamTotal<T extends Record<string, number>>(rows: T[], keys: (keyof T)[]): Record<keyof T, number> {
  const out = Object.fromEntries(keys.map((k) => [k, 0])) as Record<keyof T, number>;
  for (const r of rows) for (const k of keys) out[k] += r[k];
  return out;
}

/** Completed of assigned, as a share: 0 of 0 is 0% (the page says why in a footnote, never N/A). */
export const completedShare = (f: TechFlow) => (f.assigned ? Math.round((f.ofAssigned.completed / f.assigned) * 1000) / 10 : 0);

/** The months of a period, each clipped to it ("2026-06-01".."2026-06-30", ...). */
export function monthsOf(from: string, to: string): { key: string; from: string; to: string }[] {
  const out: { key: string; from: string; to: string }[] = [];
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  for (;;) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (`${key}-01` > to) break;
    const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    out.push({ key, from: `${key}-01` < from ? from : `${key}-01`, to: last > to ? to : last });
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

export type InspFlow = { techId: number; openStart: number; created: number; completed: number; openEnd: number;
  /** Of those created in the period, completed now. */
  createdDone: number;
  orders: { openStart: number[]; created: number[]; completed: number[]; openEnd: number[]; createdDone: number[] } };

/**
 * Inspections, per technician: AppWork gives the portal no history for an inspection, so each counts for
 * whoever holds it now, as given on the day it was created (owner, Dec 22 2026; a footnote on the page says
 * so). Open at start: created before the period and not completed before it. Cancelled ones are left out.
 */
export function inspectionCounts(list: { id: number; techId: number; state: string; created: string | null; completed: string | null }[], from: string, to: string): InspFlow[] {
  const out = new Map<number, InspFlow>();
  const f = (id: number) => out.get(id) ?? out.set(id, { techId: id, openStart: 0, created: 0, completed: 0, openEnd: 0, createdDone: 0,
    orders: { openStart: [], created: [], completed: [], openEnd: [], createdDone: [] } }).get(id)!;
  for (const i of list) {
    if (i.state === 'cancelled' || !i.created) continue;
    const c = nyDay(i.created) ?? '', d = i.state === 'completed' && i.completed ? nyDay(i.completed) ?? '' : null;
    const openOn = (day: string, strictlyBefore: boolean) => (strictlyBefore ? c < day : c <= day) && (d == null || (strictlyBefore ? d >= day : d > day));
    const t = f(i.techId);
    if (openOn(from, true)) { t.openStart++; t.orders.openStart.push(i.id); }
    if (c >= from && c <= to) { t.created++; t.orders.created.push(i.id); if (d != null) { t.createdDone++; t.orders.createdDone.push(i.id); } }
    if (d != null && d >= from && d <= to) { t.completed++; t.orders.completed.push(i.id); }
    if (openOn(to, false)) { t.openEnd++; t.orders.openEnd.push(i.id); }
  }
  return [...out.values()].filter((x) => x.openStart || x.created || x.completed || x.openEnd);
}
