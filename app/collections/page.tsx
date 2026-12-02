import Link from 'next/link';
import { supabaseServer } from '@/lib/supabase/server';
import { loadSettings } from '@/lib/collections-run';
import { holds, myPermissions } from '@/lib/permissions/server';
import TodayRefresh from '@/components/collections/TodayRefresh';
import { caseAsSeen, seesBalances } from '@/lib/collections-parts';
import { Hidden } from '@/components/Hidden';
import {
  NTQ_STAGES, STAGES, casesToday, expiresOn, todayNY, daysBetween, courtStatus, withAttorney, EVICTION_LOW_BALANCE, EVICTION_WARN_DAYS,
} from '@/lib/collections';
import {
  Badge, Band, Card, CardBody, CardHead, Disclosure, Empty, Kpi, Mark, Page, PageHead, QueueRow, fmtDate, fmtDateTime, fmtMoney, plural,
} from '@/components/ui';

/** How many rows of a group the queue shows before folding the rest. */
const FIRST = 8;

export const dynamic = 'force-dynamic';

const HOW = [
  ['The 15th', 'Rent Manager is read by itself. Everyone owing more than a month’s rent (no Section 8) is listed with their payments, notes and a suggestion.'],
  ['Decide', 'NTQ, wait until a date, or skip. A wait comes back by itself on its date, with fresh figures.'],
  ['NTQ', 'Issued in Rent Manager the moment it is approved, and the letter is made here. Print it, sign it, send it to the marshal, then upload the served copy.'],
  ['3 days before quit', 'The call list goes to the supervisor by itself. PMs call and log every attempt in Rent Manager.'],
  ['Quit day', 'Calls, texts and emails are audited from the notes; the balance is checked. You decide: attorney, hold, or close.'],
  ['Attorney and court', 'File checklist, U&O changes, then each court milestone with the next follow-up date worked out for you.'],
];

/**
 * Collections today: what needs a person today, most urgent first, each with the way to
 * it; beside it, the month's figures. Everything else is running on its own.
 */
export default async function CollectionsToday() {
  const sb = await supabaseServer();
  const today = todayNY();
  const s = await loadSettings(sb);
  const [{ data: cases }, { data: latest }] = await Promise.all([
    sb.from('collections_cases_seen').select('*').eq('status', 'open'),
    sb.from('collections_cycles').select('id, month, pulled_at').order('month', { ascending: false }).limit(2),
  ]);
  // The latest month's runs: the 15th's review and the Section 8 run.
  const cycles = (latest ?? []).filter((c: any) => c.month === latest?.[0]?.month);
  const cycle = cycles[0] ?? null;
  const { data: reviews } = cycles.length
    ? await sb.from('collections_reviews').select('id, decision, in_case, left_on').in('cycle_id', cycles.map((c: any) => c.id))
    : { data: [] as any[] };

  /* What needs a person today, sorted by the one function the menu and Home count with
     (lib/collections casesToday), so the three say the same number (SH-01). */
  /* Today shows balances with its own Totals part (owner's rule 2), and whether a tenant's SSN and
     date of birth are on file only with Cases › Tenant identity (owner, Nov 2026), cut on the server. */
  const p = await myPermissions();
  // The newest read of the open cases from Rent Manager: the morning's, or the last one asked for.
  const readAt = ((cases ?? []) as any[]).map((c) => c.refreshed_at).filter(Boolean).sort().pop() ?? null;
  const asToday = { ...p, 'collections.cases.balances': p['collections.today.totals'] ?? 'none' };
  const seen = ((cases ?? []) as any[]).map((c) => caseAsSeen(c, asToday));
  const { open, stipDue, overdue, dueToday, expiring, evictionLow, needs: caseNeeds, late: lateCount } = casesToday(seen, s, today);
  const toDecide = (reviews ?? []).filter((r: any) => !r.decision && !r.in_case && !r.left_on).length;

  // Where every case is: the NTQ stages, then each court status (the register's own words).
  const COURT_STATUSES = ['Sent to attorney', 'Filed WSC', 'Return date', 'Court', 'Default Judgment', 'Judgment', 'Stipulation', 'Execution', 'Motion to open', 'Eviction date'];
  const counts = new Map<string, number>();
  for (const x of open) {
    const k = withAttorney(x.c) ? `court:${courtStatus(x.c.sent_attorney_on, x.c.court ?? {}, null)}` : `ntq:${x.st}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const ntqTotal = NTQ_STAGES.reduce((a, k) => a + (counts.get(`ntq:${k}`) ?? 0), 0);
  const legalTotal = COURT_STATUSES.reduce((a, k) => a + (counts.get(`court:${k}`) ?? 0), 0);
  const real = open.filter((x) => !x.c.is_test);
  const owed = real.reduce((a, x) => a + Math.round(Number(x.c.owed_now ?? x.c.balance_at_ntq ?? 0) * 100), 0) / 100;

  // Where and who, on its own line under the instruction: the unit, its PM (from Rent Manager), the stage.
  const where = (c: any) => [`${c.property_short ?? ''} ${c.unit ?? ''}`.trim(), c.manager_name ?? 'No PM', c.sent_attorney_on ? 'Legal' : 'NTQ'];
  const href = (c: any) => c.sent_attorney_on ? `/collections/court/${c.id}` : `/collections/cases/${c.id}`;
  const lateBy = (d: string | null) => { const n = d ? daysBetween(d, today) : 0; return n > 0 ? <Badge tone="stop">{n} day{n === 1 ? '' : 's'} late</Badge> : <Badge tone="stop">Late</Badge>; };
  const needs = caseNeeds + (toDecide ? 1 : 0);
  /* Each group: its title, its rows, and the sentence every row in it shares, said once under the
     group's band instead of on each of twenty rows (the visual sweep, Nov 18 2026). A row keeps
     only what is its own: the step, the balance, which of the SSN or date of birth is missing. */
  const pulled = cycle?.pulled_at ? `Read from Rent Manager ${fmtDateTime(cycle.pulled_at)}.` : 'Not read from Rent Manager yet.';
  const groups: Array<[string, React.ReactNode[], string?]> = ([
    ['Overdue', overdue.map(({ c, n }) => <QueueRow key={`o${c.id}`} state="blocked" title={c.name} line={n.text} where={where(c)} badge={lateBy(n.due)} href={href(c)} go="Open the case" />)],
    ['Stipulation payments missed', stipDue.map(({ c, n }) => <QueueRow key={`s${c.id}`} state="blocked" title={c.name}
      line={n.text} where={where(c)} badge={lateBy(n.due)} href={href(c)} go="Open the case" />),
      'Not in Rent Manager the day after it was due: tell the attorney (non-compliance).'],
    // A paid case is never listed to close: it follows its own step (owner, Nov 2026).
    // Before an eviction on a small balance, a chance to reach the tenant (owner, Nov 30 2026).
    ['Eviction soon, low balance', evictionLow.map(({ c }) => <QueueRow key={`v${c.id}`} state="attention" title={c.name}
      line={`Owes ${fmtMoney(Number(c.owed_now))}. Call the tenant before the eviction goes ahead.`} where={where(c)}
      badge={<Badge tone="warn">Eviction {fmtDate(c.court.eviction_on, { year: false })}</Badge>} href={href(c)} go="Open the case" />),
      `The eviction date is ${EVICTION_WARN_DAYS} business days away or less and the balance is ${fmtMoney(EVICTION_LOW_BALANCE, { whole: true })} or less.`],
    ['Due today', dueToday.map(({ c, n }) => <QueueRow key={`t${c.id}`} state="today" title={c.name} line={n.text} where={where(c)} badge={<Badge tone="warn">Today</Badge>} href={href(c)} go="Open the case" />)],
    ['NTQs running out', expiring.map(({ c }) => <QueueRow key={`e${c.id}`} state="attention" title={c.name}
      where={where(c)} badge={<Badge tone="warn">Runs out {fmtDate(expiresOn(c.served_on, s), { year: false })}</Badge>} href={href(c)} go="Open the case" />),
      'Send each to the attorney before it runs out, or let it go.'],
    // A missing SSN or date of birth is shown on the case and the registers; the PMs fix it from Compliance (owner, Nov 2026).
    ['The monthly review', toDecide ? [<QueueRow key="rv" state="attention" count={toDecide} title={`${plural(toDecide, 'tenant')} to decide`}
      line={`NTQ, attorney intake, wait or skip. ${pulled}`} href="/collections/review" go="Open the review" />] : []],
  ] as Array<[string, React.ReactNode[], string?]>).filter(([, rows]) => rows.length > 0);

  const stageRow = (label: string, n: number, link: string) => (
    <Link key={label} href={link} className="n-row between" aria-label={`${label}: ${n}`}>
      <span>{label}</span><span className={n ? 'n-tabular n-strong' : 'n-tabular n-muted'}>{n}</span></Link>);

  return (
    <Page template="dashboard">
      <PageHead title="Collections today"
        lede={needs === 0 ? 'Nothing needs a person today. Everything else is running on its own.'
          : <><strong>{plural(needs, 'thing needs', 'things need')} a person today</strong>{lateCount ? `; ${lateCount} ${lateCount === 1 ? 'is' : 'are'} overdue.` : '.'} Everything else is running on its own.</>} />
      {/* Opening Today reads Rent Manager again when its figures are over 15 minutes old (owner, Nov 2026). */}
      <TodayRefresh readAt={readAt} canEdit={holds(p, 'collections.cases', 'edit')} />
      <div className="n-dash">
        <div>
          <Card clip aria-label="Needs a person today">
            <CardHead title="Needs a person today" sub="The most urgent first." />
            {groups.length === 0 ? <Empty ok title="Nothing needs a person today">Every case is on its way; the morning run read Rent Manager.</Empty>
              /* At real volume (45 overdue on live) every row at once made the page 10,000px tall: each group
                 shows its most urgent first and folds the rest under one line, so the next group is in reach. */
              : groups.map(([title, rows, note]) => <div key={title}><Band><span className="n-block">{title}&nbsp;· {rows.length}</span>
                  {note && <span className="n-block n-regular">{note}</span>}</Band>{rows.slice(0, FIRST)}
                  {rows.length > FIRST && <Disclosure row summary={`Show ${rows.length - FIRST} more`}>{rows.slice(FIRST)}</Disclosure>}</div>)}
          </Card>
          <Disclosure summary="How collections runs, from the 15th to court">
            <ol className="n-numbered">
              {HOW.map(([t, w], i) => <li key={t}><Mark state="todo">{i + 1}</Mark><span><b>{t}.</b> {w}</span></li>)}
            </ol>
            <p className="n-footnote">The portal never contacts a tenant. It changes Rent Manager only through the steps shown on each case (issuing, the attorney ledger, putting it back, closing), and every change is logged on the case.</p>
          </Disclosure>
        </div>
        {/* No "Open cases" heading over the figures: each figure names itself (owner, Nov 26 2026). */}
        <aside className="n-stack" aria-label="Open cases">
          {seesBalances(asToday)
            ? <Kpi label="Owed on open cases" value={fmtMoney(owed, { whole: true })} sub={<><span className="n-tabular">{fmtMoney(owed)}</span> across {plural(real.length, 'case')}, test cases left out</>} />
            : <Kpi label="Owed on open cases" value={<Hidden />} sub={`${plural(real.length, 'case')}, test cases left out`} />}
          {cycle && <Kpi label="This month’s review" value={toDecide}
            sub={`${toDecide ? 'to decide' : 'all decided'}\u00a0· ${cycle.pulled_at ? `read ${fmtDateTime(cycle.pulled_at)}` : 'not read yet'}`} />}
          {/* Beside the queue, not under it: at real volume the queue is long and this sat a screen below it
              (the visual sweep). Its two headed lists carry the NTQ and legal totals and open each register. */}
          <Card>
            <CardHead title="Where the open cases are" sub="Each opens its register at that stage." />
            <CardBody>
              <div className="n-stack">
                <div className="n-stack tight">
                  <Link href="/collections/cases" className="n-row between n-strong"><span>NTQ cases</span><span className="n-tabular">{ntqTotal}</span></Link>
                  {NTQ_STAGES.map((k) => stageRow(STAGES.find((x) => x.key === k)?.label ?? k, counts.get(`ntq:${k}`) ?? 0, `/collections/cases?stage=${k}`))}
                </div>
                <div className="n-stack tight">
                  <Link href="/collections/court" className="n-row between n-strong"><span>Legal cases</span><span className="n-tabular">{legalTotal}</span></Link>
                  {COURT_STATUSES.map((k) => stageRow(k, counts.get(`court:${k}`) ?? 0, `/collections/court?status=${encodeURIComponent(k)}`))}
                </div>
              </div>
            </CardBody>
          </Card>
        </aside>
      </div>
    </Page>
  );
}
