/**
 * What Collections performance shows: the list of days kept (one per day) and
 * the chosen day's figures. The portal page reads it with the signed-in
 * person's own client (row level security applies); the shared page reads it
 * with the service client after checking the guest's invitation.
 */
import { DASH_LOCATIONS } from '@/lib/collections-dashboard';
import { hasRmLocation, hasRmName, seesAll, sumCents, fromCents, type Scope } from '@/lib/permissions/scope-part';

type Db = any;

export type PerfDay = { as_of: string; finished_at: string; trigger: string };
export type PerfRun = { as_of: string; trigger: string; finished_at: string; data: any; counts: any; issues: any };
export type PerfLast = { status: string; started_at: string; finished_at: string | null; error: string | null; trigger: string };

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

export async function loadPerformance(db: Db, day?: string | null, opts: { withLast?: boolean } = {}) {
  const [{ data: days }, last] = await Promise.all([
    db.from('collections_dashboard_runs').select('as_of, finished_at, trigger')
      .eq('status', 'done').order('as_of', { ascending: false }).order('finished_at', { ascending: false }).limit(1000),
    opts.withLast
      ? db.from('collections_dashboard_runs').select('status, started_at, finished_at, error, trigger')
        .order('started_at', { ascending: false }).limit(1).maybeSingle().then((r: any) => r.data as PerfLast | null)
      : Promise.resolve(null),
  ]);
  // One per day (the latest finished), newest first.
  const seen = new Set<string>();
  const list: PerfDay[] = [];
  for (const d of (days ?? []) as PerfDay[]) if (!seen.has(d.as_of)) { seen.add(d.as_of); list.push(d); }

  const pick = isDay(day) && seen.has(day) ? day : list[0]?.as_of ?? null;
  let run: PerfRun | null = null;
  if (pick) {
    const { data } = await db.from('collections_dashboard_runs').select('as_of, trigger, finished_at, data, counts, issues')
      .eq('status', 'done').eq('as_of', pick).order('finished_at', { ascending: false }).limit(1).maybeSingle();
    run = data ?? null;
  }
  return { days: list, run, last: last as PerfLast | null, latest: list[0]?.as_of ?? null };
}

/* ------------------------------------------------- a limited person's part */


/** The Rent Manager location each portfolio on the dashboard is read from. */
const LOC_BY_KEY: Record<string, number> = Object.fromEntries(DASH_LOCATIONS.map((l) => [l.key, l.id]));
const PORTFOLIO_LOC: Record<string, number> = { SBM: LOC_BY_KEY.sbm, CRA: LOC_BY_KEY.carriage, CT: LOC_BY_KEY.nova, AD: LOC_BY_KEY.nova, SD: LOC_BY_KEY.nova, NB: LOC_BY_KEY.nova };

/**
 * One day's figures cut down to a limited person's properties (owner, Nov 2026): the
 * collections rows, the tenants who owe and the Section 8 rows at their properties, matched
 * by Rent Manager location and property name, exactly as Compliance's move-outs are. Every
 * figure the page shows is worked out from these rows, so a total is theirs alone.
 *
 * Carriage-Regency's collections rows are by manager across the whole location (not by
 * property), so they are kept only for someone who has the whole Carriage – Regency location;
 * its tenants who owe are listed by their own property as usual. The issues list (problems
 * found across every property) is never theirs.
 */
export function performancePart<R extends PerfRun | null>(run: R, s: Scope | null | undefined): R {
  if (!run || seesAll(s)) return run;
  const d = run.data ?? {};
  const collections = ((d.collections ?? []) as any[]).filter((r) => r.portfolio === 'CRA'
    ? hasRmLocation(s, PORTFOLIO_LOC.CRA)
    : PORTFOLIO_LOC[r.portfolio] != null && hasRmName(s, PORTFOLIO_LOC[r.portfolio], r.property));
  const mine = (r: any) => LOC_BY_KEY[r.loc] != null && hasRmName(s, LOC_BY_KEY[r.loc], r.property);
  const owes = ((d.owes ?? []) as any[]).filter(mine);
  const subsidy = ((d.subsidy ?? []) as any[]).filter(mine);
  return {
    ...run,
    data: { ...d, collections, owes, subsidy, issues: { problems: [], investigate: [], left_out: [] } },
    counts: { owes_rows: owes.length, owed: fromCents(sumCents(owes, (o) => o.balance)), collections_rows: collections.length,
      subsidy_rows: subsidy.length, subsidy_open: fromCents(sumCents(subsidy, (o) => o.s_total)) },
    issues: { problems: [], investigate: [], left_out: [] },
  } as R;
}
