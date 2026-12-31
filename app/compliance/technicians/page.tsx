import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { lastRuns, loadLastInApp, loadSettingsFor, loadTechFeed, signedIn } from '@/lib/compliance-data';
import { addDays } from '@/lib/compliance-core';
import { todayNY } from '@/lib/dates';
import TechniciansView from './TechniciansView';

export const dynamic = 'force-dynamic';

/**
 * Every AppWork technician over a day, a week, a month or any range: jobs completed, how long
 * they took, hours on jobs, ranked; and who carries too many open work orders. The work is read
 * once, compactly, at the same time as everything else, and the page works every period out in the
 * browser, so changing the period, the range or the sort is instant.
 */
export default async function TechniciansPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [q, sb] = await Promise.all([searchParams, supabaseServer()]);
  const one = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : null);
  const id = await signedIn(sb);
  const [settings, runs, p, feed, lastInApp] = await Promise.all([
    loadSettingsFor(sb), lastRuns(sb), myPermissions(), loadTechFeed(sb), loadLastInApp(sb),
  ]);
  const today = todayNY();
  return <TechniciansView feed={feed} lastInApp={lastInApp} hasRun={!!runs.good} good={runs.good} last={runs.last} today={today}
    // The period the address asks for, so the page's first drawing is already that period (nothing jumps, and nothing is read twice).
    start={{ grain: one('grain'), day: one('day'), from: one('from'), to: one('to'), open: one('open') }} yesterday={addDays(today, -1)}
    settings={{ openLimit: settings.open_limit, staleDays: settings.stale_days, minToRank: settings.min_to_rank, exclude: settings.exclude_techs }}
    canRefresh={holds(p, 'compliance.tech_refresh', 'allow')}
    // Accepting time typed in by hand as worked changes the ranking's hours: Edit on the ranking.
    canAccept={holds(p, 'compliance.technicians.ranking', 'edit')} />;
}
