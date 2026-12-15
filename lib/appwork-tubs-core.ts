import { dayWords } from '@/lib/dates';
import { dtf } from '@/lib/dates';
import { fmtMoney } from '@/components/ui/format';
/**
 * Rowan's tubs as AppWork records them, read the way a careful person would — and no
 * further. Pure: no database, no AppWork, no Rent Manager, so the tests run it as is.
 *
 * What nine of his orders showed (09/01–11/10/2026):
 *  - the category means nothing: eight are "AC Issues", one "Other", so his jobs are found
 *    by who they were assigned to, never by category or keyword;
 *  - the scope and the money are in his own note, in Spanish: "Pintar bañera mas envolvente
 *    $300" is a tub and its surround, $300;
 *  - AppWork's AI adds generic repair steps as comments. They are never read for money;
 *  - photos are attachments on the events, with no before or after label. They are shown
 *    in time order and a person says whether both are there;
 *  - sometimes there is no amount at all ("Esta listo", it's done). That is flagged, never
 *    guessed.
 *
 * Money only ever comes from the original words. A translation is for reading and for
 * matching the scope, because a translation can turn "300" into "three hundred" or move the
 * dollar sign, and pay must not depend on that.
 */

export type AwAttachment = { uuid: string; type: string };
export type AwEvent = {
  id: number | null; name: string; at: string; by: string; byType: string | null;
  text: string; language: string | null; attachments: AwAttachment[];
};
export type TubOrder = {
  orderId: number; propertyId: number; propertyName: string; unitId: number | null; unitNumber: string;
  category: string; subcategory: string; description: string;
  assignedTo: string; assignedToId: number | null; completedAt: string; events: AwEvent[];
};

export type Scope = 'tub' | 'surround' | 'full';
export const SCOPE_LABEL: Record<Scope, string> = {
  tub: 'Tub only', surround: 'Tub and surround', full: 'Full bathroom',
};
export type TubRates = { pay: Record<Scope | 'tile', number | null>; bill: Record<Scope | 'tile', number | null> };

const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
/** Lower case, accents off: "Bañera" and "banera" are the same word typed two ways. */
export const fold = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** An event as kept: everything but the photo's address, which expires. */
export function slimEvent(e: any): AwEvent {
  return {
    id: e?.id != null ? Number(e.id) : null,
    name: clean(e?.event_name), at: String(e?.datetime ?? ''),
    by: clean(e?.created_by), byType: e?.created_by_type ?? null,
    text: String(e?.description ?? '').trim(), language: e?.language ?? null,
    attachments: (Array.isArray(e?.attachments) ? e.attachments : [])
      .filter((a: any) => a?.uuid)
      .map((a: any) => ({ uuid: String(a.uuid), type: String(a.content_type ?? '') })),
  };
}

export function slimOrder(o: any): TubOrder {
  return {
    orderId: Number(o.id), propertyId: Number(o.property_id), propertyName: clean(o.property_name),
    unitId: o.unit_id != null ? Number(o.unit_id) : null, unitNumber: clean(o.unit_number),
    category: clean(o.category), subcategory: clean(o.subcategory), description: String(o.description ?? '').trim(),
    assignedTo: clean(o.assigned_to), assignedToId: o.assigned_to_id != null ? Number(o.assigned_to_id) : null,
    completedAt: String(o.completed_at ?? ''),
    events: (Array.isArray(o.events) ? o.events : []).map(slimEvent),
  };
}

/*
 * Tubs from the make-ready board (owner, Dec 9 2026): his finished Tub Reglazing tasks are tub jobs
 * too, beside his work orders. A task is laid out as an order so it is read, flagged, priced and
 * decided the same way; it is told apart by a negative number (minus the task's id), which is how
 * its decision is kept (appwork_tub_jobs.order_id) and how its photos are fetched. AppWork's
 * order and task ids are both positive, so the two never meet.
 */
export const isMakeReadyJob = (orderId: number) => Number(orderId) < 0;
/** What a job is called on screen and in the run's history: "order 64849" or "make-ready task 6304". */
export const tubRef = (orderId: number) => (isMakeReadyJob(orderId) ? `make-ready task ${-orderId}` : `order ${orderId}`);
/** The same, as it starts a sentence or a heading. */
export const TubRef = (orderId: number) => (isMakeReadyJob(orderId) ? `Make-ready task ${-orderId}` : `Order ${orderId}`);
/*
 * Where a job opens in AppWork (owner, Dec 10 2026): a work order at /orders/{id}, as the
 * technicians page links them, and a make-ready task at its unit's own make-ready list,
 * /make_ready/{card id} (the owner's example, Dec 10 2026), not the whole board. Only a task whose
 * card the portal no longer has falls back to the board, with the unit to search for beside it.
 */
export const APPWORK_ADMIN = 'https://admin.appworkco.com';
export const appworkLink = (workOrderId: number | null, makeReadyCardId: number | null, unit: string) => (
  workOrderId != null && workOrderId > 0
    ? { href: `${APPWORK_ADMIN}/orders/${workOrderId}`, label: 'Open in AppWork', hint: null as string | null }
    : makeReadyCardId != null && makeReadyCardId > 0
      ? { href: `${APPWORK_ADMIN}/make_ready/${makeReadyCardId}`, label: 'Open in AppWork', hint: null as string | null }
      : { href: `${APPWORK_ADMIN}/make_ready`, label: 'Open the board in AppWork', hint: `search for ${unit}` as string | null });

/** A make-ready task's category is a tub one by its name ("Tub Reglazing"). */
export const isTubCategory = (name: unknown) => /\btubs?\b|bathtub|reglaz/i.test(String(name ?? ''));

/** A day the board keeps without a time (YYYY-MM-DD), as midday in New York, so it reads as that day. */
const middayNY = (day: string) => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T17:00:00Z` : day);

/**
 * A finished make-ready task as a tub order: its comments are his notes, its photos the order's,
 * and the Cost he typed on it a note of his ("Cost on the task: $300"), so it is read against the
 * rate just as an amount in his notes is.
 */
export function mrTubOrder(item: {
  item_id: number; aw_property_id?: number | null; name?: string | null; description?: string | null; completed: string;
  assignee?: string | null; assignee_id?: number | null; cost?: number | string | null;
  comments?: Array<{ at?: string | null; by?: string | null; text?: string | null }> | null;
  photos?: Array<{ uuid?: string | null; type?: string | null; at?: string | null; by?: string | null }> | null;
}, card: { aw_property_id?: number | null; property_name?: string | null; unit_id?: number | null; unit_number?: string | null } | null): TubOrder {
  const by = clean(item.assignee);
  const done = middayNY(String(item.completed ?? ''));
  const said: AwEvent[] = (item.comments ?? []).filter((c) => clean(c?.text)).map((c) => ({
    id: null, name: 'comment', at: String(c.at ?? done), by: clean(c.by), byType: null, text: String(c.text).trim(), language: null, attachments: [],
  }));
  const cost = item.cost == null || item.cost === '' ? null : Number(item.cost);
  if (cost != null && Number.isFinite(cost) && cost > 0) {
    said.push({ id: null, name: 'comment', at: done, by, byType: null, text: `Cost on the task: ${fmtMoney(cost)}`, language: null, attachments: [] });
  }
  const shots: AwEvent[] = (item.photos ?? []).filter((p) => p?.uuid).map((p) => ({
    id: null, name: 'photo', at: String(p.at ?? done), by: clean(p.by), byType: null, text: '', language: null,
    attachments: [{ uuid: String(p.uuid), type: String(p.type || 'image/jpeg') }],
  }));
  return {
    orderId: -Number(item.item_id), propertyId: Number(card?.aw_property_id ?? item.aw_property_id ?? 0),
    propertyName: clean(card?.property_name), unitId: card?.unit_id != null ? Number(card.unit_id) : null, unitNumber: clean(card?.unit_number),
    category: 'Make-ready board', subcategory: clean(item.name) || 'Tub Reglazing', description: String(item.description ?? '').trim(),
    assignedTo: by, assignedToId: item.assignee_id != null ? Number(item.assignee_id) : null, completedAt: done,
    events: [...said, ...shots].sort((a, b) => a.at.localeCompare(b.at)),
  };
}

/** Is this order his? By the id once it is known, by the name until then. */
export function isTechs(o: { assigned_to?: unknown; assigned_to_id?: unknown; assigned_to_type?: unknown },
  tech: { id: number | null; name: string }): boolean {
  if (tech.id != null && o.assigned_to_id != null) return Number(o.assigned_to_id) === tech.id;
  return fold(clean(o.assigned_to)) === fold(clean(tech.name));
}

/**
 * Is this listed order finished, on or after `since` (a New York day)? The list is read without
 * a status filter, so open and cancelled orders come back too. A completion date decides it; an
 * order whose status says completed but carries no date is kept for its full read to settle.
 */
export function finishedSince(o: { status?: unknown; completed_at?: unknown }, since: string): boolean {
  const s = fold(clean(o.status));
  if (/cancel|void|delet/.test(s)) return false;
  const at = clean(o.completed_at);
  if (at) return nyDay(at) >= since;
  return /complet|done|closed|resolved|finish/.test(s);
}

/**
 * An order as the list gave it, with its full read laid over it — but only where the full read
 * says something. A field the full read leaves empty keeps the list's value: a full read without
 * a completion date must not erase the one the list gave, or the order is dropped as unfinished
 * (11/2026: five of his September orders the list had as completed never reached the tubs).
 */
export function mergeOrder(listed: Record<string, any>, full: Record<string, any> | null | undefined): Record<string, any> {
  const out: Record<string, any> = { ...listed };
  for (const [k, v] of Object.entries(full ?? {})) {
    if (v == null || (typeof v === 'string' && !v.trim())) continue;
    out[k] = v;
  }
  return out;
}

export const isAi = (e: AwEvent) => /appwork\s*ai/i.test(e.by);

/** Events that are people talking about the job: his notes, and anything else said on it. */
const SAID = new Set(['comment', 'completed', 'note', 'notes']);

/**
 * The notes the amount and scope are read from: what was said on the job by a person —
 * never AppWork's AI, and never the "created" description, which is the request, not the
 * work done.
 */
export function ownNotes(o: TubOrder): AwEvent[] {
  return o.events.filter((e) => e.text && !isAi(e)
    && (SAID.has(e.name.toLowerCase()) || fold(e.by) === fold(o.assignedTo)));
}
export const aiNotes = (o: TubOrder) => o.events.filter((e) => e.text && isAi(e));

/**
 * Dollar figures in a note: "$300", "$ 1,100.00", and the other way round, "300$", as a
 * Spanish keyboard often has it. A bare number is not money — "unit 30" is not $30.
 */
export function amountsIn(text: string): number[] {
  const out: number[] = [];
  const num = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?`;
  const re = new RegExp(String.raw`\$\s*${num}|${num}\s*\$`, 'g');
  for (const m of text.matchAll(re)) {
    const whole = m[1] ?? m[3];
    const cents = m[2] ?? m[4];
    const n = Number(whole.replace(/,/g, '')) + (cents ? Number(cents.padEnd(2, '0')) / 100 : 0);
    if (n > 0) out.push(n);
  }
  return out;
}

/* Words in both languages, accents folded. A full bathroom outranks a surround, which
   outranks a tub: "bañera mas envolvente" is one job, a tub and its surround, not two. */
const FULL = /\b(bano completo|banos completos|bano entero|todo el bano|full bath(room)?s?|whole bath(room)?|entire bath(room)?)\b/;
const SURROUND = /\b(envolvente|surround|surrounds)\b/;
const TUB = /\b(banera|baneras|tina|tinas|bathtub|bathtubs|tub|tubs)\b/;
const TILE = /\b(losa|losas|azulejo|azulejos|baldosa|baldosas|tile|tiles)\b/;

/* How many tubs one note says, as he writes it: "Pintar 2 bañera mas envolvente en el mismo
   apartamento $600", "2 baños. Pintar 2 bañera…". A number or a number word straight before a
   tub or bathroom word, one word between at most ("dos baños completos", "two full baths").
   His spelling slips ("boñas", "bañara") are allowed for. The number has to stand on its own:
   the 2 of "30-2 bañera" is part of a unit, not a count. */
const COUNT_WORD: Record<string, number> = { dos: 2, tres: 3, cuatro: 4, two: 2, three: 3, four: 4,
  ambos: 2, ambas: 2, both: 2 };
const COUNTED = /(?:^|\s)([1-6]|dos|tres|cuatro|two|three|four|ambos|ambas|both)\s+(?:[a-z]+\s+)?(ban[a-z]?ras?|banos?|bonas?|tinas?|bathtubs?|tubs?|bathrooms?|baths?)\b/g;

/** The number of tubs a note names, or null when it names none — which means one. */
export function countIn(text: string): number | null {
  let most: number | null = null;
  for (const m of fold(text).matchAll(COUNTED)) {
    const n = COUNT_WORD[m[1]] ?? Number(m[1]);
    if (n >= 1 && (most == null || n > most)) most = n;
  }
  return most;
}

/** The scope one piece of text names, and whether it mentions tiles. */
export function scopeIn(text: string): { scope: Scope | null; tile: boolean } {
  const t = fold(text);
  const scope: Scope | null = FULL.test(t) ? 'full' : SURROUND.test(t) ? 'surround' : TUB.test(t) ? 'tub' : null;
  return { scope, tile: TILE.test(t) };
}

export type Parsed = {
  /** The one amount his notes give, or null when they give none or disagree. */
  amount: number | null; amounts: number[];
  scope: Scope | null; scopes: Scope[]; tile: boolean;
  /** How many tubs, from his own words only — it moves money, as the amount does. Null when
      his notes disagree; one when he does not say. */
  count: number | null; counts: number[];
  /** Where each was read, for the "from note" label. */
  amountFrom: string | null; scopeFrom: string | null;
};

/**
 * Amount and scope from his notes. The amount from the original words only. The scope from
 * the original and its translation together; where several notes name a scope, the ones that
 * also carry the amount speak for the job — that is the note he wrote when he finished.
 */
export function parseOrder(o: TubOrder, translationOf: (text: string) => string | null = () => null): Parsed {
  const notes = ownNotes(o);
  const amounts: number[] = [];
  let amountFrom: string | null = null;
  const perNote = notes.map((n) => {
    const own = amountsIn(n.text);
    for (const a of own) if (!amounts.includes(a)) amounts.push(a);
    if (own.length && !amountFrom) amountFrom = n.text;
    const a = scopeIn(n.text);
    const b = scopeIn(translationOf(n.text) ?? '');
    const rank = (s: Scope | null) => (s === 'full' ? 3 : s === 'surround' ? 2 : s === 'tub' ? 1 : 0);
    const scope = rank(a.scope) >= rank(b.scope) ? a.scope : b.scope;
    return { text: n.text, scope, tile: a.tile || b.tile, money: own.length > 0, count: countIn(n.text) ?? 1 };
  });
  const withMoney = perNote.filter((n) => n.money && n.scope);
  const speaking = withMoney.length ? withMoney : perNote.filter((n) => n.scope);
  const scopes = [...new Set(speaking.map((n) => n.scope!))];
  const scope = scopes.length === 1 ? scopes[0] : null;
  // The count is read where the scope is: the note he wrote when he finished speaks for the job.
  const counts = [...new Set((speaking.length ? speaking : perNote.filter((n) => n.money)).map((n) => n.count))];
  return {
    count: counts.length > 1 ? null : counts[0] ?? 1, counts: counts.length ? counts : [1],
    amount: amounts.length === 1 ? amounts[0] : null, amounts,
    scope, scopes, tile: perNote.some((n) => n.tile),
    amountFrom, scopeFrom: scope ? speaking.find((n) => n.scope === scope)!.text : null,
  };
}

/**
 * One line of the tub bill, worded as the office's own: "Bathtub Refinishings 30-C6", and for
 * two in one unit "Bathtub Refinishings 50-N224 2 bathrooms" — one line, the rate twice. With
 * two and tile, it says in how many of them.
 */
export const tubComment = (l: { unitCode: string; scope: Scope; tile: boolean; orderId: number; count?: number; tiles?: number | null }) => {
  const n = l.count ?? 1;
  const what = l.scope === 'full' ? (n > 1 ? ` ${n} full bathrooms` : ' full bathroom')
    : (n > 1 ? ` ${n} bathrooms` : '') + (l.scope === 'surround' ? `${n > 1 ? ',' : ''} tub and surround` : '');
  const t = l.tile ? (l.tiles ?? 1) : 0;
  const tile = !t ? '' : n === 1 ? ' plus tile repair'
    : t >= n ? ` plus tile repair in ${n === 2 ? 'both' : `all ${n}`}` : ` plus tile repair in ${t} bathroom${t === 1 ? '' : 's'}`;
  return `Bathtub Refinishings ${l.unitCode}${what}${tile} ${isMakeReadyJob(l.orderId) ? `MR ${-l.orderId}` : `WO ${l.orderId}`}`;
};

/**
 * In how many bathrooms the tile was: none without tile, one with one tub. With two or more
 * and tile, only a person can say — null until they do, and nothing is priced until then.
 */
export const tilesOf = (tile: boolean, count: number, said: number | null | undefined): number | null =>
  !tile ? 0 : said != null ? said : count === 1 ? 1 : null;

export type Photo = { orderId: number; uuid: string; type: string; at: string; event: string; image: boolean };

/** Every attachment, in the order it was taken. Images are shown; anything else is a link. */
export function photosOf(o: TubOrder): Photo[] {
  return o.events.flatMap((e) => e.attachments.map((a) => ({
    orderId: o.orderId, uuid: a.uuid, type: a.type, at: e.at, event: e.name,
    image: /^image\//i.test(a.type),
  }))).sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * What a job pays and bills at the rates in force. Null where a rate or the scope is missing,
 * or where two tubs had tile and nobody has said in how many bathrooms. Two tubs in one unit is
 * the rate twice — as the office billed 50-N224 by hand: one charge, "2 bathrooms", $1,100 —
 * and the tile is added once for each bathroom that had it.
 */
export function priceOf(scope: Scope | null, tile: boolean, rates: TubRates, count = 1, tilesSaid?: number | null) {
  const tiles = tilesOf(tile, count, tilesSaid);
  if (!scope || tiles == null) return { pay: null, bill: null };
  const of = (base: number | null, extra: number | null) =>
    base == null || (tiles > 0 && extra == null) ? null : Math.round((base * count + (tiles ? extra! * tiles : 0)) * 100) / 100;
  return { pay: of(rates.pay[scope], rates.pay.tile), bill: of(rates.bill[scope], rates.bill.tile) };
}

/** A calendar day in New York, from AppWork's UTC timestamp. */
export function nyDay(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const p = Object.fromEntries(dtf('en-CA', { timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** "11/04/2026 3:12 PM", New York time. */
export function nyWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  // "Nov 17, 8:44 AM" in New York (the year when not this year), as the rest of the portal writes a moment.
  const p = Object.fromEntries(dtf('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit',
    day: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  const time = dtf('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
  return `${dayWords(`${p.year}-${p.month}-${p.day}`)}, ${time}`;
}

/** "Nov 18" (the year when not this year): read by people, never parsed back. */
export const usDay = (iso: string) => dayWords(iso);

/** A unit code as the portal keeps it, for matching: case and spaces do not count. */
export const unitKey = (s: unknown) => clean(s).toLowerCase().replace(/\s+/g, '');

/** Does a back-billing comment ("Bathtub Refinishings 30-C6 full bathroom") name this unit? */
export function commentNamesUnit(comment: string, unit: string): boolean {
  const u = unitKey(unit);
  if (!u) return false;
  const esc = u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Whole token only: 30-C6 must not match 30-C60. "Refinishings140-1" has lost its space.
  return new RegExp(`(^|[^a-z0-9-])${esc}($|[^a-z0-9])`, 'i').test(clean(comment).toLowerCase().replace(/refinishings(?=\d)/, 'refinishings '));
}

/**
 * A flag. `quoted` names the words in `text` that were typed in another system (a Rent Manager
 * charge's comment), so they are taken out whole by what they are, never by parsing the sentence
 * (lib/permissions/redact redactTubs, tenth review: a comment holding a ” defeated that). `plain`
 * is the same flag said without them. Neither leaves the server.
 */
export type Flag = { key: string; text: string; quoted?: string[]; plain?: string;
  /** A concern a person must accept, one by one, before the job can be paid (isConcern). */
  concern?: boolean;
  /** Who accepted it and when, for this order: the pay buttons stay off until every concern has this. */
  accepted?: { by: string | null; at: string } | null };

/**
 * The flags that hold the pay buttons until a person accepts each one, separately, and says to
 * pay anyway (owner, Nov 24 2026): a tub already billed in the unit within the year, before or
 * after this job; another work order in the same unit; a job finished before this pay period; and
 * fewer than a before and an after photo. Everything else either stops the job outright (no scope,
 * no rate, no unit) or is only said (his note against the rate).
 */
export const isConcern = (key: string) => /^(prior|billed):/.test(key) || ['same_unit', 'earlier', 'photos'].includes(key);

/** What was accepted, as kept on the decision: the flag's key, who and when. */
export type Acceptance = { key: string; by: string | null; at: string };

/** The flags with what is a concern and whether it was accepted; how many are still to accept. */
export function withAcceptances(flags: Flag[], accepted: Acceptance[], nameOf: (id: string | null) => string | null) {
  const out = flags.map((f) => {
    if (!isConcern(f.key)) return f;
    const a = accepted.find((x) => x.key === f.key);
    return { ...f, concern: true, accepted: a ? { by: nameOf(a.by), at: a.at } : null };
  });
  return { flags: out, toAccept: out.filter((f) => f.concern && !f.accepted).length };
}

export type FlagInput = {
  parsed: Parsed; price: { pay: number | null; bill: number | null };
  images: number; beforePeriod: boolean;
  priorTubs: { date: string; amount: number; comment: string }[];
  unitMatched: boolean; unitText: string;
  /** How many tubs the price is for: his notes', or a person's (`countChosen`), which settles it. */
  count?: number; countChosen?: boolean;
  /** Tile as it stands (his notes', or a person's), and in how many bathrooms a person said. */
  tile?: boolean; tiles?: number | null;
  /** The New York day he finished: a tub billed in the unit on or after it was most likely this job. */
  completedDay?: string;
};

/**
 * The words of the flags that say his pay — what his note says he is owed, and the pay rate —
 * for anyone who may not see it, and for the run's history, which is read by people who may not.
 */
export const TUB_FLAG_PLAIN: Record<string, string> = {
  amount_off: 'The amount in his note is not the rate for this job.',
  amounts: 'His notes give different amounts.',
};

/**
 * What the run's history says when a tub is included: what it bills, never what he is paid
 * (an earlier entry read "pays $350, bills $500 … the rate for this is $300").
 */
export function tubIncludedText(job: { unitNumber: string; count: number; scope: Scope | null; tile: boolean;
  price: { bill: number | null }; flags: { key: string; text: string; plain?: string }[] }, orderId: number, billOwner = true) {
  return `Included tub ${job.unitNumber} (order ${orderId}): ${job.count > 1 ? `${job.count} × ` : ''}`
    + `${job.scope ? SCOPE_LABEL[job.scope] : 'Tub'}${job.tile ? ' and tile' : ''}, `
    + (billOwner ? `bills $${job.price.bill}` : 'paid only: the owner was billed by hand already, so nothing is billed')
    /* A tub billed by hand is said from its date and amount only (`plain`), never from the flag's
       text: the Rent Manager charge's own words can name his pay ("…paid Rowan $300"), and the
       history is read by people who may not see it. */
    + `${job.flags.length ? `. Looked past: ${job.flags.map((f) => TUB_FLAG_PLAIN[f.key]
      ?? (/^(?:billed|prior):/.test(f.key) ? (f.plain ?? 'A tub was billed by hand in this unit.') : f.text)).join(' ')}` : ''}`;
}

/**
 * Another work order of his in the same unit. Said from the order numbers, dates and where each
 * stands only: nothing typed and no amounts, so it reads the same for everyone.
 */
export function sameUnitFlag(others: { orderId: number; completedDay: string; status: string }[]): Flag {
  const where = (o: { status: string }) => (o.status === 'open' ? 'not decided' : o.status === 'included'
    ? 'in this run' : o.status === 'paid' || o.status === 'elsewhere' ? 'paid already' : o.status === 'excluded'
    ? 'left out of this run' : 'in another run');
  const list = others.map((o) => `${tubRef(o.orderId)}, finished ${usDay(o.completedDay)} (${where(o)})`).join('; ');
  const total = others.length + 1;
  return { key: 'same_unit', text: `${total === 2 ? 'Two' : total} jobs for this unit: ${list}. `
    + 'Usually only one is the tub job: pay that one and decline the other.' };
}

/** Everything that stops a job being included without a person looking at it. */
export function flagsOf(x: FlagInput): Flag[] {
  const out: Flag[] = [];
  const money = (n: number) => fmtMoney(n, { whole: Number.isInteger(n) });
  if (!x.parsed.amounts.length) out.push({ key: 'no_amount', text: 'No dollar amount in his notes.' });
  else if (x.parsed.amount == null) {
    out.push({ key: 'amounts', text: `His notes give different amounts: ${x.parsed.amounts.map(money).join(', ')}.` });
  }
  if (!x.parsed.scopes.length) out.push({ key: 'no_scope', text: 'The notes do not say whether it was a tub, a surround or a full bathroom.' });
  else if (x.parsed.scope == null) {
    out.push({ key: 'scopes', text: `The notes name more than one job: ${x.parsed.scopes.map((s) => SCOPE_LABEL[s].toLowerCase()).join(' and ')}.` });
  }
  const count = x.count ?? x.parsed.count ?? 1;
  if (x.parsed.count == null && !x.countChosen) {
    out.push({ key: 'counts', text: `His notes give different numbers of tubs: ${x.parsed.counts.join(' and ')}. `
      + `Priced as ${count}; say how many with Change the scope.` });
  }
  if (x.parsed.amount != null && x.price.pay != null && Math.abs(x.parsed.amount - x.price.pay) > 0.005) {
    out.push({ key: 'amount_off', text: `His note says ${money(x.parsed.amount)}; the rate for ${count > 1 ? `${count} of these` : 'this'} is ${money(x.price.pay)}.` });
  }
  const tilesOpen = tilesOf(x.tile ?? x.parsed.tile, count, x.tiles) == null;
  if (tilesOpen) {
    out.push({ key: 'count_tile', text: `${count} tubs and tile repair: say whether the tile was in one bathroom or more, with Change the scope. `
      + 'It is not priced until you do.' });
  } else if (x.parsed.scope && x.price.pay == null) out.push({ key: 'no_rate', text: 'There is no rate for this scope yet.' });
  if (x.images < 2) {
    out.push({ key: 'photos', text: x.images === 0 ? 'No photos: the operations lead pays only with a before and an after.'
      : 'Only one photo: there cannot be both a before and an after.' });
  }
  if (x.beforePeriod) out.push({ key: 'earlier', text: 'Finished before this pay period and not paid yet.' });
  /* A tub billed in the unit after he finished is, almost always, this job billed by hand
     before the portal did it — and paid by hand too. One billed before is a second tub in a
     year. They are different questions, so they are said differently. */
  for (const p of x.priorTubs) {
    const said = clean(p.comment);
    const quoted = said ? { quoted: [said] } : {};
    if (x.completedDay && p.date >= x.completedDay) {
      out.push({ key: `billed:${p.date}`, ...quoted,
        text: `Already billed by hand on ${usDay(p.date)}, after he finished (${money(p.amount)}${said ? `: “${said}”` : ''}). `
          + 'If this is that job, it was paid outside the portal.',
        plain: `Already billed by hand on ${usDay(p.date)}, after he finished (${money(p.amount)}). `
          + 'If this is that job, it was paid outside the portal.' });
    } else {
      out.push({ key: `prior:${p.date}`, ...quoted,
        text: `A tub was billed in this unit on ${usDay(p.date)}, before this job (${money(p.amount)}${said ? `: “${said}”` : ''}): a second one within a year.`,
        plain: `A tub was billed in this unit on ${usDay(p.date)}, before this job (${money(p.amount)}): a second one within a year.` });
    }
  }
  // AppWork's unit is as typed there: quoted, so it is hidden whole for anyone without all pay.
  if (!x.unitMatched) out.push({ key: 'unit', text: `AppWork’s unit ${x.unitText} is not matched to a unit on the portal’s list yet.`,
    ...(String(x.unitText ?? '').trim() ? { quoted: [String(x.unitText)] } : {}),
    plain: 'AppWork’s unit is not matched to a unit on the portal’s list yet.' });
  return out;
}
