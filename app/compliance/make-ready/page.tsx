import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { signedIn } from '@/lib/compliance-data';
import { loadBoard } from '@/lib/compliance-make-ready-data';
import { boardConfigured, boardWritesOn } from '@/lib/appwork-board';
import { todayNY } from '@/lib/dates';
import { loadBrokerChoices, loadListings } from '@/lib/unit-listing';
import MakeReadyView from './MakeReadyView';

export const dynamic = 'force-dynamic';

/**
 * The make-ready board: every unit being turned once its move-out inspection is done, joined from
 * AppWork's make-ready board (the items, their days, done or not) and the plan the operations lead kept on her
 * Vacants sheet (crews, status, priority, leased). Opening the page reads AppWork again when its
 * board has changed, and asks again every 20 seconds while it is open. The tab, which units show, the crew,
 * the search, the open tasks, and the property filter's location, portfolio, group and property are kept in the address
 * (?tab=, ?show=, ?crew=, ?q=, ?task=, ?location=, ?portfolio=, ?group=, ?property=; several names joined by "|"); ?open=<id> opens a unit.
 */
export default async function MakeReadyPage({ searchParams }: { searchParams: Promise<{ open?: string; tab?: string; show?: string; crew?: string; q?: string; location?: string; portfolio?: string; property?: string; group?: string; task?: string }> }) {
  const [q, sb] = await Promise.all([searchParams, supabaseServer()]);
  await signedIn(sb);
  const today = todayNY();
  const [p, board] = await Promise.all([myPermissions(), loadBoard(sb, today, Date.now())]);
  // How each unit is listed for leasing, and the reserved move-in that is the turn's deadline (owner, Dec 29 2026).
  const canList = holds(p, 'compliance.list_units_mr', 'allow');
  const [listings, brokers] = await Promise.all([
    loadListings(sb, board.units.map((u) => ({ loc: u.plan.rm_location_id ?? u.card?.rm_location_id ?? null, unit: u.plan.rm_unit_id ?? u.card?.rm_unit_id ?? null }))),
    canList ? loadBrokerChoices(sb) : Promise.resolve([]),
  ]);
  return <MakeReadyView board={board} today={today} listings={listings} brokers={brokers} canList={canList}
    canEdit={holds(p, 'compliance.make_ready.board', 'edit')} canRefresh={holds(p, 'compliance.make_ready.board', 'view')}
    canTasks={holds(p, 'compliance.make_ready.board', 'edit') && holds(p, 'compliance.change_tasks', 'allow')}
    connected={boardConfigured()} writesOn={boardWritesOn()}
    initialOpen={q.open && /^\d+$/.test(q.open) ? Number(q.open) : null}
    initialTab={q.tab === 'week' || q.tab === 'crews' || q.tab === 'units' ? q.tab : null}
    initialShow={typeof q.show === 'string' ? q.show : null} initialCrew={typeof q.crew === 'string' ? q.crew : null}
    initialQ={typeof q.q === 'string' ? q.q.slice(0, 100) : null}
    initialLocation={typeof q.location === 'string' ? q.location.slice(0, 120) : null}
    initialPortfolio={typeof q.portfolio === 'string' ? q.portfolio.slice(0, 120) : null}
    initialProperty={typeof q.property === 'string' ? q.property.slice(0, 120) : null}
    initialGroup={typeof q.group === 'string' ? q.group.slice(0, 120) : null}
    initialTasks={typeof q.task === 'string' && q.task.trim() ? q.task.slice(0, 400).split(',').map((t) => t.trim()).filter(Boolean).slice(0, 30) : null} />;
}
