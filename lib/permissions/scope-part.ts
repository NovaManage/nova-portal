/**
 * A limited person's part of records that cover several properties (permissions part 4,
 * owner Nov 2026): their rows, and every figure worked out from those rows alone.
 *
 * Pure, so the tests and the pages use the same rules. The readers that use it read with
 * the person's own session wherever they can (row level security already cuts it down) and
 * cut down again here by the scope from myScope(), so a reader that has to use the service
 * client hands on nothing outside it. Matching is exactly as the database's rules match:
 * a portal property by its id; a Rent Manager property by its location and name (or the
 * whole location); a Payroll property by its short name. Never one location's code against
 * another's.
 *
 * Unknown scope is nothing: a scope that is missing, or not plainly `all: true`, matches no
 * row unless the row is named in it.
 *
 * Money is in integer cents while it is added up, and handed back in dollars to the cent.
 */

export type Scope = {
  all: boolean;
  property_ids?: string[]; rm_locations?: number[];
  rm_codes?: [number, string][]; rm_names?: [number, string][];
  appwork_ids?: number[]; payroll_shorts?: string[];
};

/** Limited to nothing: what an unknown scope is treated as. */
export const NO_SCOPE: Scope = { all: false, property_ids: [], rm_locations: [], rm_codes: [], rm_names: [], appwork_ids: [], payroll_shorts: [] };

export const seesAll = (s: Scope | null | undefined) => s?.all === true;

const key = (x: unknown) => String(x ?? '').trim().toUpperCase();

export const hasProperty = (s: Scope | null | undefined, id: string | null | undefined) =>
  seesAll(s) || (id != null && (s?.property_ids ?? []).includes(String(id)));

export const hasPayrollShort = (s: Scope | null | undefined, short: string | null | undefined) =>
  seesAll(s) || (!!key(short) && (s?.payroll_shorts ?? []).some((x) => key(x) === key(short)));

/** A Rent Manager property by its location and name, or the whole location. */
export const hasRmName = (s: Scope | null | undefined, loc: number | null | undefined, name: string | null | undefined) =>
  seesAll(s) || (loc != null && ((s?.rm_locations ?? []).map(Number).includes(Number(loc))
    || (!!key(name) && (s?.rm_names ?? []).some(([l, k]) => Number(l) === Number(loc) && key(k) === key(name)))));

/** The whole of a Rent Manager location (for rows that cover a location, not one property). */
export const hasRmLocation = (s: Scope | null | undefined, loc: number | null | undefined) =>
  seesAll(s) || (loc != null && (s?.rm_locations ?? []).map(Number).includes(Number(loc)));

/* ------------------------------------------------------------------ money */

/** Dollars (a number or Postgres numeric text) to integer cents; empty is 0. */
export const toCents = (x: unknown) => {
  const n = Number(x ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
export const fromCents = (c: number) => c / 100;
export const sumCents = <T>(rows: T[], f: (r: T) => unknown) => rows.reduce((t, r) => t + toCents(f(r)), 0);

/* -------------------------------------------------------------- insurance */

export type PartAllocation = { policy_id: string; property_id: string | null; premium: string | number | null; [k: string]: any };

/** Only the allocations at their properties (an entity-level line, with no property, is never theirs). */
export const partAllocations = <A extends PartAllocation>(allocs: A[], s: Scope | null | undefined): A[] =>
  (allocs ?? []).filter((a) => hasProperty(s, a.property_id));

/**
 * Each policy with at least one allocation at their properties, carrying only those
 * allocations, and its premium as theirs alone: the sum of those allocations. The policy's
 * own total (every property on it) is never taken from the policy, so it can't leak through.
 * `premium_missing` says a line of theirs has no premium recorded yet (counted as zero).
 */
export function partPolicies<P extends { id: string }, A extends PartAllocation>(policies: P[], allocs: A[], s: Scope | null | undefined) {
  const mine = partAllocations(allocs, s);
  const byPolicy = new Map<string, A[]>();
  for (const a of mine) byPolicy.set(a.policy_id, [...(byPolicy.get(a.policy_id) ?? []), a]);
  return (policies ?? []).filter((p) => byPolicy.has(p.id)).map((p) => {
    const lines = byPolicy.get(p.id)!;
    return {
      ...p,
      total_premium: fromCents(sumCents(lines, (a) => a.premium)).toFixed(2),
      premium_missing: lines.some((a) => a.premium == null),
      policy_allocations: lines,
    };
  });
}

/** Ledger rows (accruals) at their properties only. */
export const partByProperty = <R extends { property_id?: string | null }>(rows: R[], s: Scope | null | undefined): R[] =>
  (rows ?? []).filter((r) => hasProperty(s, r.property_id ?? null));

/** Cents by a key (a month, a year, a property). */
export function centsBy<R>(rows: R[], k: (r: R) => string | null | undefined, v: (r: R) => unknown): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) {
    const kk = k(r);
    if (kk == null) continue;
    m.set(kk, (m.get(kk) ?? 0) + toCents(v(r)));
  }
  return m;
}

/* ---------------------------------------------------------------- payroll */

export type PartBill = { group: string; kind: 'H' | 'D'; shortName?: string | null; amount: number; [k: string]: any };

/**
 * A run's bills cut down to their properties: each bill's lines at their properties, and its
 * header (the bill's total) worked out again from those lines alone. A bill with none of their
 * lines is left out whole. The lines keep their order.
 */
export function partBills<B extends PartBill>(bills: B[], s: Scope | null | undefined): B[] {
  if (seesAll(s)) return bills ?? [];
  const out: B[] = [];
  const groups: string[] = [];
  for (const b of bills ?? []) if (!groups.includes(b.group)) groups.push(b.group);
  for (const g of groups) {
    const lines = (bills ?? []).filter((b) => b.group === g && b.kind === 'D' && hasPayrollShort(s, b.shortName));
    if (!lines.length) continue;
    const head = (bills ?? []).find((b) => b.group === g && b.kind === 'H');
    const total = fromCents(sumCents(lines, (l) => l.amount));
    out.push({ ...(head ?? { group: g, kind: 'H', comment: '' }), amount: total } as B, ...lines);
  }
  return out;
}

/** The total of bill lines (never headers, so nothing is counted twice), in cents. */
export const billLinesCents = (bills: PartBill[]) => sumCents((bills ?? []).filter((b) => b.kind === 'D'), (b) => b.amount);
