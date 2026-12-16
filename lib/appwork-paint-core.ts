/**
 * Unit paints, read from the make-ready board's Paint tasks: the rules, pure (npm run test:paint).
 *
 * How Nova pays them (owner, Dec 8 2026): unit paints are paid by the job, as the tubs are, but
 * they are tasks on the unit's make-ready card in AppWork, not work orders. The painters chosen
 * on the run's Unit paints page do them. On the task they type:
 *  - the amount Nova owes them, in the task's Cost field;
 *  - the unit type (studio, 1, 2 or 3 bedroom) in its description or a comment.
 *
 * Pay is the rate for the unit type, never the Cost as typed: one coat is Studio $600, 1 bedroom
 * $700, 2 bedroom $900, 3 bedroom $1,100, and two coats $100 more (rates on Setup, by date). The Cost
 * only says how many coats: the one-coat rate is one coat, that plus the second coat is two. Any
 * other Cost, a unit type written that is not the unit's type in Rent Manager, or none at all, is
 * flagged for a person to look at before it is paid. The owner is billed the pay plus $150 a unit
 * (the up-charge rate), to 5203 Paint (Make Ready), with a PAINT "Unit Turn Paint" charge.
 *
 * Money is held in whole dollars here as the rates are; the bills round to the cent.
 */
import { fmtMoney } from '@/components/ui/format';

export type UnitType = 'studio' | '1br' | '2br' | '3br';
export const UNIT_TYPES: UnitType[] = ['studio', '1br', '2br', '3br'];
export const UNIT_TYPE_LABEL: Record<UnitType, string> = {
  studio: 'Studio', '1br': '1 bedroom', '2br': '2 bedroom', '3br': '3 bedroom',
};
export type Coats = 1 | 2;

export type PaintRates = {
  /** One coat, by unit type. */
  pay: Record<UnitType, number | null>;
  /** Added for the second coat. */
  secondCoat: number | null;
  /** Added to the pay for what the owner is billed, per unit. */
  upcharge: number | null;
};

/** The rate kinds, as kept in payroll_rates (scripts/sql/2027-01-04-payroll-unit-paint.sql). */
export const PAINT_RATE_KEYS = {
  pay: { studio: 'paint_pay_studio', '1br': 'paint_pay_1br', '2br': 'paint_pay_2br', '3br': 'paint_pay_3br' } as Record<UnitType, string>,
  secondCoat: 'paint_pay_second_coat',
  upcharge: 'paint_bill_upcharge',
};

/** The paint rates from rate rows newest first, already cut at the run's date (as loadReference reads them). */
export function paintRatesFrom(rates: Array<{ kind_key: string; value: unknown }>): PaintRates {
  const of = (k: string) => { const r = rates.find((x) => x.kind_key === k); return r && Number.isFinite(Number(r.value)) ? Number(r.value) : null; };
  return {
    pay: { studio: of(PAINT_RATE_KEYS.pay.studio), '1br': of(PAINT_RATE_KEYS.pay['1br']), '2br': of(PAINT_RATE_KEYS.pay['2br']), '3br': of(PAINT_RATE_KEYS.pay['3br']) },
    secondCoat: of(PAINT_RATE_KEYS.secondCoat), upcharge: of(PAINT_RATE_KEYS.upcharge),
  };
}

/** Lower case, accents off: "Estúdio" and "estudio" are the same word typed two ways. */
const fold = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const NUM: Record<string, string> = { one: '1', two: '2', three: '3', uno: '1', una: '1', dos: '2', tres: '3' };
const BED = String.raw`(?:bed(?:room)?s?|bd(?:rm)?s?|br|b\/r|beds?|habitacion(?:es)?|cuartos?|dormitorios?|recamaras?)`;
const COUNTED = new RegExp(String.raw`(?:^|[^a-z0-9])([1-3]|one|two|three|uno|una|dos|tres)\s*-?\s*${BED}(?![a-z])`, 'g');
const STUDIO = /(?:^|[^a-z])(studio|estudio|eff(?:iciency)?|stu)(?![a-z])/;

/**
 * Every unit type a piece of text names: "1 bedroom", "2BR", "3 bd", "two bedroom", "Studio", and
 * in Spanish "1 habitación", "dos cuartos", "estudio". Rent Manager's own codes (STU, 1BR) read the
 * same way. A bare number is not a unit type: "unit 2" is not a 2 bedroom.
 */
export function unitTypesIn(text: string): UnitType[] {
  const t = fold(text);
  const out = new Set<UnitType>();
  if (STUDIO.test(t)) out.add('studio');
  for (const m of t.matchAll(COUNTED)) {
    const n = NUM[m[1]] ?? m[1];
    out.add(`${n}br` as UnitType);
  }
  return UNIT_TYPES.filter((u) => out.has(u));
}

/** The one unit type a text names, or null when it names none or more than one. */
export function unitTypeIn(text: string | null | undefined): UnitType | null {
  const all = unitTypesIn(String(text ?? ''));
  return all.length === 1 ? all[0] : null;
}

/**
 * Rent Manager's unit type, as Nova's locations write it: bedrooms first, then baths, so "1/1",
 * "2/1 CF", "3/1.5", "0/1" (a studio), "2Bd/1BR" and "3bd/2br" (BR there is the bath, not a
 * bedroom: read as words, "2Bd/1BR" would name a 1 bedroom too), "1Bed/ 1 bath"; else the words
 * ("Studio", "2br w den"). Four bedrooms or more has no paint rate: none.
 */
export function rmUnitTypeOf(text: string | null | undefined): UnitType | null {
  const t = fold(text).trim();
  if (!t) return null;
  const m = t.match(/^(\d+)\s*(?:bd|bed|bedrooms?|beds?|br)?\s*\/\s*\d/);
  if (m) { const n = Number(m[1]); return n === 0 ? 'studio' : n <= 3 ? (`${n}br` as UnitType) : null; }
  return unitTypeIn(t);
}

/**
 * The Cost typed on the task, in dollars: "700", "$700", "700.00", "$1,100". AppWork's Cost field
 * is a number, but the board has given money as text before, so both are read. Nothing else is
 * guessed: an empty or unreadable Cost is null.
 */
export function costOf(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
  const s = String(v).replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

/** What one paint pays and bills at the rates in force; null where a rate is missing. */
export function paintPrice(type: UnitType | null, coats: Coats, rates: PaintRates): { pay: number | null; bill: number | null } {
  if (!type) return { pay: null, bill: null };
  const base = rates.pay[type];
  if (base == null || (coats === 2 && rates.secondCoat == null)) return { pay: null, bill: null };
  const pay = base + (coats === 2 ? rates.secondCoat! : 0);
  return { pay, bill: rates.upcharge == null ? null : pay + rates.upcharge };
}

/** How many coats the Cost says for this unit type: the one-coat rate is one, plus the second coat is two; anything else, null. */
export function coatsFromCost(cost: number | null, type: UnitType | null, rates: PaintRates): Coats | null {
  if (cost == null || !type) return null;
  for (const c of [1, 2] as Coats[]) {
    const p = paintPrice(type, c, rates).pay;
    if (p != null && Math.abs(p - cost) < 0.005) return c;
  }
  return null;
}

export type PaintFlag = {
  key: string; text: string;
  /** Said without any amount, for anyone who may not see the painter's pay. */
  plain?: string;
  /** Must be accepted (or fixed with Change the unit type) before it can be paid. */
  concern?: boolean;
  accepted?: { by: string | null; at: string } | null;
};

/** The flags a person must accept, one at a time, before the job can be paid (as the tubs' are). */
export const isPaintConcern = (key: string) => ['cost_off', 'type_differs', 'earlier', 'same_unit', 'no_cost'].includes(key);

export type PaintFlagInput = {
  /** What was typed: the Cost and the unit type(s) the description and comments name. */
  cost: number | null; typesWritten: UnitType[];
  /** The unit's type in Rent Manager, read into a unit type. */
  rmType: UnitType | null; rmTypeText: string | null;
  /** What a person set on the job, when they did: it settles the type and the coats. */
  chosenType: UnitType | null; chosenCoats: Coats | null;
  rates: PaintRates; beforePeriod: boolean; unitMatched: boolean;
};

/** Whole dollars read without cents ($45), anything else to the cent ($45.50): the shared formatter either way. */
const money = (n: number) => fmtMoney(n, { whole: Number.isInteger(n) });

/**
 * The unit type and coats a job is priced at, and what stops it or needs a look. The type is a
 * person's when they set it, else the one written on the task, else Rent Manager's. The coats are a
 * person's, else what the Cost says, else one (and flagged).
 */
export function decidePaint(x: PaintFlagInput): { type: UnitType | null; coats: Coats; flags: PaintFlag[]; price: { pay: number | null; bill: number | null } } {
  const flags: PaintFlag[] = [];
  const written = x.typesWritten.length === 1 ? x.typesWritten[0] : null;
  const type = x.chosenType ?? written ?? x.rmType;
  if (!x.chosenType) {
    if (x.typesWritten.length > 1) {
      flags.push({ key: 'types', text: `The task names more than one unit type: ${x.typesWritten.map((t) => UNIT_TYPE_LABEL[t].toLowerCase()).join(' and ')}. Say which with Change the unit type.` });
    } else if (!written) {
      flags.push({ key: 'no_type', text: x.rmType
        ? `No unit type written on the task: priced as Rent Manager’s ${UNIT_TYPE_LABEL[x.rmType].toLowerCase()}.`
        : 'No unit type written on the task, and Rent Manager’s is not known: say which with Change the unit type.' });
    }
    if (written && x.rmType && written !== x.rmType) {
      flags.push({ key: 'type_differs', text: `Written as a ${UNIT_TYPE_LABEL[written].toLowerCase()}; Rent Manager has the unit as a ${UNIT_TYPE_LABEL[x.rmType].toLowerCase()}${x.rmTypeText ? ` (${x.rmTypeText})` : ''}.` });
    }
    if (written && !x.rmType) {
      flags.push({ key: 'no_rm_type', text: x.rmTypeText
        ? `Rent Manager’s unit type (${x.rmTypeText}) is not a studio or a 1, 2 or 3 bedroom, so the written type could not be checked.`
        : 'The unit’s type in Rent Manager is not known yet, so the written type could not be checked.' });
    }
  }
  const fromCost = coatsFromCost(x.cost, type, x.rates);
  const coats: Coats = x.chosenCoats ?? fromCost ?? 1;
  const price = paintPrice(type, coats, x.rates);
  if (x.cost == null) {
    if (!x.chosenCoats) flags.push({ key: 'no_cost', text: 'No Cost on the task: priced as one coat.', plain: 'No Cost on the task: priced as one coat.' });
  } else if (type && fromCost == null && !x.chosenCoats) {
    const one = paintPrice(type, 1, x.rates).pay, two = paintPrice(type, 2, x.rates).pay;
    flags.push({ key: 'cost_off', text: `The Cost says ${money(x.cost)}; a ${UNIT_TYPE_LABEL[type].toLowerCase()} is ${one != null ? money(one) : '—'} for one coat and ${two != null ? money(two) : '—'} for two. Priced as one coat.`,
      plain: `The Cost on the task is not the rate for a ${UNIT_TYPE_LABEL[type].toLowerCase()}, one coat or two. Priced as one coat.` });
  } else if (x.chosenCoats && fromCost != null && fromCost !== x.chosenCoats) {
    flags.push({ key: 'coats_set', text: `The Cost says ${fromCost} coat${fromCost === 1 ? '' : 's'}; set by hand to ${x.chosenCoats}.` });
  }
  if (type && price.pay == null) flags.push({ key: 'no_rate', text: `There is no paint rate for a ${UNIT_TYPE_LABEL[type].toLowerCase()} on this run’s date.` });
  if (type && price.pay != null && price.bill == null) flags.push({ key: 'no_rate', text: 'There is no paint up-charge rate on this run’s date.' });
  if (x.beforePeriod) flags.push({ key: 'earlier', text: 'Finished before this pay period and not paid yet.' });
  if (!x.unitMatched) flags.push({ key: 'unit', text: 'The unit is not matched to a unit on the portal’s list yet, so the owner cannot be billed.' });
  for (const f of flags) if (!f.plain) f.plain = f.text;
  return { type, coats, flags, price };
}

/** Another paint task in the same unit: usually one painting written up twice. */
export function samePaintUnitFlag(others: { itemId: number; completedDay: string }[]): PaintFlag {
  const list = others.map((o) => `${paintRef(o.itemId)}, finished ${o.completedDay}`).join('; ');
  const text = `${others.length + 1} paint jobs for this unit: ${list}. Usually only one is the paint job to pay: pay that one and decline the other.`;
  return { key: 'same_unit', text, plain: text };
}

/** The flags with what is a concern and whether it was accepted; how many are still to accept. */
export function withPaintAcceptances(flags: PaintFlag[], accepted: Array<{ key: string; by: string | null; at: string }>, nameOf: (id: string | null) => string | null) {
  const out = flags.map((f) => {
    if (!isPaintConcern(f.key)) return f;
    const a = accepted.find((x) => x.key === f.key);
    return { ...f, concern: true, accepted: a ? { by: nameOf(a.by), at: a.at } : null };
  });
  return { flags: out, toAccept: out.filter((f) => f.concern && !f.accepted).length };
}

/** What stops a job outright (no button can pay it until it is put right), or null. */
export function paintBlocker(j: { type: UnitType | null; price: { pay: number | null; bill: number | null }; unitMatched: boolean; flags: PaintFlag[] }): string | null {
  if (!j.type) return 'Say the unit type first, with Change the unit type.';
  if (j.flags.some((f) => f.key === 'types')) return 'The task names more than one unit type: say which with Change the unit type.';
  if (!j.unitMatched) return 'Match the unit first: the bill has to know where to go.';
  if (j.price.pay == null || j.price.bill == null) return 'There is no paint rate for this on this run’s date. Add it under Setup → Rates.';
  return null;
}

/** One line of the paint bill and its PAINT charge: "Unit Turn Paint 30-C6 2 bedroom, 2 coats MR 81234". */
export const paintComment = (l: { unitCode: string; type: UnitType; coats: Coats; itemId: number }) =>
  `Unit Turn Paint ${l.unitCode} ${UNIT_TYPE_LABEL[l.type].toLowerCase()}${l.coats === 2 ? ', 2 coats' : ''} ${isWorkOrderPaint(l.itemId) ? `WO ${-l.itemId}` : `MR ${l.itemId}`}`;

/** What the run's history says when a paint is included: what it bills, never what the painter is paid. */
export const paintIncludedText = (j: { unitNumber: string; type: UnitType; coats: Coats; bill: number }, itemId: number) =>
  `Included unit paint ${j.unitNumber} (${paintRef(itemId)}): ${UNIT_TYPE_LABEL[j.type].toLowerCase()}, ${j.coats === 2 ? 'two coats' : 'one coat'}, bills ${money(j.bill)}`;

/** Is this make-ready task a paint? By its category's name: AppWork's "Paint" category. */
export const isPaintCategory = (name: string | null | undefined) => /\bpaint(ing)?\b/i.test(String(name ?? ''));

/*
 * Paints from work orders (owner, Dec 9 2026): a painter's finished paint work orders are paint
 * jobs too, beside the make-ready board's Paint tasks. The tubs' morning read of AppWork keeps them
 * (appwork_tub_orders, kind 'paint'); here each is laid out as a board task so it is priced, flagged
 * and decided the same way. It is told apart by a negative number (minus the order's id), which is
 * how its decision is kept (appwork_paint_jobs.item_id and card_id) and how its photos are fetched.
 */
export const isWorkOrderPaint = (itemId: number) => Number(itemId) < 0;
/** What a paint is called on screen and in the run's history: "task 81234" or "order 64001". */
export const paintRef = (itemId: number) => (isWorkOrderPaint(itemId) ? `order ${-itemId}` : `task ${itemId}`);
/** The same, as it starts a sentence or a heading. */
export const PaintRef = (itemId: number) => (isWorkOrderPaint(itemId) ? `Order ${-itemId}` : `Task ${itemId}`);

/** Is this work order a paint job? Its category, subcategory or description says paint ("General · Paint Needed"). */
export const isPaintOrder = (o: { category?: unknown; subcategory?: unknown; description?: unknown }) =>
  [o.category, o.subcategory, o.description].some((x) => /\bpaint(s|ed|ing)?\b|\bpint(ar|ura|ado)\b/i.test(String(x ?? '')));

/** A New York day for a stored time; a bare day is kept as it is. */
const nyDayOf = (iso: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
};

/**
 * A kept paint work order (a row of appwork_tub_orders) as a make-ready task and its card: his own
 * notes are the comments (AppWork's AI summaries and "Assigned to …" lines are not his), the
 * events' attachments the photos, and the Cost on the order its cost.
 */
export function woPaintItem(r: {
  order_id: number; property_id: number; property_name?: string | null; unit_id?: number | null; unit_number?: string | null;
  category?: string | null; subcategory?: string | null; description?: string | null; assigned_to?: string | null; assigned_to_id?: number | null;
  completed_at: string; events?: any[] | null; cost?: number | string | null;
}, rmUnitType: string | null) {
  const events = Array.isArray(r.events) ? r.events : [];
  // AppWork's own AI writes summaries under the name "AppWork AI": not a note of the painter's (as for the tubs).
  const ai = (e: any) => /appwork\s*ai/i.test(String(e?.by ?? ''));
  const comments = events.filter((e) => String(e?.text ?? '').trim() && !ai(e) && !/^\s*(assigned to|asignad[oa] a)\b/i.test(String(e.text)))
    .map((e) => ({ at: e.at ?? null, by: e.by ?? null, text: String(e.text).trim() }));
  const photos = events.flatMap((e) => (Array.isArray(e?.attachments) ? e.attachments : []).filter((a: any) => a?.uuid)
    .map((a: any) => ({ uuid: String(a.uuid), type: String(a.type ?? ''), at: e.at ?? null, by: e.by ?? null })));
  const id = -Number(r.order_id);
  const cost = r.cost == null || r.cost === '' ? null : Number(r.cost);
  return {
    item: {
      item_id: id, card_id: id, aw_property_id: Number(r.property_id), category_id: null,
      name: [r.category, r.subcategory].filter(Boolean).join(' · ') || 'Paint', status: 'Completed',
      completed: nyDayOf(String(r.completed_at)), comments, assignee: r.assigned_to ?? null, assignee_kind: 'tech',
      assignee_id: r.assigned_to_id != null ? Number(r.assigned_to_id) : null,
      cost: cost != null && Number.isFinite(cost) ? cost : null, description: r.description ?? null, photos,
    },
    card: { card_id: id, aw_property_id: Number(r.property_id), property_name: r.property_name ?? '', unit_id: r.unit_id ?? null,
      unit_number: r.unit_number ?? '', rm_unit_type: rmUnitType },
  };
}

/** The Cost on a work order, in dollars: AppWork keeps it in cents ("cost_in_cents") or as an amount. */
export function orderCost(o: any): number | null {
  if (!o || typeof o !== 'object') return null;
  for (const k of Object.keys(o).filter((x) => /cost/i.test(x) && /cents$/i.test(x))) {
    const n = Number(o[k]);
    if (o[k] != null && o[k] !== '' && Number.isFinite(n) && n > 0) return Math.round(n) / 100;
  }
  for (const k of ['cost', 'total_cost', 'cost_amount']) {
    const n = Number(String(o[k] ?? '').replace(/[$,\s]/g, ''));
    if (o[k] != null && o[k] !== '' && Number.isFinite(n) && n > 0) return Math.round(n * 100) / 100;
  }
  return null;
}
