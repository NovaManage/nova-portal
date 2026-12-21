/**
 * Collections: the 15th review, the Notice to Quit, and the case with the attorney.
 *
 * Everything here is plain logic — dates, stages, recommendations, the outreach
 * audit — with no database or Rent Manager in it, so it can be tested on its own
 * (scripts/test-collections.mts). The rest of the module reads and writes; this
 * decides.
 *
 * The rules are the ones the collections lead works by:
 *  - On the 15th: every tenant whose balance, without Section 8 charges, is more
 *    than a month's rent is reviewed.
 *  - Anything that says "wait" — a dated promise, a PM's "Do NOT issue NTQ"
 *    note, this month's rent paid on a small balance — is a recommendation to
 *    wait, never a decision. A person decides every one.
 *  - The NTQ is good for about 75 days from service; the quit date is about 32
 *    days on. Both are settings, because both were given as "I think".
 *  - Three days before the quit date the PMs call; on the quit date their
 *    calls, texts and emails are audited from the history notes, and only what
 *    is in the notes counts.
 */

import { fmtMoney } from '@/components/ui/format';
import { dayWords } from '@/lib/dates';
import { excludedFrom, nodeOf, propertyForRm, type Foundation } from '@/lib/property-foundation';

/* ------------------------------------------------------------------ dates */

export const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Today in New York, as YYYY-MM-DD: the office's day, not the server's. */
export function todayNY(now = new Date()): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return p;
}

export function addDays(d: string, n: number): string {
  const t = new Date(d + 'T12:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return iso(t);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86_400_000);
}

/* The days the Connecticut courts are closed: the state's legal holidays (C.G.S. § 1-4), on the
   day they are kept. One that falls on a Sunday is kept the Monday after; on a Saturday, the
   Friday before. A day the court is closed is not a day waited, like a weekend (owner, Nov 2026). */
const holidayCache = new Map<number, Set<string>>();
const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** The nth weekday (0 = Sunday) of a month; n = -1 is the last one. */
function nthWeekday(y: number, m: number, wd: number, n: number): string {
  if (n > 0) {
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    return ymd(y, m, 1 + ((wd - first + 7) % 7) + (n - 1) * 7);
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = new Date(Date.UTC(y, m - 1, lastDay)).getUTCDay();
  return ymd(y, m, lastDay - ((last - wd + 7) % 7));
}
/** Easter Sunday (the Gregorian computus), for Good Friday. */
function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymd(y, month, day);
}
/** Every day the Connecticut courts are closed for a holiday in a year, as kept. */
export function courtHolidays(y: number): Set<string> {
  const hit = holidayCache.get(y);
  if (hit) return hit;
  const kept = (d: string) => {
    const wd = new Date(d + 'T12:00:00Z').getUTCDay();
    return wd === 0 ? addDays(d, 1) : wd === 6 ? addDays(d, -1) : d;
  };
  const out = new Set<string>([
    kept(ymd(y, 1, 1)),               // New Year's Day
    nthWeekday(y, 1, 1, 3),           // Martin Luther King Jr. Day
    kept(ymd(y, 2, 12)),              // Lincoln's Birthday
    nthWeekday(y, 2, 1, 3),           // Washington's Birthday
    addDays(easter(y), -2),           // Good Friday
    nthWeekday(y, 5, 1, -1),          // Memorial Day
    ...(y >= 2023 ? [kept(ymd(y, 6, 19))] : []), // Juneteenth (a Connecticut holiday from 2023)
    kept(ymd(y, 7, 4)),               // Independence Day
    nthWeekday(y, 9, 1, 1),           // Labor Day
    nthWeekday(y, 10, 1, 2),          // Columbus Day
    kept(ymd(y, 11, 11)),             // Veterans' Day
    nthWeekday(y, 11, 4, 4),          // Thanksgiving
    kept(ymd(y, 12, 25)),             // Christmas
  ]);
  // New Year's Day of next year kept on this year's Dec 31 (a Saturday Jan 1).
  const nextNy = ymd(y + 1, 1, 1);
  if (new Date(nextNy + 'T12:00:00Z').getUTCDay() === 6) out.add(ymd(y, 12, 31));
  holidayCache.set(y, out);
  return out;
}
export const isCourtHoliday = (d: string) => courtHolidays(Number(d.slice(0, 4))).has(d.slice(0, 10));
/** A day the court is open: Monday to Friday, not a legal holiday. */
export const isCourtDay = (d: string) => { const wd = new Date(d + 'T12:00:00Z').getUTCDay(); return wd !== 0 && wd !== 6 && !isCourtHoliday(d); };

/**
 * Business days on — the sheet's WORKDAY.INTL, with the court's legal holidays counted out
 * like the weekend (owner, Nov 2026: a day the court is closed is not a day waited).
 */
export function addWorkdays(d: string, n: number): string {
  let out = d;
  let left = n;
  while (left > 0) {
    out = addDays(out, 1);
    if (isCourtDay(out)) left--;
  }
  return out;
}

/** Business days back: the court day `n` court days before `d` (weekends and the court's holidays skipped). */
export function workdaysBefore(d: string, n: number): string {
  let out = d;
  let left = n;
  while (left > 0) {
    out = addDays(out, -1);
    if (isCourtDay(out)) left--;
  }
  return out;
}

/**
 * An eviction about to go ahead on a low balance (owner, Nov 30 2026): from three business days before
 * the eviction date until the day itself, a case whose tenant owes $1,800 or less is put on Today, so
 * someone reaches out to the tenant and an eviction is not carried out by accident over a small balance.
 */
export const EVICTION_WARN_DAYS = 3;
export const EVICTION_LOW_BALANCE = 1800;
export function lowBalanceEviction(c: { owed_now?: number | string | null; court?: any; status?: string | null }, today: string): string | null {
  const on = c.court?.eviction_on as string | undefined;
  if (!on || on < today || today < workdaysBefore(on, EVICTION_WARN_DAYS)) return null;
  // Not known (no balance read yet, or hidden from this person) is not "low": nothing is shown.
  if (c.owed_now == null || c.owed_now === '') return null;
  return Math.round(Number(c.owed_now) * 100) <= EVICTION_LOW_BALANCE * 100 ? on : null;
}

/** The 11th of the month after a day: when a tenant who paid after the NTQ is looked at again (owner, Nov 2026). */
export const recheckOn11th = (d: string) => addDays(monthStart(addDays(monthStart(d), 32)), 10);

/** A day some months on, kept inside the month ("Jan 31" + 1 month is Feb 28). */
export function addMonths(d: string, n: number): string {
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, last));
  return iso(x);
}

/** A judgment for possession can be executed for six months (owner, Nov 2026). */
export const JUDGMENT_MONTHS = 6;
export const judgmentGoodUntil = (judgmentOn: string | null | undefined) => (judgmentOn ? addMonths(judgmentOn, JUDGMENT_MONTHS) : null);
/** The stay after an objection to execution is denied: no eviction before it passes. */
export const STAY_DAYS = 14;

export const monthStart = (d: string) => d.slice(0, 8) + '01';

/**
 * A date in the portal's words: "Nov 18", with the year only when it is not this year in New York
 * ("Nov 18, 2025"). It used to write 11/18/26 (owner, Nov 2026: "Nov 18 everywhere"). The same text
 * goes into the case history and Rent Manager notes, which carry their own date, so the year is
 * never lost. Nothing parses it back (noteDate reads both forms in people's own notes).
 */
export function fmtDay(d: string | null | undefined, today = todayNY()): string {
  return dayWords(d, { today }) || '—';
}

/* --------------------------------------------------------------- settings */

export type CollectionsSettings = {
  review_day: number;
  /** A review day that falls on a Friday moves to the Monday after, as a weekend one always does. */
  review_friday_to_monday: boolean;
  min_balance: number;
  excluded_codes: string[];
  location_ids: number[];
  quit_days: number;
  quit_from: 'served' | 'issued';
  validity_days: number;
  reinstatement_wait_days: number;
  prequit_days: number;
  lead_email: string | null;
  supervisor_email: string | null;
  attorney_email: string | null;
  marshal_email: string | null;
  automation_on: boolean;
  ai_on: boolean;
  ntq_template_name: string;
  reinstatement_template_name: string;
  ntq_fee: number;
  letter_merge_path: string | null;
  online_refs: string[];
  alloc_lookback_days: number;
  calls_per_run: number;
  alloc_auto_fix: boolean;
  letter_profiles: Record<string, { signer?: string; marshal?: string; dated_at?: string; by_city?: Record<string, string>; marshal_emails?: Record<string, string> }>;
  right_to_counsel_path: string | null;
  /** "location:propertyId" never reviewed (e.g. "3:9", the management company). */
  excluded_properties: string[];
  /** "location:propertyId" left out of Collections › Performance: off its figures and never reported (owner, Dec 14 2026). */
  performance_excluded_properties: string[];
  /** Paid this month but still owing more than this: NTQ. This much or less: wait. */
  paid_threshold: number;
  /** A tenant's page in Rent Manager, with {tenantId}, {displayId} and {locationId} in it. */
  rm_tenant_url: string | null;
  /** Who is copied on each email, by email (lib/collections-cc.ts). */
  email_cc: import('@/lib/collections-cc').EmailCc;
};

export const DEFAULT_SETTINGS: CollectionsSettings = {
  review_day: 15, review_friday_to_monday: true, min_balance: 100, excluded_codes: ['SEC8', 'S8ABT'],
  // Not 14, Hartford Towers: no longer managed (owner, Dec 15 2026).
  location_ids: [1, 3, 12, 15, 16, 17],
  quit_days: 34, quit_from: 'issued', validity_days: 75,
  reinstatement_wait_days: 14, prequit_days: 3,
  lead_email: null, supervisor_email: null, attorney_email: null, marshal_email: null,
  automation_on: true, ai_on: true,
  ntq_template_name: 'NTQ Letter (Nonpayment of Rent)', reinstatement_template_name: 'Recission Notice',
  ntq_fee: 100, letter_merge_path: null, online_refs: ['ePay', 'Web Pay', 'Auto Pay', 'CashPay', 'FLEX'],
  alloc_lookback_days: 7, calls_per_run: 60, alloc_auto_fix: true,
  letter_profiles: {
    default: { signer: 'Carmen Holt | Compliance Coordinator', marshal: 'Hana Lo Douglas, State Marshal', dated_at: 'Hartford',
      by_city: { Hartford: 'Hana Lo Douglas, State Marshal', Waterbury: 'Miles Brandt, State Marshal',
        Bridgeport: 'Aldo Brandt, State Marshal', Hamden: 'Aldo Brandt, State Marshal' } },
  },
  right_to_counsel_path: null,
  excluded_properties: [],
  performance_excluded_properties: [],
  paid_threshold: 1000,
  rm_tenant_url: null,
  email_cc: {},
};

/* ------------------------------------------------------- when it runs */

const weekdayOf = (d: string) => new Date(d + 'T12:00:00Z').getUTCDay();

/**
 * The day the monthly review runs in a month: the review day (the 15th), moved
 * on to the Monday after when it falls on a Saturday or Sunday, and when it
 * falls on a Friday too unless Setup says otherwise. A Friday NTQ gives the
 * office no working day to act before the weekend. A review day past the end
 * of a short month is the month's last day.
 */
export function reviewDateFor(month: string, s: Pick<CollectionsSettings, 'review_day' | 'review_friday_to_monday'>): string {
  const first = monthStart(month);
  const want = Math.max(1, Math.min(31, Number(s.review_day) || 15));
  let d = addDays(first, want - 1);
  if (d.slice(0, 7) !== first.slice(0, 7)) d = addDays(monthStart(d), -1);
  const wd = weekdayOf(d);
  if (wd === 6) return addDays(d, 2);
  if (wd === 0) return addDays(d, 1);
  if (wd === 5 && s.review_friday_to_monday !== false) return addDays(d, 3);
  return d;
}

/**
 * The "who still owes" check (owner, Dec 15 2026): an email to the supervisor on the 11th and the 14th of
 * each month to go through the list of tenants with this month's charges still open, moved to the Monday
 * after when the day is a Saturday or Sunday (America/New_York days). Returns the day the email is for
 * (`YYYY-MM-11` or `YYYY-MM-14`, its once() key) when `today` is its send day or one of the two mornings
 * after (a missed run is caught up, as the review is); the later check wins where two overlap. Else null.
 */
export function owesCheckFor(today: string): string | null {
  const first = monthStart(today);
  let hit: string | null = null;
  for (const n of [11, 14]) {
    const day = addDays(first, n - 1);
    const wd = weekdayOf(day);
    const on = wd === 6 ? addDays(day, 2) : wd === 0 ? addDays(day, 1) : day;
    if (today >= on && today <= addDays(on, 2)) hit = day;
  }
  return hit;
}

/** The last Monday of the month `d` is in. */
export function lastMondayOf(d: string): string {
  let x = addDays(monthStart(addDays(monthStart(d), 32)), -1);
  while (weekdayOf(x) !== 1) x = addDays(x, -1);
  return x;
}

/**
 * A NTQ day: the review day (the 15th, moved off a weekend) or the last Monday of the month. NTQs
 * are decided and sent only on these two days a month (owner, Nov 2026), so tenants come back to
 * decide only then, and the Today page asks for decisions only from then until they are done.
 */
export const isDecisionDay = (today: string, s: Pick<CollectionsSettings, 'review_day' | 'review_friday_to_monday'>) =>
  today === reviewDateFor(today, s) || today === lastMondayOf(today);

/**
 * Section 8 tenants are never on the regular review: they all go to the
 * attorney as an intake, from a run of their own on the next weekday after it
 * (the 16th, when the 15th is a Monday to Thursday).
 */
export const section8DateFor = (month: string, s: Pick<CollectionsSettings, 'review_day' | 'review_friday_to_monday'>) =>
  addWorkdays(reviewDateFor(month, s), 1);

export type ReviewKind = 'regular' | 'section8';

/* ----------------------------------------------------------- the review */

export type Promise_ = { date: string | null; amount: number | null; text: string;
  /** The day of the note the promise is in: payments are counted from it. */
  noted_on?: string | null;
  /** A promise to clear the whole balance ("the rest", "in full"): kept only when the balance was cleared. */
  full?: boolean };

/**
 * Something in the notes that changes what the review should do about a tenant:
 *  - deceased: the tenant died. No NTQ: the tenant is moved out in Rent Manager.
 *  - moved_out: the tenant says they have already moved out. Then Nova has the unit back.
 *  - notice_to_vacate: the tenant says they will move out. That gives Nova no right to the
 *    unit, so the review goes on as usual; it is only flagged (owner, Nov 2026).
 */
export type LifeEvent = { kind: 'deceased' | 'moved_out' | 'notice_to_vacate'; noted_on: string | null;
  /** The move-out date the tenant gave, when there is one. */
  on: string | null; text: string };

export type ReviewFacts = {
  rent: number;
  owed: number;
  paidThisMonth: number;
  onTime6: number;
  doNotNtq: boolean;
  promise: Promise_ | null;
  inCase: boolean;
  /** Rent Manager already has an open eviction (its start date). */
  rmEvictionSince?: string | null;
  /** Paid this month but owing more than this: NTQ (default $1,000). */
  threshold?: number;
  /** Earlier promises in the notes not kept on time (paid late, partly or not at all). */
  broken?: number;
  /** A Section 8 tenant: never a NTQ by Nova; the attorney does it from an intake. */
  section8?: boolean;
  /** A death, a move-out or a notice to vacate in the notes. */
  life?: LifeEvent | null;
  /** The day the tenant moved in (Rent Manager's lease). */
  movedIn?: string | null;
};

/** A tenant who moved in this many days ago or less is not suggested a NTQ: the balance is the move-in. */
export const MOVE_IN_DAYS = 31;

export type Decision = 'ntq' | 'wait' | 'skip' | 'intake';

export type Recommendation = {
  action: Decision;
  reason: string;
  waitUntil: string | null;
};

/** Who belongs on the 15th's list at all. */
export function qualifies(owed: number, rent: number, minBalance: number): boolean {
  return owed > Math.max(rent, minBalance);
}

const plural2 = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

/**
 * What the portal would do, said in one line. It is shown beside the buttons;
 * it is never acted on without a person pressing one.
 */
export function recommend(f: ReviewFacts, today: string): Recommendation {
  const r = recommendOne(f, today);
  // A notice to vacate gives Nova no right to the unit: the suggestion stands, and it is said.
  const vacate = f.life?.kind === 'notice_to_vacate'
    ? ` · gave notice to vacate${f.life.on ? `, out by ${fmtDay(f.life.on)}` : ''}` : '';
  // Section 8 tenants are never given a NTQ by Nova: the attorney does it, from an intake.
  if (f.section8 && r.action === 'ntq') return { action: 'intake', reason: `Section 8: to the attorney · ${r.reason}${vacate}`, waitUntil: null };
  return { ...r, reason: r.reason + vacate };
}

function recommendOne(f: ReviewFacts, today: string): Recommendation {
  if (f.inCase) return { action: 'skip', reason: 'Already has an open NTQ case', waitUntil: null };
  if (f.rmEvictionSince !== undefined && f.rmEvictionSince !== null) {
    return { action: 'skip', reason: `Eviction already open in Rent Manager${f.rmEvictionSince ? ` since ${fmtDay(f.rmEvictionSince)}` : ''}`, waitUntil: null };
  }
  // A death or a move-out the tenant reported: the unit is Nova's again. No NTQ; move them out in Rent Manager.
  if (f.life?.kind === 'deceased') {
    return { action: 'skip', reason: `Notes say the tenant died${f.life.noted_on ? ` (${fmtDay(f.life.noted_on)})` : ''}: record the move-out in Rent Manager instead of a NTQ`, waitUntil: null };
  }
  if (f.life?.kind === 'moved_out') {
    return { action: 'skip', reason: `Notes say the tenant has moved out${f.life.on ? ` (${fmtDay(f.life.on)})` : ''}: record the move-out in Rent Manager instead of a NTQ`, waitUntil: null };
  }
  /* Moved in within the month: the balance is the move-in itself (security and first month, often
     on a promissory note or a rental assistance approval), not rent that went unpaid. No NTQ on it
     (owner, Nov 2026: 34-B8 and 217-C7 were suggested NTQs the month they moved in). */
  if (f.movedIn && f.movedIn >= addDays(today, -MOVE_IN_DAYS) && f.movedIn <= today) {
    return { action: 'skip', reason: `Moved in ${fmtDay(f.movedIn)}: the balance is the move-in (security and first month, often a promissory note or assistance), not unpaid rent`, waitUntil: null };
  }
  const broken = f.broken ?? 0;
  const broke = broken > 0 ? `${plural2(broken, 'an earlier promise', 'earlier promises')} not kept on time` : '';
  if (f.doNotNtq) {
    return { action: 'wait', reason: `PM noted “Do NOT issue NTQ”${broke ? ` · ${broke}` : ''}`,
      waitUntil: f.promise?.date && f.promise.date >= today ? addDays(f.promise.date, 1) : addDays(today, 7) };
  }
  const promised = f.promise?.date && f.promise.date >= today ? f.promise : null;
  const vague = '';
  // What was promised in the note's own terms; an amount alone only when it is the whole promise.
  const what = promised ? (promised.text && promised.text.length <= 90 ? `${promised.text} ` : promised.amount ? `${fmtMoney(promised.amount, { whole: true })} ` : '') : '';
  // A new promise earns a wait only from someone who kept the last ones (owner, Nov 2026).
  if (promised && !broken) {
    return { action: 'wait', reason: `Promised ${what}by ${fmtDay(promised.date!)}`, waitUntil: addDays(promised.date!, 1) };
  }
  const lead = vague + (promised ? `New promise by ${fmtDay(promised.date!)}, but ${broke} · ` : broke ? `${broke[0].toUpperCase()}${broke.slice(1)} · ` : '');
  // Paid this month's rent: the open balance decides — over the threshold, NTQ; at or under it, wait.
  const limit = f.threshold ?? 1000;
  const lim = fmtMoney(limit, { whole: true });
  if (f.rent > 0 && f.paidThisMonth >= f.rent) {
    return f.owed > limit
      ? { action: 'ntq', reason: `${lead}Paid this month’s rent but still owes over ${lim}`, waitUntil: null }
      : { action: 'wait', reason: `${lead}Paid this month’s rent; owes ${lim} or less`, waitUntil: addDays(today, 7) };
  }
  return { action: 'ntq', reason: `${lead}${f.paidThisMonth > 0 ? 'Partial payment only' : 'Nothing paid'}${promised || vague ? '' : ', no dated promise'}`, waitUntil: null };
}

/** "Do NOT issue NTQ — reason: …", however the PM typed it. */
export const DO_NOT_NTQ = /\b(do\s*not|don'?t|dont|no)\s*(issue|send|serve|give)?\s*(an?\s*|the\s*)?(ntq|notice\s*to\s*quit)\b/i;

/** Numbers as the letters write them out. */
const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, sixty: 60, ninety: 90 };
const NUM = Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|');
const toNum = (w: string) => (/^\d+$/.test(w) ? Number(w) : WORDS[w] ?? null);

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const lastOfMonth = (d: string) => addDays(monthStart(addDays(monthStart(d), 32)), -1);

/**
 * A date written in a note, worked out against the note's own date: "11/20", "11/20/26",
 * "the 23rd", "November 30, 2026", "the 31st of October", "tomorrow", "tonight", "Friday",
 * "next Tuesday", "in 2 weeks", "next week", "end of the month", "before next month".
 * A date with no year that has passed is next year's.
 */
export function noteDate(text: string, on: string): string | null {
  const t = text.toLowerCase();
  const y0 = Number(on.slice(0, 4));
  const ahead = (d: string) => (d < on ? `${Number(d.slice(0, 4)) + 1}${d.slice(4)}` : d);
  const ok = (d: string) => (!Number.isNaN(Date.parse(d + 'T12:00:00Z')) ? d : null);
  const pad = (n: number | string) => String(n).padStart(2, '0');
  /* A window — "check to follow within 15-30 business days", "within thirty business days", "within
     2-3 weeks" — is promised by its far end. Read first: a letter's own date ("approved on 11/4/26 …
     within thirty business days") is not the day the money is due (owner, Dec 2026: 100-312's
     assistance letter never counted as a promise). Business days skip weekends and court holidays. */
  const win = t.match(new RegExp(`\\bwithin\\s+(?:the\\s+next\\s+)?(${NUM}|\\d{1,3})(?:\\s*(?:-|–|to|or)\\s*(${NUM}|\\d{1,3}))?\\s+(business\\s+|working\\s+|calendar\\s+)?(day|week)s?\\b`));
  if (win) {
    const n = toNum(win[2] ?? win[1]);
    if (n != null && n > 0 && n <= 120) {
      if (win[4] === 'week') return addDays(on, n * 7);
      return win[3] && !/calendar/.test(win[3]) ? addWorkdays(on, n) : addDays(on, n);
    }
  }
  const md = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (md && Number(md[1]) <= 12 && Number(md[2]) <= 31) {
    const yy = md[3] ? Number(md[3].length === 2 ? '20' + md[3] : md[3]) : y0;
    const d = `${yy}-${pad(md[1])}-${pad(md[2])}`;
    return ok(md[3] ? d : ahead(d));
  }
  const mname = MONTHS.map((m) => m.slice(0, 3)).join('|');
  const m1 = t.match(new RegExp(`\\b(${mname})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`));
  const m2 = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+of\\s+(${mname})[a-z]*(?:,?\\s+(\\d{4}))?\\b`));
  if (m1 || m2) {
    const [mon, day, yr] = m1 ? [m1[1], m1[2], m1[3]] : [m2![2], m2![1], m2![3]];
    const mi = MONTHS.findIndex((m) => m.startsWith(mon)) + 1;
    const d = `${yr ? yr : y0}-${pad(mi)}-${pad(day)}`;
    return ok(yr ? d : ahead(d));
  }
  const ord = t.match(/\b(?:on|by|before)?\s*the\s+(\d{1,2})(?:st|nd|rd|th)\b/);
  if (ord && Number(ord[1]) <= 31) {
    let d = on.slice(0, 8) + pad(ord[1]);
    if (d < on) d = addDays(monthStart(on), 32).slice(0, 8) + pad(ord[1]);
    return ok(d);
  }
  if (/\b(tonight|today|this evening)\b/.test(t)) return on;
  if (/\btomorrow\b/.test(t)) return addDays(on, 1);
  const inN = t.match(/\bin\s+(a|an|one|two|three|four|\d{1,2})\s+(day|week)s?\b/);
  if (inN) {
    const n = ({ a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 } as Record<string, number>)[inN[1]] ?? Number(inN[1]);
    return addDays(on, n * (inN[2] === 'week' ? 7 : 1));
  }
  if (/\b(end of (the |this )?month|before (the )?next month|by the end of the month|month'?s end)\b/.test(t)) return lastOfMonth(on);
  const wd = t.match(new RegExp(`\\b(this|next|by|on)?\\s*(${DAYS.join('|')})\\b`));
  if (wd) {
    const want = DAYS.indexOf(wd[2]);
    let d = addDays(on, 1);
    while (new Date(d + 'T12:00:00Z').getUTCDay() !== want) d = addDays(d, 1);
    if (wd[1] === 'next' && daysBetween(on, d) < 7 && new Date(on + 'T12:00:00Z').getUTCDay() < want) d = addDays(d, 7);
    return d;
  }
  if (/\bnext week\b/.test(t)) return addDays(on, 7);
  if (/\b(end of|this) week\b/.test(t)) { let d = on; while (new Date(d + 'T12:00:00Z').getUTCDay() !== 5) d = addDays(d, 1); return d; }
  if (/\bnext month\b/.test(t)) return addDays(lastOfMonth(on), 5);
  return null;
}

const PAY = /\b(pay|paying|paid|payment|send|sending|bring|drop|clear|catch up|cover|settle)/i;
const FULL = /\b(the rest|rest of|remaining|remainder|balance|in full|full amount|everything|all of (it|my|the))\b/i;

/**
 * Every promise in a note, found without the model: "will pay $250 on the 23rd",
 * "paying full balance 11/20", "a payment tonight for $700 and the rest next week" (two:
 * $700 tonight, then the balance next week). The model reads better; this is the floor
 * when reading is off or over its cap.
 */
/** Words that make a payment a hope, not a promise. */
const HOPE = /\b((?:may|might)\s+(?:be\s+able\s+to\s+)?(?:pay|send|bring|have|get|come|drop)|maybe|possibly|hopefully|hoping|hopes?\s+to|trying\s+to|will\s+try|try\s+to|not\s+sure|if\s+(?:she|he|they|i)\s+can)\b/i;

/**
 * Money someone else has committed and is sending: a rental assistance program's "check to follow
 * within 15-30 business days", "you can expect to receive the check within thirty business days",
 * "check is on the way" (owner, Dec 2026: 100-312's letter was never read as a promise).
 */
const CHECK_COMING = /\b(check|payment|funds)\s+(?:is\s+|will\s+be\s+)?(?:on\s+(?:the|its)\s+way|in\s+the\s+mail|to\s+follow|(?:sent|mailed|issued|released)\s+within)|\b(?:receive|expect)\w*\s+(?:to\s+receive\s+)?(?:the|a|their|its)\s+(?:check|payment)\b/i;

/**
 * A note the portal wrote itself ("Case closed in the Nova portal on Nov 25: Paid in full — check
 * from program on the way", "Uploaded from the Nova portal"): a record of what staff did, never a
 * promise by the tenant. Read as one, 100-312's close note became a promise to clear the balance by
 * Nov 25 that was "not kept", and that alone suggested a NTQ (owner, Dec 2026).
 */
export const PORTAL_NOTE = /\b(?:in|from|by)\s+the\s+Nova\s+portal\b/i;

export function findPromises(note: string, noted: string): Promise_[] {
  if (PORTAL_NOTE.test(note)) return [];
  if (!PAY.test(note) && !CHECK_COMING.test(note)) return [];
  // The one dollar figure in the note: what a check coming is for, when its own sentence has none.
  const figures = note.match(/\$\s?[\d,]+(?:\.\d{1,2})?/g) ?? [];
  const only = figures.length === 1 ? Number(figures[0].replace(/[$,\s]/g, '')) : null;
  // "… and the rest next week", "… then the balance by Friday": each part is its own promise.
  const parts = note.split(/(?:[.;!]\s+|,?\s+(?:and\s+)?then\s+|,?\s+and\s+(?=(?:pay\s+|send\s+)?(?:the\s+)?(?:rest|remaining|remainder|balance)\b))/i)
    .map((x) => x.trim()).filter(Boolean);
  const out: Promise_[] = [];
  for (const part of parts) {
    const coming = CHECK_COMING.test(part);
    if (!PAY.test(part) && !FULL.test(part) && !coming) continue;
    /* A hope is not a promise (owner, Nov 2026: Tavon Fenwick, 107-05, "may pay sometime next
       week, hopefully" earned a wait). "Will pay in 2 weeks" still is one (860-05). */
    if (HOPE.test(part)) continue;
    const amt = part.match(/\$\s?([\d,]+(?:\.\d{1,2})?)|\b(\d{2,5}(?:\.\d{2})?)\s*(?:dollars|\$)/i);
    const amount = amt ? Number(String(amt[1] ?? amt[2]).replace(/,/g, '')) : coming ? only : null;
    const date = noteDate(part, noted);
    if (!date && amount == null) continue;
    out.push({ date, amount, text: note.slice(0, 200), noted_on: noted, full: amount == null && FULL.test(part) });
  }
  return out;
}

/**
 * The promise in a relevant file, if it has one. A file read before Dec 2026 kept a window ("check
 * to follow within 15-30 business days") as no date at all; its summary is read by the plain rules
 * for the date, counted from the file's own date.
 */
export function filePromise(f: { relevant?: boolean; promise_date?: string | null; promise_amount?: number | null;
  name?: string; summary?: string; at?: string; doc_date?: string | null }): Promise_ | null {
  if (!f.relevant) return null;
  const noted = String(f.at ?? '').slice(0, 10);
  const text = `${f.name}: ${f.summary}`;
  let date = f.promise_date ?? null;
  let amount = f.promise_amount ?? null;
  if (!date) {
    const byRule = findPromises(String(f.summary ?? ''), f.doc_date ?? noted).find((p) => p.date);
    if (byRule) { date = byRule.date; amount = amount ?? byRule.amount; }
  }
  if (!date && amount == null) return null;
  return { date, amount, text, noted_on: noted };
}

/** The first promise in a note (see findPromises). */
export function findPromise(note: string, noted: string): Promise_ | null {
  return findPromises(note, noted)[0] ?? null;
}

const MOVE_DATE = (t: string, on: string) => noteDate(t.replace(/\b(notice|gave notice) (on|dated) [^.,;]*/i, ''), on);

/**
 * A death, a move-out or a notice to vacate in the notes, found without the model: the
 * newest note that says one. A death outranks a move-out, which outranks a notice.
 */
export function lifeEvent(notes: NoteLite[]): LifeEvent | null {
  const sorted = [...notes].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const find = (kind: LifeEvent['kind'], re: RegExp, cat?: RegExp) => {
    const n = sorted.find((x) => re.test(x.text) || Boolean(cat && cat.test(x.category)));
    if (!n) return null;
    const on = String(n.at).slice(0, 10);
    return { kind, noted_on: on, on: kind === 'deceased' ? null : MOVE_DATE(n.text, on), text: n.text.slice(0, 200) } as LifeEvent;
  };
  return find('deceased', /\b(deceased|passed away|has died|died|found dead|death of the tenant)\b/i)
    ?? find('moved_out', /\b(already moved out|has moved out|moved out|has vacated|vacated the (unit|apartment)|turned in (the )?keys|returned (the )?keys|keys (were |was )?returned|abandoned the (unit|apartment))\b/i)
    ?? find('notice_to_vacate', /\b(notice to vacate|(30|thirty)[- ]day notice|not (be )?renewing|won'?t be renewing|will (be )?(moving|move) out|will (be )?vacating|vacating (the|my) apartment|moving out)\b/i,
      /notice to vacate|30 day notice/i);
}

/* ------------------------------------------- did the tenant keep their word? */

export type Payment = { on: string; amt: number };

/** What it takes to check a promise to clear the balance: the balance now and the ledger since. */
export type Ledger = { balanceNow: number; charges: Payment[];
  /** What may stay open when the balance counts as cleared (unpaid Section 8 charges). */
  floor?: number };

export type PromiseCheck = {
  noted_on: string | null; date: string | null; amount: number | null; text: string; full?: boolean;
  /**
   * kept: paid (the amount, or the whole balance) by the date. late: paid it, after the date.
   * partly: paid some of it. broken: paid nothing toward it. open: the date has not come yet.
   * undated: no date was promised, so only what was paid since is said.
   */
  status: 'kept' | 'late' | 'partly' | 'broken' | 'open' | 'undated';
  /** Paid from the day of the note to the promised date, and after it up to today. */
  paid_by_date: number; paid_after: number;
  /** The day the payments reached what was promised (or the first payment, with no amount). */
  paid_on: string | null;
  /** For a promise to clear the balance: what was still owed at the end of the promised day. */
  owed_at_date?: number | null;
};

/** Late, partly or not at all: a promise not kept on time. */
export const notKept = (c: Pick<PromiseCheck, 'status'>) => c.status === 'broken' || c.status === 'partly' || c.status === 'late';

const cents = (n: number) => Math.round(n * 100);

/** The balance at the end of a day: today's, less what was charged since, plus what was paid since. */
export function balanceAt(day: string, l: Ledger, payments: Payment[]): number {
  const after = (xs: Payment[]) => xs.filter((x) => x.on > day).reduce((a, x) => a + cents(x.amt), 0);
  return (cents(l.balanceNow) - after(l.charges) + after(payments)) / 100;
}

/**
 * Checks a promise in the notes against the payments in Rent Manager: what was paid from
 * the day it was made to the day promised, and after. Only payments count. A promise of an
 * amount is kept when that much was paid by the date. A promise to clear the balance ("the
 * rest", "in full") is kept only when the balance was cleared by the date, worked out from the
 * ledger; without the ledger, any payment by the date counts and the amount paid is shown.
 */
export function checkPromise(p: Promise_, payments: Payment[], today: string, ledger?: Ledger | null): PromiseCheck {
  const from = p.noted_on ?? null;
  const mine = payments.filter((x) => (!from || x.on >= from) && x.on <= today).sort((a, b) => a.on.localeCompare(b.on));
  const want = p.amount != null && p.amount > 0 ? cents(p.amount) : null;
  const base = { noted_on: from, date: p.date, amount: p.amount ?? null, text: p.text, full: Boolean(p.full) };
  if (!p.date) {
    const paid = mine.reduce((a, x) => a + cents(x.amt), 0);
    return { ...base, status: 'undated', paid_by_date: paid / 100, paid_after: 0, paid_on: mine[0]?.on ?? null };
  }
  const by = mine.filter((x) => x.on <= p.date!);
  const after = mine.filter((x) => x.on > p.date!);
  const byC = by.reduce((a, x) => a + cents(x.amt), 0);
  const afterC = after.reduce((a, x) => a + cents(x.amt), 0);
  const money0 = { paid_by_date: byC / 100, paid_after: afterC / 100 };
  if (p.full && want == null && ledger) {
    // Cleared means owing no more than may stay open (unpaid Section 8 charges), to the dollar.
    const floor = cents(ledger.floor ?? 0) + 100;
    const owedAt = balanceAt(p.date, ledger, payments);
    if (cents(owedAt) <= floor) return { ...base, ...money0, status: 'kept', paid_on: by[by.length - 1]?.on ?? null, owed_at_date: owedAt };
    if (p.date >= today) return { ...base, ...money0, status: 'open', paid_on: null, owed_at_date: null };
    const cleared = after.find((x) => cents(balanceAt(x.on, ledger, payments)) <= floor);
    if (cleared) return { ...base, ...money0, status: 'late', paid_on: cleared.on, owed_at_date: owedAt };
    return { ...base, ...money0, status: byC + afterC > 0 ? 'partly' : 'broken', paid_on: null, owed_at_date: owedAt };
  }
  // The day the running total reached the promise (or, with no amount, the first payment).
  let run = 0; let reached: string | null = null;
  for (const x of mine) { run += cents(x.amt); if (!reached && (want == null ? run > 0 : run >= want)) reached = x.on; }
  /* A payment of exactly the promised amount is that promise paid: a program's $1,000 check is the
     $1,000 that came in, not an earlier payment of the tenant's own that happened to add up to it. */
  const exact = want != null ? mine.find((x) => cents(x.amt) === want) : undefined;
  const kept = want == null ? byC > 0 : byC >= want;
  // Kept on time stays kept on time: the exact payment is named only when it fits the status.
  if (exact && (exact.on <= p.date! || !kept)) reached = exact.on;
  const out = { ...base, ...money0, paid_on: reached };
  if (kept) return { ...out, status: 'kept' };
  if (p.date >= today) return { ...out, status: 'open' };
  if (want == null ? afterC > 0 : byC + afterC >= want) return { ...out, status: 'late' };
  if (byC + afterC > 0) return { ...out, status: 'partly' };
  return { ...out, status: 'broken' };
}

/**
 * A promise of an amount that has come in: kept, with a payment of exactly that amount since the
 * note. It is done, so it is no reason to wait. Only an exact payment counts, so a tenant's rent
 * payment that merely adds up to a promise does not end it.
 */
export function promiseCameIn(p: Promise_ | null, payments: Payment[], today: string, ledger?: Ledger | null): boolean {
  if (!p || p.amount == null || p.amount <= 0) return false;
  if (checkPromise(p, payments, today, ledger).status !== 'kept') return false;
  return payments.some((x) => cents(x.amt) === cents(p.amount!) && (!p.noted_on || x.on >= p.noted_on) && x.on <= today);
}

/**
 * The promises that count against a tenant: those not kept on time since the last one they kept.
 * A kept promise shows they keep their word now, so what they missed before it no longer stops a
 * wait (owner, Dec 2026: 65-305 paid in full by its Nov 20 promise, yet two October promises paid
 * ten days late still made every new promise a NTQ). A promise still open counts for nothing.
 */
export function brokenSinceKept(checks: Pick<PromiseCheck, 'status' | 'date' | 'noted_on'>[]): number {
  const day = (c: Pick<PromiseCheck, 'date' | 'noted_on'>) => String(c.date ?? c.noted_on ?? '');
  const lastKept = checks.filter((c) => c.status === 'kept').map(day).sort().pop() ?? '';
  return checks.filter((c) => notKept(c) && day(c) > lastKept).length;
}

/** The promises a tenant made, each once: the same date and amount noted twice is one promise. */
export function distinctPromises(list: Promise_[]): Promise_[] {
  const seen = new Map<string, Promise_>();
  for (const p of [...list].sort((a, b) => String(a.noted_on ?? '').localeCompare(String(b.noted_on ?? '')))) {
    if (!p.date && p.amount == null) continue;
    const k = `${p.date ?? '-'}|${p.amount ?? (p.full ? 'full' : '-')}`;
    if (!seen.has(k)) seen.set(k, p);
  }
  return [...seen.values()];
}

/** How a check reads on the screen, in one line. */
export function promiseLine(c: PromiseCheck): string {
  const what = c.amount ? money(c.amount) : c.full ? 'the balance' : 'a payment';
  const head = c.date ? `${what} by ${fmtDay(c.date)}` : what;
  const paid = (n: number) => money(n);
  const still = c.full && c.owed_at_date != null ? `, still owed ${paid(c.owed_at_date)} on ${fmtDay(c.date)}` : '';
  switch (c.status) {
    // What reached the promise, not every payment since the note: a $1,150 promise kept by a $1,150
    // check reads "$1,150.00 paid by Nov 23", not "$2,150.00 paid" with a later payment added in.
    case 'kept': return `${head}: kept${c.full ? ' — balance cleared' : ` — ${paid(c.amount ? Math.min(c.paid_by_date, c.amount) : c.paid_by_date)} paid`}${c.paid_on ? ` by ${fmtDay(c.paid_on)}` : ''}`;
    case 'late': return `${head}: not kept on time — ${c.full ? 'cleared' : 'paid'} ${c.paid_on ? `on ${fmtDay(c.paid_on)}` : `${paid(c.paid_after)} after the date`}`;
    case 'partly': return `${head}: not kept — ${paid(c.paid_by_date + c.paid_after)} paid${still}`;
    case 'broken': return `${head}: not kept — nothing paid`;
    case 'open': return `${head}: not due yet — ${c.paid_by_date > 0 ? `${paid(c.paid_by_date)} paid so far` : 'nothing paid yet'}`;
    default: return `${head}, no date: ${c.paid_by_date > 0 ? `${paid(c.paid_by_date)} paid since` : 'nothing paid since'}`;
  }
}

/* ------------------------------------------------------------ the case */

export type CaseRow = {
  id: string; status: 'open' | 'closed';
  approved_on: string; issued_on: string | null; signed_on: string | null;
  sent_marshal_on: string | null; served_on: string | null; quit_on: string | null;
  hold_until: string | null; prequit_sent_on: string | null;
  audit_ok: boolean | null; sent_attorney_on: string | null; docket_no: string | null;
  court: Record<string, any>; invalid_on: string | null; reinstatement_sent_on: string | null;
  closed_on: string | null; outcome: string | null;
  checks: Record<string, any>; auto: Record<string, any>;
  /** Signed off to the attorney as an intake: they do the NTQ and the court, not Nova. */
  intake?: boolean | null;
};

export type StageKey =
  | 'approved' | 'intake' | 'issued' | 'at_marshal' | 'served' | 'pre_quit' | 'quit_review'
  | 'attorney_prep' | 'in_court' | 'stipulation' | 'reinstating' | 'on_hold' | 'closed';

/** The stages in the order a case moves through them. Short words, one line each. */
export const STAGES: { key: StageKey; label: string; who: string }[] = [
  { key: 'approved',      label: 'Approved',        who: 'Issue the NTQ' },
  { key: 'intake',        label: 'Attorney intake', who: 'Fill the intake, send it to the attorney' },
  { key: 'issued',        label: 'Issued',          who: 'Print, sign and send to the marshal' },
  { key: 'at_marshal',    label: 'At marshal',      who: 'Upload the served NTQ to RM' },
  { key: 'served',        label: 'Served',          who: 'Waiting for the quit date' },
  { key: 'pre_quit',      label: 'PM calls',        who: 'PMs make the last call' },
  { key: 'quit_review',   label: 'Quit-day review', who: 'Audit, then decide' },
  { key: 'attorney_prep', label: 'To attorney',     who: 'Prepare and send the file' },
  { key: 'in_court',      label: 'In court',        who: 'Follow up with the attorney' },
  { key: 'stipulation',   label: 'Stipulation',     who: 'Watch the payments' },
  { key: 'reinstating',   label: 'Reinstating',     who: 'Wait, then reissue' },
  { key: 'on_hold',       label: 'On hold',         who: 'Recheck on the date' },
  { key: 'closed',        label: 'Closed',          who: '' },
];

export const stageLabel = (k: StageKey) => STAGES.find((s) => s.key === k)?.label ?? k;

/**
 * Where an open case is counted (COL-16, SH-01): with the attorney once it was sent (as Legal cases
 * lists it, and the menu and Home count it), otherwise under its own NTQ stage, each one a row of
 * its own on Today whose link opens exactly those cases on the NTQ register. Every open stage but
 * the court's is here, so no open case goes uncounted.
 */
export const NTQ_STAGES: StageKey[] = STAGES.map((s) => s.key).filter((k) => !['in_court', 'stipulation', 'closed'].includes(k));
export const withAttorney = (c: { sent_attorney_on?: string | null }) => Boolean(c.sent_attorney_on);

/**
 * Printing the NTQ is signing it and sending it to the marshal: Nova does all three the same day
 * (owner, Nov 2026). So the day an issued NTQ is printed in the portal is recorded as signed and
 * sent to the marshal, once; a later reprint changes nothing. Null when there is nothing to record.
 */
export function printedPatch(c: Pick<CaseRow, 'status' | 'issued_on' | 'signed_on' | 'sent_marshal_on' | 'served_on' | 'sent_attorney_on'> & { intake?: boolean | null },
  day: string): { signed_on: string; sent_marshal_on: string } | null {
  if (c.status !== 'open' || !c.issued_on || c.intake || c.sent_marshal_on || c.served_on || c.sent_attorney_on) return null;
  return { signed_on: c.signed_on ?? day, sent_marshal_on: c.signed_on ?? day };
}

/** When the tenant must be out: from the day served (or issued), unless typed in. */
export function quitDate(c: Pick<CaseRow, 'quit_on' | 'served_on' | 'issued_on'>, s: CollectionsSettings,
  overridden = false): string | null {
  if (overridden && c.quit_on) return c.quit_on;
  const from = s.quit_from === 'issued' ? c.issued_on : c.served_on;
  return from ? addDays(from, s.quit_days) : c.quit_on;
}

/** The last day the NTQ can be used: about 75 days from service. */
export const expiresOn = (served: string | null, s: CollectionsSettings) =>
  served ? addDays(served, s.validity_days) : null;

/**
 * The day a case's NTQ runs out, or null when it does not: an intake's NTQ is the attorney's, who
 * handles it, so it never expires in the portal and nothing warns that it is running out (owner,
 * Nov 26 2026). Every case-level check goes through this, not expiresOn.
 */
export const ntqExpires = (c: { intake?: boolean | null; served_on?: string | null }, s: CollectionsSettings) =>
  c.intake ? null : expiresOn(c.served_on ?? null, s);

/** The day a reinstated tenant may be given a new NTQ. */
export const reissueOn = (sent: string | null, s: CollectionsSettings) =>
  sent ? addDays(sent, s.reinstatement_wait_days) : null;

/** Where a case is, read from its dates. Nothing stores a stage that could drift from them. */
export function stageOf(c: CaseRow, s: CollectionsSettings, today: string): StageKey {
  if (c.status === 'closed') return 'closed';
  if (c.invalid_on) return 'reinstating';
  if (c.hold_until && c.hold_until > today) return 'on_hold';
  /* An intake goes through the NTQ stages like every case; the attorney issues and serves the NTQ,
     not Nova (owner, Nov 2026). It is at "Attorney intake" until the intake is sent and the date the
     attorney's NTQ went out is recorded; from there the served date, the PM calls, the quit-day review
     and the attorney file are as for a Nova NTQ. Until Nov 26 2026 an intake went straight to Legal
     cases when it was sent. */
  if (c.intake && !c.sent_attorney_on && (!intakeSent(c) || !c.issued_on)) return 'intake';
  const ct = c.court ?? {};
  if (yes(ct.stipulation) && ct.judgment_on && !ct.noncompliance_on && !ct.execution_filed_on && !ct.execution_on && !ct.paid_hold) return 'stipulation';
  if (c.sent_attorney_on) return 'in_court';
  const q = c.quit_on;
  // The audit informs the quit-day decision; only a person sends a case on.
  if (c.checks?.attorney_go) return 'attorney_prep';
  if (q && today >= q) return 'quit_review';
  if (q && today >= addDays(q, -s.prequit_days)) return 'pre_quit';
  if (c.served_on) return 'served';
  // The NTQ is signed and goes to the marshal the day it is printed (owner, Nov 2026): one step,
  // so a signed date alone is already with the marshal. There is no "signed" stage any more.
  // An intake's NTQ is with the attorney's marshal from the day it went out.
  if (c.sent_marshal_on || c.signed_on || (c.intake && c.issued_on)) return 'at_marshal';
  if (c.issued_on) return 'issued';
  return 'approved';
}

/* ------------------------------------------------- the attorney's file */

export type Check = { key: string; label: string; auto?: boolean };

/** What goes to the attorney, and what changes on the ledger first. */
export const ATTORNEY_FILE: Check[] = [
  { key: 'served_ntq', label: 'Served NTQ uploaded', auto: true },
  { key: 'ntq_checked', label: 'Served NTQ checked: signed and served', auto: true },
  { key: 'ledger',     label: 'Full tenant ledger' },
  { key: 'lease',      label: 'Latest signed lease + signed renewals' },
  { key: 'dob',        label: 'Date of birth on file', auto: true },
  { key: 'ssn',        label: 'SSN on file', auto: true },
];

export const LEDGER_CHANGES: Check[] = [
  { key: 'late_removed',   label: 'Late fees since the NTQ removed', auto: true },
  { key: 'rent_to_uo',     label: 'Open rent charges changed to U&O', auto: true },
  { key: 'recurring_uo',   label: 'Recurring rent changed to U&O', auto: true },
  { key: 'late_off',       label: 'Late fees switched off', auto: true },
];

export const RESTORE: Check[] = [
  { key: 'recurring_back', label: 'Recurring charge back to rent', auto: true },
  { key: 'late_on',        label: 'Late fees switched back on', auto: true },
];

/** A tick is a person's if they made one, otherwise what Rent Manager shows. */
export function checkState(c: Pick<CaseRow, 'checks' | 'auto'>, key: string):
  { done: boolean; by: 'person' | 'rm' | null } {
  const m = c.checks?.[key];
  if (m && typeof m.done === 'boolean') return { done: m.done, by: 'person' };
  const a = c.auto?.[key];
  if (typeof a === 'boolean') return { done: a, by: a ? 'rm' : null };
  return { done: false, by: null };
}

/**
 * A case past the marshal with no signed, served NTQ on file — in the portal or in Rent Manager.
 * Cases brought in from Rent Manager after the NTQ went out (Nov 2026) often have none: their
 * served date is the day after the NTQ, by rule, not read from a marshal's return. The attorney
 * cannot file without it, so the case says so until one is uploaded or found in Rent Manager.
 */
export function servedNtqMissing(c: Pick<CaseRow, 'checks' | 'auto' | 'sent_attorney_on' | 'served_on'> & { intake?: boolean | null }, st: StageKey): boolean {
  // An intake's served NTQ is the attorney's own: nothing to upload.
  if (c.sent_attorney_on || !c.served_on || c.intake) return false;
  if (!['served', 'pre_quit', 'quit_review', 'attorney_prep', 'on_hold'].includes(st)) return false;
  return !checkState(c, 'served_ntq').done;
}

/** What has to be done before the file goes to the attorney: an intake's attorney has its served NTQ already. */
export const fileChecks = (c: { intake?: boolean | null }) =>
  c.intake ? ATTORNEY_FILE.filter((k) => !['served_ntq', 'ntq_checked'].includes(k.key)) : ATTORNEY_FILE;
export const fileReady = (c: Pick<CaseRow, 'checks' | 'auto'> & { intake?: boolean | null }) =>
  [...fileChecks(c), ...LEDGER_CHANGES].every((k) => checkState(c, k.key).done);

/** The day an intake was sent to the attorney (the lease and the ledger), or null. */
export const intakeSent = (c: { checks?: Record<string, any> | null }): string | null => c.checks?.intake_sent?.on ?? null;

/**
 * An intake's attorney files the summons later than for a Nova NTQ: four business days more after
 * the case is handed over (owner, Nov 2026), so its first follow-up is not early.
 */
export const INTAKE_FILE_EXTRA_DAYS = 4;

/**
 * An intake: the attorney does the whole process from the NTQ on, from the
 * intake Nova fills out for them. This is what goes with it.
 */
/* An intake is the attorney's from the NTQ on: Nova sends only the lease and the up-to-date ledger,
   with nothing to audit or upload (owner, Nov 2026). It had the intake form, SSN and DOB too. */
export const INTAKE_FILE: Check[] = [
  { key: 'ledger',      label: 'Full tenant ledger' },
  { key: 'lease',       label: 'Latest signed lease + signed renewals' },
];

export const intakeReady = (c: Pick<CaseRow, 'checks' | 'auto'>) => INTAKE_FILE.every((k) => checkState(c, k.key).done);

/* -------------------------------------------- the quit-day outreach audit */

export type NoteLite = { at: string; category: string; text: string;
  /** An email in the history (often the tenant's own), not a note staff typed. */
  email?: boolean };

export type Audit = {
  calls: number; spacedCalls: number; reached: boolean;
  voicemail: boolean; text: boolean; email: boolean;
  ok: boolean; missing: string[]; notes: NoteLite[];
  /** Nothing owed on the quit date: the PM has no call to make, so nothing is missing (owner, Nov 2026). */
  notNeeded?: boolean;
};

const CALL = /\b(call(ed|ing)?|spoke|spoken|phone|vm|voice\s*mail|no\s*answer|n\/a|lvm|left\s*(a\s*)?(message|vm))\b/i;
const REACHED = /\b(spoke|spoken|talked|answered|said|stated|agreed)\b/i;
const VM = /\b(vm|lvm|voice\s*mail|left\s*(a\s*)?(message|msg))\b/i;
const TEXT = /\b(text(ed)?|sms|txt)\b/i;
const EMAIL = /\b(e-?mail(ed)?)\b/i;

/**
 * Did the PMs do the last call properly? From the history notes only: what is
 * not in the notes did not happen. Spoken to the tenant is enough. Otherwise:
 * more than one call, not in the same quarter-hour, plus a voicemail and a text
 * or an email.
 */
export function auditOutreach(notes: NoteLite[], owed?: number | null): Audit {
  const calls = notes.filter((n) => CALL.test(n.text) || /call/i.test(n.category))
    .sort((a, b) => a.at.localeCompare(b.at));
  let spaced = 0;
  let last = -Infinity;
  for (const c of calls) {
    const t = Date.parse(c.at);
    if (t - last >= 15 * 60_000) { spaced++; last = t; }
  }
  const reached = calls.some((n) => REACHED.test(n.text));
  const voicemail = notes.some((n) => VM.test(n.text));
  const text = notes.some((n) => TEXT.test(n.text));
  const email = notes.some((n) => EMAIL.test(n.text) || /communication/i.test(n.category) && EMAIL.test(n.text));

  const missing: string[] = [];
  // A tenant who owes nothing is not called: no calls is not a gap (owner, Nov 2026).
  const notNeeded = owed != null && Number(owed) <= 0;
  if (!reached && !notNeeded) {
    if (spaced < 2) missing.push(spaced === 0 ? 'No call logged' : 'Only one call attempt');
    if (!voicemail) missing.push('No voicemail logged');
    if (!text && !email) missing.push('No text or email logged');
  }
  return { calls: calls.length, spacedCalls: spaced, reached, voicemail, text, email,
    ok: missing.length === 0, missing, notes, ...(notNeeded ? { notNeeded: true } : {}) };
}

/* -------------------------------------------- the court, as the sheet has it */

/*
 * The Eviction Status sheet, column for column (SBM Portfolio's layout, the one
 * with the Execution Wait Override), and its two formulas copied exactly:
 *   Next date to follow up — the first milestone, in sheet order, after which
 *   every later column is blank, plus that milestone's business days.
 *   Status — the last milestone filled in, with the sheet's own words.
 * Its onEdit script hides "Case closed" rows and sorts by property, then unit;
 * the Court page does the same.
 */

export type CourtField = { key: string; label: string; kind: 'date' | 'yn' | 'days' | 'text' };

export const COURT_FIELDS: CourtField[] = [
  { key: 'filed_on',         label: 'Date filed Summons & Complaint', kind: 'date' },
  { key: 'return_on',        label: 'Return date',                    kind: 'date' },
  { key: 'appeared',         label: 'Tenant filed appearance?',       kind: 'yn' },
  { key: 'affidavit',        label: 'Signed affidavit?',              kind: 'yn' },
  { key: 'court_on',         label: 'Date filed default judgment / court date', kind: 'date' },
  { key: 'stipulation',      label: 'Stipulation?',                   kind: 'yn' },
  { key: 'judgment_on',      label: 'Date obtained judgement / stipulation', kind: 'date' },
  { key: 'noncompliance_on', label: 'Date filed non-compliance',      kind: 'date' },
  { key: 'execution_filed_on', label: 'Date filed for execution',     kind: 'date' },
  { key: 'execution_on',     label: 'Date obtained execution',        kind: 'date' },
  { key: 'motion_open',      label: 'Filed motion to open?',          kind: 'yn' },
  { key: 'motion_on',        label: 'Motion to open, court date',     kind: 'date' },
  { key: 'stay_until',       label: 'Stay of execution through',      kind: 'date' },
  { key: 'eviction_on',      label: 'Eviction date',                  kind: 'date' },
  { key: 'execution_wait',   label: 'Execution wait override (days)', kind: 'days' },
  { key: 'attorney',         label: 'Attorney',                       kind: 'text' },
];

/** The sheet's milestone columns after "sent to attorney", in its order. */
const SHEET_ORDER = ['filed_on', 'return_on', 'court_on', 'judgment_on', 'noncompliance_on',
  'execution_filed_on', 'execution_on', 'motion_on', 'eviction_on'] as const;

const yes = (v: any) => String(v ?? '').trim().toLowerCase() === 'yes';
const no = (v: any) => String(v ?? '').trim().toLowerCase() === 'no';

/** The sheet's Status column. */
export function courtStatus(sent: string | null, ct0: Record<string, any>, closed: string | null): string {
  const ct = heard(ct0);
  if (closed) return 'Case closed';
  // Paid in full after the judgment: the case stays open on the judgment (owner, Nov 2026).
  if (ct.paid_hold) return 'Judgment kept';
  if (ct.eviction_on) return 'Eviction date';
  if (ct.motion_on) return 'Motion to open';
  if (ct.execution_on) return 'Execution';
  if (ct.execution_filed_on) return 'Filed for execution';
  /* A stipulation the tenant broke is no longer a stipulation. Until Nov 24 2026 a case with the
     non-compliance filed but no execution yet still read "Stipulation" and stayed on the
     Stipulations tab (Noelle Danforth, 212-A04, non-compliance Nov 18). */
  if (ct.noncompliance_on && yes(ct.stipulation)) return 'Non-compliance';
  if (ct.judgment_on) return yes(ct.stipulation) ? 'Stipulation' : 'Judgment';
  if (ct.court_on) return yes(ct.appeared) ? 'Court' : 'Default Judgment';
  if (ct.default_denied_on) return 'Default denied';
  if (ct.return_on) return 'Return date';
  if (ct.filed_on) return 'Filed WSC';
  if (sent) return 'Sent to attorney';
  return '';
}

export type FollowUp = { date: string | null; text: string; extended?: number; base?: string; stay?: string; held?: string };

/** The sheet's "Next date to follow up", as a date or the words it shows instead. */
/** A motion the court already decided no longer drives the status or the follow-up. */
const heard = (ct: Record<string, any>) => {
  if (!ct?.motion_result) return ct ?? {};
  const { motion_on: _m, ...rest } = ct;
  return rest;
};

/**
 * The sheet's "Next date to follow up" — and, when someone extended it (with a
 * reason, for a delay), that many more days, for as long as the sheet's own
 * date is the one that was extended. A new step clears the extension.
 */
export function followUp(sent: string | null, ct0: Record<string, any>, closed: string | null,
  /** The case is held until this day: nothing is due (or late) before it, and it comes back on it. */
  hold?: string | null): FollowUp {
  let out = sheetFollowUp(sent, ct0, closed);
  const x = ct0?.extend;
  if (out.date && x?.from === out.date && Number(x.days) > 0) {
    const d = addDays(out.date, Number(x.days));
    out = { date: d, text: d, extended: Number(x.days), base: out.date };
  }
  /* A stay of execution (an objection denied with a stay) runs through `stay_until`, the 14th day:
     nothing goes ahead before it passes, so the follow-up is that last day and the case turns late
     the day after, the day it can go ahead, to say so (owner, Nov 2026). */
  const stay = ct0?.stay_until;
  if (!closed && stay && out.date && out.date < stay && !ct0?.paid_hold) out = { ...out, date: stay, text: stay, stay };
  // A case put on hold was pushed off for a reason: not late while held; it comes back on the date.
  if (!closed && hold && out.date && out.date < hold) out = { ...out, date: hold, text: hold, held: hold };
  return out;
}

/** The sheet's formula, exactly. */
function sheetFollowUp(sent: string | null, ct0: Record<string, any>, closed: string | null): FollowUp {
  const ct = heard(ct0);
  const d = (date: string) => ({ date, text: date });
  if (closed) return { date: null, text: 'Case closed!' };
  /* Paid in full after the judgment: the judgment is kept for six months to hold the tenant to
     paying on time. Each month's rent is checked on the 11th (owner, Nov 2026); the last
     follow-up is the day the judgment runs out. */
  if (ct.paid_hold) {
    const until = ct.paid_hold.until ?? judgmentGoodUntil(ct.judgment_on);
    const next = recheckOn11th(ct.paid_hold.checked_on ?? ct.paid_hold.paid_on ?? ct.judgment_on);
    const date = until && next > until ? until : next;
    return d(date);
  }
  const after = (k: string | null) => {
    const i = k ? SHEET_ORDER.indexOf(k as any) : -1;
    return SHEET_ORDER.slice(i + 1).every((x) => !ct[x]);
  };
  if (!sent && SHEET_ORDER.every((x) => !ct[x])) return { date: null, text: 'No data to show yet' };
  // An intake's attorney takes four business days more to file (court.file_extra_days, owner Nov 2026).
  if (after(null)) return d(addWorkdays(sent!, 2 + Math.max(0, Number(ct.file_extra_days ?? 0) || 0)));
  if (after('filed_on')) return d(addWorkdays(ct.filed_on, 2));
  // A default judgment the court denied: the attorney re-files; checked three business days on.
  if (after('return_on') && ct.default_denied_on && !yes(ct.appeared)) return d(addWorkdays(ct.default_denied_on, 3));
  /* After the return date (owner, Nov 2026): no appearance, three business days to file the
     default; an appearance, six, as the court can take six business days to set a date. */
  if (after('return_on')) return d(addWorkdays(ct.return_on, yes(ct.appeared) ? 6 : 3));
  if (after('court_on')) return d(yes(ct.appeared) ? ct.court_on : addWorkdays(ct.court_on, 6));
  if (after('judgment_on')) {
    if (yes(ct.stipulation)) return { date: null, text: 'Stipulation' };
    if (no(ct.stipulation)) return d(addWorkdays(ct.judgment_on, 6));
    return { date: null, text: 'Specify Stipulation or Judgment' };
  }
  if (after('noncompliance_on')) return d(addWorkdays(ct.noncompliance_on, 6));
  /* The attorney files the execution with the non-compliance, the same day (owner, Nov 2026): the
     court rules on the non-compliance first, so it is followed up like one, not like an execution. */
  if (after('execution_filed_on')) return d(addWorkdays(ct.execution_filed_on, ct.noncompliance_on && ct.noncompliance_on === ct.execution_filed_on ? 6 : 3));
  if (after('execution_on')) {
    const w = Number(ct.execution_wait ?? 0);
    const usual = addDays(addWorkdays(ct.execution_on, 6), Number.isFinite(w) ? w : 0);
    // Never later than a few days before the execution runs out, so there is time to re-file.
    const by = addDays(executionRunsOut(ct.execution_on)!, -REFILE_WARN_DAYS);
    return d(usual < by ? usual : by);
  }
  if (after('motion_on')) return d(addWorkdays(ct.motion_on, 1));
  return d(ct.eviction_on);
}

/**
 * An execution is good for 30 days from the day it was issued; after that the attorney must file
 * again before the marshal can evict (owner, Nov 2026). `REFILE_WARN_DAYS` before it runs out the
 * case says so and offers the re-filing.
 */
export const EXECUTION_DAYS = 30;
export const REFILE_WARN_DAYS = 5;
export const executionRunsOut = (issued: string | null | undefined) => (issued ? addDays(issued, EXECUTION_DAYS) : null);

/** Just the date, for sorting and "due" lists. */
export const nextFollowUp = (sent: string | null, ct: Record<string, any>) => followUp(sent, ct, null).date;

/** The sheet's "Days to follow up": DAYS(next, NOW()). */
export const daysToFollowUp = (f: FollowUp, today: string) => (f.date ? daysBetween(today, f.date) : null);

/* The Stipulation tab: up to ten payments, each a date and a Paid tick. */
export type StipPayment = { due: string; amount?: number; paid?: boolean;
  /** U&O (the month's rent), an arrearage payment, or anything else the agreement says. */
  kind?: 'uo' | 'arrearage' | 'other';
  /** How it was confirmed: 'rm' (payments in Rent Manager), 'hand' (a person, with a reason). */
  by?: 'rm' | 'hand' | null; paid_on?: string | null; received?: number | null;
  /** Checked the day after it was due and not found in Rent Manager. */
  late?: boolean; checked_on?: string | null; note?: string | null;
  /** Made, but after the day after it was due (the tenant caught up). */
  paid_late?: boolean };
export type Stip = { obtained_on?: string | null; final_stay?: string | null; end_on?: string | null;
  /** The close-out invoice (owner, Dec 1 2026): charged on the tenant's ledger on the day the stipulation ends. */
  close_out?: { amount?: number | null; on?: string | null; charge_id?: number | null; posted_on?: string | null } | null;
  /** The day Rent Manager's payments were last matched to it (once a day). */
  checked_on?: string | null;
  payments?: StipPayment[]; doc_id?: string | null; total?: number | null;
  /** The stipulation's PDF in the tenant's history in Rent Manager (owner, Dec 14 2026), so the property
   *  managers see it there: which document was posted, as which history note, and when. Posted once per document. */
  rm_note?: { doc_id: string; note_id?: number | null; on: string } | null };

/** The stipulation's document still has to go into the tenant's history in Rent Manager: there is one, and it
 *  is not the one already posted (a new stipulation's document is posted too). */
export const stipNeedsRm = (st: Stip | null | undefined) => Boolean(st?.doc_id && st.rm_note?.doc_id !== st.doc_id);

/** What the stipulation's note in the tenant's Rent Manager history says. */
export function stipNoteText(st: Stip, docket: string | null | undefined): string {
  const pays = (st.payments ?? []).length;
  return `Stipulation${st.obtained_on ? ` of ${fmtDay(st.obtained_on)}` : ''}${docket ? `, docket ${docket}` : ''}: `
    + `${pays} payment${pays === 1 ? '' : 's'}${st.end_on ? `, ends ${fmtDay(st.end_on)}` : ''}. Uploaded from the Nova portal.`;
}

/** The next payment the tenant owes under the stipulation (the first not paid). */
/** A final stay of execution: the tenant agreed to move out by the end date, and cannot ask for more time. */
export const isFinalStay = (st: { final_stay?: string | null } | null | undefined) => String(st?.final_stay ?? '').trim().toLowerCase() === 'yes';

export function nextStipPayment(stip: Stip | null): { due: string | null; amount?: number; text: string; late?: boolean } {
  const p = [...(stip?.payments ?? [])].filter((x) => x?.due).sort((a, b) => a.due.localeCompare(b.due));
  if (!p.length) return { due: null, text: 'No payment schedule yet' };
  const n = p.find((x) => !x.paid);
  if (!n) return { due: stip?.end_on ?? null, text: 'Every payment made' };
  return { due: n.due, amount: n.amount, text: n.due, late: Boolean(n.late) };
}

/** The whole schedule at a glance: paid, late, still to come. */
export function stipState(stip: Stip | null, today: string) {
  const p = [...(stip?.payments ?? [])].filter((x) => x?.due).sort((a, b) => a.due.localeCompare(b.due));
  const paid = p.filter((x) => x.paid);
  const late = p.filter((x) => !x.paid && (x.late || x.due < today));
  const sum = (l: StipPayment[]) => l.reduce((a, x) => a + Number(x.amount ?? 0), 0);
  return { payments: p, paid: paid.length, late, total: sum(p), paidAmount: sum(paid), left: sum(p.filter((x) => !x.paid)),
    next: p.find((x) => !x.paid) ?? null, done: p.length > 0 && paid.length === p.length };
}

/**
 * The first day whose Rent Manager payments count toward a stipulation: three days before it was
 * obtained (a payment brought to court a little early), or before its first installment when the
 * obtained date is missing or after it (a typo: Owen Jarrett's says 2027 for a schedule starting
 * Nov 2026, which counted no money at all). Pure: tested in scripts/test-collections.mts.
 */
export function stipMoneyFrom(obtainedOn: string | null | undefined, firstDue: string | null, day: string) {
  const start = obtainedOn && (!firstDue || obtainedOn <= firstDue) ? obtainedOn : firstDue ?? obtainedOn ?? day;
  return addDays(start, -3);
}

/**
 * The stipulation's payments matched to what the tenant paid in Rent Manager, oldest due first.
 *
 * Money received goes to the earliest payment not yet covered, whenever it came in: a payment is
 * made once everything due up to and including it has been paid, and "late" only while it is not.
 * A tenant who paid part, then caught up, is up to date: the payment shows as paid late, and is
 * no longer flagged for non-compliance (owner, Nov 2026). Until Nov 24 2026 each payment only
 * counted money received between the one before and the day after its own due date, so a
 * catch-up payment went to a later payment and the missed one stayed missed for good (Audrey
 * Lindell, 186-C03: $2,290 due by Nov 10, $2,290 paid by Nov 12, still flagged).
 *
 * Every installment is judged from Rent Manager this way, ticks brought in from the Eviction Status
 * sheet too: money goes to the oldest open installment no matter when it was paid, installments are
 * paid in the order they were due (owner, Nov 26 2026). Only a payment a person marked paid by hand,
 * with a reason, stays paid; it still uses its share of the money, so the money is not counted twice. A payment with no amount is made when anything came in around its date.
 * Only payments due before `day` are judged. Pure: tested in scripts/test-collections.mts.
 */
export function matchStipPayments(list0: StipPayment[], pays: { date: string; amount: number }[], day: string, obtainedOn?: string | null):
  { list: StipPayment[]; changes: { due: string; now: 'paid' | 'paid_late' | 'missed'; amount: number; received: number; on?: string }[] } {
  const c = (n: number) => Math.round(Number(n || 0) * 100);
  const list = [...list0].filter((p) => p?.due).sort((a, b) => a.due.localeCompare(b.due));
  const from = stipMoneyFrom(obtainedOn, list[0]?.due ?? null, day);
  /* Every payment in Rent Manager up to and including today counts. Until Nov 25 2026 only payments
     before today did, so a payment made the day of the check (Kamal Bristow, 84-23: $45 paid the
     morning of Nov 25, the rest of his Nov 20 payment) stayed "short" even after Check Rent Manager now. */
  const got = pays.filter((x) => x.date >= from && x.date <= day).sort((a, b) => a.date.localeCompare(b.date));
  const total = got.reduce((a, x) => a + c(x.amount), 0);
  /** The day the money received reached `need` cents, or null if it has not. */
  const reached = (need: number) => {
    let run = 0;
    for (const x of got) { run += c(x.amount); if (run >= need - 0.5) return x.date; }
    return need <= 0 ? from : null;
  };
  const changes: { due: string; now: 'paid' | 'paid_late' | 'missed'; amount: number; received: number; on?: string }[] = [];
  let owedBefore = 0;
  const out = list.map((p, i) => {
    const want = c(p.amount ?? 0);
    const before = owedBefore;
    owedBefore += want;
    /* Only a tick by hand (a person, with a reason) stays as it is; it still uses its share. A tick from
       the Eviction Status sheet is judged from Rent Manager like any other (owner, Nov 26 2026: money
       goes to the oldest open installment, in the order they were due). Before that the sheet's ticks
       were kept, so a "paid" on the sheet that Rent Manager does not show was never questioned. */
    if (p.paid && p.by === 'hand') return p;
    if (p.due >= day) return p;
    const grace = addDays(p.due, 1);
    if (want > 0) {
      const on = reached(before + want);
      const received = Math.max(0, Math.min(want, total - before)) / 100;
      if (on) {
        const paidLate = on > grace;
        if (p.paid && p.paid_on === on && Boolean(p.paid_late) === paidLate && !p.late) return p;
        changes.push({ due: p.due, now: paidLate ? 'paid_late' : 'paid', amount: want / 100, received: want / 100, on });
        return { ...p, paid: true, by: 'rm' as const, paid_on: on, received: want / 100, late: false, paid_late: paidLate, checked_on: day };
      }
      if (p.late && p.received === received && !p.paid) return { ...p, checked_on: day };
      if (!p.late || p.paid) changes.push({ due: p.due, now: 'missed', amount: want / 100, received });
      return { ...p, paid: false, by: null, paid_on: null, late: true, paid_late: false, received, checked_on: day };
    }
    // No amount on the schedule: anything that came in from the payment before to the day after.
    const lo = i > 0 ? addDays(list[i - 1].due, 1) : from;
    const inWindow = got.filter((x) => x.date >= lo && x.date <= grace);
    if (inWindow.length) {
      if (p.paid) return p;
      const sum = inWindow.reduce((a, x) => a + c(x.amount), 0) / 100;
      changes.push({ due: p.due, now: 'paid', amount: 0, received: sum, on: inWindow[inWindow.length - 1].date });
      return { ...p, paid: true, by: 'rm' as const, paid_on: inWindow[inWindow.length - 1].date, received: sum, late: false, checked_on: day };
    }
    if (p.late) return { ...p, checked_on: day };
    changes.push({ due: p.due, now: 'missed', amount: 0, received: 0 });
    return { ...p, late: true, received: 0, checked_on: day };
  });
  return { list: out, changes };
}

/**
 * A tenant who paid after the NTQ, on the quit date (owner, Nov 2026): the case waits for the 11th
 * of next month and the balance is checked again. But when the NTQ runs out before then, there is
 * nothing to wait for: the case closes as paid a week after the payment, once it has had time to
 * come back (a returned payment opens the balance again). Pure: tested in scripts/test-collections.mts.
 */
export function paidUpPlan(c: { served_on?: string | null; intake?: boolean | null; auto?: Record<string, any> | null }, s: CollectionsSettings, today: string):
  { kind: 'recheck' | 'close_after'; until: string; expires: string | null } {
  const back = recheckOn11th(today);
  const expires = ntqExpires(c, s);
  if (!expires || expires >= back) return { kind: 'recheck', until: back, expires };
  const paid = c.auto?.last_paid_on as string | undefined;
  const week = addDays(paid && paid <= today ? paid : today, 7);
  return { kind: 'close_after', until: week > today ? week : today, expires };
}

/**
 * What a paid-up case at its quit-day review offers (CaseView): close it as paid, and/or wait.
 * Back from an 11th recheck and still owing nothing, it can wait for the next 11th again, as often
 * as the tenant keeps paying while the NTQ runs (owner, Dec 14 2026: back from the Dec 11 recheck,
 * still nothing owed, and only "Close as paid" was offered). Back from the week after the payment
 * (`paid_close`), it only closes. Pure (tested in scripts/test-collections.mts).
 */
export function paidUpChoices(c: { checks?: Record<string, any> | null; served_on?: string | null; intake?: boolean | null; auto?: Record<string, any> | null },
  s: CollectionsSettings, today: string): { wait: { kind: 'recheck' | 'close_after'; until: string } | null; closeFirst: boolean } {
  const plan = paidUpPlan(c, s, today);
  const closeNow = plan.kind === 'close_after' && plan.until <= today;
  const back = c.checks?.paid_close ?? c.checks?.paid_recheck;
  if (c.checks?.paid_close) return { wait: null, closeFirst: true };
  // Waiting again only makes sense for a later day than the recheck it is back from.
  const wait = closeNow || (back && plan.until <= String(back.until ?? '')) ? null : { kind: plan.kind, until: plan.until };
  return { wait, closeFirst: !wait || Boolean(back) };
}

/** Sort the way the sheet's script does: property, then unit. */
export function sheetSort<T extends { property_short?: string | null; property_name?: string | null; unit?: string | null; name?: string | null }>(rows: T[]): T[] {
  const k = (r: T) => [String(r.property_short ?? r.property_name ?? ''), String(r.unit ?? r.name ?? '')];
  return [...rows].sort((a, b) => {
    const [a1, a2] = k(a); const [b1, b2] = k(b);
    return a1.localeCompare(b1, undefined, { numeric: true }) || a2.localeCompare(b2, undefined, { numeric: true });
  });
}

/* --------------------------------------------------------- the next step */

/**
 * The one thing to do on a case today, and when it is due.
 *
 * A case that was on hold was pushed off for a reason, so it is never late for the time it
 * was held (owner, Nov 2026): when the hold is over, a step whose date fell inside the hold is
 * due on the day the hold ended, with the same grace it had, as if the clock stopped while it
 * was held. The hold's date is kept on the case for this (the morning run no longer clears it).
 */
export function nextStep(c: CaseRow, s: CollectionsSettings, today: string):
  { text: string; due: string | null; late: boolean } {
  const st = stageOf(c, s, today);
  const raw = stepFor(c, s, st, today);
  const h = c.hold_until;
  if (st === 'on_hold' || !h || h > today || !raw.due || raw.due >= h) return raw;
  const shift = daysBetween(raw.due, h);
  const then = stepFor(c, s, st, addDays(today, -shift));
  return { text: raw.text, due: h, late: then.late };
}

function stepFor(c: CaseRow, s: CollectionsSettings, st: StageKey, today: string):
  { text: string; due: string | null; late: boolean } {
  const late = (d: string | null) => Boolean(d && d < today);
  switch (st) {
    case 'approved':    return { text: 'Issue the NTQ', due: c.approved_on, late: late(addDays(c.approved_on, 2)) };
    case 'intake': {
      const sent = intakeSent(c);
      if (!sent) return { text: intakeReady(c) ? 'Send the intake to the attorney' : 'Fill out the attorney intake', due: c.approved_on, late: late(addDays(c.approved_on, 2)) };
      // Sent: waiting for the attorney's NTQ to go out, entered by hand when they say so.
      return { text: 'Enter the date the attorney’s NTQ went out', due: addDays(sent, 7), late: late(addDays(sent, 10)) };
    }
    case 'issued':      return { text: 'Print the NTQ, sign it and send it to the marshal', due: c.issued_on, late: late(addDays(c.issued_on!, 2)) };
    case 'at_marshal':
      // An intake: the attorney's marshal serves it; the served date comes from the attorney.
      if (c.intake) return { text: 'Enter the served date from the attorney', due: addDays(c.issued_on!, 10), late: late(addDays(c.issued_on!, 14)) };
      return (c as any).signed_ntq?.ok
        ? { text: 'Confirm the served date', due: null, late: false }
        /* Due the day before the quit date (owner, Nov 2026): the marshal's returns come back late,
           and it is needed only before the file goes to the attorney. It was due a week after it
           went to the marshal, and every case was overdue on Today. */
        : { text: 'Upload the served NTQ', due: c.quit_on ? addDays(c.quit_on, -1) : addDays((c.sent_marshal_on ?? c.signed_on)!, 30),
          late: late(c.quit_on ? addDays(c.quit_on, -1) : addDays((c.sent_marshal_on ?? c.signed_on)!, 30)) };
    case 'served':      return { text: `PM calls start ${fmtDay(c.quit_on ? addDays(c.quit_on, -s.prequit_days) : null)}`, due: c.quit_on ? addDays(c.quit_on, -s.prequit_days) : null, late: false };
    case 'pre_quit': {
      // Nothing owed: the PM has no call to make (owner, Nov 2026).
      if (Number((c as any).owed_now ?? 1) <= 0) return { text: 'No calls needed: nothing owed', due: c.quit_on, late: false };
      // Late only once its day has passed, like every other step (owner, Nov 2026).
      const due = addDays(c.quit_on!, -s.prequit_days);
      return { text: c.prequit_sent_on ? 'PMs are calling' : 'Send the call list to the supervisor', due, late: !c.prequit_sent_on && late(due) };
    }
    case 'quit_review':
      // Back from "paid after the NTQ, look again on the 11th": still paid up, or not.
      // Back a week after the payment, with the NTQ running out: close as paid if it did not come back.
      if (c.checks?.paid_close) return { text: 'The payment held a week: close as paid (to the attorney if it came back)', due: c.checks.paid_close.until, late: late(addDays(c.checks.paid_close.until, 2)) };
      if (c.checks?.paid_recheck) return { text: 'Recheck the balance: still paid, close or wait again; owing, to the attorney', due: c.quit_on, late: late(addDays(c.quit_on!, 2)) };
      return { text: 'Audit the calls and the balance, then decide', due: c.quit_on, late: late(addDays(c.quit_on!, 2)) };
    case 'attorney_prep': {
      // Due two weeks before the NTQ runs out, and late only after that day (owner, Nov 2026: a
      // date turns late after it passes, never before). It used to show the expiry and turn late two weeks early.
      const exp = ntqExpires(c, s);
      const by = exp ? addDays(exp, -14) : null;
      return { text: `${fileReady(c) ? 'Send the file to the attorney' : 'Finish the attorney file'}${exp ? ` (the NTQ runs out ${fmtDay(exp)})` : ''}`, due: by, late: late(by) };
    }
    case 'in_court': {
      const f = followUp(c.sent_attorney_on, c.court ?? {}, null);
      const ct = c.court ?? {};
      const runsOut = executionRunsOut(ct.execution_on);
      const text = ct.paid_hold ? `Judgment kept: check this month’s rent is paid (until ${fmtDay(ct.paid_hold.until)})`
        : runsOut && today >= addDays(runsOut, -REFILE_WARN_DAYS) && (!ct.eviction_on || ct.eviction_on > runsOut)
          ? `The execution ${today > runsOut ? 'ran out' : 'runs out'} ${fmtDay(runsOut)}: re-file for execution to go ahead with the eviction`
        : f.stay && f.date === f.stay ? `Stay of execution ends ${fmtDay(f.stay)}; the eviction can go ahead from ${fmtDay(addDays(f.stay, 1))}`
        : f.date ? `Follow up: ${courtStatus(c.sent_attorney_on, ct, null)}` : f.text;
      return { text, due: f.date, late: late(f.date) };
    }
    case 'stipulation': {
      const st = (c as any).stip as Stip;
      const n = nextStipPayment(st);
      /* A final stay: the tenant moves out by the end date, often with no payments at all (owner,
         Dec 2026: 34-S417, vacate by Dec 15, nothing to pay). Once nothing is left to pay, that is the step. */
      if (isFinalStay(st) && st?.end_on && (!n.due || n.text === 'Every payment made')) {
        return { text: `Final stay: moves out by ${fmtDay(st.end_on)}`, due: st.end_on, late: st.end_on < today };
      }
      if (!n.due) return { text: 'Add the stipulation schedule', due: null, late: false };
      return { text: n.late ? 'Stipulation payment missed' : `Stipulation payment${n.amount ? ` ${money(n.amount)}` : ''}`, due: n.due, late: Boolean(n.late) || n.due < today };
    }
    case 'reinstating': {
      if (!c.reinstatement_sent_on) return { text: 'PM emails the reinstatement letter', due: c.invalid_on, late: late(addDays(c.invalid_on!, 2)) };
      const r = reissueOn(c.reinstatement_sent_on, s);
      return { text: today >= r! ? 'Reissue a new NTQ' : `Can reissue ${fmtDay(r)}`, due: r, late: false };
    }
    case 'on_hold':     return { text: `Recheck ${fmtDay(c.hold_until)}`, due: c.hold_until, late: false };
    default:            return { text: '', due: null, late: false };
  }
}

/**
 * Where a case's next step stands today: the one reading of "late" for every
 * screen (Today, the registers, the case). Late is nextStep's own `late`, which
 * carries each step's grace (an issued NTQ is late two days on, not the day
 * after). A step past its date but still inside its grace is today's work.
 */
export type StepTiming = 'late' | 'today' | 'ahead' | 'none';
export function stepTiming(n: { due: string | null; late: boolean }, today: string): StepTiming {
  if (n.late) return 'late';
  if (!n.due) return 'none';
  return n.due <= today ? 'today' : 'ahead';
}
export const isLate = (n: { due: string | null; late: boolean }, today: string) => stepTiming(n, today) === 'late';

/**
 * A logged moment (an event, a write, a note) as the office reads it: New York
 * time, 12-hour, "Nov 10, 2:05 PM". A stamp with a zone (Supabase's
 * timestamptz) is converted; one without (Rent Manager's local note dates) is
 * already New York time and is only reformatted.
 */
export function fmtStamp(at: string | null | undefined): string {
  if (!at) return '—';
  const s = String(at).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return fmtDay(s);
  const zoned = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s);
  const d = new Date(zoned ? s : s.slice(0, 19).replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return s.slice(0, 16).replace('T', ' ');
  return d.toLocaleString('en-US', { timeZone: zoned ? 'America/New_York' : 'UTC',
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/**
 * Rent Manager's answer in plain words: no status codes, no request paths.
 * "Rent Manager returned HTTP 500 for POST Tenants/12/Evictions: Tenant has an
 * open eviction" becomes "Rent Manager said: Tenant has an open eviction".
 */
export function plainRmError(msg: string): string {
  const m = String(msg ?? '').trim();
  const rm = m.match(/^Rent Manager returned HTTP (\d+) for (GET|POST|DELETE) ([^\s:]+)(?::\s*(.*))?$/s);
  if (!rm) return m.replace(/\s*\(HTTP \d+\)/g, '');
  const [, code, method, path, said] = rm;
  const what = /Evictions/.test(path) ? 'starting the eviction' : /Charges/.test(path) ? 'posting the charge'
    : /HistoryNotes/.test(path) ? 'writing the note' : /Payments/.test(path) ? 'changing the payment'
    : /^Tenants$/.test(path) || /^Tenants\?/.test(path) ? 'saving the tenant' : method === 'GET' ? 'reading Rent Manager' : 'saving to Rent Manager';
  const words = (said ?? '').replace(/\.$/, '').trim();
  if (code === '404' && method === 'GET') return 'That was not found in Rent Manager — check the tenant and the location.';
  if (code === '401' || code === '403') return 'Rent Manager refused the portal’s login. Try again in a minute; if it keeps happening, check the RM user in Vercel.';
  return words ? `Rent Manager stopped ${what}: ${words}.` : `Rent Manager could not finish ${what}. Nothing else was changed; try again in a minute.`;
}

/** The case on the Connecticut Judicial Branch site, from its docket number (e.g. HFH-CV26-6040026-S). */
export const courtCaseLink = (docket: string | null | undefined) => {
  const d = String(docket ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return d.length >= 8 ? `https://civilinquiry.jud.ct.gov/CaseDetail/PublicCaseDetail.aspx?DocketNo=${d}` : null;
};
/** Where to look a case up when its docket number is not known yet. */
export const CT_PARTY_SEARCH = 'https://civilinquiry.jud.ct.gov/PartySearch.aspx';

/** The tenant's page in Rent Manager, from the pattern in Setup; null until one is set. */

/**
 * The tenant's page in Rent Manager. It always carries the location
 * (?novaLoc=…): with the Nova location helper in Chrome, Rent Manager switches
 * to that location first, so the link opens the right tenant wherever the
 * person was logged in.
 */
export function rmTenantLink(pattern: string | null | undefined, locationId: number, tenantId: number, displayId?: number | null) {
  if (!pattern || !/^https:\/\//.test(pattern)) return null;
  let url = pattern.replace(/\{tenantId\}/g, String(tenantId)).replace(/\{displayId\}/g, String(displayId ?? tenantId))
    .replace(/\{locationId\}/g, String(locationId));
  if (!/[?&]novaLoc=/.test(url)) url += `${url.includes('?') ? '&' : '?'}novaLoc=${locationId}`;
  return url;
}

/* ------------------------------------------- is this NTQ for this case? */

const words = (s: any) => String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
  .filter((w) => w.length >= 3 && !['john', 'jane', 'doe', 'and', 'the', 'unit', 'apt', 'street', 'avenue', 'road', 'drive', 'lane'].includes(w));
const numbers = (s: any) => (String(s ?? '').match(/\d+[a-z]?|\b[a-z]\d+\b/gi) ?? []).map((x) => x.toLowerCase());

/**
 * Does a served NTQ belong to this case? The names on it must share a name
 * with the case's tenant or occupants, and when an address can be read, its
 * street number and unit must be the case's. A quit date that matches the
 * case's is extra proof. Used for one upload and for splitting a batch.
 */
export function ntqMatches(c: { name: string; unit?: string | null; quit_on?: string | null; letters?: any },
  r: { tenant_name?: string | null; address?: string | null; quit_on?: string | null }): { ok: boolean; score: number; why: string } {
  const people = [c.name, ...((c.letters?.ntq?.occupants ?? []) as string[])].join(' ');
  const nameHit = words(r.tenant_name).some((w) => words(people).includes(w));
  const caseAddr = c.letters?.ntq?.facts?.address ?? c.letters?.ntq?.address ?? '';
  const want = numbers(caseAddr || c.unit);
  const got = numbers(r.address);
  const addrKnown = Boolean(r.address && want.length);
  const addrHit = addrKnown && want.every((n) => got.includes(n));
  const quitHit = Boolean(r.quit_on && c.quit_on && r.quit_on === c.quit_on);
  const score = (nameHit ? 2 : 0) + (addrHit ? 2 : 0) + (quitHit ? 1 : 0);
  const ok = nameHit && (!addrKnown || addrHit);
  const why = ok ? 'matches' : !nameHit
    ? `names ${r.tenant_name || 'no one readable'}, not ${c.name}`
    : `is for ${r.address}, not this unit (${caseAddr || c.unit})`;
  return { ok, score, why };
}

/* ------------------------------------------------------------- words */

/** The day a case lives in: today, or — for a test case — today moved forward by its test clock. */
export const caseDay = (c: { is_test?: boolean; test_days?: number } | null | undefined, today: string) =>
  c?.is_test && c.test_days ? addDays(today, c.test_days) : today;

/**
 * Whether closing this case takes the close-out invoice off the ledger (owner, Dec 1 2026): only an
 * eviction, and only after the stipulation was broken (a non-compliance now or in an earlier round).
 * A tenant who moved out, paid in full or kept the stipulation keeps the charge as it is.
 */
export function evictedAfterStip(c: { stip?: any; court?: any }, outcome: string): boolean {
  if (outcome !== 'evicted' || !c.stip) return false;
  const ct = c.court ?? {};
  return Boolean(ct.noncompliance_on) || ((ct.rounds ?? []) as any[]).some((r) => r?.noncompliance_on);
}

export const OUTCOMES: Record<string, string> = {
  paid: 'Paid in full',
  stipulation_done: 'Stipulation completed',
  moved_out: 'Moved out',
  evicted: 'Evicted',
  withdrawn: 'Withdrawn',
  expired: 'NTQ expired',
  reissued: 'Reissued as a new NTQ',
  low_balance: 'Balance too low for the attorney',
  sheet: 'Closed in the Eviction Status sheet',
  other: 'Other',
};

/**
 * Whether closing a case this way needs a reason. The normal end of the process needs none
 * (owner, Nov 2026: "any change that is not out of the normal progression should not require a
 * note"): evicted or moved out once the case is with the attorney, paid when the balance is
 * paid, a stipulation kept when every payment was made, an expired NTQ. Anything else — a
 * withdrawal, "other", or one of these when the case doesn't show it — says why. Returns the
 * question to ask, or null when no reason is needed.
 */
export function closeReason(c: Pick<CaseRow, 'sent_attorney_on'> & { owed_now?: number | string | null; rent?: number | string | null; stip?: any; court?: any }, outcome: string): string | null {
  const owed = Number(c.owed_now ?? 0);
  switch (outcome) {
    case 'evicted': case 'moved_out': return c.sent_attorney_on ? null : `Closing as ${OUTCOMES[outcome]} before the case went to the attorney`;
    case 'paid': return owed <= 0 ? null : `Closing as paid in full while ${money(owed)} still shows as owed`;
    case 'stipulation_done': {
      const p = ((c.stip?.payments ?? []) as StipPayment[]).filter((x) => x?.due);
      return p.length && p.every((x) => x.paid) ? null : 'Closing the stipulation as kept before every payment shows as made';
    }
    case 'expired': return null;
    // Under $1,000, or under one month's rent: too low to go to the attorney (owner, Nov 2026).
    case 'low_balance': return !c.sent_attorney_on && lowBalance(c) ? null : 'Closing as too low for the attorney';
    default: return 'Closing the case';
  }
}

/**
 * Too low to send to the attorney: under $1,000, or under one month's rent (owner, Nov 2026). Such a
 * case is closed in the portal (its balance will not grow before the 1st, so nothing is due on it),
 * but its eviction stays open in Rent Manager so the PMs keep calling, and is closed at the end of the
 * month (`lowBalanceRmClose`): the NTQ is no good next month, when a new one is started if the balance
 * is high enough.
 */
export const LOW_BALANCE = 1000;
export function lowBalance(c: { owed_now?: number | string | null; rent?: number | string | null }): boolean {
  const owed = Number(c.owed_now ?? 0);
  const rent = Number(c.rent ?? 0);
  return owed < LOW_BALANCE || (rent > 0 && owed < rent);
}
/** The day the eviction of a case closed as too low is closed in Rent Manager: the month's last weekday. */
export function lowBalanceRmClose(today: string): string {
  let d = addDays(monthStart(addDays(monthStart(today), 32)), -1);
  while ([0, 6].includes(new Date(d + 'T12:00:00Z').getUTCDay())) d = addDays(d, -1);
  return d < today ? today : d;
}

/**
 * The morning email's list, from the one sorting (casesToday), so the email, Collections today, Home
 * and the menu always say the same number (owner, Dec 15 2026). Until then the email had its own rule:
 * it left out NTQs running out and evictions soon on a low balance, and read a stipulation payment its
 * own way. One line per thing that needs a person, `needs` lines in all; test cases are in none of them.
 */
export type DigestItem = { c: any; st: StageKey; n: { text: string; due: string | null; late: boolean } };
export function digestItems(t: ReturnType<typeof casesToday>, s: CollectionsSettings, today: string): DigestItem[] {
  const own = (xs: Array<{ c: any; st: StageKey; n: DigestItem['n'] }>) => xs.map(({ c, st, n }) => ({ c, st, n }));
  return [
    ...own(t.overdue), ...own(t.stipDue),
    ...t.evictionLow.map(({ c, st }: { c: any; st: StageKey }) => ({ c, st, n: {
      text: `Eviction ${dayWords(c.court?.eviction_on, { today })} on a balance of ${money(c.owed_now)}: call the tenant before it goes ahead`,
      due: (c.court?.eviction_on as string) ?? today, late: false } })),
    ...own(t.dueToday),
    ...t.expiring.map(({ c, st }) => {
      const e = ntqExpires(c, s);
      return { c, st, n: { text: `The NTQ runs out ${dayWords(e, { today })}: send it to the attorney before then, or let it go`, due: e, late: false } };
    }),
  ];
}

/**
 * The open cases: the one read that Collections today, the registers, Home, the menu and the morning
 * run start from (it was copied five times). Every row (Supabase stops at 1,000 whatever is asked),
 * oldest approval first. A case at a property that is no longer managed (`active = false`, owner Dec 15
 * 2026: Hartford Towers) is left out of every count, run and email. Reads with the caller's client, so
 * a limited person gets their own cases. Imports on use: the rest of this file stays plain logic.
 */
export async function loadOpenCases(db: any, foundation?: Foundation): Promise<any[]> {
  const [{ readAll }, { loadPropertyFoundation }] = await Promise.all([import('@/lib/supabase/read-all'), import('@/lib/property-foundation-load')]);
  const [{ data, error }, f] = await Promise.all([
    readAll(() => db.from('collections_cases_seen').select('*').eq('status', 'open').order('approved_on').order('id')),
    foundation ? Promise.resolve(foundation) : loadPropertyFoundation(db),
  ]);
  if (error) throw new Error(`The open cases could not be read (${error.message}).`);
  return data.filter((c: any) => isManaged(f, c.property_id));
}

/**
 * The tenant's unit (or its property) is left out of Collections (module_exclusions; owner, Dec 21 2026: a
 * condo unit the company neither owns nor manages, where it only collects the HOA fee). Found by the unit's
 * own location and Rent Manager property, so a unit id from another location never matches.
 */
export function unitLeftOut(f: Foundation, c: { location_id: number; unit_id?: number | null; property_short?: string | null;
  property_name?: string | null; rm_property_id?: number | null }): boolean {
  const pid = propertyForRm(f, c.location_id, { rmPropertyId: c.rm_property_id ?? null, short: c.property_short, name: c.property_name });
  return excludedFrom(f, 'collections', pid, c.unit_id ?? null);
}

/** False only for a property (or the Rent Manager property it is a part of) marked not managed. No property: counted. */
export function isManaged(f: Foundation, propertyId: string | null | undefined): boolean {
  const n = nodeOf(f, propertyId);
  if (!n) return true;
  // Every level from the Rent Manager property down to this one: a part marked not managed takes everything under it out.
  return n.path.every((id) => nodeOf(f, id)?.active !== false);
}

/** Which list a case is on in the morning email: still at the NTQ, with the attorney, or in a stipulation. */
export type DigestGroup = 'ntq' | 'legal' | 'stip';
export const digestGroup = (c: { sent_attorney_on?: string | null }, st: StageKey): DigestGroup =>
  st === 'stipulation' ? 'stip' : c.sent_attorney_on ? 'legal' : 'ntq';

/** The town of an address written "street, City, ST 06106": the marshal serves by town. */
export function cityOf(address: string | null | undefined): string {
  const parts = String(address ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return '';
  // The last part is "CT 06106" (or the city itself when the state is missing).
  const last = parts[parts.length - 1];
  return /^[A-Z]{2}\b/.test(last) || /\d{5}/.test(last) ? parts[parts.length - 2] : last;
}

/**
 * The NTQ steps that need nothing but a date (and, where it is an override, one reason that can
 * be the same for every case), so they can be done for many cases at once (owner, Nov 2026).
 * `note` says whether the reason is asked.
 */
export const BULK_STEPS: Partial<Record<StageKey, { act: string; label: string; done: string; note?: string }>> = {
  issued: { act: 'marshal', label: 'Printed, signed and sent to the marshal', done: 'sent to the marshal' },
  at_marshal: { act: 'served', label: 'Served on (by hand)', done: 'recorded as served', note: 'Entering the served date by hand' },
  pre_quit: { act: 'prequit_done', label: 'Call list given to the supervisor', done: 'recorded as given to the supervisor' },
  intake: { act: 'intake_sent', label: 'Intake sent to the attorney', done: 'recorded as sent to the attorney' },
};

/** What the PMs are asked to say three days before the quit date. */
export const PREQUIT_SCRIPT = [
  'Call each tenant. Nice, firm, short.',
  '“Your balance must be paid in full by [quit date]. If it is not, your case goes to our attorney to file in court, and an eviction stays on your record.”',
  'Do not negotiate terms, promise outcomes or give legal advice.',
  'No answer: call again later the same day (not within 15 minutes), then leave a voicemail and send a text or email: “We have a very important matter to discuss with you. Please call us back.”',
  'Log every call, voicemail, text and email in Rent Manager history notes. If it is not in the notes, it did not happen.',
];

/**
 * Money to the cent, the portal's one formatter (components/ui/format fmtMoney): "$1,234.56", and
 * an amount below zero in brackets, "($12.00)".
 * Every balance, payment and stipulation amount in Collections ties to the
 * penny, so nothing here rounds to whole dollars.
 */
export const money = (n: number | string | null | undefined) => fmtMoney(n);

/**
 * What needs a person today, the one sorting of the open cases (SH-01): Collections today lists
 * it, the module menu and Home count it, so the three always say the same number. Late is each
 * case's own definition (stepTiming), as the case page shows it. The monthly review's tenants to
 * decide are added by each reader from its own count, as one item.
 */
export function casesToday<T extends CaseRow = any>(cases: T[], s: CollectionsSettings, today: string) {
  /* A test case is nobody's work (owner, Dec 15 2026): off Today, Home, the menu's count and the morning
     email alike. It is still on the registers, marked Test, for whoever is trying it. */
  const open = cases.filter((c) => !(c as any).is_test).map((c) => { const n = nextStep(c, s, today); return { c, st: stageOf(c, s, today), n, t: stepTiming(n, today) }; });
  /* A paid balance is never flagged to close (owner, Nov 2026: a case is kept open, to judgment and
     for as long as it can legally go on, for the leverage). Paid cases follow their own step like
     any other; until then a paid case was listed as "Paid: close it", even on hold. */
  const live = open.filter((x) => !['served', 'on_hold'].includes(x.st))
    .sort((a, b) => String(a.n.due ?? '9').localeCompare(String(b.n.due ?? '9')));
  // Stipulation payments are their own list: a payment not in Rent Manager the day after its date.
  const stipDue = live.filter((x) => x.st === 'stipulation' && x.t === 'late');
  const overdue = live.filter((x) => x.st !== 'stipulation' && x.t === 'late');
  const dueToday = live.filter((x) => x.st !== 'stipulation' && x.t === 'today');
  const paid: typeof open = [];
  const expiring = open.filter((x) => {
    const e = ntqExpires(x.c as any, s);
    return e && !x.c.sent_attorney_on && e <= addDays(today, 14) && !['reinstating', 'closed', 'on_hold'].includes(x.st) && x.t !== 'late';
  });
  // An eviction date in three business days or less, on a balance of $1,800 or less: reach out first.
  const evictionLow = open.filter(({ c }) => lowBalanceEviction(c as any, today))
    .sort((a, b) => String((a.c as any).court?.eviction_on).localeCompare(String((b.c as any).court?.eviction_on)));
  // The attorney cannot file without these: shown until Rent Manager has them.
  const missingId = open.filter(({ c }) => (c as any).auto && ((c as any).auto.ssn === false || (c as any).auto.dob === false))
    .sort((a, b) => String(a.c.quit_on ?? '9').localeCompare(String(b.c.quit_on ?? '9')));
  return { open, live, stipDue, overdue, dueToday, paid, expiring, missingId, evictionLow,
    /* A missing SSN or date of birth is the PMs' to fix, on Compliance (owner, Nov 2026): kept on the
       case and the registers, not counted as Collections' work. */
    needs: overdue.length + stipDue.length + dueToday.length + expiring.length + evictionLow.length,
    late: overdue.length + stipDue.length };
}

/* ------------------------------------------- letters to take out of the pile */

export type LetterRemoval = {
  /** paid: owes nothing, close as paid. paid_most: paid the rent since the NTQ and owes the threshold
   *  or less, hold a week. promise: a dated promise in the notes since the NTQ, hold until the day after. */
  kind: 'paid' | 'paid_most' | 'promise';
  reason: string;
  /** For a hold: the day the case comes back. */
  until: string | null;
  /** Names this suggestion, so "keep the letter" silences only this one; a new payment or promise asks again. */
  key: string;
};

/**
 * Whether an NTQ letter still waiting to go to the marshal should come out of the pile, by the same
 * rules the review uses before a NTQ (`recommend`): owing nothing is paid; paid the rent and owing
 * the paid threshold or less is a wait; a dated promise from a tenant who kept their last ones is a
 * wait until the day after it. Only suggested: a person removes it with one click, or keeps it
 * (owner, Dec 16 2026). Needs Balances and ledger: without them nothing is suggested. Pure (tested
 * in scripts/test-collections.mts).
 */
export function letterRemoval(c: { owed_now?: number | string | null; rent?: number | string | null; approved_on?: string | null;
  issued_on?: string | null; auto?: Record<string, any> | null; checks?: Record<string, any> | null; __hidden?: Record<string, boolean> | null },
  s: Pick<CollectionsSettings, 'paid_threshold'>, today: string, broken = 0): LetterRemoval | null {
  if (c.owed_now == null || c.__hidden?.balances) return null;
  const owed = Number(c.owed_now);
  const paid = Number(c.auto?.paid_since_ntq ?? 0);
  const last = c.auto?.last_paid_on ? String(c.auto.last_paid_on).slice(0, 10) : null;
  const paidWords = paid > 0 ? `Paid ${fmtMoney(paid)}${last ? ` (last on ${fmtDay(last)})` : ''} since the NTQ` : '';
  const kept = (r: LetterRemoval | null) => (r && c.checks?.letter_keep?.key === r.key ? null : r);
  if (owed <= 0) {
    return kept({ kind: 'paid', reason: `${paidWords ? `${paidWords}; owes` : 'Owes'} nothing now`, until: null, key: `paid:${last ?? ''}` });
  }
  const rent = Number(c.rent ?? 0);
  const limit = Number(s.paid_threshold ?? 1000);
  if (rent > 0 && paid >= rent && owed <= limit) {
    return kept({ kind: 'paid_most', reason: `${paidWords}; owes ${fmtMoney(owed)}, ${fmtMoney(limit, { whole: true })} or less`,
      until: addDays(today, 7), key: `paid_most:${last ?? ''}` });
  }
  // A new promise earns a wait only from someone who kept the last ones (as at the review).
  if (broken > 0) return null;
  const since = c.issued_on && c.approved_on ? (c.approved_on < c.issued_on ? c.approved_on : c.issued_on) : c.approved_on ?? c.issued_on ?? '';
  const notes: Array<{ at: string; text: string }> = Array.isArray(c.auto?.history_notes) ? c.auto!.history_notes : [];
  const promises = notes.filter((n) => String(n.at).slice(0, 10) >= since)
    .flatMap((n) => findPromises(String(n.text ?? ''), String(n.at).slice(0, 10)))
    .filter((p) => p.date && p.date >= today)
    // Already paid since the note: that promise is done, it is no reason to wait.
    .filter((p) => !(p.amount != null && p.amount > 0 && paid >= p.amount && last && p.noted_on && last >= p.noted_on))
    .sort((a, b) => b.date!.localeCompare(a.date!));
  const p = promises[0];
  if (!p) return null;
  // The amount when the note names one; the note's own words otherwise ("the balance in full").
  const what = p.amount ? `${fmtMoney(p.amount, { whole: true })} ` : p.full ? 'the balance in full ' : 'to pay ';
  return kept({ kind: 'promise', reason: `Promised ${what}by ${fmtDay(p.date!)} (noted ${fmtDay(p.noted_on!)})`,
    until: addDays(p.date!, 1), key: `promise:${p.date}` });
}
