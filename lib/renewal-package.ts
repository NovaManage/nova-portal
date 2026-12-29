/**
 * Renewing two policies as one package, or one package as two policies (owner, Nov 25 2026), and since
 * Dec 14 2026 every shape a quote has been offered in: any policies combined into one (whole, or some of
 * another policy's properties brought in), a policy divided by its properties, or added onto a policy
 * already in force.
 *
 *   Combine   a property policy and a liability policy on the same property renew as one
 *             businessowners (or package) policy. The new policy carries every property
 *             either one covered; each old policy links to it as a consolidation, so both
 *             histories lead to it and it leads back to both.
 *   Split     a package renews as a separate property policy and liability policy. Each new
 *             policy carries the package's properties and links back to it as a split.
 *
 * The premium on each new policy is spread over its properties in the proportions the old
 * policies carried, worked in whole cents and tied to the penny (the remainder goes to the
 * lines with the largest fractions). Where an old share is unknown nothing is guessed: the
 * shares are left for the broker's breakdown, as a renewal does today.
 */

export const PACKAGE_CODES = ['BOP', 'PKG', 'CPKG'];
import { fmtMoney } from '@/components/ui/format';
export const PROPERTY_CODES = ['PROP'];
export const LIABILITY_CODES = ['GL'];

export const isPackage = (code: string | null | undefined) => PACKAGE_CODES.includes(String(code ?? '').toUpperCase());
export const isPropertyOrLiability = (code: string | null | undefined) =>
  [...PROPERTY_CODES, ...LIABILITY_CODES].includes(String(code ?? '').toUpperCase());

export type Line = { property_id: string | null; entity_id: string | null; premium: number | null };

const keyOf = (l: Line) => `${l.property_id ?? ''}|${l.entity_id ?? ''}`;

/**
 * A total in cents spread over weights, tied to the penny: each line gets its floor and the
 * cents left over go one each to the largest remainders (earliest line on a tie).
 */
export function spreadCents(totalCents: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!weights.length) return [];
  if (sum <= 0) {
    // No basis to weigh by: equal shares, still tied to the penny.
    return spreadCents(totalCents, weights.map(() => 1));
  }
  const raw = weights.map((w) => (totalCents * w) / sum);
  const out = raw.map((x) => Math.floor(x));
  let left = totalCents - out.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => ({ i, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i] += 1;
  return out;
}

/**
 * The properties a new policy carries, merged from the old ones (a property on both comes
 * once, its old premiums added), with the new premium spread over them.
 */
export function planLines(old: Line[], newPremium: number | null): Line[] {
  const merged = new Map<string, Line & { known: boolean }>();
  for (const l of old) {
    const k = keyOf(l);
    const m = merged.get(k);
    if (!m) merged.set(k, { ...l, known: l.premium != null });
    else {
      m.known = m.known && l.premium != null;
      m.premium = (m.premium ?? 0) + (l.premium ?? 0);
    }
  }
  const lines = [...merged.values()];
  const allKnown = lines.every((l) => l.known);
  if (newPremium == null || !allKnown || !lines.length) {
    return lines.map((l) => ({ property_id: l.property_id, entity_id: l.entity_id, premium: null }));
  }
  const shares = spreadCents(Math.round(newPremium * 100), lines.map((l) => Math.round(Number(l.premium) * 100)));
  return lines.map((l, i) => ({ property_id: l.property_id, entity_id: l.entity_id, premium: shares[i] / 100 }));
}

/** Policies that can go into a package with this one: live, another policy, sharing a property. */
export function packagePartners(self: { id: string; propertyIds: string[] },
  candidates: { id: string; propertyIds: string[]; code: string | null; is_draft?: boolean; status?: string }[]) {
  const mine = new Set(self.propertyIds);
  return candidates.filter((c) => c.id !== self.id && !c.is_draft
    && !['cancelled', 'rewritten'].includes(String(c.status ?? ''))
    && isPropertyOrLiability(c.code) && c.propertyIds.some((p) => mine.has(p)));
}

/**
 * Policies that can renew together with this one as one policy, of any kind (owner, Nov 26 2026):
 * another policy sharing a property, live or still a draft (not only bound policies: the owner wants
 * the choice while a renewal is still being worked out), never one cancelled or rewritten. A property
 * and a liability policy become a package; two umbrellas (Willard's umbrella and excess) become one.
 */
export function combinePartners(self: { id: string; propertyIds: string[] },
  candidates: { id: string; propertyIds: string[]; code: string | null; is_draft?: boolean; status?: string }[]) {
  const mine = new Set(self.propertyIds);
  return candidates.filter((c) => c.id !== self.id
    && !['cancelled', 'rewritten'].includes(String(c.status ?? ''))
    && c.propertyIds.some((p) => mine.has(p)));
}

/**
 * Policies a combined offer can take in (owner, Dec 14 2026): any other policy, not only one sharing a
 * property (Berkley's two GL policies had none in common), still in force when this one ends or ending
 * with it (one sharing a property, in force during this term, as before), never cancelled or rewritten. Those most likely first: a property in common, then ending the
 * same day, then the same carrier, then by number.
 */
export function combineCandidates<T extends { id: string; propertyIds: string[]; policy_number?: string;
  expiration_date?: string | null; carrier?: string | null; is_draft?: boolean; status?: string }>(
  self: { id: string; propertyIds: string[]; expiration_date?: string | null; carrier?: string | null }, candidates: T[]): T[] {
  const mine = new Set(self.propertyIds);
  const score = (c: T) => (c.propertyIds.some((p) => mine.has(p)) ? 4 : 0)
    + (self.expiration_date && c.expiration_date === self.expiration_date ? 2 : 0)
    + (self.carrier && c.carrier === self.carrier ? 1 : 0);
  return candidates
    // One sharing a property may have ended a little before (Willard's umbrella and excess, Nov 26 2026); any
    // other has to be in force when this one ends.
    .filter((c) => c.id !== self.id && !['cancelled', 'rewritten'].includes(String(c.status ?? ''))
      && (c.propertyIds.some((p) => mine.has(p)) || !self.expiration_date || !c.expiration_date || c.expiration_date >= self.expiration_date))
    .sort((a, b) => score(b) - score(a) || String(a.policy_number ?? '').localeCompare(String(b.policy_number ?? '')));
}

/**
 * The kinds the combined policy can be: a package when a property and a liability policy go
 * together; otherwise any kind, starting at this policy's own.
 */
export function combinedKinds<T extends { id: string; code: string }>(types: T[], codes: (string | null)[]):
  { kinds: T[]; preferred: string | null } {
  const up = codes.map((c) => String(c ?? '').toUpperCase());
  if (up.every((c) => isPropertyOrLiability(c))) {
    const kinds = types.filter((t) => isPackage(t.code));
    return { kinds, preferred: kinds.find((t) => t.code.toUpperCase() === 'BOP')?.id ?? kinds[0]?.id ?? null };
  }
  return { kinds: types, preferred: types.find((t) => t.code.toUpperCase() === up[0])?.id ?? types[0]?.id ?? null };
}

/* ------------------------------------------------- how a quote is offered */

/**
 * How a quote is offered against how the policy is held today (owner, Nov 25 2026): as it is,
 * as one package with another policy on the same property, or (for a package) as separate
 * property and liability policies. Quotes offered differently are still compared fairly:
 *
 *   package   the package covers this policy and the other one, so it is compared with what both
 *             cost today: its premium less what the other policy costs today is what it costs for
 *             this policy. Unknown (the other policy's premium not seen) is not compared.
 *   separate  the parts together replace the package, so their total is compared with it. The parts
 *             can be from different carriers through the one broker (owner, Dec 10 2026).
 */
export type QuoteStructure = 'same' | 'package' | 'separate' | 'onto';
/**
 * One policy of a separate offer. Each part can come from its own carrier (owner, Dec 10 2026: a
 * package is often split with the property at one carrier and the liability at another), and its
 * kind is any policy type, not only property and liability. carrier_name is the carrier's name when
 * the quote was saved, so a quote's title reads without another lookup.
 */
export type StructurePart = { type_code: string | null; premium: number | null;
  carrier_id?: string | null; carrier_name?: string | null;
  /** The properties this policy carries when the offer divides the policy by its properties (owner, Dec 14
      2026); null or absent: every property, as when a package is offered as a property and a liability policy. */
  property_ids?: string[] | null };

/**
 * One other policy a combined offer takes in (owner, Dec 14 2026: Berkley offered MGI its two GL policies,
 * with no property in common, as one GL policy): the whole policy (property_ids null), or only some of its
 * properties, which then come onto the one policy while the rest stay where they are.
 */
export type CombineWith = { policy_id: string; property_ids: string[] | null };

/**
 * The most other policies one combined offer takes in. A master policy takes in one for every location it
 * gathers (owner, Dec 29 2026: a renewal onto a master needed six; three was the limit). The database checks
 * the same number (renewal_quotes_combine_list): change both together.
 */
export const MAX_COMBINE = 10;

/** The most policies a package can be offered as (property, liability, and say an umbrella or crime). */
export const MAX_PARTS = 4;

/** The carriers a quote is from, in order, each once: one for most quotes, one per part for a split. */
export function quoteCarriers(q: { structure?: string | null; structure_parts?: StructurePart[] | null;
  carriers?: { name?: string | null } | null } | null | undefined): string[] {
  if (!q) return [];
  if (q.structure === 'separate') {
    const names = (q.structure_parts ?? []).map((p) => p.carrier_name).filter((n): n is string => !!n);
    if (names.length) return [...new Set(names)];
  }
  return q.carriers?.name ? [q.carriers.name] : [];
}

/** The carrier line for a quote: "Travelers", or "Travelers (property) and Hanover (liability)". */
export function quoteCarrierLabel(q: Parameters<typeof quoteCarriers>[0], kindName?: (code: string | null) => string): string | null {
  const names = quoteCarriers(q);
  if (names.length <= 1) return names[0] ?? null;
  const kind = kindName ?? ((c: string | null) => partKind(c));
  return (q!.structure_parts ?? []).filter((p) => p.carrier_name)
    .map((p) => `${p.carrier_name} (${kind(p.type_code)})`).join(' and ');
}

/** A part's kind in words, from its policy type code. */
export function partKind(code: string | null | undefined): string {
  const c = String(code ?? '').toUpperCase();
  if (PROPERTY_CODES.includes(c)) return 'property';
  if (LIABILITY_CODES.includes(c)) return 'liability';
  return c ? c : 'a policy';
}

/**
 * The parts of a separate offer as typed, checked: at least two, each with its kind and premium. Two
 * parts of one kind must not share a property (that would insure it twice): a package offered as a
 * property and a liability policy has parts of different kinds that each carry every property, and a
 * policy divided by its properties (owner, Dec 14 2026) has parts of one kind with properties apart.
 * With the policy's properties given, every one of them goes somewhere and each part carries at
 * least one. Returns the parts or what to fix.
 */
export function checkParts(parts: StructurePart[], ownPropertyIds?: string[]): { parts: StructurePart[] } | { error: string } {
  // A row with neither a kind nor a premium is a blank one, left out.
  const filled = parts.filter((p) => p.type_code || p.premium != null);
  if (filled.length < 2) return { error: 'Separate policies means at least two of them.' };
  if (filled.length > MAX_PARTS) return { error: `At most ${MAX_PARTS} separate policies.` };
  if (filled.some((p) => !p.type_code)) return { error: 'Say what kind each separate policy is.' };
  const own = ownPropertyIds ? [...new Set(ownPropertyIds)] : null;
  // A part that names every property, or none, carries them all: stored as null, as before.
  const norm = filled.map((p) => {
    const ids = p.property_ids == null ? null : [...new Set(p.property_ids)].filter((id) => !own || own.includes(id));
    return { ...p, property_ids: ids && own && ids.length === own.length ? null : ids };
  });
  if (norm.some((p) => p.property_ids != null && p.property_ids.length === 0)) {
    return { error: 'Each separate policy needs at least one property.' };
  }
  const carried = (p: StructurePart) => p.property_ids ?? own ?? ['*'];
  for (let i = 0; i < norm.length; i++) {
    for (let j = i + 1; j < norm.length; j++) {
      if (String(norm[i].type_code).toUpperCase() !== String(norm[j].type_code).toUpperCase()) continue;
      const a = new Set(carried(norm[i]));
      if (carried(norm[j]).some((x) => a.has(x) || x === '*' || a.has('*'))) {
        return { error: 'Two policies of the same kind can’t cover the same property. Give each its own properties, or a different kind.' };
      }
    }
  }
  if (own) {
    const covered = new Set(norm.flatMap((p) => carried(p)));
    if (own.some((id) => !covered.has(id))) return { error: 'Every property goes on one of the separate policies.' };
  }
  return { parts: norm };
}

/**
 * The other policies of a combined offer as typed, checked: one to MAX_COMBINE, not this policy, each once;
 * "some properties" names at least one, and naming all of them is the whole policy.
 */
export function checkCombine(entries: CombineWith[], selfId: string,
  propertiesOf: (policyId: string) => string[] | null): { entries: CombineWith[] } | { error: string } {
  const filled = entries.filter((e) => e.policy_id);
  if (!filled.length) return { error: 'Say which policy it is combined with.' };
  if (filled.length > MAX_COMBINE) return { error: `At most ${MAX_COMBINE} other policies in one offer.` };
  if (filled.some((e) => e.policy_id === selfId)) return { error: 'Pick another policy, not this one.' };
  if (new Set(filled.map((e) => e.policy_id)).size !== filled.length) return { error: 'Each policy is named once.' };
  const out: CombineWith[] = [];
  for (const e of filled) {
    if (e.property_ids == null) { out.push({ policy_id: e.policy_id, property_ids: null }); continue; }
    const all = propertiesOf(e.policy_id);
    const ids = [...new Set(e.property_ids)].filter((id) => !all || all.includes(id));
    if (!ids.length) return { error: 'Tick the properties that come from the other policy, or take all of it.' };
    out.push({ policy_id: e.policy_id, property_ids: all && ids.length === all.length ? null : ids });
  }
  return { entries: out };
}

/** A combined offer's other policies: combine_with, or the single package_with_policy_id of an older quote. */
export function combineOf(q: { structure?: string | null; combine_with?: CombineWith[] | null;
  package_with_policy_id?: string | null }): CombineWith[] {
  if (q.structure !== 'package') return [];
  if (q.combine_with?.length) return q.combine_with;
  return q.package_with_policy_id ? [{ policy_id: q.package_with_policy_id, property_ids: null }] : [];
}

/** What another policy's cover costs today: a policy's lines, read through the twin views (null without money). */
export type OtherPolicy = { id: string; policy_number: string; premium: number | null;
  lines: { property_id: string | null; premium: number | null; name?: string | null }[] };

/**
 * What the part of another policy a combined offer takes in costs today: the whole premium, or the
 * shares of the properties that come (null when any of them is not known: nothing is guessed).
 */
export function takenCost(e: CombineWith, other: OtherPolicy | null | undefined): number | null {
  if (!other) return null;
  if (e.property_ids == null) return other.premium == null ? null : Number(other.premium);
  let cents = 0;
  for (const id of e.property_ids) {
    const ls = other.lines.filter((l) => l.property_id === id);
    if (!ls.length || ls.some((l) => l.premium == null)) return null;
    cents += ls.reduce((a, l) => a + Math.round(Number(l.premium) * 100), 0);
  }
  return cents / 100;
}

/**
 * A quote's price for this policy alone, so quotes offered differently are compared fairly:
 *   package   its premium less what the policies (or the properties) it takes in cost today;
 *   onto      the yearly premium the policy in force adds for this policy's properties;
 *   separate  the parts' total (the premium saved on the quote).
 * partnerPremium is the whole premium of another policy; otherOf, when given, its lines, for an offer
 * that takes in only some properties. Unknown is null: not compared, never guessed.
 */
export function comparablePremium(q: { premium: number | null; structure?: string | null;
  package_with_policy_id?: string | null; combine_with?: CombineWith[] | null },
  partnerPremium: (id: string) => number | null, otherOf?: (id: string) => OtherPolicy | null): number | null {
  if (q.premium == null) return null;
  if (q.structure === 'package') {
    const with_ = combineOf(q);
    if (!with_.length) return null;
    let cents = Math.round(Number(q.premium) * 100);
    for (const e of with_) {
      const other = otherOf?.(e.policy_id) ?? null;
      const cost = other ? takenCost(e, other) : e.property_ids == null ? partnerPremium(e.policy_id) : null;
      if (cost == null) return null;
      cents -= Math.round(cost * 100);
    }
    return cents / 100;
  }
  return Number(q.premium);
}

/** The parts of a separate offer, totalled in cents; null when any part has no premium. */
export function partsTotal(parts: StructurePart[] | null | undefined): number | null {
  const ps = parts ?? [];
  if (!ps.length || ps.some((p) => p.premium == null)) return null;
  return ps.reduce((c, p) => c + Math.round(Number(p.premium) * 100), 0) / 100;
}

const usd = (n: number) => fmtMoney(Math.round(n * 100) / 100);

/** The words for what a combined offer takes from another policy: "CGL 2 ($3,100.00 today)", "100 Benton Street of CGL 2". */
function takenWords(e: CombineWith, other: OtherPolicy | null | undefined): string {
  const num = other?.policy_number || 'another policy';
  const cost = takenCost(e, other);
  if (e.property_ids == null) return `${num}${cost != null ? ` (${usd(cost)} today)` : ''}`;
  const names = e.property_ids.map((id) => other?.lines.find((l) => l.property_id === id)?.name ?? 'a property');
  return `${names.join(', ')} from ${num}${cost != null ? ` (${usd(cost)} of it today)` : ''}`;
}

/**
 * One line on how the quote is offered, for the review and the comparison; null when as it is.
 * partner is the other policy of an older package quote (one policy, taken whole); otherOf, when
 * given, reads every policy a combined offer takes in, and the policy an onto offer adds to.
 */
export function structureNote(q: { premium: number | null; structure?: string | null; structure_parts?: StructurePart[] | null;
  combine_with?: CombineWith[] | null; package_with_policy_id?: string | null; onto_policy_id?: string | null },
  partner: { policy_number: string; premium: number | null } | null, otherOf?: (id: string) => OtherPolicy | null,
  propertyName?: (id: string) => string): string | null {
  if (q.structure === 'package') {
    // An older package quote may carry only the partner the caller read for it.
    const PARTNER = q.package_with_policy_id ?? 'partner';
    const with_ = combineOf(q).length ? combineOf(q) : partner ? [{ policy_id: PARTNER, property_ids: null }] : [];
    if (!with_.length) return 'Offered as one policy with another that is not recorded on the quote';
    const lookup = (id: string): OtherPolicy | null => otherOf?.(id)
      ?? (partner && id === PARTNER ? { id, policy_number: partner.policy_number, premium: partner.premium, lines: [] } : null);
    const price = comparablePremium({ ...q, structure: 'package', combine_with: with_ }, (id) => lookup(id)?.premium ?? null, lookup);
    const what = with_.map((e) => takenWords(e, lookup(e.policy_id))).join(' and ');
    return `Offered as one policy that also covers ${what}: ${price == null
      ? q.premium == null ? 'not priced yet' : 'what that costs today is not known, so the price can’t be compared'
      : `compared as ${usd(price)} for this policy`}`;
  }
  if (q.structure === 'separate') {
    const ps = q.structure_parts ?? [];
    // Each part names its carrier when the parts are not all from one (owner, Dec 10 2026).
    const many = new Set(ps.map((p) => p.carrier_name ?? '')).size > 1;
    const byProperty = ps.some((p) => p.property_ids?.length);
    const parts = ps.map((p) => `${p.type_code ?? 'a policy'}${byProperty && p.property_ids?.length && propertyName
      ? ` for ${p.property_ids.map(propertyName).join(', ')}` : ''}${many && p.carrier_name ? ` with ${p.carrier_name}` : ''}${
      p.premium != null ? ` ${usd(p.premium)}` : ''}`);
    return `Offered as separate policies${parts.length ? ` (${parts.join(' and ')})` : ''} in place of this one${
      byProperty ? ', divided by property' : ''}`;
  }
  if (q.structure === 'onto') {
    const target = q.onto_policy_id ? otherOf?.(q.onto_policy_id) : null;
    return `Offered as added to ${target?.policy_number ?? 'a policy already in force'} instead of renewing: ${
      q.premium == null ? 'not priced yet' : `${usd(Number(q.premium))} a year added`}`;
  }
  return null;
}
