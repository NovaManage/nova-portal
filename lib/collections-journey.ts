/**
 * A case's journey: the milestones it has passed, set against how long cases
 * usually take to get there, and what comes next with what to expect.
 *
 * The typical timeline is worked out from every case in the portal (tests
 * left out): NTQ milestones in days from the NTQ, legal ones in days from
 * the day the case went to the attorney.
 */
import { daysBetween, addDays } from '@/lib/collections';

const isDay = (v: any) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
const d10 = (v: any) => (isDay(v) ? String(v).slice(0, 10) : null);
const yes = (v: any) => String(v ?? '').trim().toLowerCase() === 'yes';
const no = (v: any) => String(v ?? '').trim().toLowerCase() === 'no';

type Anchor = 'ntq' | 'att';
export type Milestone = {
  key: string; label: string; phase: 'NTQ' | 'Legal'; anchor: Anchor;
  get: (c: any) => string | null;
  /** What it is, and what to expect, in a sentence or two. */
  about: string;
};

export const MILESTONES: Milestone[] = [
  { key: 'issued', label: 'NTQ issued', phase: 'NTQ', anchor: 'ntq', get: (c) => d10(c.issued_on),
    about: 'The Notice to Quit is issued in Rent Manager and the letter is made, with the quit date printed on it.' },
  { key: 'marshal', label: 'To the marshal', phase: 'NTQ', anchor: 'ntq', get: (c) => d10(c.sent_marshal_on),
    about: 'The signed NTQ goes to the state marshal, who serves it on the tenant — usually within a few days.' },
  { key: 'served', label: 'Served', phase: 'NTQ', anchor: 'ntq', get: (c) => d10(c.served_on),
    about: 'The marshal returns the served copy. From the served date the NTQ is good for 75 days.' },
  { key: 'quit', label: 'Quit date', phase: 'NTQ', anchor: 'ntq', get: (c) => d10(c.quit_on),
    about: 'The PM calls the tenant three days before. On the day the portal checks the calls and the balance, and you decide: attorney, hold or close.' },
  { key: 'attorney', label: 'To the attorney', phase: 'Legal', anchor: 'ntq', get: (c) => d10(c.sent_attorney_on),
    about: 'The ledger is changed to U&O, late fees are switched off, and the attorney gets the served NTQ, the ledger and the lease.' },
  { key: 'filed', label: 'Filed in court', phase: 'Legal', anchor: 'att', get: (c) => d10(c.court?.filed_on),
    about: 'The attorney files the summons and complaint with the housing court — usually within a week.' },
  { key: 'return', label: 'Return date', phase: 'Legal', anchor: 'att', get: (c) => d10(c.court?.return_on),
    about: 'The date on the summons. The tenant has two days after it to file an appearance.' },
  { key: 'court', label: 'Court / default', phase: 'Legal', anchor: 'att', get: (c) => d10(c.court?.court_on),
    about: 'If the tenant appeared, the court sets a mediation or trial date. If not, the attorney files for default judgment with the signed affidavit.' },
  { key: 'judgment', label: 'Judgment', phase: 'Legal', anchor: 'att', get: (c) => d10(c.court?.judgment_on),
    about: 'The court rules for possession, or the parties agree a stipulation (a payment plan). A judgment is followed by a five-day stay.' },
  { key: 'noncomp', label: 'Non-compliance', phase: 'Legal', anchor: 'att', get: (c) => d10(c.court?.noncompliance_on),
    about: 'The tenant missed a stipulation payment; the attorney files an affidavit of non-compliance.' },
  { key: 'execution', label: 'Execution', phase: 'Legal', anchor: 'att', get: (c) => d10(c.court?.execution_on),
    about: 'After the stay, the attorney obtains the execution and hands it to the marshal.' },
  { key: 'eviction', label: 'Eviction date', phase: 'Legal', anchor: 'att', get: (c) => d10(c.court?.eviction_on),
    about: 'The marshal serves the execution with at least 24 hours’ notice and carries out the eviction on this date.' },
  { key: 'closed', label: 'Closed', phase: 'Legal', anchor: 'att', get: (c) => d10(c.closed_on),
    about: 'The case closes and Rent Manager’s eviction is closed with the outcome; rent and late fees are put back.' },
];

export type Bench = { days: Record<string, number | null>; counts: Record<string, number>; ntqToAttorney: number; total: number; cases: number };

/** The typical number of days from the NTQ to each milestone, from every real case. */
export function benchmarks(rows: any[]): Bench {
  const days: Record<string, number | null> = {}; const counts: Record<string, number> = {};
  const real = rows.filter((c) => !c.is_test);
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, x) => a + x, 0) / xs.length) : null);
  const span = (from: string | null, to: string | null) => {
    if (!from || !to) return null;
    const n = daysBetween(from, to);
    return n >= 0 && n <= 730 ? n : null;
  };
  const att = avg(real.map((c) => span(d10(c.issued_on), d10(c.sent_attorney_on))).filter((x): x is number => x != null)) ?? 41;
  for (const m of MILESTONES) {
    const xs = real.map((c) => span(m.anchor === 'ntq' ? d10(c.issued_on) : d10(c.sent_attorney_on), m.get(c)))
      .filter((x): x is number => x != null);
    // Closing only counts for cases that went to the attorney (the NTQ ones close on other timelines).
    const a = avg(m.key === 'closed' ? real.filter((c) => c.sent_attorney_on).map((c) => span(d10(c.sent_attorney_on), d10(c.closed_on))).filter((x): x is number => x != null) : xs);
    counts[m.key] = xs.length;
    days[m.key] = a == null ? null : m.anchor === 'att' ? att + a : a;
  }
  days.attorney = att;
  // Keep the typical timeline in order (an average can fall out of step with a small sample).
  let last = 0;
  for (const m of MILESTONES) { const v = days[m.key]; if (v != null) { days[m.key] = Math.max(v, last); last = days[m.key]!; } }
  return { days, counts, ntqToAttorney: att, total: days.closed ?? att + 105, cases: real.length };
}

/** The day the case started: the NTQ, or (for a case brought in at the attorney) the typical day before it. */
export function startOf(c: any, b: Bench) {
  return d10(c.issued_on) ?? (d10(c.sent_attorney_on) ? addDays(d10(c.sent_attorney_on)!, -b.ntqToAttorney) : d10(c.approved_on));
}

/** Which milestones this case's path goes through (a default skips no stage, a stipulation may add non-compliance). */
function onPath(c: any, key: string) {
  const ct = c.court ?? {};
  if (key === 'noncomp') return Boolean(ct.noncompliance_on) || (yes(ct.stipulation) && !c.closed_on);
  return true;
}

export type JourneyPoint = { key: string; label: string; phase: string; date: string | null; day: number | null; typical: number | null; done: boolean; future?: boolean; about: string };

/** Each milestone of the case: when it happened (day N from the start), against the typical day. */
export function journey(c: any, b: Bench, today: string) {
  const start = startOf(c, b);
  const ct = c.court ?? {};
  const pts: JourneyPoint[] = MILESTONES.filter((m) => onPath(c, m.key)).map((m) => {
    const date = m.get(c);
    const label = m.key === 'court' ? (no(ct.appeared) ? 'Default filed' : 'Court date') : m.key === 'judgment' && yes(ct.stipulation) ? 'Stipulation' : m.label;
    return { key: m.key, label, phase: m.phase, date, day: date && start ? daysBetween(start, date) : null, typical: b.days[m.key] ?? null,
      done: Boolean(date && date <= today), future: Boolean(date && date > today), about: m.about };
  });
  // A case only passes the quit date once it was served; past the NTQ the NTQ dates are history.
  const dayNow = start ? Math.max(0, daysBetween(start, c.closed_on ?? today)) : null;
  const reached = pts.filter((p) => p.done);
  const last = reached[reached.length - 1] ?? null;
  return { start, dayNow, points: pts, last, typicalTotal: b.total };
}

export type NextItem = { label: string; date: string | null; known: boolean; about: string; now?: boolean };

/** What comes next, in order: the step being waited on, then the rest, each dated (known or expected). */
export function whatsNext(c: any, b: Bench, today: string, now: { text: string; due: string | null }, closed: boolean): NextItem[] {
  if (closed) return [];
  const j = journey(c, b, today);
  const ct = c.court ?? {};
  const start = j.start;
  const ahead = j.points.filter((p) => !p.done && !(p.key === 'quit' && c.sent_attorney_on))
    .filter((p) => !(c.sent_attorney_on && p.phase === 'NTQ'));
  const out: NextItem[] = [];
  if (now.text) out.push({ label: now.text, date: now.due, known: Boolean(now.due), now: true,
    about: ahead[0]?.about ?? 'The next step on the case.' });
  const stipOn = yes(ct.stipulation) && !ct.noncompliance_on && !ct.execution_on;
  if (stipOn) {
    const pays = ((c.stip?.payments ?? []) as any[]).filter((p) => !p.paid && p.due).sort((a, b) => a.due.localeCompare(b.due));
    for (const p of pays.slice(0, 3)) out.push({ label: `Stipulation payment${p.amount ? ` $${Number(p.amount).toLocaleString('en-US')}` : ''}`, date: p.due, known: true,
      about: 'Rent Manager is checked the day after: paid, it is ticked by itself; not paid, it is flagged at once so the attorney can file non-compliance.' });
    if (pays.length > 3) out.push({ label: `${pays.length - 3} more payment${pays.length - 3 === 1 ? '' : 's'}`, date: pays[pays.length - 1].due, known: true, about: 'The rest of the schedule, each checked the same way.' });
    out.push({ label: 'Stipulation kept — case closes', date: c.stip?.end_on ?? null, known: Boolean(c.stip?.end_on),
      about: 'When every payment is made the case closes as “Stipulation complete”. If one is missed, the case goes on to non-compliance and execution.' });
    return dedupe(out);
  }
  // The step being waited on is the first milestone ahead: it is already at the top.
  for (const p of now.text ? ahead.slice(1) : ahead) {
    if (p.key === 'noncomp') continue;
    const est = start && p.typical != null ? addDays(start, p.typical) : null;
    out.push({ label: p.label, date: p.date ?? (est && est > today ? est : null), known: Boolean(p.date), about: p.about });
  }
  return dedupe(out).slice(0, 6);
}

function dedupe(xs: NextItem[]) {
  const seen = new Set<string>();
  return xs.filter((x) => { const k = x.label.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}
