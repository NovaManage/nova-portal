/**
 * What Collections performance shows: the list of days kept (one per day) and
 * the chosen day's figures. The portal page reads it with the signed-in
 * person's own client (row level security applies); the shared page reads it
 * with the service client after checking the guest's invitation.
 */

import { propertyForRm, type Foundation } from '@/lib/property-foundation';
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

/**
 * Every row of a day with its portal property (`property_id`), for the one property filter. Days worked
 * out since Dec 15 2026 carry it; an earlier day's row is found by its property's name in its location
 * (a collections row of an earlier day names no location: the one dashboard location whose property has
 * that name, else none).
 */
export function withPlaces<R extends PerfRun | null>(run: R, f: Foundation): R {
  if (!run?.data) return run;
  const find = (r: any) => {
    if (r.property_id) return r.property_id;
    const loc = r.loc_id ?? LOC_BY_KEY[r.loc];
    if (loc != null) return propertyForRm(f, loc, { name: r.property });
    const hits = Object.values(OLD_LOC_KEYS).map((id) => propertyForRm(f, id, { name: r.property })).filter(Boolean);
    return hits.length === 1 ? hits[0] : null;
  };
  const d = run.data;
  const add = (rows: any[] | undefined) => (rows ?? []).map((r) => ({ ...r, property_id: find(r) }));
  return { ...run, data: { ...d, collections: add(d.collections), owes: add(d.owes), subsidy: add(d.subsidy) } } as R;
}

/* ------------------------------------------------- a limited person's part */


/** The Rent Manager location of each dashboard location key (owes and Section 8 rows of days before Dec 15 2026 carry only the key). */
/*
 * Days kept from before Dec 15 2026 name a row's location by a short key, and their collections rows by an
 * old portfolio code; these say which Rent Manager location each meant, to read those days only. Nothing
 * new is written with them: a row now carries `loc_id`, and the locations read come from the foundation.
 */
const OLD_LOC_KEYS: Record<string, number> = { sbm: 17, carriage: 12, nova: 3 };
const LOC_BY_KEY = OLD_LOC_KEYS;
/*
 * A day kept from before Dec 15 2026 names its portfolio by an old code and its collections rows carry no
 * location: the location each code was read from, so a limited person still sees their share of those days.
 * Nothing new is written with these codes (a row now carries `loc_id` and `by_manager`).
 */
const OLD_CODE_LOC: Record<string, keyof typeof LOC_BY_KEY> = { SBM: 'sbm', CRA: 'carriage', CT: 'nova', AD: 'nova', SD: 'nova', NB: 'nova' };
const rowLoc = (r: any): number | undefined => r.loc_id ?? (OLD_CODE_LOC[r.portfolio] ? LOC_BY_KEY[OLD_CODE_LOC[r.portfolio]] : undefined);
const byManager = (r: any): boolean => r.by_manager ?? (r.loc_id == null && r.portfolio === 'CRA');

/**
 * One day's figures cut down to a limited person's properties (owner, Nov 2026): the
 * collections rows, the tenants who owe and the Section 8 rows at their properties, matched
 * by Rent Manager location and property name, exactly as Compliance's move-outs are. Every
 * figure the page shows is worked out from these rows, so a total is theirs alone.
 *
 * A property whose units name several PMs has its collections rows by manager across the whole
 * property (Carriage-Regency's, and any other since Dec 15 2026), so they are kept only for someone
 * who has its whole location;
 * its tenants who owe are listed by their own property as usual. The issues list (problems
 * found across every property) is never theirs.
 */
export function performancePart<R extends PerfRun | null>(run: R, s: Scope | null | undefined): R {
  if (!run || seesAll(s)) return run;
  const d = run.data ?? {};
  /* A collections row says its location since Dec 15 2026 (its portfolio is a property group, which
     names no location); an earlier day's by its old code (rowLoc). A row by manager across a whole
     property (`by_manager`; before Dec 15 2026, Carriage-Regency's) is only for whoever has the whole location. */
  const collections = ((d.collections ?? []) as any[]).filter((r) => {
    const loc = rowLoc(r);
    return loc != null && (byManager(r) ? hasRmLocation(s, loc) : hasRmName(s, loc, r.property));
  });
  const locOf = (r: any): number | undefined => r.loc_id ?? LOC_BY_KEY[r.loc];
  const mine = (r: any) => locOf(r) != null && hasRmName(s, locOf(r)!, r.property);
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
