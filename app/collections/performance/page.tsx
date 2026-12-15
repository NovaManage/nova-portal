import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { holds, myPermissions, myScope, refusal } from '@/lib/permissions/server';
import { seesAll } from '@/lib/permissions/scope-part';
import { loadPerformance, performancePart, withPlaces } from '@/lib/collections-performance-data';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import DashboardView from './DashboardView';
import { performanceAsSeen } from '@/lib/collections-parts';

export const dynamic = 'force-dynamic';

/**
 * Collections performance: this month's collections by portfolio, manager and
 * property, who still owes, and Section 8 — worked out by the portal from Rent
 * Manager each morning for yesterday, or now with Refresh. ?day=YYYY-MM-DD
 * shows any earlier day kept (one per day).
 */
export default async function PerformancePage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const { day } = await searchParams;
  const sb = await supabaseServer();
  const scope = await myScope();
  if (!seesAll(scope)) return <PerformancePart sb={sb} day={day} scope={scope} />;
  const [perf, p, foundation] = await Promise.all([
    loadPerformance(sb, day, { withLast: true }),
    myPermissions(),
    loadPropertyFoundation(sb),
  ]);
  /* Each part as they hold it, cut on the server: the read's problems (Data problems), and the
     Collections or Subsidy figures (owner, Nov 2026). */
  const tabs = (['collections', 'subsidy'] as const).filter((t) => holds(p, t === 'collections' ? 'collections.performance.figures' : 'collections.performance.subsidy'));
  const showIssues = holds(p, 'collections.performance.issues');
  // Every figure cut by the parts they hold, the earlier run too (lib/collections-parts, review R4).
  return <DashboardView run={performanceAsSeen(withPlaces(perf.run, foundation), p)} foundation={foundation} last={perf.last} days={perf.days} latest={perf.latest}
    canRefresh={holds(p, 'collections.refresh', 'allow')}
    showIssues={showIssues} tabs={[...tabs]} />;
}

/**
 * Someone limited to certain properties (owner, Nov 2026): the day's figures cover every
 * property and can't be read with their own session, so they are read with the service client
 * after the area check here, and cut down to their properties before anything reaches the page.
 * Nothing about the reads themselves (the last run's error, the issues) is passed on, and they
 * can't refresh (an action, refused for them).
 */
async function PerformancePart({ sb, day, scope }: { sb: any; day?: string; scope: any }) {
  if (await refusal(sb, 'collections.performance', 'view', { part: true })) notFound();
  const admin = supabaseAdmin();
  const perf = admin ? await loadPerformance(admin, day) : { days: [], run: null, last: null, latest: null };
  const foundation = await loadPropertyFoundation(sb);
  // Their properties only, and then the parts they hold, as for everyone (review R4).
  return <DashboardView run={performanceAsSeen(withPlaces(performancePart(perf.run, scope), foundation), await myPermissions())} foundation={foundation} last={null} days={perf.days} latest={perf.latest}
    canRefresh={false} part />;
}
