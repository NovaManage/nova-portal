/**
 * Renewed by adding it to a policy already in force (owner, Dec 2 2026).
 *
 * 2-8 Baldwin's property policy with Ace (FSF10000417 001) expired on Nov 1 2026, and instead of
 * renewing it the carrier added 2-8 Baldwin to the Lexington policy 019000417-01, which runs to
 * Apr 20 2027. In one step, from the renewal or from the policy that takes it on, the portal:
 *
 *   1. adds each property of the expiring policy to the other policy from the day it ended, with
 *      the premium on the carrier's endorsement, spread over the months left on that policy
 *      (Add a property mid-term, unchanged), and
 *   2. closes the expiring policy's renewal as not renewed, its cover continuing on the other
 *      policy, and links the two so each history leads to the other (renewalCoveredBy, unchanged).
 *
 * The expiring policy is left as it is: it ended on its own, so nothing is written off and no
 * refund is expected. A policy still running is a property moving, not a renewal: that is Add a
 * property mid-term on one and Remove a property mid-term (or Cancel) on the other.
 *
 * Offered: the same kind of policy, or a package for a property or liability policy (a property
 * policy doesn't go onto an umbrella). A kind not known is not ruled out.
 *
 * Pure rules only, so `npm run test:renewal` can check them; the writes are in renewal-actions.
 */

import { isPackage, isPropertyOrLiability } from '@/lib/renewal-package';

export type OntoPolicy = {
  id: string; policy_number?: string | null; code?: string | null;
  effective_date: string; expiration_date: string;
  is_draft?: boolean | null; status?: string | null; pay_type?: string | null;
  propertyIds?: string[];
};

const closedStatus = (s?: string | null) => ['cancelled', 'rewritten'].includes(String(s ?? ''));

/** Can a policy of kind `to` carry the cover of one of kind `from`? Unknown kinds are not ruled out. */
export function sameCover(from?: string | null, to?: string | null): boolean {
  const a = String(from ?? '').toUpperCase(), b = String(to ?? '').toUpperCase();
  if (!a || !b || a === b) return true;
  return isPropertyOrLiability(a) && isPackage(b);
}

/** Can `target` take on the properties of `old`, which ends on its expiration date? */
export function canTakeOn(old: OntoPolicy, target: OntoPolicy): boolean {
  return target.id !== old.id && !target.is_draft && !closedStatus(target.status) && sameCover(old.code, target.code)
    && target.effective_date <= old.expiration_date && target.expiration_date > old.expiration_date;
}

/** The policies, of those given, that can take on the properties of an expiring policy. */
export function ontoTargets<T extends OntoPolicy>(old: OntoPolicy, candidates: T[]): T[] {
  return candidates.filter((c) => canTakeOn(old, c));
}

/** The expiring policies, of those given, whose properties this policy could take on. */
export function ontoSources<T extends OntoPolicy>(target: OntoPolicy, candidates: T[]): T[] {
  return candidates.filter((c) => !closedStatus(c.status) && !c.is_draft && canTakeOn(c, target));
}

export type OntoLine = { propertyId: string; name: string; premium: number };

/**
 * Checks what was entered and says what will be written. `premiums` maps each property of the old
 * policy to the figure typed for it (blank is not zero: the endorsement states a figure, and a
 * zero is entered as 0).
 */
export function ontoPlan(input: {
  old: OntoPolicy; target: OntoPolicy; from: string | null;
  properties: { propertyId: string; name: string }[];
  premiums: Record<string, string | null | undefined>;
  financeChoice?: string | null;
}): { error: string } | { lines: OntoLine[] } {
  const { old, target, from, properties, premiums } = input;
  const on = target.policy_number ?? 'that policy';
  if (target.id === old.id) return { error: 'Pick another policy, not this one.' };
  if (!sameCover(old.code, target.code)) return { error: `${on} is a different kind of policy, so it can’t carry this cover.` };
  if (target.is_draft) return { error: `${on} is still a draft. Add the property to its breakdown instead.` };
  if (closedStatus(target.status)) return { error: `${on} is ${target.status}, so it can’t take the property on.` };
  if (target.expiration_date <= old.expiration_date) {
    return { error: `${on} ends by the time ${old.policy_number ?? 'this policy'} does, so it can’t carry the cover on.` };
  }
  if (!from) return { error: 'Give the date the property goes on the other policy.' };
  if (from < target.effective_date || from > target.expiration_date) {
    return { error: `The date has to fall inside ${on}’s term.` };
  }
  if (from < old.expiration_date) {
    return { error: `${old.policy_number ?? 'The expiring policy'} still runs on that date. If the property is moving `
      + 'before it ends, add it with Add a property mid-term and take it off the other policy.' };
  }
  if (!properties.length) return { error: 'The expiring policy has no property to add.' };
  const already = new Set(target.propertyIds ?? []);
  const lines: OntoLine[] = [];
  for (const p of properties) {
    if (already.has(p.propertyId)) return { error: `${p.name} is already on ${on}.` };
    const raw = String(premiums[p.propertyId] ?? '').replace(/[$,\s]/g, '');
    if (raw === '') return { error: `Give the premium for ${p.name} (0 if the carrier charged nothing).` };
    const premium = Number(raw);
    if (!Number.isFinite(premium) || premium < 0) return { error: `The premium for ${p.name} isn’t a figure.` };
    lines.push({ propertyId: p.propertyId, name: p.name, premium: Math.round(premium * 100) / 100 });
  }
  if (target.pay_type === 'financed') {
    if (!['existing', 'new'].includes(String(input.financeChoice ?? ''))) {
      return { error: `${on} is financed. Say whether the lender revised the agreement or wrote a second one.` };
    }
    // A second note is written for one property's premium (addPropertyMidTerm ties it to the line).
    if (input.financeChoice === 'new' && lines.length > 1) {
      return { error: 'A second agreement can only be recorded here for one property. Add these one at a time '
        + 'with Add a property mid-term on the policy, then close the renewal.' };
    }
  }
  return { lines };
}

/** Days from one ISO date to another. */
const days = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * What a premium for the rest of a term comes to over a year, in whole dollars and cents, so the
 * added cover can be set beside the expiring policy's yearly premium as a quote would be. Null
 * when there is no time left to spread it over.
 */
export function yearlyRate(premium: number, from: string, until: string): number | null {
  const d = days(from, until);
  if (!(d > 0)) return null;
  return Math.round(Math.round(premium * 100) * 365 / d) / 100;
}
