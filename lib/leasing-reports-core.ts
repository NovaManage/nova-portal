/**
 * Leasing reports: the numbers and the insights drawn from them (owner, Dec 7 2026: "reports and
 * history, with insights and analysis"). Pure functions over leads, their stage changes, showings,
 * calls and units, so scripts/test-leasing-reports.mts checks each one. Every number is a count or a
 * share of a count; a group too small to say anything is left out of an insight, never shown as N/A.
 */
import { median, minutesBetween, SOURCE_LABEL, STAGE_LABEL, type Source, type Stage } from '@/lib/leasing-core';

export type RLead = { id: string; source: Source; property_id: string | null; property_name: string | null; agent_id: string | null;
  agent_name: string | null; stage: Stage; lost_reason: string | null; received_at: string; first_contact_at: string | null;
  /** False for a lead from the old sheet: its contact has a day, not a time, so it is never timed. */
  timed?: boolean };
/** The reason the sheet import closes old open leads with (lib/leasing-sheet-core.ts): not a reason the team chose. */
const SHEET_CLOSED = 'Closed when the inquiries sheet was brought in';
export type RShowing = { lead_id: string; status: 'booked' | 'showed' | 'no_show' | 'cancelled'; starts_at: string; agent_id: string | null };
export type RCall = { at: string; direction: 'incoming' | 'outgoing'; status: string; talk_sec: number; leasing_queue: boolean; lead_id: string | null };
export type RUnit = { property_id: string; property_name: string; available: boolean; offered: boolean };

/** The steps a lead passes, in order. Lost is not a step: a lost lead counts for the steps it reached first. */
export const FUNNEL: Stage[] = ['new', 'contacted', 'booked', 'showed', 'applied', 'approved', 'lease_sent', 'lease_signed', 'paid', 'moved'];
const rank = (s: Stage) => FUNNEL.indexOf(s);

/**
 * The furthest step each lead reached: its stage now, or for a lost lead the furthest stage its timeline
 * moved it to before it was lost. A showing that happened counts as Showed, a booked one as booked.
 */
export function reached(leads: RLead[], stageMoves: { lead_id: string; to: string }[], showings: RShowing[]): Map<string, Stage> {
  const best = new Map<string, number>();
  const bump = (id: string, s: string) => { const r = rank(s as Stage); if (r >= 0 && r > (best.get(id) ?? -1)) best.set(id, r); };
  for (const l of leads) { bump(l.id, 'new'); if (l.stage !== 'lost') bump(l.id, l.stage); if (l.first_contact_at) bump(l.id, 'contacted'); }
  for (const m of stageMoves) bump(m.lead_id, m.to);
  for (const s of showings) bump(s.lead_id, s.status === 'showed' ? 'showed' : s.status === 'cancelled' ? 'contacted' : 'booked');
  return new Map(leads.map((l) => [l.id, FUNNEL[best.get(l.id) ?? 0]]));
}

export type Row = { key: string; label: string; leads: number; answered: number;
  /** Answered leads whose answer has a time (the sheet's don't): the base for answer speed. */
  timed: number; medianAnswerMin: number | null; inTarget: number;
  showed: number; applied: number; moved: number; lost: number };

/** One line of a breakdown: how many leads, how fast they were answered, and how far they got. */
export function summarize(key: string, label: string, leads: RLead[], far: Map<string, Stage>, targetMin: number): Row {
  const waits = leads.filter((l) => l.first_contact_at && l.timed !== false).map((l) => minutesBetween(l.received_at, l.first_contact_at!));
  const at = (s: Stage) => leads.filter((l) => rank(far.get(l.id) ?? 'new') >= rank(s)).length;
  return { key, label, leads: leads.length, answered: leads.filter((l) => l.first_contact_at).length, timed: waits.length,
    medianAnswerMin: median(waits), inTarget: waits.filter((w) => w <= targetMin).length,
    showed: at('showed'), applied: at('applied'), moved: at('moved'), lost: leads.filter((l) => l.stage === 'lost').length };
}

export function breakdown(leads: RLead[], far: Map<string, Stage>, targetMin: number, by: (l: RLead) => [string, string]): Row[] {
  const groups = new Map<string, { label: string; list: RLead[] }>();
  for (const l of leads) { const [k, label] = by(l); const g = groups.get(k) ?? { label, list: [] }; g.list.push(l); groups.set(k, g); }
  return [...groups.entries()].map(([k, g]) => summarize(k, g.label, g.list, far, targetMin)).sort((a, b) => b.leads - a.leads);
}

/** The month a lead came in, in New York: "2026-11". */
export const monthOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit' }).format(new Date(iso)).slice(0, 7);

export const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

export type Insight = { tone: 'ok' | 'warn' | 'stop' | 'info'; title: string; line: string };
/** Enough leads in a group for its share to mean something. */
export const MIN_GROUP = 15;

/**
 * What stands out, most useful first. Each is worked out from the counts, with the numbers in the line,
 * and only when the groups are big enough to compare:
 *   - whether a fast first answer goes with more showings;
 *   - the source that turns into showings best and worst;
 *   - properties with units to offer and few leads, and the reverse;
 *   - the reason most leads are lost;
 *   - showings people don't come to;
 *   - calls to the leasing line nobody answered or called back;
 *   - this month's leads against last month's pace.
 */
export function insights(o: { leads: RLead[]; far: Map<string, Stage>; targetMin: number; showings: RShowing[]; calls: RCall[];
  units: RUnit[]; now: Date }): Insight[] {
  const out: Insight[] = [];
  const { leads, far, targetMin } = o;
  const showedOf = (list: RLead[]) => list.filter((l) => rank(far.get(l.id) ?? 'new') >= rank('showed')).length;

  // 1. Answer speed and showings.
  const answered = leads.filter((l) => l.first_contact_at && l.timed !== false);
  const fast = answered.filter((l) => minutesBetween(l.received_at, l.first_contact_at!) <= targetMin);
  const slow = answered.filter((l) => minutesBetween(l.received_at, l.first_contact_at!) > targetMin);
  if (fast.length >= MIN_GROUP && slow.length >= MIN_GROUP) {
    const a = pct(showedOf(fast), fast.length), b = pct(showedOf(slow), slow.length);
    if (a - b >= 5) out.push({ tone: 'warn', title: `Answering within the target goes with ${a - b} points more showings`,
      line: `${a}% of the ${fast.length} leads answered within ${targetMin} minutes came to a showing, against ${b}% of the ${slow.length} answered later.` });
    else if (b - a >= 5) out.push({ tone: 'info', title: 'Leads answered later showed more often',
      line: `${b}% of ${slow.length} later answers came to a showing, against ${a}% of ${fast.length} answered within ${targetMin} minutes: speed isn’t what holds showings back here.` });
    else out.push({ tone: 'info', title: 'Answer speed makes little difference to showings here',
      line: `${a}% of leads answered within ${targetMin} minutes came to a showing, ${b}% of those answered later.` });
  }
  const never = leads.filter((l) => !l.first_contact_at && l.stage === 'lost' && l.lost_reason !== SHEET_CLOSED).length;
  if (never >= 5) out.push({ tone: 'stop', title: `${never} leads were lost without a logged answer`,
    line: 'Marked lost with no call, text, email or Zillow answer on their timeline. Log each contact so the answer times are right.' });

  // 2. Sources.
  const bySource = new Map<Source, RLead[]>();
  for (const l of leads) bySource.set(l.source, [...(bySource.get(l.source) ?? []), l]);
  const srcRates = [...bySource.entries()].filter(([, list]) => list.length >= MIN_GROUP)
    .map(([s, list]) => ({ s, n: list.length, rate: pct(showedOf(list), list.length) })).sort((a, b) => b.rate - a.rate);
  if (srcRates.length >= 2 && srcRates[0].rate - srcRates[srcRates.length - 1].rate >= 10) {
    const top = srcRates[0], low = srcRates[srcRates.length - 1];
    out.push({ tone: 'info', title: `${SOURCE_LABEL[top.s]} leads reach a showing most often`,
      line: `${top.rate}% of ${top.n} ${SOURCE_LABEL[top.s]} leads, against ${low.rate}% of ${low.n} from ${SOURCE_LABEL[low.s]}.` });
  }

  // 3. Units to offer against leads, by property (the last 30 days of leads).
  const recentCut = +o.now - 30 * 86_400_000;
  const recent = leads.filter((l) => Date.parse(l.received_at) >= recentCut);
  const avail = new Map<string, { name: string; n: number }>();
  for (const u of o.units) if (u.available && u.offered) { const a = avail.get(u.property_id) ?? { name: u.property_name, n: 0 }; a.n++; avail.set(u.property_id, a); }
  const ratio = [...avail.entries()].map(([id, a]) => ({ id, name: a.name, units: a.n, leads: recent.filter((l) => l.property_id === id).length }));
  const starved = ratio.filter((r) => r.units >= 2 && r.leads <= r.units).sort((a, b) => b.units - a.units);
  if (starved.length) {
    const r = starved[0];
    out.push({ tone: 'warn', title: `${r.name}: ${r.units} units to offer, ${r.leads} lead${r.leads === 1 ? '' : 's'} in 30 days`,
      line: starved.length > 1 ? `And ${starved.length - 1} more propert${starved.length === 2 ? 'y' : 'ies'} with no more leads than units. Check the listing is live and priced right.`
        : 'Check the listing is live and priced right.' });
  }
  const busy = ratio.filter((r) => r.units >= 1 && r.leads >= r.units * 10).sort((a, b) => b.leads / b.units - a.leads / a.units)[0];
  if (busy) out.push({ tone: 'ok', title: `${busy.name}: ${busy.leads} leads in 30 days for ${busy.units} unit${busy.units === 1 ? '' : 's'}`,
    line: 'Demand runs well ahead of what is offered: the asking rent may have room, or similar units elsewhere could be shown.' });

  // 4. Lost reasons.
  const lost = leads.filter((l) => l.stage === 'lost' && l.lost_reason && l.lost_reason !== SHEET_CLOSED);
  if (lost.length >= MIN_GROUP) {
    const counts = new Map<string, number>();
    for (const l of lost) counts.set(l.lost_reason!, (counts.get(l.lost_reason!) ?? 0) + 1);
    const [reason, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    out.push({ tone: pct(n, lost.length) >= 40 ? 'warn' : 'info', title: `“${reason}” is why ${pct(n, lost.length)}% of lost leads were lost`,
      line: `${n} of ${lost.length} leads marked lost.` });
  }

  // 5. Showings.
  const done = o.showings.filter((s) => (s.status === 'showed' || s.status === 'no_show'));
  const noShow = done.filter((s) => s.status === 'no_show').length;
  if (done.length >= 10 && pct(noShow, done.length) >= 20) out.push({ tone: 'warn', title: `${pct(noShow, done.length)}% of showings were no-shows`,
    line: `${noShow} of ${done.length} showings that were due. A text the day before, and on the morning, usually cuts this.` });

  // 6. Calls to the leasing line.
  const line = o.calls.filter((c) => c.leasing_queue && c.direction === 'incoming');
  const missed = line.filter((c) => !(c.status === 'answered' && c.talk_sec >= 10));
  if (line.length >= 10 && missed.length) out.push({ tone: pct(missed.length, line.length) >= 25 ? 'stop' : 'warn',
    title: `${pct(missed.length, line.length)}% of calls to the leasing line weren’t answered`,
    line: `${missed.length} of ${line.length} calls through the leasing queue. Each is on Today, or on its lead, to call back.` });

  // 7. This month against last month's pace.
  const ny = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d);
  const today = ny(o.now), dayOfMonth = Number(today.slice(8, 10));
  const thisMonth = today.slice(0, 7);
  const prev = new Date(Date.parse(`${thisMonth}-01T12:00:00Z`) - 86_400_000);
  const lastMonth = ny(prev).slice(0, 7);
  const soFar = leads.filter((l) => monthOf(l.received_at) === thisMonth).length;
  const lastSame = leads.filter((l) => monthOf(l.received_at) === lastMonth && Number(ny(new Date(l.received_at)).slice(8, 10)) <= dayOfMonth).length;
  if (lastSame >= MIN_GROUP && dayOfMonth >= 5) {
    const change = pct(soFar - lastSame, lastSame);
    if (Math.abs(change) >= 15) out.push({ tone: change < 0 ? 'warn' : 'ok', title: `Leads are ${change < 0 ? 'down' : 'up'} ${Math.abs(change)}% on last month`,
      line: `${soFar} so far this month, against ${lastSame} by the same day last month.` });
  }

  if (!out.length) out.push({ tone: 'info', title: 'Nothing stands out yet', line: 'Insights appear once there are enough leads in a group to compare.' });
  return out;
}

export { STAGE_LABEL };
