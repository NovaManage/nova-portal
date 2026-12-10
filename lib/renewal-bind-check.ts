/**
 * The binder (or the issued policy) against the quote that was chosen.
 *
 * When a policy is bound, what the carrier actually wrote is checked against what the
 * broker quoted: the price, the carrier, the dates, the exclusions, the sub-limits,
 * Nova as additional insured and Nova's standards. Nothing may be missing or below what
 * was quoted (owner, Nov 25 2026). Pure, so it is tested without a database
 * (npm run test:renewal).
 *
 * Money is compared in whole cents. A thing the binder does not show is "not shown",
 * not a difference: binders are short, and the issued policy is checked again when it
 * arrives. A thing it shows differently is a difference, and a difference holds the
 * renewal until a person accepts it with a reason or the broker corrects it.
 */

export type BindStatus = 'same' | 'differs' | 'missing' | 'not_shown';

export type BindItem = {
  item: string;
  quoted: string;
  bound: string;
  status: BindStatus;
};

export type QuotedTerms = {
  premium: number | null;
  carrier: string | null;
  /** The cover should start when the old policy ends, and run a year. */
  effective: string | null;
  expiration: string | null;
  exclusions: { id: string; name: string }[];
  sublimits: { id: string; name: string; amount: number | null }[];
  additionalInsured: boolean | null;
  standards: { id: string; name: string; severity: 'must' | 'want'; status: string | null }[];
  /**
   * A package offered as separate policies: each part's kind, carrier and premium (owner, Dec 10 2026:
   * the parts can be with different carriers). Each part is bound on its own binder, so a binder is
   * checked against the part it is for: the one whose carrier and premium it matches.
   */
  parts?: { kind: string; carrier: string | null; premium: number | null }[];
};

/** The part of a reading (lib/ai-quote QuoteReading) the check uses. */
export type BoundReading = {
  carrier?: string | null;
  policy_number?: string | null;
  term?: { effective: string | null; expiration: string | null } | null;
  premium?: { total: number | null } | null;
  exclusions?: { id: string | null; name: string }[] | null;
  sublimits?: { id: string; amount: number | null }[] | null;
  additional_insured?: boolean | null;
  standards?: { id: string; status: string }[] | null;
};

const cents = (n: number) => Math.round(n * 100);
const usd = (n: number | null | undefined) => (n == null ? 'not stated'
  : `$${(cents(n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const norm = (t: string) => t.toLowerCase().replace(/\b(insurance|ins|company|co|corp|inc|llc|the)\b\.?/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

/** Two carrier names that are the same company, allowing for "Insurance Company" and the like. */
export function sameCarrier(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = norm(a); const y = norm(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

/**
 * Which part of a split a binder is for: the one whose carrier it names and whose premium it shows
 * (to the cent), else the one whose carrier it names, else the one whose premium it shows. None when
 * the binder matches no part, or more than one equally.
 */
export function partFor(parts: NonNullable<QuotedTerms['parts']>, r: BoundReading) {
  const bp = r.premium?.total ?? null;
  const price = (p: { premium: number | null }) => bp != null && p.premium != null && cents(p.premium) === cents(bp);
  const carrier = (p: { carrier: string | null }) => sameCarrier(p.carrier, r.carrier);
  for (const test of [(p: any) => carrier(p) && price(p), carrier, price]) {
    const hits = parts.filter(test);
    if (hits.length === 1) return hits[0];
  }
  return null;
}

export function compareBound(q: QuotedTerms, r: BoundReading): BindItem[] {
  const out: BindItem[] = [];

  /* A split's binder is checked against its own part's carrier and premium. One that matches no part
     is checked against the whole offer, so the differences show. */
  const part = q.parts?.length ? partFor(q.parts, r) : null;
  if (part) {
    q = { ...q, premium: part.premium, carrier: part.carrier };
    out.push({ item: 'Which policy of the offer', quoted: q.parts!.map((p) => p.kind).join(', '), bound: part.kind, status: 'same' });
  }

  // Price: to the cent.
  const bp = r.premium?.total ?? null;
  out.push({ item: 'Premium', quoted: usd(q.premium), bound: usd(bp),
    status: bp == null ? 'not_shown' : q.premium == null ? 'differs'
      : cents(bp) === cents(q.premium) ? 'same' : 'differs' });

  out.push({ item: 'Carrier', quoted: q.carrier ?? 'not stated', bound: r.carrier ?? 'not stated',
    status: !r.carrier ? 'not_shown' : sameCarrier(q.carrier, r.carrier) ? 'same' : 'differs' });

  for (const [label, want, got] of [
    ['Starts', q.effective, r.term?.effective ?? null],
    ['Ends', q.expiration, r.term?.expiration ?? null],
  ] as const) {
    if (!want) continue;
    out.push({ item: label, quoted: want, bound: got ?? 'not stated',
      status: !got ? 'not_shown' : got === want ? 'same' : 'differs' });
  }

  // Exclusions: one on the binder that was not quoted is a difference; one quoted and not
  // shown is only not shown.
  const quotedIds = new Set(q.exclusions.map((e) => e.id));
  const quotedNames = new Set(q.exclusions.map((e) => e.name.toLowerCase()));
  for (const e of r.exclusions ?? []) {
    const known = (e.id && quotedIds.has(e.id)) || quotedNames.has(e.name.toLowerCase());
    if (!known) out.push({ item: `Exclusion: ${e.name}`, quoted: 'not on the quote', bound: 'excluded', status: 'differs' });
  }
  const boundIds = new Set((r.exclusions ?? []).map((e) => e.id).filter(Boolean));
  const boundNames = new Set((r.exclusions ?? []).map((e) => e.name.toLowerCase()));
  for (const e of q.exclusions) {
    if (boundIds.has(e.id) || boundNames.has(e.name.toLowerCase())) {
      out.push({ item: `Exclusion: ${e.name}`, quoted: 'excluded', bound: 'excluded', status: 'same' });
    } else if (r.exclusions) {
      out.push({ item: `Exclusion: ${e.name}`, quoted: 'excluded', bound: 'not shown', status: 'not_shown' });
    }
  }

  // Sub-limits: lower than quoted is a difference; missing is not shown.
  for (const sl of q.sublimits) {
    if (sl.amount == null) continue;
    const got = (r.sublimits ?? []).find((x) => x.id === sl.id)?.amount ?? null;
    out.push({ item: `Sub-limit: ${sl.name}`, quoted: usd(sl.amount), bound: usd(got),
      status: got == null ? 'not_shown' : cents(got) >= cents(sl.amount) ? 'same' : 'differs' });
  }

  if (q.additionalInsured !== false) {
    const ai = r.additional_insured ?? null;
    out.push({ item: 'Nova Realty Management as additional insured',
      quoted: q.additionalInsured ? 'yes' : 'not confirmed', bound: ai == null ? 'not stated' : ai ? 'yes' : 'no',
      status: ai == null ? 'not_shown' : ai ? 'same' : 'missing' });
  }

  // Our standards: met on the quote and not met on the binder is missing; a required one
  // not met is missing whatever the quote said.
  for (const st of q.standards) {
    const got = (r.standards ?? []).find((x) => x.id === st.id)?.status ?? null;
    if (got === 'not_met' && (st.status === 'met' || st.severity === 'must')) {
      out.push({ item: st.name, quoted: st.status === 'met' ? 'meets it' : 'not stated', bound: 'does not meet it', status: 'missing' });
    } else if (got === 'met') {
      out.push({ item: st.name, quoted: st.status === 'met' ? 'meets it' : 'not stated', bound: 'meets it', status: 'same' });
    }
  }
  return out;
}

/** The items that hold the renewal: written differently, or missing. */
export const bindProblems = (items: BindItem[]) => items.filter((i) => i.status === 'differs' || i.status === 'missing');

/**
 * The check a person does by hand, item by item, when nothing reads the binder (no AI budget,
 * a scan): the same headings, each marked as matching or not.
 */
export function manualItems(q: QuotedTerms): BindItem[] {
  const base: BindItem[] = [
    { item: 'Premium', quoted: usd(q.premium), bound: '', status: 'not_shown' },
    { item: 'Carrier', quoted: q.carrier ?? 'not stated', bound: '', status: 'not_shown' },
    // A split: each policy's own carrier and price, so the binder in hand is checked against its part.
    ...(q.parts ?? []).map((p): BindItem => ({ item: `The ${p.kind} policy`,
      quoted: `${p.carrier ?? 'carrier not stated'}, ${usd(p.premium)}`, bound: '', status: 'not_shown' })),
    { item: 'Dates', quoted: `${q.effective ?? '?'} to ${q.expiration ?? '?'}`, bound: '', status: 'not_shown' },
    { item: 'Limits and deductibles', quoted: 'as quoted', bound: '', status: 'not_shown' },
    { item: 'Exclusions', quoted: q.exclusions.length ? q.exclusions.map((e) => e.name).join('; ') : 'none', bound: '', status: 'not_shown' },
  ];
  for (const sl of q.sublimits) if (sl.amount != null) base.push({ item: `Sub-limit: ${sl.name}`, quoted: usd(sl.amount), bound: '', status: 'not_shown' });
  base.push({ item: 'Nova Realty Management as additional insured', quoted: q.additionalInsured ? 'yes' : 'not confirmed', bound: '', status: 'not_shown' });
  return base;
}
