/**
 * Renewing two policies as one package, or one package as two policies (owner, Nov 25 2026).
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
 *   separate  the parts together replace the package, so their total is compared with it.
 */
export type QuoteStructure = 'same' | 'package' | 'separate';
export type StructurePart = { type_code: string | null; premium: number | null };

export function comparablePremium(q: { premium: number | null; structure?: string | null;
  package_with_policy_id?: string | null }, partnerPremium: (id: string) => number | null): number | null {
  if (q.premium == null) return null;
  if (q.structure === 'package') {
    const other = q.package_with_policy_id ? partnerPremium(q.package_with_policy_id) : null;
    return other == null ? null : Math.round((Number(q.premium) - other) * 100) / 100;
  }
  return Number(q.premium);
}

/** The parts of a separate offer, totalled in cents; null when any part has no premium. */
export function partsTotal(parts: StructurePart[] | null | undefined): number | null {
  const ps = parts ?? [];
  if (!ps.length || ps.some((p) => p.premium == null)) return null;
  return ps.reduce((c, p) => c + Math.round(Number(p.premium) * 100), 0) / 100;
}

const usd = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** One line on how the quote is offered, for the review and the comparison; null when as it is. */
export function structureNote(q: { premium: number | null; structure?: string | null; structure_parts?: StructurePart[] | null },
  partner: { policy_number: string; premium: number | null } | null): string | null {
  if (q.structure === 'package') {
    if (!partner) return 'Offered as one package with another policy that is not recorded on the quote';
    return partner.premium == null
      ? `Offered as one package that also covers ${partner.policy_number}; its premium today is not known, so the price can’t be compared`
      : `Offered as one package that also covers ${partner.policy_number} (${usd(partner.premium)} today): compared as ${
        q.premium == null ? 'not priced' : usd(Number(q.premium) - partner.premium)} for this policy`;
  }
  if (q.structure === 'separate') {
    const parts = (q.structure_parts ?? []).map((p) => `${p.type_code ?? 'a policy'}${p.premium != null ? ` ${usd(p.premium)}` : ''}`);
    return `Offered as separate policies${parts.length ? ` (${parts.join(' and ')})` : ''} in place of the package`;
  }
  return null;
}
