/**
 * The part of a policy's payment that belongs to a property, a group or an entity (owner, Nov 27 2026).
 *
 * The cash report answers "what does insurance cost this portfolio in cash in January", for a budget.
 * A policy covering several properties is paid in one amount, so a portfolio's cash is its share of
 * each payment: the premium its properties carry on the policy over the premium of every property
 * still on the policy on the payment's date, the same split the journals use. A property taken off
 * before the date carries none of it. A policy whose shares are not all entered is shared equally,
 * and says so. Nothing picked: the whole payment.
 *
 * Pure. Amounts in cents.
 */

export type ShareLine = {
  policy_id: string; property: string | null; parent: string | null; entity: string | null; groups: string[];
  premiumCents: number | null; ended_date: string | null;
  /** The property or part the line is on, for the shared property filter (lib/property-foundation). */
  property_id?: string | null;
};
/**
 * What is picked: one property, group or entity by name, or (Reports, since Dec 15 2026) a test of each line,
 * so the shared property filter's pick (several properties, portfolios, groups, a location) can be used as is.
 */
export type Pick = { dim: 'property' | 'group' | 'entity'; value: string } | { match: (l: ShareLine) => boolean } | null;

const matches = (l: ShareLine, pick: NonNullable<Pick>) =>
  'match' in pick ? pick.match(l)
    : pick.dim === 'property' ? l.property === pick.value || l.parent === pick.value
    : pick.dim === 'entity' ? l.entity === pick.value
    : l.groups.includes(pick.value);

/** The share (0 to 1) of a payment on `date` that belongs to the pick, and whether it was split equally. */
export function shareOf(lines: ShareLine[], date: string, pick: Pick): { share: number; equal: boolean } {
  if (!pick) return { share: 1, equal: false };
  const on = lines.filter((l) => !l.ended_date || l.ended_date > date);
  const use = on.length ? on : lines;
  if (!use.length) return { share: 0, equal: false };
  const equal = use.some((l) => l.premiumCents == null) || use.every((l) => !l.premiumCents);
  const w = (l: ShareLine) => (equal ? 1 : l.premiumCents ?? 0);
  const all = use.reduce((t, l) => t + w(l), 0);
  const mine = use.filter((l) => matches(l, pick)).reduce((t, l) => t + w(l), 0);
  return { share: all > 0 ? mine / all : 0, equal };
}

/** Each payment's part for the pick, in cents, dropping those with none. */
export function shareRows<T extends { policy_id: string; due_date: string; amount: number }>(
  rows: T[], linesOf: Map<string, ShareLine[]>, pick: Pick,
): (T & { share: number; equal: boolean; partCents: number })[] {
  return rows.flatMap((r) => {
    const { share, equal } = shareOf(linesOf.get(r.policy_id) ?? [], r.due_date, pick);
    const partCents = Math.round(Math.round(r.amount * 100) * share);
    return partCents === 0 && pick ? [] : [{ ...r, share, equal, partCents }];
  });
}
