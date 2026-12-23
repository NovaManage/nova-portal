/**
 * One run of the Collections Dashboard: read the three locations from Rent
 * Manager, work the numbers out (lib/collections-dashboard.ts) and keep the
 * result. The morning schedule and the Refresh button both come through here.
 *
 * A run is all or nothing: if any location cannot be read in full, nothing is
 * kept and the page goes on showing the last good run, saying why the new one
 * failed. A dashboard that is short a location would look right and be wrong.
 *
 * The history is one copy per day. A run that finishes replaces whatever was
 * kept for its day: pressing Refresh three times today leaves one copy for
 * today, and tomorrow morning's run for today (the whole day, in) replaces
 * that too. Every finished day is kept, so any earlier day or month-end can
 * be looked at again.
 */
import { RM_OUTAGE_WAITS, withRm } from '@/lib/rm-client';
import { addDays, todayNY } from '@/lib/collections';
import { NoOwesReport, buildDashboard, dashboardLocations, dashboardPlaces, pullLocation, type RawLocation } from '@/lib/collections-dashboard';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

type Db = any;

/** A failed run says why for this long; after that only the finished days are kept. */
const KEEP_FAILED_DAYS = 14;
/** A run still marked "running" after this long has died (the function's limit is five minutes). */
const STALE_MS = 6 * 60_000;

export type DashRunResult =
  | { ok: true; id: string; asOf: string; counts: Record<string, number>; problems: number }
  | { ok: false; error: string; skipped?: boolean };

export async function runDashboard(db: Db, opts: { asOf?: string; trigger: 'schedule' | 'refresh'; by?: string | null }): Promise<DashRunResult> {
  const asOf = opts.asOf ?? addDays(todayNY(), -1);

  // One run at a time: a second press while one is reading Rent Manager waits for it instead.
  const { data: busy } = await db.from('collections_dashboard_runs').select('id, started_at')
    .eq('status', 'running').order('started_at', { ascending: false }).limit(1).maybeSingle();
  if (busy && Date.now() - new Date(busy.started_at).getTime() < STALE_MS) {
    return { ok: false, skipped: true, error: 'The figures are already being worked out; they will show here in a minute or two.' };
  }
  const { data: run, error: insErr } = await db.from('collections_dashboard_runs')
    .insert({ as_of: asOf, trigger: opts.trigger, started_by: opts.by ?? null, status: 'running' })
    .select('id').single();
  if (insErr || !run) return { ok: false, error: `Could not start the run: ${insErr?.message ?? 'no row'}` };

  try {
    // Every location holding a managed property (owner, Dec 15 2026); one without the Owes report is left off and said.
    const foundation = await loadPropertyFoundation(db);
    const notRead: string[] = [];
    const raws: RawLocation[] = await withRm(async (rm) => {
      const out: RawLocation[] = [];
      // One location after another: the portal's one Rent Manager session is moved between them.
      for (const loc of dashboardLocations(foundation)) {
        try { out.push(await pullLocation(rm, loc, asOf)); }
        catch (e) { if (e instanceof NoOwesReport) notRead.push(e.message); else throw e; }
      }
      return out;
    // The morning waits out a minute or two of Rent Manager being down (Dec 23 2026); a person pressing Refresh is told at once.
    }, opts.trigger === 'schedule' ? { patient: true, outageWaits: RM_OUTAGE_WAITS, until: Date.now() + 270_000 } : {});
    if (!raws.length) throw new Error(`No location could be read: ${notRead.join('; ') || 'none holds a managed property'}`);
    // Properties left out in Setup (owner, Dec 14 2026). Read with the column named, so a database
    // without it yet (before its migration) fails loudly rather than quietly counting everything.
    const { data: setup, error: setupErr } = await db.from('collections_settings').select('performance_excluded_properties').maybeSingle();
    if (setupErr) throw new Error(`Could not read Collections setup: ${setupErr.message}`);
    // Each property's portfolio is its portfolio group, and a property not managed is left off (owner, Dec 15 2026).
    const places = dashboardPlaces(foundation, raws.map((r) => r.id));
    const dash = buildDashboard(raws, asOf, (setup?.performance_excluded_properties ?? []) as string[], places);
    // Said once, in "To check" (the morning email sends a line there only the first day it appears).
    dash.issues.investigate.push(...notRead);
    const { error } = await db.from('collections_dashboard_runs').update({
      status: 'done', finished_at: new Date().toISOString(),
      data: { as_of: dash.as_of, month: dash.month, through: dash.through,
        collections: dash.collections, owes: dash.owes, subsidy: dash.subsidy },
      counts: dash.counts, issues: dash.issues,
    }).eq('id', run.id);
    if (error) throw new Error(`Worked out, but could not be saved: ${error.message}`);
    // One copy per day: this run replaces every other kept for the same day.
    await db.from('collections_dashboard_runs').delete().eq('as_of', asOf).neq('id', run.id);
    // Failed runs say why for a while, then go. Finished days are all kept.
    await db.from('collections_dashboard_runs').delete().eq('status', 'failed')
      .lt('started_at', new Date(Date.now() - KEEP_FAILED_DAYS * 86_400_000).toISOString());
    return { ok: true, id: run.id, asOf, counts: dash.counts, problems: dash.issues.problems.length };
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    await db.from('collections_dashboard_runs').update({ status: 'failed', finished_at: new Date().toISOString(), error: msg }).eq('id', run.id);
    return { ok: false, error: msg };
  }
}

/** The morning: once a day, for yesterday, unless that day is already done. */
export async function runDashboardMorning(db: Db): Promise<DashRunResult> {
  const asOf = addDays(todayNY(), -1);
  const { data: have } = await db.from('collections_dashboard_runs').select('id')
    .eq('as_of', asOf).eq('status', 'done').eq('trigger', 'schedule').limit(1).maybeSingle();
  if (have) return { ok: false, skipped: true, error: `Already worked out for ${asOf}.` };
  return runDashboard(db, { asOf, trigger: 'schedule' });
}
