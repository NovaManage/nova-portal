/**
 * Compliance › Violations and Section 8: the rules, with no database or network (scripts/test-violations.mts).
 *
 * A case is a letter that orders work in a unit: a city's notice of violation (housing code, fire marshal,
 * blight, building, the state's boiler inspector) or a housing authority's failed Section 8 inspection.
 * Each case has items, one per deficiency, each with its own time to comply. Nothing here is stored as a
 * stage: where a case stands is worked out from its dates, its items and its work orders, so it can't
 * drift from them (docs/violations-plan.md).
 */

export type Kind = 'city' | 'section8';
export type Responsible = 'owner' | 'tenant' | 'both';
export type ItemState = 'open' | 'fixed' | 'accepted' | 'not_fixed';

export const KIND_LABEL: Record<Kind, string> = { city: 'City violation', section8: 'Section 8 failed inspection' };
export const KIND_SHORT: Record<Kind, string> = { city: 'City', section8: 'Section 8' };

export const CITY_CATEGORIES = [
  { key: 'housing', label: 'Housing code' },
  { key: 'fire', label: 'Fire marshal' },
  { key: 'blight', label: 'Blight' },
  { key: 'building', label: 'Building' },
  { key: 'boiler', label: 'Boiler (state)' },
  { key: 'sanitation', label: 'Sanitation / public works' },
  { key: 'other', label: 'Other' },
] as const;
export const S8_CATEGORIES = [
  { key: 'annual', label: 'Annual inspection' },
  { key: 'initial', label: 'Initial (move-in) inspection' },
  { key: 'reinspection', label: 'Re-inspection' },
  { key: 'complaint', label: 'Complaint inspection' },
  { key: 'quality_control', label: 'Quality control' },
  { key: 'special', label: 'Special inspection' },
] as const;
export const categoriesOf = (k: Kind) => (k === 'city' ? CITY_CATEGORIES : S8_CATEGORIES) as readonly { key: string; label: string }[];
export const categoryLabel = (k: Kind, c: string | null | undefined) => categoriesOf(k).find((x) => x.key === c)?.label ?? (c || 'Other');

export const CLOSED_HOW = [
  { key: 'complied', label: 'Complied: the city closed it' },
  { key: 'passed', label: 'Passed re-inspection' },
  { key: 'withdrawn', label: 'Withdrawn by them' },
  { key: 'moved_out', label: 'Tenant moved out' },
  { key: 'other', label: 'Other' },
] as const;

/** Between short facts: a non-breaking space before the dot, so a wrapped line never starts with "·". */
export const SEP = ' · ';

/* ------------------------------------------------------------------ dates */

const dayMs = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso.slice(0, 10)}T12:00:00Z`);
export const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(utc(s));
export function addDays(iso: string, n: number): string {
  return new Date(utc(iso) + n * dayMs).toISOString().slice(0, 10);
}
export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / dayMs);
}
/** AppWork's date: MM-DD-YYYY. */
export const awDate = (iso: string) => `${iso.slice(5, 7)}-${iso.slice(8, 10)}-${iso.slice(0, 4)}`;

/**
 * The time to comply as a letter writes it: "30 DAYS", "1 DAYS", "24 HRS", "within 72 hours",
 * "immediately", "(24Hr Violation)". Hours stay hours: 24 hours is the next day, never "1 day from
 * the 30-day clock". Null when the words give no time.
 */
export function parseComply(text: string | null | undefined): { days: number | null; hours: number | null } | null {
  const s = String(text ?? '').toLowerCase();
  if (!s.trim()) return null;
  const h = /(\d+)\s*-?\s*(?:hours?|hrs?|hr)\b/.exec(s);
  if (h) return { days: null, hours: Number(h[1]) };
  const d = /(\d+)\s*-?\s*(?:calendar\s+|business\s+)?days?\b/.exec(s);
  if (d) return { days: Number(d[1]), hours: null };
  if (/\bimmediate(ly)?\b|\bforthwith\b/.test(s)) return { days: null, hours: 24 };
  return null;
}

/**
 * When an item is due. The letter's own time for the item wins (Hartford's field sheet: "COMPLY WITHIN
 * 1 DAYS" beside an item, though the letter says 21 days); then the case's default for its kind (Setup).
 * Hours count from the base day and round up to whole days. The base is the day the clock starts:
 * Hartford counts from receipt, others from the letter or inspection date (the reader says which).
 */
export function itemDue(item: { comply_days?: number | null; comply_hours?: number | null; due_on?: string | null },
  base: string | null, defaultDays: number): string | null {
  if (isDay(item.due_on)) return item.due_on;
  if (!isDay(base)) return null;
  if (item.comply_hours != null && item.comply_hours >= 0) return addDays(base, Math.max(1, Math.ceil(item.comply_hours / 24)));
  if (item.comply_days != null && item.comply_days >= 0) return addDays(base, item.comply_days);
  return addDays(base, defaultDays);
}

/** The day the clock starts, as the letter says it. */
export function baseDay(from: 'receipt' | 'letter' | 'inspection' | null | undefined,
  c: { received_on?: string | null; letter_date?: string | null; inspection_date?: string | null }): string | null {
  // When the letter doesn't say, time counts from the letter's date (owner, Dec 14 2026); then the
  // inspection, then the day it came, for a letter with no date printed.
  const order = from === 'receipt' ? [c.received_on, c.letter_date, c.inspection_date]
    : from === 'inspection' ? [c.inspection_date, c.letter_date, c.received_on]
      : [c.letter_date, c.inspection_date, c.received_on];
  return order.find(isDay) ?? null;
}

/* ------------------------------------------------------------------ items */

export type Item = {
  id?: string; seq?: number; code?: string | null; description: string; action?: string | null; location?: string | null;
  responsible: Responsible; paperwork?: boolean; comply_text?: string | null; due_on: string | null;
  state: ItemState; fixed_on?: string | null;
};

/** Still to do: open, or the inspector found it not fixed. */
export const isOpen = (i: Pick<Item, 'state'>) => i.state === 'open' || i.state === 'not_fixed';
/** Ours to do (the owner's, or both): a tenant's item is tracked only (owner, Dec 9 2026). */
export const isOurs = (i: Pick<Item, 'responsible'>) => i.responsible !== 'tenant';
/** For a technician: ours, open and a repair (a certificate to send is the office's). */
export const forTechnician = (i: Item) => isOpen(i) && isOurs(i) && !i.paperwork;

/** The case's Due By: the earliest day an open item of ours is due. */
export function caseDue(items: Item[]): string | null {
  return items.filter((i) => isOpen(i) && isOurs(i) && isDay(i.due_on)).map((i) => i.due_on as string).sort()[0] ?? null;
}

/* ------------------------------------------------------------------ where a case stands */

export type Order = { order_id: number; ticket?: string | null; state: 'open' | 'completed' | 'cancelled' | null;
  status?: string | null; assigned_to?: string | null; completed_at?: string | null };
export type CaseLike = {
  kind: Kind; received_on: string; closed_on?: string | null; closed_how?: string | null;
  reinspect_requested_on?: string | null; reinspect_on?: string | null; cited_on?: string | null;
  fine_assessed?: boolean | null; fine_cents?: number | null; abated_from?: string | null; contract_ends?: string | null;
  appeal_filed_on?: string | null; appeal_hearing_on?: string | null; appeal_result?: AppealResult | null; appeal_decided_on?: string | null;
};

export type Stage = 'needs_order' | 'work_ordered' | 'work_done' | 'reinspect_requested' | 'reinspect_scheduled' | 'result_due' | 'closed';
export const STAGES: { key: Stage; label: string; next: (k: Kind) => string }[] = [
  { key: 'needs_order', label: 'Needs a work order', next: () => 'Make the work order in AppWork.' },
  { key: 'work_ordered', label: 'With the technician', next: () => 'Wait for the technician to finish; chase if it is close to due.' },
  { key: 'work_done', label: 'Work done', next: (k) => (k === 'section8'
    ? 'Call the agency to set the re-inspection.' : 'Call the inspector to come re-inspect: many don’t come back on the due date by themselves.') },
  { key: 'reinspect_requested', label: 'Called for re-inspection', next: () => 'Put in the date when they set it; call again if they don’t.' },
  { key: 'reinspect_scheduled', label: 'Re-inspection set', next: () => 'Have the unit ready and someone there.' },
  { key: 'result_due', label: 'Result to record', next: () => 'Record what the re-inspection found.' },
  { key: 'closed', label: 'Closed', next: () => '' },
];
export const stageLabel = (s: Stage) => STAGES.find((x) => x.key === s)!.label;
export const stageNext = (s: Stage, k: Kind) => STAGES.find((x) => x.key === s)!.next(k);

/**
 * Where a case stands, from its dates, items and orders:
 *   closed when it has a closed day;
 *   a repair of ours with no live work order needs one (a cancelled order is no order), even when the
 *   letter already names a re-inspection day: a Section 8 letter always does, and its repairs were
 *   never ordered while the date came first (owner, Dec 14 2026);
 *   after every order was done, an item the inspector found not fixed wants a new one;
 *   a re-inspection day that has passed wants its result;
 *   an open order is with the technician;
 *   a re-inspection set (today or later), or asked for and not yet set;
 *   otherwise the work is done and the next step is the re-inspection.
 */
export function stageOf(c: CaseLike, items: Item[], orders: Order[], today: string): Stage {
  if (c.closed_on) return 'closed';
  const live = orders.filter((o) => o.state !== 'cancelled');
  const repairs = items.filter(forTechnician);
  const open = live.some((o) => o.state === 'open' || o.state == null);
  if (repairs.length && !live.length) return 'needs_order';
  if (repairs.length && !open && repairs.some((i) => i.state === 'not_fixed')) return 'needs_order';
  if (isDay(c.reinspect_on) && c.reinspect_on < today) return 'result_due';
  if (open) return 'work_ordered';
  if (isDay(c.reinspect_on)) return 'reinspect_scheduled';
  if (isDay(c.reinspect_requested_on)) return 'reinspect_requested';
  return 'work_done';
}

/* ------------------------------------------------------------------ calling for the re-inspection */

export type CallWhy = 'done' | 'missed' | 'again';
/**
 * Whether someone should call for the re-inspection (owner, Dec 14 2026: "some inspectors do not return,
 * then we have to call them up to have them come out and reinspect it to avoid fines"; Section 8: call the
 * agency). The work is done and nobody has called ('done'); the re-inspection day passed with no result,
 * so they may not have come ('missed'); or we called and no date came within the days set on Setup ('again').
 */
export function callFor(stage: Stage, c: CaseLike, today: string, againDays: number, workLeft = false): { why: CallWhy; since: string | null } | null {
  // Called out only once the work is complete: an item of ours still open (a certificate to send) comes first.
  if (stage === 'work_done') return workLeft ? null : { why: 'done', since: null };
  if (stage === 'result_due') return { why: 'missed', since: c.reinspect_on ?? null };
  if (stage === 'reinspect_requested' && isDay(c.reinspect_requested_on) && addDays(c.reinspect_requested_on, againDays) <= today) {
    return { why: 'again', since: c.reinspect_requested_on };
  }
  return null;
}
export const CALL_WHY: Record<CallWhy, (k: Kind) => string> = {
  done: (k) => (k === 'section8' ? 'The work is done: call the agency to set the re-inspection.' : 'The work is done: call the inspector to come re-inspect.'),
  missed: (k) => (k === 'section8' ? 'The re-inspection day has passed with no result. If the inspector didn’t come, call the agency.' : 'The re-inspection day has passed with no result. If the inspector didn’t come, call them.'),
  again: () => 'Called, and no re-inspection date yet: call again.',
};

/* ------------------------------------------------------------------ appealing a citation */

export type AppealResult = 'won' | 'reduced' | 'lost' | 'withdrawn';
export const APPEAL_RESULT_LABEL: Record<AppealResult, string> = { won: 'Won: no fine', reduced: 'Fine reduced', lost: 'Lost: the fine stands', withdrawn: 'Withdrawn' };
export type AppealState = 'to_file' | 'filed' | 'hearing' | 'decided';
/**
 * A citation for a missed due date can be appealed within the days set on Setup (10, owner Dec 14 2026),
 * counted from the citation's date. While our work isn't complete the case asks for the appeal ('to_file',
 * late once the last day has passed); once filed it is tracked to the hearing and the decision. A city
 * case with no citation, or one whose work was complete when it came and no appeal was filed, has none.
 */
export function appealOf(c: CaseLike, items: Item[], appealDays: number, today: string):
  { state: AppealState; due: string | null; late: boolean } | null {
  if (c.kind !== 'city' || !isDay(c.cited_on)) return null;
  const due = addDays(c.cited_on, appealDays);
  if (c.appeal_result) return { state: 'decided', due, late: false };
  if (isDay(c.appeal_hearing_on)) return { state: 'hearing', due, late: false };
  if (isDay(c.appeal_filed_on)) return { state: 'filed', due, late: false };
  if (c.closed_on) return null;
  const workLeft = items.some((i) => isOpen(i) && isOurs(i));
  if (!workLeft) return null;
  return { state: 'to_file', due, late: due < today };
}

/** A sender's own records search, with the case's street address and number filled in. */
export function lookupUrl(template: string | null | undefined, c: { address?: string | null; ref_no?: string | null }): string | null {
  if (!template || !/^https:\/\//.test(template)) return null;
  // The street alone: "100 Park Avenue Unit 4A, Hartford" is searched as "100 Park Avenue".
  const street = String(c.address ?? '').split(/,|\s+(?:unit|apt|apartment|fl|floor|#)\b|#/i)[0].trim();
  if (/\{address\}/.test(template) && !street) return null;
  if (/\{ref\}/.test(template) && !c.ref_no) return null;
  return template.replace(/\{address\}/g, encodeURIComponent(street)).replace(/\{ref\}/g, encodeURIComponent(String(c.ref_no ?? '')));
}

/** A phone's ten digits (a leading 1 dropped), or null: what Telebroad is searched with. */
export function phoneDigits(phone: string | null | undefined): string | null {
  const d = String(phone ?? '').split(/\s*(?:x|ext\.?)\s*\d/i)[0].replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? d : null;
}

/* ------------------------------------------------------------------ the tenant on a letter */

const nameWords = (s: string | null | undefined) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z\s,'-]/g, ' ').replace(/[,'-]/g, ' ').split(/\s+/)
  .filter((w) => w.length > 1 && !['jr', 'sr', 'ii', 'iii', 'mr', 'mrs', 'ms', 'and'].includes(w));

/**
 * Whether the tenant the letter names is the tenant Rent Manager has in the unit. Rent Manager writes
 * "Last, First" or "First Last", a letter either, sometimes with a middle name: the words are compared,
 * not their order. Two words in common (or every word of a one-word name) is the same person; one word
 * is "partly" (a shared surname, or a first name), shown for a person to judge; none differs.
 */
export function tenantMatch(onLetter: string | null | undefined, inRm: string | null | undefined): 'same' | 'partly' | 'differs' | 'no_name' {
  const a = [...new Set(nameWords(onLetter))], b = new Set(nameWords(inRm));
  if (!a.length || !b.size) return 'no_name';
  const common = a.filter((w) => b.has(w)).length;
  if (common >= 2 || (common === 1 && (a.length === 1 || b.size === 1))) return 'same';
  return common ? 'partly' : 'differs';
}

/**
 * A Rent Manager tenant's phone and email: the primary contact's first, else any contact's. A phone is
 * written (860) 555-0101 when it is a ten-digit number, else as Rent Manager has it.
 */
export function contactOf(contacts: any[] | null | undefined): { phone: string | null; email: string | null } {
  const list = (Array.isArray(contacts) ? contacts : []).slice().sort((a, b) => Number(!!b?.IsPrimary) - Number(!!a?.IsPrimary));
  let phone: string | null = null, email: string | null = null;
  for (const c of list) {
    const e = String(c?.Email ?? '').trim().toLowerCase();
    if (!email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) email = e;
    for (const n of Array.isArray(c?.PhoneNumbers) ? c.PhoneNumbers : []) {
      if (phone) break;
      const raw = String(n?.PhoneNumber ?? n?.StrippedPhoneNumber ?? '').trim();
      const d = String(n?.StrippedPhoneNumber ?? raw).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
      if (d.length === 10) phone = `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
      else if (raw) phone = raw;
    }
  }
  return { phone, email };
}

/* ------------------------------------------------------------------ what a finished order says */

export type OrderWord = 'fixed' | 'not_done' | 'unclear';
export const ORDER_WORD_LABEL: Record<OrderWord, string> = { fixed: 'Fixed, by the order', not_done: 'Not done, by the order', unclear: 'The order does not say' };
export type OrderNote = { at: string | null; by: string | null; text: string };

/**
 * What people wrote on a work order: its comments and completion notes, never AppWork's own AI and never
 * the order's description (that is our request, not the work done).
 */
export function orderNotes(events: any[]): OrderNote[] {
  const said = new Set(['comment', 'completed', 'note', 'notes', 'complete']);
  return (Array.isArray(events) ? events : [])
    .filter((e) => said.has(String(e?.event_name ?? '').trim().toLowerCase()) && String(e?.description ?? '').trim()
      && !/appwork\s*ai/i.test(String(e?.created_by ?? '')))
    .map((e) => ({ at: e?.datetime ? String(e.datetime) : null, by: e?.created_by ? String(e.created_by).trim() : null, text: String(e.description).trim().slice(0, 1500) }));
}

/** The answer's shape for reading an order's notes against the case's items: text and choices only (no unions). */
export const ORDER_ITEMS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: {
    items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'word', 'note'],
      properties: { n: { type: 'string' }, word: { type: 'string', enum: ['fixed', 'not_done', 'unclear'] }, note: { type: 'string' } } } },
  },
} as const;

/**
 * Each repair's state from a completed order. With no note at all, the technician closed the order with
 * the work done: every repair on it is fixed. With notes, the reading decides each item, and an item it
 * leaves out, or anything it cannot settle, is "unclear": a person is asked, never guessed for.
 */
export function wordsFromOrder(itemIds: string[], notes: OrderNote[], reading: { n?: unknown; word?: unknown; note?: unknown }[] | null):
  Map<string, { word: OrderWord; note: string | null }> {
  const out = new Map<string, { word: OrderWord; note: string | null }>();
  if (!notes.length) {
    for (const id of itemIds) out.set(id, { word: 'fixed', note: null });
    return out;
  }
  for (const id of itemIds) out.set(id, { word: 'unclear', note: null });
  for (const r of reading ?? []) {
    const i = Number(String(r?.n ?? '').replace(/[^\d]/g, '')) - 1;
    const id = itemIds[i];
    if (!id) continue;
    const word: OrderWord = r?.word === 'fixed' || r?.word === 'not_done' ? r.word : 'unclear';
    const note = String(r?.note ?? '').trim().slice(0, 300) || null;
    out.set(id, { word, note });
  }
  return out;
}

/** An item a person must settle: the order left it not done or unclear, and nobody has set it since. */
export const needsSetting = (i: { state: ItemState; order_word?: string | null; order_checked_at?: string | null }) =>
  isOpen(i) && (i.order_word === 'not_done' || i.order_word === 'unclear') && !i.order_checked_at;

/** Late, due soon, and how late: what the list, Today, Home and the email show. */
export function timing(c: CaseLike, items: Item[], today: string, dueSoonDays: number, stage?: Stage) {
  const due = caseDue(items);
  const st = stage ?? null;
  if (c.closed_on) return { due, late: false, dueSoon: false, daysLate: 0, lateItems: 0, resultDue: false };
  const lateItems = items.filter((i) => isOpen(i) && isOurs(i) && isDay(i.due_on) && (i.due_on as string) < today).length;
  const resultDue = st === 'result_due' || (isDay(c.reinspect_on) && (c.reinspect_on as string) < today);
  // A re-inspection whose result is not recorded is late from its day, when no item is late of itself.
  const daysLate = due && due < today ? daysBetween(due, today)
    : resultDue && isDay(c.reinspect_on) && (c.reinspect_on as string) < today ? daysBetween(c.reinspect_on as string, today) : 0;
  const late = lateItems > 0 || resultDue;
  const dueSoon = !late && !!due && daysBetween(today, due) <= dueSoonDays;
  return { due, late, dueSoon, daysLate, lateItems, resultDue };
}

/* ------------------------------------------------------------------ money */

/**
 * The housing authority's payment lost while a unit is abated: the monthly HAP, day by day in each month
 * (a month's days in it over the month's days), from the abatement's first day to the day before the
 * unit passed, or through today while it is still abated. Integer cents, each month rounded once, so a
 * whole month is exactly the HAP.
 */
export function hapLost(hapCents: number | null | undefined, abatedFrom: string | null | undefined,
  passedOn: string | null | undefined, today: string): number {
  if (!hapCents || hapCents <= 0 || !isDay(abatedFrom)) return 0;
  const last = isDay(passedOn) ? addDays(passedOn, -1) : today;
  if (last < abatedFrom) return 0;
  let total = 0;
  let cur = abatedFrom;
  while (cur <= last) {
    const y = Number(cur.slice(0, 4)), m = Number(cur.slice(5, 7));
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const monthEnd = `${cur.slice(0, 7)}-${String(dim).padStart(2, '0')}`;
    const end = last < monthEnd ? last : monthEnd;
    const days = daysBetween(cur, end) + 1;
    total += days === dim ? hapCents : Math.round((hapCents * days) / dim);
    cur = addDays(monthEnd, 1);
  }
  return total;
}

/**
 * A fine as the letters write it. A notice of violation threatens ("up to $100 per day, $7,500 in all");
 * only a fine notice, a lien notice or an invoice assesses. A threat is kept as words, never as money,
 * so no report sums a threat as a fine (Hartford's notice and its fines-and-lien letter, Dec 2026).
 */
export const ASSESSING_DOCS = new Set(['fine_notice', 'lien_notice', 'citation_invoice']);
export function fineFrom(docType: string | null | undefined, cents: number | null | undefined, threat: string | null | undefined):
  { assessed: boolean; cents: number | null; threat: string | null } {
  const assessed = ASSESSING_DOCS.has(String(docType)) && Number.isInteger(cents) && (cents as number) > 0;
  return { assessed, cents: assessed ? (cents as number) : null, threat: threat?.trim() || null };
}

/** Dollars as a letter writes them ("$1,400.00", "1400") to cents; null when it isn't a sum. */
export function centsOf(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v * 100);
  const s = String(v ?? '').replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [d, c = ''] = s.split('.');
  return Number(d) * 100 + Number(c.padEnd(2, '0'));
}

/* ------------------------------------------------------------------ finding the unit */

/** A street, compared without case, punctuation or the long and short forms of street words. */
export function normStreet(s: string | null | undefined): string {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\bstreet\b/g, 'st').replace(/\b(?:avenue|av)\b/g, 'ave').replace(/\broad\b/g, 'rd').replace(/\bboulevard\b/g, 'blvd')
    .replace(/\bplace\b/g, 'pl').replace(/\bcourt\b/g, 'ct').replace(/\bdrive\b/g, 'dr').replace(/\blane\b/g, 'ln')
    .replace(/\bterrace\b/g, 'ter').replace(/\bparkway\b/g, 'pkwy').replace(/\bcircle\b/g, 'cir').replace(/\bhighway\b/g, 'hwy')
    .replace(/\bnorth\b/g, 'n').replace(/\bsouth\b/g, 's').replace(/\beast\b/g, 'e').replace(/\bwest\b/g, 'w')
    .split(/\s+/).filter(Boolean).join(' ');
}
const UNIT_WORDS = /\b(?:unit|apt|apartment|suite|ste|fl|floor|rm|room)\b\.?\s*|#\s*/gi;
const UNIT_WORD = /\b(?:unit|apt|apartment|suite|ste|fl|floor|rm|room)\b\.?\s*|#\s*/i;

/**
 * A letter's address split into the street ("100 park ave") and the unit ("1a"), with the town and zip
 * left off. Letters write the unit many ways: "100 PARK AVE, #1A", "100 Park Avenue Apt 1A",
 * "100 PARK AVE 1ST FL" (the floor is kept as the unit: "1st"), "RE: 100 PARK AVE, #1A".
 */
export function splitAddress(addr: string | null | undefined, unitHint?: string | null): { street: string; unit: string | null; numbers: string[] } {
  let s = String(addr ?? '').replace(/^\s*re\s*:\s*/i, '').trim();
  // Town, state and zip come after the first comma that follows the street ("…, Hartford, CT 06106").
  const parts = s.split(',').map((x) => x.trim()).filter(Boolean);
  // The unit given apart can carry its own word ("Unit 13", "Apt 1A"), which no Rent Manager unit has in it:
  // kept, it matched nothing and the case was left with no unit (Dec 29 2026).
  let unit: string | null = unitHint?.replace(UNIT_WORDS, '').trim() || null;
  if (parts.length > 1) {
    const second = parts[1];
    if (!unit && (UNIT_WORD.test(second) || /^#?\s*[0-9]{1,4}[a-z]?$/i.test(second) || /^[a-z]$/i.test(second))) unit = second.replace(UNIT_WORD, '').trim();
    s = parts[0];
  }
  const fl = /\b(\d+)(?:st|nd|rd|th)\s+(?:fl|floor)\b\.?/i.exec(s);
  if (fl) { if (!unit) unit = fl[0].split(/\s+/)[0]; s = s.slice(0, fl.index).trim(); }
  const m = UNIT_WORD.exec(s);
  if (m) {
    const after = s.slice(m.index + m[0].length).trim();
    if (!unit && after) unit = after.split(/\s+/)[0];
    s = s.slice(0, m.index).trim();
  }
  // The unit run on after the street with no word of its own ("100 Benton Street 201", "1 Woodland St. C-2").
  if (unit) {
    const run = s.split(/\s+/), last = run[run.length - 1];
    if (run.length > 2 && last.toLowerCase().replace(/[^a-z0-9]/g, '') === unit.toLowerCase().replace(/[^a-z0-9]/g, '')) s = run.slice(0, -1).join(' ');
  }
  // A range ("1157-1161 Albany Ave") names each number on the building.
  const range = /^(\d+)\s*-\s*(\d+)\s+(.*)$/.exec(s);
  let numbers: string[] = [];
  let rest = s;
  if (range) {
    const a = Number(range[1]), b = Number(range[2]);
    numbers = b > a && b - a <= 40 ? Array.from({ length: b - a + 1 }, (_, i) => String(a + i)).filter((n) => (Number(n) - a) % 2 === 0) : [range[1], range[2]];
    rest = range[3];
  } else {
    const one = /^(\d+[a-z]?)\s+(.*)$/i.exec(s);
    if (one) { numbers = [one[1].toLowerCase()]; rest = one[2]; }
  }
  const streetName = normStreet(rest);
  return { street: numbers.length ? `${numbers[0]} ${streetName}` : streetName, unit: unit ? unit.replace(/^#/, '').toLowerCase() : null, numbers: numbers.map((n) => `${n} ${streetName}`) };
}

/** A unit's own part of its Rent Manager name ("103-206" is "206", "1-C02" is "C02"). */
const ownPart = (u: { name: string }) => /-([a-z0-9]+)$/i.exec(u.name.trim())?.[1] ?? u.name.trim();
/** One way to write a unit: letters, then the number with no leading zeros ("C-02", "C2" and "2-C" are all "C2"). */
const oneWay = (s: string): string | null => {
  const t = s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(\d+)(?:ST|ND|RD|TH)$/, '$1');
  const m = /^([A-Z]{0,3})(\d+)([A-Z]{0,2})$/.exec(t);
  if (!m) return /^[A-Z]{1,4}$/.test(t) ? t : null;
  return `${m[1] || m[3]}${Number(m[2])}${m[1] ? m[3] : ''}`;
};
/**
 * Which of a building's units some words name ("#APT 206", "3-B", "B10 & Common Areas"): each word, and a
 * letter beside a number read as one. More than one unit named is no single unit.
 */
export function unitsNamed<U extends { name: string; street: string | null }>(words: string | null | undefined, building: U[]): U[] {
  const house = /^\s*(\d+)/.exec(building[0]?.street ?? '')?.[1];
  let w = String(words ?? '').replace(UNIT_WORDS, ' ').trim();
  if (house) w = w.replace(new RegExp(`^${house}\\s*-\\s*(?=[a-z0-9])`, 'i'), '');
  const t = w.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const said = new Set<string | null>();
  for (let i = 0; i < t.length; i++) {
    const a = t[i], b = t[i + 1];
    if (b && ((/^[a-z]{1,2}$/i.test(a) && /^\d+$/.test(b)) || (/^\d+$/.test(a) && /^[a-z]$/i.test(b)))) { said.add(oneWay(a + b)); i++; } else said.add(oneWay(a));
  }
  said.delete(null);
  return building.filter((u) => said.has(oneWay(ownPart(u))));
}

/**
 * Whether a unit is the one a letter names, whatever the street's spelling: the same house number, and of
 * that building's units only this one is named. The check on a unit AI picked before it is used unasked.
 */
export function unitAgrees<U extends { rm_location_id: number; rm_unit_id: number; name: string; street: string | null }>(
  place: { address: string | null; unit: string | null }, u: U, units: U[]): boolean {
  const a = splitAddress(place.address, place.unit);
  const house = (s: string | null) => /^\s*(\d+)/.exec(s ?? '')?.[1] ?? null;
  const at = house(u.street);
  if (!at || !(a.numbers.length ? a.numbers : [a.street]).some((n) => house(n) === at)) return false;
  const base = (x: U) => normStreet(x.street).split(' unit ')[0];
  const named = unitsNamed(place.unit ?? a.unit, units.filter((x) => x.rm_location_id === u.rm_location_id && base(x) === base(u)));
  return named.length === 1 && named[0].rm_unit_id === u.rm_unit_id;
}

const STREET_KIND = /^(?:st|stre\w*|ave|rd|blvd|pl|ct|dr|ln|ter|pkwy|cir|hwy|n|s|e|w)$/;
/** How many letters two words differ by. */
function lettersApart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** Whether an address is on a unit's street: the same house number, and the street's name but for a letter or two. */
function sameStreet(address: string | null, street: string | null): boolean {
  const a = splitAddress(address), u = splitAddress(street);
  if (!a.numbers.length || !u.numbers.length) return true; // nothing to compare
  const name = (s: string) => s.split(' ').slice(1).filter((w) => !STREET_KIND.test(w));
  if (!a.numbers.some((n) => n.split(' ')[0] === u.numbers[0].split(' ')[0])) return false;
  const want = name(u.numbers[0]), key = want.join('');
  return lettersApart(name(a.numbers[0]).slice(0, want.length).join(''), key) <= Math.min(2, Math.max(1, Math.floor(key.length / 4)));
}

export type UnitFlag = { kind: 'none' | 'unit' | 'street'; title: string; line: string };
/**
 * What is wrong with an open case's Rent Manager unit: none chosen, a different unit from the one the case
 * names, or a unit on another street than the letter's. Shown on the case and in the register until a person
 * fixes it or accepts it with a reason (owner, Dec 29 2026).
 */
export function unitFlag<U extends { rm_location_id: number; rm_unit_id: number; name: string; street: string | null }>(
  c: { closed_on: string | null; address: string | null; unit_name: string | null; rm_location_id: number | null; rm_unit_id: number | null; unit_ok_at: string | null },
  units: U[]): UnitFlag | null {
  if (c.closed_on || c.unit_ok_at) return null;
  if (c.rm_unit_id == null) return { kind: 'none', title: 'No Rent Manager unit',
    line: `${c.unit_name ? `The case says “${c.unit_name}”, which is not tied to a Rent Manager unit. ` : ''}A work order needs one.` };
  const u = units.find((x) => x.rm_unit_id === c.rm_unit_id && x.rm_location_id === c.rm_location_id);
  if (!u) return null;
  const name = u.name.trim();
  if (c.unit_name && c.unit_name !== name && !unitAgrees({ address: c.address, unit: c.unit_name }, u, units)) return { kind: 'unit', title: 'Check the unit',
    line: `The case says “${c.unit_name}”, but its Rent Manager unit is ${name}.` };
  if (!sameStreet(c.address, u.street)) return { kind: 'street', title: 'Check the unit',
    line: `The letter’s address is “${c.address}”, but the case’s Rent Manager unit is ${name} at ${u.street}.` };
  return null;
}

export type UnitRow = { rm_location_id: number; rm_unit_id: number; property_id: string | null; name: string; street: string | null };
export type UnitMatch = { how: 'unit' | 'building' | 'none'; unit: UnitRow | null; candidates: UnitRow[]; property_id: string | null };

/**
 * The Rent Manager unit a letter is about. Units are matched on their street (Rent Manager's address,
 * "100 Park Avenue Unit 1A") with the letter's street and unit; a whole-building letter (no unit) finds
 * the building's units and their property. Only one unit is ever chosen for a person to confirm; when
 * the letter's words fit several, they are all offered and none is picked.
 */
export function matchUnit(address: string | null | undefined, unitHint: string | null | undefined, units: UnitRow[]): UnitMatch {
  const a = splitAddress(address, unitHint);
  if (!a.street) return { how: 'none', unit: null, candidates: [], property_id: null };
  const streets = a.numbers.length ? a.numbers : [a.street];
  const inBuilding = units.filter((u) => {
    const s = normStreet(u.street);
    return streets.some((st) => s === st || s.startsWith(`${st} `));
  });
  const prop = (list: UnitRow[]) => {
    const ids = [...new Set(list.map((u) => u.property_id).filter(Boolean))];
    return ids.length === 1 ? (ids[0] as string) : null;
  };
  if (!inBuilding.length) return { how: 'none', unit: null, candidates: [], property_id: null };
  if (!a.unit) {
    // One unit at the address (a single-family house): that unit.
    if (inBuilding.length === 1) return { how: 'unit', unit: inBuilding[0], candidates: inBuilding, property_id: inBuilding[0].property_id };
    return { how: 'building', unit: null, candidates: inBuilding, property_id: prop(inBuilding) };
  }
  const want = a.unit.replace(/[^a-z0-9]/g, '');
  const tail = (u: UnitRow) => {
    const s = normStreet(u.street);
    const st = streets.find((x) => s.startsWith(`${x} `)) ?? '';
    return s.slice(st.length).replace(/\b(unit|apt|apartment|suite|ste|fl|floor)\b/g, '').replace(/[^a-z0-9]/g, '');
  };
  const nameTail = (u: UnitRow) => (/-(\w+)$/.exec(u.name.trim().toLowerCase())?.[1] ?? u.name.trim().toLowerCase()).replace(/[^a-z0-9]/g, '');
  let hits = inBuilding.filter((u) => tail(u) === want);
  if (!hits.length) hits = inBuilding.filter((u) => nameTail(u) === want);
  // "1st" floor against "1" or "1A": only when it leaves one unit.
  if (!hits.length && /^\d+(st|nd|rd|th)$/.test(want)) {
    const n = want.replace(/\D/g, '');
    const fl = inBuilding.filter((u) => tail(u) === n || nameTail(u) === n);
    if (fl.length === 1) hits = fl;
  }
  // Written another way ("C-2" for C02, "3-B" for B3): only when it names one unit.
  if (!hits.length) { const named = unitsNamed(unitHint ?? a.unit, inBuilding); if (named.length === 1) hits = named; }
  if (hits.length === 1) return { how: 'unit', unit: hits[0], candidates: hits, property_id: hits[0].property_id };
  return { how: 'building', unit: null, candidates: hits.length ? hits : inBuilding, property_id: prop(inBuilding) };
}

/* ------------------------------------------------------------------ is this letter about a case we have? */

export const normRef = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export type OpenCase = { id: string; kind: Kind; issuer_id: string | null; ref_no: string | null; rm_unit_id: number | null;
  rm_location_id: number | null; property_id: string; address: string | null; inspection_date: string | null;
  tenant_name: string | null; closed_on: string | null; received_on: string };

/**
 * The case a new letter follows, if any. The case number decides first, whatever else differs (one
 * building has several open Hartford cases, each its own number). Without a number: a housing
 * authority's letter goes with the open case of the same authority and unit, and when it names the
 * inspection it answers, the one inspected that day. Several left: none is chosen, all are offered.
 */
export function followUpOf(reading: { kind: Kind; ref_no?: string | null; issuer_id?: string | null; rm_unit_id?: number | null;
  rm_location_id?: number | null; original_inspection_date?: string | null }, cases: OpenCase[]): { match: OpenCase | null; offer: OpenCase[] } {
  const ref = normRef(reading.ref_no);
  if (ref.length >= 4) {
    const byRef = cases.filter((c) => normRef(c.ref_no) === ref);
    if (byRef.length === 1) return { match: byRef[0], offer: byRef };
    if (byRef.length > 1) {
      const open = byRef.filter((c) => !c.closed_on);
      return open.length === 1 ? { match: open[0], offer: byRef } : { match: null, offer: byRef };
    }
  }
  if (reading.kind !== 'section8' || reading.rm_unit_id == null) return { match: null, offer: [] };
  let same = cases.filter((c) => c.kind === 'section8' && !c.closed_on && c.rm_unit_id === reading.rm_unit_id
    && c.rm_location_id === reading.rm_location_id && (!reading.issuer_id || !c.issuer_id || c.issuer_id === reading.issuer_id));
  if (isDay(reading.original_inspection_date)) {
    const day = same.filter((c) => c.inspection_date === reading.original_inspection_date);
    if (day.length) same = day;
  }
  return same.length === 1 ? { match: same[0], offer: same } : { match: null, offer: same };
}

/** The same file uploaded again (letters are forwarded two or three times): by its fingerprint. */
export function isCopy(sha: string | null | undefined, seen: { sha256: string | null; id: string }[], self?: string): string | null {
  if (!sha) return null;
  return seen.find((d) => d.sha256 === sha && d.id !== self)?.id ?? null;
}

/* ------------------------------------------------------------------ the work order */

/** A unit name with case, spaces and leading zeros set aside ("12-b06" is "12-B6"). */
const awUnitKey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/\s+/g, '').replace(/(^|[^0-9])0+(?=\d)/g, '$1');

/**
 * The AppWork unit a case's work order goes on. AppWork's unit numbers are Rent Manager's unit names
 * ("12-B6" in both), while a letter names the unit as the building does ("B6" at 12 Sample Street). Where
 * a property holds several buildings, several units share that short name (10-B6, 12-B6, 14-B6), so a
 * short name alone is never guessed from. In order: the unit as typed on the case, exactly; Rent Manager's
 * own name for the case's unit; AppWork's external_id for that unit; then the typed name once case,
 * spaces and leading zeros are set aside, only when exactly one unit has it.
 */
export function awUnitFor<U extends { number: string; external_id?: string | null }>(
  units: U[], c: { unit_name: string | null; rm_unit_id: number | null; rm_unit_name: string | null },
): U | null {
  const exact = (name: string | null) => {
    const want = String(name ?? '').trim().toLowerCase();
    return want ? units.find((u) => u.number.trim().toLowerCase() === want) ?? null : null;
  };
  const loose = (name: string | null) => {
    const k = awUnitKey(name);
    if (!k) return null;
    const hits = units.filter((u) => awUnitKey(u.number) === k);
    return hits.length === 1 ? hits[0] : null;
  };
  return exact(c.unit_name)
    ?? exact(c.rm_unit_name) ?? loose(c.rm_unit_name)
    ?? (c.rm_unit_id != null ? units.find((u) => u.external_id === String(c.rm_unit_id)) ?? null : null)
    ?? loose(c.unit_name);
}

/**
 * The AppWork work order's words: what it is and who sent it, when it is due, each repair of ours in
 * order with where it is, then the tenant's items for the technician to look at (does the tenant comply?),
 * and the case's reference. Plain text; AppWork shows it as written. Paperwork is the office's and stays
 * off the order.
 */
export function orderText(c: { kind: Kind; category: string; ref_no?: string | null; issuer?: string | null; reinspect_on?: string | null },
  items: Item[], words: (iso: string) => string = (d) => d): string {
  const head = c.kind === 'city'
    ? `CITY VIOLATION – ${categoryLabel('city', c.category)}${c.issuer ? ` – ${c.issuer}` : ''}${c.ref_no ? ` – case ${c.ref_no}` : ''}`
    : `SECTION 8 FAILED INSPECTION${c.issuer ? ` – ${c.issuer}` : ''}${c.ref_no ? ` – ${c.ref_no}` : ''}`;
  const ours = items.filter(forTechnician);
  const theirs = items.filter((i) => isOpen(i) && i.responsible === 'tenant' && !i.paperwork);
  const due = caseDue(ours);
  const line = (i: Item, n: number) => {
    const where = i.location?.trim() ? `[${i.location.trim()}] ` : '';
    const when = i.due_on ? ` (due ${words(i.due_on)})` : '';
    const what = i.action?.trim() && !i.description.toLowerCase().includes(i.action.trim().toLowerCase()) ? ` – ${i.action.trim()}` : '';
    return `${n}. ${where}${i.description.trim()}${what}${when}`;
  };
  const out = [head];
  if (due) out.push(`Due by ${words(due)}.`);
  if (c.reinspect_on) out.push(`Re-inspection ${words(c.reinspect_on)}.`);
  if (ours.length) out.push('', 'REPAIRS:', ...ours.map((i, n) => line(i, n + 1)));
  if (theirs.length) out.push('', 'TENANT’S ITEMS – check whether the tenant has fixed these; do not repair:', ...theirs.map((i, n) => line(i, n + 1)));
  out.push('', 'Take a photo of each repair when done.');
  const text = out.join('\n');
  // AppWork keeps a description of any length; a technician's phone does not. Very long cases are cut
  // with a note, and the letter is on the order's notes in full.
  return text.length > 3800 ? `${text.slice(0, 3700).trimEnd()}\n…more items on the letter attached to this order.` : text;
}

/** The order's due day: the earliest repair of ours. */
export const orderDue = (items: Item[]) => caseDue(items.filter(forTechnician));

/** AppWork's words for an order's progress, as its state. */
export function orderState(status: string | null | undefined): 'open' | 'completed' | 'cancelled' {
  const s = String(status ?? '').toLowerCase();
  if (/cancel|void|delete|reject/.test(s)) return 'cancelled';
  if (/complete|closed|done|resolved|finish/.test(s)) return 'completed';
  return 'open';
}

/* ------------------------------------------------------------------ what a letter is */

export const DOC_TYPES = [
  { key: 'notice_of_violation', label: 'Notice of violation / order', kind: 'city', newCase: true },
  { key: 'citation', label: 'Citation (items still open)', kind: 'city', newCase: false },
  { key: 'fine_notice', label: 'Fine notice', kind: 'city', newCase: false },
  { key: 'lien_notice', label: 'Lien notice', kind: 'city', newCase: false },
  { key: 'citation_invoice', label: 'Citation with an invoice', kind: 'city', newCase: true },
  { key: 'reinspection_notice', label: 'Re-inspection date', kind: null, newCase: false },
  { key: 'compliance_letter', label: 'Closed / complied letter', kind: 'city', newCase: false },
  { key: 's8_fail', label: 'Failed inspection', kind: 'section8', newCase: true },
  { key: 's8_reinspect_fail', label: 'Failed re-inspection', kind: 'section8', newCase: false },
  { key: 's8_pass', label: 'Passed inspection', kind: 'section8', newCase: false },
  { key: 's8_abatement', label: 'Abatement / contract ending', kind: 'section8', newCase: false },
  { key: 'rental_license', label: 'Rental license (a later tracker)', kind: null, newCase: false },
  { key: 'not_a_case', label: 'Not a violation or inspection', kind: null, newCase: false },
] as const;
export type DocType = (typeof DOC_TYPES)[number]['key'];
export const docTypeLabel = (k: string | null | undefined) => DOC_TYPES.find((d) => d.key === k)?.label ?? 'Letter';
/** Not ours to track here: a rental license goes to the inspections-and-licenses tracker (built later). */
export const setAsideType = (k: string | null | undefined) => k === 'rental_license' || k === 'not_a_case';

/* ------------------------------------------------------------------ the morning email */

export type DigestCase = { id: string; kind: Kind; label: string; address: string; due: string | null; late: boolean; dueSoon: boolean;
  daysLate: number; stage: Stage; follow: string | null; abated: boolean };

/** The morning email's sections: late first (most late on top), then due soon (soonest on top). Null when nothing to say. */
export function digest(cases: DigestCase[]): { late: DigestCase[]; soon: DigestCase[]; abated: DigestCase[] } | null {
  const late = cases.filter((c) => c.late).sort((a, b) => b.daysLate - a.daysLate || (a.due ?? '').localeCompare(b.due ?? ''));
  const soon = cases.filter((c) => !c.late && c.dueSoon).sort((a, b) => (a.due ?? '').localeCompare(b.due ?? ''));
  const abated = cases.filter((c) => c.abated);
  return late.length || soon.length || abated.length ? { late, soon, abated } : null;
}

/** An email list as typed in Setup: commas, semicolons, spaces or lines; each checked, none twice. */
export function emailList(text: string | string[] | null | undefined): { ok: string[]; bad: string[] } {
  const raw = Array.isArray(text) ? text : String(text ?? '').split(/[\s,;]+/);
  const ok: string[] = [], bad: string[] = [];
  for (const r of raw.map((x) => x.trim().toLowerCase()).filter(Boolean)) {
    if (!/^[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}$/.test(r)) bad.push(r);
    else if (!ok.includes(r)) ok.push(r);
  }
  return { ok, bad };
}

/* ------------------------------------------------------------------ a letter as read */

/** One document found in an uploaded file (a file can hold several: a mail batch, a notice with its citation). */
export type LetterDoc = {
  pages: string;
  doc_type: DocType;
  kind: Kind | null;
  category: string | null;
  issuer_name: string | null;
  issuer_department: string | null;
  inspection_firm: string | null;
  ref_no: string | null;
  address: string | null;
  unit: string | null;
  tenant_name: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  inspector_name: string | null;
  letter_date: string | null;
  inspection_date: string | null;
  original_inspection_date: string | null;
  reinspect_on: string | null;
  reinspect_window: string | null;
  due_from: 'receipt' | 'letter' | 'inspection' | null;
  default_comply_text: string | null;
  fine_cents: number | null;
  fine_threat: string | null;
  abated_from: string | null;
  contract_ends: string | null;
  items: { code: string | null; description: string; action: string | null; location: string | null; responsible: Responsible;
    paperwork: boolean; comply_text: string | null; comply_days: number | null; comply_hours: number | null; due_on: string | null }[];
  summary: string;
  unsure: string[];
  /** Set by the portal as a person deals with it: the case it went on, or why it was set aside. */
  filed_case_id?: string | null;
  set_aside?: string | null;
  /** The Rent Manager unit AI found for it when its address alone did not (lib/compliance-violations-unit.ts). */
  rm_unit?: { rm_location_id: number; rm_unit_id: number; name: string; sure: boolean; why: string } | null;
};

const str = (v: unknown, max = 500): string | null => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return s ? s.slice(0, max) : null;
};
const day = (v: unknown) => (isDay(v) ? (v as string) : null);
// A count the reader gives as text ("21") or as a number; anything else is no count.
const whole = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : null;
};

/**
 * The shape the AI answers a letter in (lib/compliance-violations-ai.ts). Every field is plain text, a choice
 * or a list, with "" for "not on the letter": the AI service refuses a schema with many "text or nothing"
 * fields (31 of them stopped every letter from being read on live, Dec 10 2026: "Schemas contains too many
 * parameters with union types"). cleanDocument turns "" back into nothing, and numbers given as text into
 * numbers. scripts/test-violations.mts keeps it free of union types.
 */
const txt = { type: 'string' };
export const LETTER_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['documents'],
  properties: {
    documents: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['pages', 'doc_type', 'kind', 'category', 'issuer_name', 'issuer_department', 'inspection_firm', 'ref_no', 'address', 'unit',
        'tenant_name', 'contact_name', 'contact_phone', 'contact_email', 'inspector_name', 'letter_date', 'inspection_date',
        'original_inspection_date', 'reinspect_on', 'reinspect_window', 'due_from', 'default_comply_text', 'fine_amount', 'fine_threat',
        'abated_from', 'contract_ends', 'items', 'summary', 'unsure'],
      properties: {
        pages: txt,
        doc_type: { type: 'string', enum: ['notice_of_violation', 'citation', 'fine_notice', 'lien_notice', 'citation_invoice', 'reinspection_notice',
          'compliance_letter', 's8_fail', 's8_reinspect_fail', 's8_pass', 's8_abatement', 'rental_license', 'not_a_case'] },
        kind: { type: 'string', enum: ['city', 'section8', ''] },
        category: txt, issuer_name: txt, issuer_department: txt, inspection_firm: txt,
        ref_no: txt, address: txt, unit: txt, tenant_name: txt,
        contact_name: txt, contact_phone: txt, contact_email: txt, inspector_name: txt,
        letter_date: txt, inspection_date: txt, original_inspection_date: txt, reinspect_on: txt, reinspect_window: txt,
        due_from: { type: 'string', enum: ['receipt', 'letter', 'inspection', ''] },
        default_comply_text: txt, fine_amount: txt, fine_threat: txt, abated_from: txt, contract_ends: txt,
        items: { type: 'array', items: { type: 'object', additionalProperties: false,
          required: ['code', 'description', 'action', 'location', 'responsible', 'paperwork', 'comply_text', 'comply_days', 'comply_hours', 'due_on'],
          properties: {
            code: txt, description: txt, action: txt, location: txt,
            responsible: { type: 'string', enum: ['owner', 'tenant', 'both'] }, paperwork: { type: 'boolean' },
            comply_text: txt, comply_days: txt, comply_hours: txt, due_on: txt,
          } } },
        summary: txt, unsure: { type: 'array', items: txt },
      },
    } },
  },
};
export const UNIT_SCHEMA = { type: 'object', additionalProperties: false, required: ['building', 'unit', 'sure', 'why'],
  properties: { building: txt, unit: txt, sure: { type: 'boolean' }, why: txt } };
const oneOf = <T extends string>(v: unknown, xs: readonly T[], d: T | null): T | null => (xs.includes(v as T) ? (v as T) : d);

/**
 * What the reader said, made safe to show and file: dates must be real days, a fine is money only on a
 * letter that assesses one (a notice's "$100 a day" is a threat), a Section 8 letter carries no fine,
 * each item's time to comply is worked out from its words when the reader gave none, and anything the
 * reader wasn't sure of stays listed for the person to check.
 */
export function cleanDocument(raw: any): LetterDoc {
  const docType = oneOf(raw?.doc_type, DOC_TYPES.map((d) => d.key), 'not_a_case') as DocType;
  const fromType = DOC_TYPES.find((d) => d.key === docType)?.kind ?? null;
  const kind = (oneOf(raw?.kind, ['city', 'section8'] as const, null) ?? fromType) as Kind | null;
  const cats = kind ? categoriesOf(kind).map((c) => c.key) : [];
  const fine = kind === 'city' ? fineFrom(docType, centsOf(raw?.fine_amount), str(raw?.fine_threat)) : { assessed: false, cents: null, threat: null };
  const items = (Array.isArray(raw?.items) ? raw.items : []).map((i: any) => {
    const comply_text = str(i?.comply_text, 120);
    const parsed = parseComply(comply_text);
    const days = whole(i?.comply_days) ?? parsed?.days ?? null;
    const hours = whole(i?.comply_hours) ?? parsed?.hours ?? null;
    return {
      code: str(i?.code, 60), description: str(i?.description, 1500) ?? '', action: str(i?.action, 1000), location: str(i?.location, 120),
      responsible: oneOf(i?.responsible, ['owner', 'tenant', 'both'] as const, 'owner') as Responsible,
      paperwork: i?.paperwork === true, comply_text, comply_days: hours != null ? null : days, comply_hours: hours, due_on: day(i?.due_on),
    };
  }).filter((i: { description: string }) => i.description);
  return {
    pages: str(raw?.pages, 40) ?? '',
    doc_type: docType, kind,
    category: oneOf(raw?.category, cats, kind === 'city' ? 'other' : kind === 'section8' ? 'annual' : null),
    issuer_name: str(raw?.issuer_name, 160), issuer_department: str(raw?.issuer_department, 160), inspection_firm: str(raw?.inspection_firm, 160),
    ref_no: str(raw?.ref_no, 80), address: str(raw?.address, 240), unit: str(raw?.unit, 40), tenant_name: str(raw?.tenant_name, 160),
    contact_name: str(raw?.contact_name, 160), contact_phone: str(raw?.contact_phone, 60), contact_email: str(raw?.contact_email, 160),
    inspector_name: str(raw?.inspector_name, 160),
    letter_date: day(raw?.letter_date), inspection_date: day(raw?.inspection_date), original_inspection_date: day(raw?.original_inspection_date),
    reinspect_on: day(raw?.reinspect_on), reinspect_window: str(raw?.reinspect_window, 80),
    due_from: oneOf(raw?.due_from, ['receipt', 'letter', 'inspection'] as const, null),
    default_comply_text: str(raw?.default_comply_text, 120),
    fine_cents: fine.cents, fine_threat: fine.threat,
    abated_from: kind === 'section8' ? day(raw?.abated_from) : null, contract_ends: kind === 'section8' ? day(raw?.contract_ends) : null,
    items, summary: str(raw?.summary, 600) ?? '',
    unsure: (Array.isArray(raw?.unsure) ? raw.unsure : []).map((u: unknown) => str(u, 300)).filter(Boolean) as string[],
  };
}

/* ------------------------------------------------------------------ uploading a file, and the same file twice */

export const LETTER_MAX_BYTES = 20 * 1024 * 1024;

/**
 * Why a chosen file can't be uploaded, or null. Each file is judged on its own (Dec 29 2026: one scan over
 * the limit refused every file chosen with it, each under the big one's name).
 */
export function letterFileProblem(f: { name: string; size: number; type: string }): string | null {
  if (Number(f.size) > LETTER_MAX_BYTES) {
    // Rounded up, so a file just over the limit never reads "20.0 MB, over the 20 MB limit".
    return `This file is ${(Math.ceil(Number(f.size) / 1024 / 1024 * 10) / 10).toFixed(1)} MB, over the 20 MB limit. Scan it in black and white at a lower quality, or split it, and upload it again.`;
  }
  if (!/^(application\/pdf|image\/(jpeg|png|webp))$/.test(String(f.type))) {
    return 'Only PDFs and JPEG, PNG or WebP pictures can be read. A phone’s HEIC photo can be saved as JPEG first.';
  }
  return null;
}

export type SameFile = { id: string; file_name: string; created_at: string; case_id: string | null; status: string };

/**
 * Of the earlier uploads of one file, the letter itself: the one filed on a case, else one still waiting to
 * be checked, else the oldest. A copy set aside before is never taken for the letter while the letter is there.
 */
export function theLetterItself<T extends SameFile>(same: T[]): T | null {
  const rank = (d: T) => (d.status === 'filed' && d.case_id ? 0 : d.status === 'read' ? 1 : d.status === 'uploading' ? 2 : 3);
  return [...same].sort((a, b) => rank(a) - rank(b) || a.created_at.localeCompare(b.created_at))[0] ?? null;
}

/** A file's letters after it moves from one case to another: only those filed on the first change. */
export const movedLetters = (docs: LetterDoc[], from: string, to: string): LetterDoc[] =>
  docs.map((d) => (d.filed_case_id === from ? { ...d, filed_case_id: to } : d));
