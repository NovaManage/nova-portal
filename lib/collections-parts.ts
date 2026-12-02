/**
 * What a case shows, by the parts of NTQ and legal cases a person holds (owner, Nov 2026;
 * lib/permissions/pages.ts). Applied on the server, before anything reaches a page, so a part at
 * None is hidden in the data too, not only on screen:
 *   - Balances and ledger: balance at the NTQ, owed now and rent come off (null shows as Hidden);
 *   - Tenant identity (SSN, date of birth): off unless turned on. The portal never holds the numbers,
 *     only whether Rent Manager has them; without the part those flags come off, so nothing says
 *     whether a tenant's SSN or date of birth is on file (case, Cases list, Today, Home);
 *   - Notes and calls: the phone calls, and the notes people typed on the case's activity.
 * Pure: the tests check it (npm run test:collections).
 */
import { rank } from '@/lib/permissions/resolve';

type Perms = Record<string, string>;
const sees = (p: Perms, k: string) => rank(p[k] ?? 'none') >= 1;

export const seesBalances = (p: Perms) => sees(p, 'collections.cases.balances');
export const seesIdentity = (p: Perms) => sees(p, 'collections.cases.identity');
export const seesCalls = (p: Perms) => sees(p, 'collections.cases.calls');
export const seesFilings = (p: Perms) => sees(p, 'collections.cases.filings');

/** One case (or a row shaped like one) as this person may see it. */
export function caseAsSeen<T extends Record<string, any>>(c: T, p: Perms): T {
  if (!c) return c;
  const out: any = { ...c };
  // What came off is said on the row, so a page shows Hidden for it, never "Not recorded" or $0.00.
  const hidden: Record<string, boolean> = {};
  if (!seesBalances(p)) {
    out.balance_at_ntq = null; out.owed_now = null; out.rent = null; out.owed = null; out.balance = null;
    if (out.auto && typeof out.auto === 'object') out.auto = { ...out.auto, paid_since_ntq: null };
    hidden.balances = true;
  }
  if (!seesIdentity(p)) {
    if (out.auto && typeof out.auto === 'object') {
      const { ssn: _s, dob: _d, ...rest } = out.auto;
      out.auto = rest;
    }
    hidden.identity = true;
  }
  if (Object.keys(hidden).length) out.__hidden = hidden;
  return out;
}

/** The case's activity as this person may see it: typed notes go with Notes and calls. */
export function eventsAsSeen<T extends { kind?: string }>(events: T[], p: Perms): T[] {
  return seesCalls(p) ? events : events.filter((e) => e.kind !== 'note');
}

/**
 * A day of Collections performance as this person may see it (security review R4, Nov 2026): the
 * Collections figures (rent and other charged and open, who owes what) only with Performance ›
 * Collections figures; the Subsidy figures only with › Subsidy figures (they use the collections
 * rows' Section 8 columns, which stay); the read's problems only with › Data problems. Without either
 * figures part there are no figures at all. The same cut for someone limited to certain properties.
 */
export function performanceAsSeen<R extends { data?: any; issues?: any } | null | undefined>(run: R, p: Perms): R {
  if (!run) return run;
  const coll = sees(p, 'collections.performance.figures');
  const sub = sees(p, 'collections.performance.subsidy');
  const d = run.data;
  let data = d;
  if (d) {
    data = !coll && !sub ? null : {
      ...d,
      subsidy: sub ? d.subsidy : [],
      owes: coll ? d.owes : [],
      collections: coll ? d.collections : (d.collections ?? []).map((r: any) => ({ ...r,
        rent_charged: null, other_charged: null, rent_open: null, other_open: null })),
      counts: d.counts && { ...d.counts, ...(coll ? {} : { owes_rows: 0, owed: null, collections_rows: 0 }),
        ...(sub ? {} : { subsidy_rows: 0, subsidy_open: null }) },
    };
  }
  return { ...run, issues: sees(p, 'collections.performance.issues') ? run.issues : null, data } as R;
}
