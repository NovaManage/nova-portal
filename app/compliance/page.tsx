import Link from 'next/link';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, myScope } from '@/lib/permissions/server';
import { hasRmName, seesAll } from '@/lib/permissions/scope-part';
import { feedOrders, lastRuns, loadSettingsFor, loadTechFeed, readMoveOuts, signedIn, toMoveOuts } from '@/lib/compliance-data';
import { todayNY } from '@/lib/dates';
import { INSPECTION_LABEL, actionCounts, addDays, daysBetween, hoursText, needsAction, periodFor, techTable, tenancyText } from '@/lib/compliance-core';
import ReadLine, { NotYet, ReadFailed } from '@/components/compliance/ReadLine';
import { boardNeeds, loadBoard } from '@/lib/compliance-make-ready-data';
import { loadCases } from '@/lib/compliance-violations-data';
import { stageLabel } from '@/lib/compliance-violations-core';
import {
  Badge, Band, Card, CardFoot, CardHead, Empty, Footnote, Kpi, LinkButton, Page, PageHead, QueueRow, fmtDate, fmtMoney, plural,
} from '@/components/ui';

export const dynamic = 'force-dynamic';

/**
 * Compliance today, the page opened first thing: the move-outs that need someone now (each one
 * opens its record on Move-outs; the list as a whole is one link to Move-outs, filtered), and
 * how the technicians did yesterday. It reads only what it shows: the move-outs of the last 60
 * days and two days of technicians' work.
 */
export default async function ComplianceToday() {
  const sb = await supabaseServer();
  await signedIn(sb);
  const today = todayNY();
  const yesterday = addDays(today, -1);
  /* Someone limited to certain properties sees their move-outs (row level security, and cut down
     again here by Rent Manager location and name) but not the technicians: a ranking is across
     every property's work orders, which their part can't be split from (Technicians is closed to
     them), so it is left out and said in a footnote. */
  const scope = await myScope();
  const limited = !seesAll(scope);
  const p = await myPermissions();
  /* The technicians' part is shown only to someone who may see Technicians (and isn't limited):
     anyone else gets the move-outs alone, never an empty "Technicians yesterday". */
  const techs = !limited && holds(p, 'compliance.today.technicians', 'view');
  const vioOn = holds(p, 'compliance.today.violations', 'view');
  const [settings, runs, read, feed, board, vio] = await Promise.all([
    loadSettingsFor(sb), lastRuns(sb),
    readMoveOuts(sb, { since: addDays(today, -60) }),
    techs ? loadTechFeed(sb, addDays(yesterday, -1)) : Promise.resolve({ n: [], r: [] }),
    // The make-ready board's units that need someone; a board not read yet leaves the card out.
    holds(p, 'compliance.make_ready.board', 'view') ? loadBoard(sb, today, Date.now()).catch(() => null) : Promise.resolve(null),
    // Open violation and Section 8 cases (row level security keeps them to the person's properties).
    vioOn ? loadCases(sb, today, { open: true }).catch(() => null) : Promise.resolve(null),
  ]);
  // A citation to appeal first (its days are few), then late (most late on top), due soon, repairs waiting
  // for a work order, and a call for the re-inspection (owner, Dec 14 2026).
  const vioRows = vio ? [
    ...vio.filter((c) => c.appeal?.state === 'to_file').sort((a, b) => (a.appeal!.due ?? '').localeCompare(b.appeal!.due ?? '')),
    ...vio.filter((c) => c.late).sort((a, b) => b.daysLate - a.daysLate),
    ...vio.filter((c) => !c.late && c.dueSoon).sort((a, b) => (a.due ?? '').localeCompare(b.due ?? '')),
    ...vio.filter((c) => !c.late && !c.dueSoon && c.stage === 'needs_order'),
    ...vio.filter((c) => !c.late && !c.dueSoon && c.stage !== 'needs_order' && c.call),
  ].filter((c, i, all) => all.indexOf(c) === i) : [];
  const abated = vio ? vio.filter((c) => c.kind === 'section8' && c.abated_from) : [];
  const mr = board ? boardNeeds(board.units) : null;
  const mrRows = mr ? [
    ...mr.movedIn.map((u) => ({ u, f: 'moved_in' as const })),
    ...mr.noItems.filter((u) => !mr.movedIn.includes(u)).map((u) => ({ u, f: 'no_items' as const })),
    ...mr.late.filter((u) => !mr.movedIn.includes(u) && !mr.noItems.includes(u)).map((u) => ({ u, f: 'late' as const })),
  ] : [];
  const raw = limited ? { ...read, rows: read.rows.filter((r) => hasRmName(scope, r.location_id, r.property)) } : read;
  const canRefresh = holds(p, 'compliance.today_refresh', 'allow');
  const head = (
    <PageHead title="Compliance today"
      lede={<>Every move-out needs its inspection in AppWork, assigned to a technician and done within {plural(settings.inspect_days, 'day')}.
        {limited ? ' Here: what needs someone now at your properties.' : techs ? ' Here: what needs someone now, and how the technicians did yesterday.' : ' Here: what needs someone now.'}</>}
      actions={<ReadLine good={runs.good} last={runs.last} canRefresh={canRefresh} />} />
  );
  if (!runs.good) return <Page template="dashboard">{head}<NotYet canRefresh={canRefresh} error={runs.last?.error} /></Page>;

  const mos = toMoveOuts(raw, today, settings.inspect_days);
  const tech = techTable(feedOrders(feed), periodFor('day', yesterday), today,
    { openLimit: settings.open_limit, staleDays: settings.stale_days, minToRank: settings.min_to_rank, exclude: settings.exclude_techs });
  // The same 60 days as the Move-outs page opens on, so the counts agree.
  const moved = mos.filter((m) => m.move_out <= today && m.move_out >= addDays(today, -60));
  const rank = { late: 0, act: 1, watch: 2, ok: 3 };
  // A unit let again is past the inspection question.
  // The one rule for "needs action" (lib/compliance-core), as Move-outs, the menu and Home count it.
  const act = moved.filter((m) => needsAction(m, today))
    .sort((a, b) => rank[a.status.urgency] - rank[b.status.urgency] || a.move_out.localeCompare(b.move_out));
  const coming = mos.filter((m) => m.move_out > today && m.move_out <= addDays(today, 14) && !m.inspection).sort((a, b) => a.move_out.localeCompare(b.move_out));
  const yMoved = mos.filter((m) => m.move_out === yesterday);
  const left = moved.filter((m) => !m.transfer);
  const early = left.filter((m) => m.months != null && m.months < 12).sort((a, b) => (a.months ?? 0) - (b.months ?? 0));
  const flagged = tech.filter((r) => r.flags.length);
  const top = tech.filter((r) => r.rank != null).slice(0, 5);
  // With nobody ranked, the technicians with too much open work are who to look at: most open first.
  const worst = top.length ? [] : [...flagged].sort((a, b) => b.open - a.open).slice(0, 5);
  // Why they need action, counted by the same rule as the list (said once on this page; the menu has the total too).
  const why = actionCounts(moved, today);
  const done = tech.reduce((a, r) => a + r.completed, 0);
  const hours = tech.reduce((a, r) => a + (r.hours ?? 0), 0);
  const earlyPct = left.length ? (early.length / left.length) * 100 : 0;
  const SHOW = 10;
  const place = (m: { property: string; unit: string | null }) => `${m.property}${m.unit ? `\u00a0· ${m.unit}` : ''}`;

  return (
    <Page template="dashboard">
      {head}
      <ReadFailed good={runs.good} last={runs.last} />
      <div className="n-dash">
        {/* The move-outs that need action take the whole work column; the technicians come under
            them. Side by side, the queue had half the room beside a card that is often empty (CMP-14). */}
        <div>
          <Card aria-label="Move-outs that need action">
            <CardHead title={act.length ? 'Move-outs that need action' : 'No move-out needs action'}
              sub={act.length
                ? <>{act.length} in the last 60 days: {why.none} not in AppWork&nbsp;· {why.unassigned} not assigned&nbsp;· {why.overdue} overdue. Most behind first; units let again are left out.</>
                : 'Last 60 days. Units let again are left out.'}
              actions={act.length > 0 ? <LinkButton href="/compliance/move-outs?show=action" size="sm">Open the list on Move-outs</LinkButton> : null} />
            {act.length === 0
              ? <Empty ok title="Every move-out followed the process">Each move-out of the last 60 days has its inspection in AppWork, assigned and on time.</Empty>
              : act.slice(0, SHOW).map((m) => (
                <QueueRow key={m.key} state={m.status.urgency === 'late' ? 'blocked' : 'attention'}
                  title={place(m)}
                  line={<>{INSPECTION_LABEL[m.status.state]}{m.inspection?.assigned_to ? ` (${m.inspection.assigned_to})` : ''}</>}
                  where={[m.tenant, `moved out ${fmtDate(m.move_out)}`]}
                  badge={m.status.overdue > 0 ? <Badge tone="stop">{plural(m.status.overdue, 'day')} overdue</Badge>
                    : <Badge tone="warn">due {fmtDate(m.status.dueBy, { year: false })}</Badge>}
                  href={`/compliance/move-outs?open=${m.key}`} go="Open" />
              ))}
            {coming.length > 0 && <>
              <Band>Moving out in the next 14 days with no inspection in AppWork yet</Band>
              {coming.slice(0, 6).map((m) => (
                <QueueRow key={m.key} state="todo" title={place(m)} line={m.tenant}
                  badge={<Badge>moves out {fmtDate(m.move_out, { year: false })}, in {plural(daysBetween(today, m.move_out), 'day')}</Badge>}
                  href={`/compliance/move-outs?open=${m.key}`} go="Open" />
              ))}
            </>}
            {act.length > SHOW && <CardFoot><span className="n-sub">{act.length - SHOW} more not shown here.</span>
              <Link href="/compliance/move-outs?show=action" className="n-link arrow">See all {act.length} on Move-outs</Link></CardFoot>}
          </Card>

          {mr && board!.units.length > 0 && <Card aria-label="Make-ready board">
            <CardHead title={mrRows.length ? `${plural(mrRows.length, 'unit')} on the make-ready board need someone` : 'Nothing on the make-ready board needs someone'}
              sub="Moved in with work still open, no items 24 hours after the inspection, or behind schedule."
              actions={<LinkButton href="/compliance/make-ready" size="sm">Open the board</LinkButton>} />
            {mrRows.length === 0
              ? <Empty ok title="Every unit is on track">Each inspected unit has its items in AppWork and nothing is behind.</Empty>
              : mrRows.slice(0, SHOW).map(({ u, f }) => {
                const flag = u.flags.find((x) => x.key === f)!;
                return <QueueRow key={u.plan.id} state="blocked" title={u.plan.unit_label} line={flag.line}
                  where={[u.card?.property_name ?? 'Not on AppWork’s board']} badge={<Badge tone="stop">{flag.label}</Badge>}
                  href={`/compliance/make-ready?open=${u.plan.id}`} go="Open" />;
              })}
            {mrRows.length > SHOW && <CardFoot><span className="n-sub">{mrRows.length - SHOW} more not shown here.</span>
              <Link href="/compliance/make-ready" className="n-link arrow">See them on the board</Link></CardFoot>}
          </Card>}

          {vio && <Card aria-label="Violations and Section 8">
            <CardHead title={vioRows.length ? `${plural(vioRows.length, 'violation case')} need${vioRows.length === 1 ? 's' : ''} someone` : 'No violation case needs someone'}
              sub={`${plural(vio.length, 'open case')}: city violations and Section 8 failed inspections. Late, due soon, waiting for a work order, a call for the re-inspection, or a citation to appeal.`}
              actions={<LinkButton href="/compliance/violations" size="sm">Open Violations</LinkButton>} />
            {vioRows.length === 0
              ? <Empty ok title="Every case is on track">{vio.length ? 'No case is late, due soon, waiting for a work order or a call, and no citation needs an appeal.' : 'No open cases.'}</Empty>
              : vioRows.slice(0, SHOW).map((c) => (
                <QueueRow key={c.id} state={c.late || c.appeal?.state === 'to_file' ? 'blocked' : 'attention'} title={c.place}
                  line={<>{c.appeal?.state === 'to_file' ? `Cited, work not finished: appeal by ${fmtDate(c.appeal.due, { year: false })}`
                    : c.call ? (c.call.why === 'again' ? 'Called, no date yet: call again' : c.kind === 'section8' ? 'Call the agency for the re-inspection' : 'Call the inspector for the re-inspection')
                    : <>{stageLabel(c.stage)}{c.assigned ? ` (${c.assigned})` : ''}</>}</>}
                  where={[c.title]}
                  badge={c.appeal?.state === 'to_file' ? <Badge tone="stop">Appeal</Badge> : c.late ? <Badge tone="stop">{plural(c.daysLate, 'day')} late</Badge>
                    : c.dueSoon && c.due ? <Badge tone="warn">due {fmtDate(c.due, { year: false })}</Badge> : c.stage === 'needs_order' ? <Badge tone="warn">No work order</Badge> : <Badge tone="warn">Call</Badge>}
                  href={`/compliance/violations/${c.id}`} go="Open" />
              ))}
            {vioRows.length > SHOW && <CardFoot><span className="n-sub">{vioRows.length - SHOW} more not shown here.</span>
              <Link href="/compliance/violations?show=late" className="n-link arrow">See them on Violations</Link></CardFoot>}
          </Card>}

          {techs && <Card aria-label="Technicians yesterday">
            <CardHead title="Technicians yesterday"
              sub={<>{plural(done, 'job')} done{flagged.length && top.length ? `\u00a0· ${plural(flagged.length, 'technician')} with too much open work` : ''}</>}
              actions={<LinkButton href="/compliance/technicians" size="sm">Every technician</LinkButton>} />
            {top.length === 0 && <Empty title="Nobody ranked yesterday">Nobody completed {plural(settings.min_to_rank, 'job')} or more yesterday (work orders and inspections), the fewest to be ranked.</Empty>}
            {worst.length > 0 && <>
              <Band>{plural(flagged.length, 'technician')} with too much open work{flagged.length > worst.length ? `, the ${worst.length} with the most` : ''}</Band>
              {worst.map((r) => (
                <QueueRow key={r.name} state="attention" title={r.name}
                  line={<>{plural(r.completed, 'job')} done yesterday{r.oldestOpenDays != null && <>&nbsp;· the oldest open for {plural(r.oldestOpenDays, 'day')}</>}</>}
                  badge={<Badge tone={r.open > settings.open_limit ? 'stop' : 'warn'}>{r.open} open now</Badge>}
                  href={`/compliance/technicians?open=${encodeURIComponent(r.name)}`} go="Open" />
              ))}
            </>}
            {top.length > 0 && top.map((r) => (
                <QueueRow key={r.name} state="todo" count={r.rank ?? undefined}
                  title={<>{r.name}{r.flags.length > 0 && <> <Badge tone="stop">Flagged</Badge></>}</>}
                  line={<>{plural(r.completed, 'job')} done&nbsp;· tenants waited {hoursText(r.leadHours)} typically&nbsp;· {r.hours != null ? `${r.hours.toFixed(1)} h` : 'no hours'} on jobs</>}
                  badge={<Badge tone={r.open > settings.open_limit ? 'stop' : r.openOver ? 'warn' : 'neutral'}>{r.open} open now</Badge>}
                  href={`/compliance/technicians?open=${encodeURIComponent(r.name)}`} go="Open" />
              ))}
          </Card>}
        </div>

        <div>
          <Kpi label="Moved out yesterday" value={yMoved.length}
            sub={yMoved.length === 0 ? 'Nobody moved out yesterday.' : (() => {
              const k = yMoved.filter((m) => m.inspection).length;
              return `${k} of ${yMoved.length} already ${k === 1 ? 'has its' : 'have their'} inspection in AppWork.`;
            })()} />
          {techs && <Kpi label="Jobs done yesterday" value={done}
            sub={<>Work orders and inspections, all technicians; {hours.toFixed(1)} hours on jobs (Start to Complete in AppWork). <Link className="n-link arrow" href="/compliance/technicians">Technicians</Link></>} />}
          {vio && abated.length > 0 && <Kpi label="Section 8 payments abated" value={abated.length}
            sub={<>Not paid so far: {fmtMoney(abated.reduce((s, c) => s + c.hap_lost_cents, 0) / 100)}. <Link className="n-link arrow" href="/compliance/violations?kind=section8&show=abated">The units</Link></>} />}
          <Kpi label="Left within a year&nbsp;· last 60 days" value={early.length}
            meter={earlyPct}
            sub={<>{early.length
              ? `Of ${left.length} who moved out (${Math.round(earlyPct)}%). Shortest: ${early.slice(0, 3).map((m) => `${m.tenant} (${tenancyText(m.months)})`).join('; ')}. `
              : left.length ? `None of the ${left.length} who moved out left within a year. ` : 'Nobody moved out in the last 60 days. '}
              <Link className="n-link arrow" href="/compliance/move-outs?tab=why">Why they left</Link></>} />
        </div>
      </div>
      {limited && <Footnote>You are limited to certain properties, so this page shows your properties’ move-outs only. How the
        technicians did is left out: their ranking and hours are across every property’s work orders and can’t be split by property.</Footnote>}
    </Page>
  );
}
