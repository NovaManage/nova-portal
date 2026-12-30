import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { lastRuns, loadSettingsFor, readMoveOuts, signedIn, toMoveOuts } from '@/lib/compliance-data';
import { todayNY } from '@/lib/dates';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { loadBrokerChoices, loadListings } from '@/lib/unit-listing';
import MoveOutsView from './MoveOutsView';

export const dynamic = 'force-dynamic';

/**
 * Every tenant who moved out of Rent Manager, held to its move-out inspection in AppWork: created,
 * assigned, done within the days allowed; and, on the second tab, why they left and how long they
 * stayed. Everything is read at once. ?show=action opens on what needs doing; ?tab=why on the reasons;
 * ?open=<location>-<lease> opens that move-out's record (the Today page links each move-out here).
 */
export default async function MoveOutsPage({ searchParams }: { searchParams: Promise<{ show?: string; tab?: string; open?: string }> }) {
  const [q, sb] = await Promise.all([searchParams, supabaseServer()]);
  const id = await signedIn(sb);
  const [settings, runs, p, raw, foundation] = await Promise.all([
    loadSettingsFor(sb), lastRuns(sb), myPermissions(), readMoveOuts(sb), loadPropertyFoundation(sb),
  ]);
  const today = todayNY();
  const rows = toMoveOuts(raw, today, settings.inspect_days);
  // How each vacated unit is listed for leasing (owner, Dec 29 2026): the units not let again since.
  const canList = holds(p, 'compliance.list_units_mo', 'allow');
  const [listings, brokers] = await Promise.all([
    loadListings(sb, rows.filter((r) => !r.reoccupied_on).map((r) => ({ loc: r.location_id, unit: r.rm_unit_id ?? null }))),
    canList ? loadBrokerChoices(sb) : Promise.resolve([]),
  ]);
  return <MoveOutsView rows={rows} listings={listings} brokers={brokers} canList={canList} foundation={foundation} today={today} inspectDays={settings.inspect_days} good={runs.good} last={runs.last}
    canRefresh={holds(p, 'compliance.refresh', 'allow')} canMark={holds(p, 'compliance.move_outs.reasons', 'edit')}
    initialShow={q.show === 'action' ? 'action' : 'all'} initialTab={q.tab === 'why' ? 'why' : 'inspections'}
    initialOpen={typeof q.open === 'string' && /^\d+-\d+$/.test(q.open) ? q.open : null} />;
}
