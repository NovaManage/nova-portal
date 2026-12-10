import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { signedIn } from '@/lib/compliance-data';
import { loadBoard } from '@/lib/compliance-make-ready-data';
import { boardConfigured, boardWritesOn } from '@/lib/appwork-board';
import { todayNY } from '@/lib/dates';
import MakeReadyView from './MakeReadyView';

export const dynamic = 'force-dynamic';

/**
 * The make-ready board: every unit being turned once its move-out inspection is done, joined from
 * AppWork's make-ready board (the items, their days, done or not) and the plan the operations lead kept on her
 * Vacants sheet (crews, status, priority, leased). Opening the page reads AppWork again when its
 * board has changed, and asks again every 20 seconds while it is open. The tab, which units show, the crew,
 * the search, the open tasks, the portfolio, property and group are kept in the address (?tab=, ?show=, ?crew=, ?q=,
 * ?task=, ?portfolio=, ?property=, ?group=); ?open=<id> opens a unit.
 */
export default async function MakeReadyPage({ searchParams }: { searchParams: Promise<{ open?: string; tab?: string; show?: string; crew?: string; q?: string; portfolio?: string; property?: string; group?: string; task?: string }> }) {
  const [q, sb] = await Promise.all([searchParams, supabaseServer()]);
  await signedIn(sb);
  const today = todayNY();
  const [p, board] = await Promise.all([myPermissions(), loadBoard(sb, today, Date.now())]);
  return <MakeReadyView board={board} today={today}
    canEdit={holds(p, 'compliance.make_ready.board', 'edit')} canRefresh={holds(p, 'compliance.make_ready.board', 'view')}
    canTasks={holds(p, 'compliance.make_ready.board', 'edit') && holds(p, 'compliance.change_tasks', 'allow')}
    connected={boardConfigured()} writesOn={boardWritesOn()}
    initialOpen={q.open && /^\d+$/.test(q.open) ? Number(q.open) : null}
    initialTab={q.tab === 'week' || q.tab === 'crews' || q.tab === 'units' ? q.tab : null}
    initialShow={typeof q.show === 'string' ? q.show : null} initialCrew={typeof q.crew === 'string' ? q.crew : null}
    initialQ={typeof q.q === 'string' ? q.q.slice(0, 100) : null}
    initialPortfolio={typeof q.portfolio === 'string' ? q.portfolio.slice(0, 120) : null}
    initialProperty={typeof q.property === 'string' ? q.property.slice(0, 120) : null}
    initialGroup={typeof q.group === 'string' ? q.group.slice(0, 120) : null}
    initialTasks={typeof q.task === 'string' && q.task.trim() ? q.task.slice(0, 400).split(',').map((t) => t.trim()).filter(Boolean).slice(0, 30) : null} />;
}
