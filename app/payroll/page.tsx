import { openLine } from '@/lib/payroll-review-counts';
import { after } from 'next/server';
import Link from 'next/link';
import { audienceOf, stored, warmRun } from '@/lib/payroll-cache';
import { supabaseServer } from '@/lib/supabase/server';
import { showRate, day, periodLabel, todayISO,
  type RateKind, type Rate, type RunType, type Period } from '@/lib/payroll';
import { GUIDE_STEPS, STEP_COUNT } from '@/lib/payroll-steps';
import { tableReader } from '@/lib/permissions/pay-reader';
import { holds, myPermissions } from '@/lib/permissions/server';
import { stripColumns, hideTypedRows } from '@/lib/permissions/redact';
import { Hidden, WithHidden } from '@/components/Hidden';
import { schedulerLook } from '@/lib/scheduler-calls';
import { schedulerHealth } from '@/lib/scheduler-health';
import { PART_LEDE, runsPart } from '@/lib/payroll-part';
import RunList from './runs/RunList';
import {
  Alert, Badge, Card, CardBody, CardHead, Count, DL, Empty, Figures, Fold, Icon, Issue, Issues, LinkButton, Mark, Page, PageHead, QueueRow, fmtDateTime,
} from '@/components/ui';
import { lateRuns } from '@/lib/next-processing';
import { todayNY } from '@/lib/dates';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

type Issue = { tone: 'stop' | 'warn' | 'info'; text: React.ReactNode; href: string; go: string };
/** The approval is a stall after this long: payroll is done in one day, in one go (owner, Nov 2026). */
// One threshold for the page and the Overseer's stall email (lib/payroll-stalls).
import { APPROVAL_STALL_H } from '@/lib/payroll-stalls';
const since = (iso: string) => {
  const h = Math.floor((Date.now() - Date.parse(iso)) / 3600_000);
  return h >= 24 ? `${Math.floor(h / 24)} day${Math.floor(h / 24) === 1 ? '' : 's'}` : `${h} hour${h === 1 ? '' : 's'}`;
};

export const dynamic = 'force-dynamic';

/** Where the figures come from. */
const SOURCES = [
  { what: 'Time cards, people, rates and checks', from: 'The Fingercheck API, read every weekday at 7:00 AM (read only)' },
  { what: 'The exact pay before it is processed', from: 'The Preview register, exported from Fingercheck at Payroll Entry (Step 5)' },
  { what: 'Who is in the retirement plan, and at what rate', from: 'The MyCTSavings export, uploaded each run (Step 4)' },
  { what: 'The bills to owners', from: 'Posted to Rent Manager from the run (Step 9): a new bill or charge, nothing else' },
  { what: 'Properties, codes, who covers what, rates', from: 'Setup, set once and dated, so a past run keeps its own' },
];

/** The rate tiles, in the three groups they apply to. */
const RATE_GROUPS: [string, string[]][] = [
  ['Contractors', ['employer_tax_pct', 'management_fee_pct', 'workers_comp_hourly', 'ot_multiplier', 'ot_threshold_hours', 'week_starts_on']],
  ['Payroll departments', ['head_maintenance_per_unit', 'wc_departments', 'wc_managers']],
  ['Time-card rules', ['punch_day_start', 'punch_day_end', 'punch_grace_minutes']],
];

export default async function PayrollHome() {
  const sb = await supabaseServer();
  /* Someone limited to certain properties: the overview shows setup, rates and every run's steps,
     none of which is their part. They get the runs, each opening to its bills to their properties. */
  const part = await runsPart(sb);
  if (part) {
    const { data: types } = await sb.from('payroll_run_types').select('*').eq('active', true).order('sort_order');
    return <RunList runs={part} types={types ?? []} periods={[]} lede={PART_LEDE} />;
  }
  const today = todayISO();
  /* A rate's value is a field of its own, and the rates table is readable with one's own
     session only with it: read for anyone else who may see Setup, and stripped below. */
  // The rates in force are the overview's own part (owner's rule 2), not Payroll setup's.
  /* What doesn't depend on anything else is asked at once (owner, Dec 16 2026: "Make sure all pages load quick"): the
     open runs, who is looking, the scheduler and the person's permissions were each a wait of their own, one after another. */
  const [rateReader, { data: openRuns }, audience, look, permsNow] = await Promise.all([
    tableReader(sb, 'payroll_rates', 'payroll.overview.rates'),
    sb.from('payroll_runs').select('id, payroll_periods(starts_on, ends_on)').eq('run_type', 'regular').eq('input_source', 'api').neq('status', 'closed'),
    audienceOf(sb), schedulerLook(sb), myPermissions(),
  ]);
  /* The periods are dates only, readable by anyone who may see Payroll; their typed notes are in
     payroll_period_notes, which this page doesn't read. */
  const pdb = sb;

  const [props, ents, gl, blds, kindsR, ratesR, runTypesR, periodsR, runsR] = await Promise.all([
    // The one property foundation (docs/property-foundation-plan.md), never properties read by hand.
    loadPropertyFoundation(sb),
    sb.from('entities').select('id', { count: 'exact', head: true }).eq('active', true),
    sb.from('gl_accounts').select('id', { count: 'exact', head: true }).eq('active', true),
    sb.from('buildings').select('id', { count: 'exact', head: true }).eq('active', true),
    sb.from('payroll_rate_kinds').select('*').eq('active', true).order('sort_order'),
    rateReader.db.from('payroll_rates').select('*').lte('effective_from', today)
      .order('effective_from', { ascending: false }),
    sb.from('payroll_run_types').select('*').eq('active', true).order('sort_order'),
    pdb.from('payroll_periods').select('*').order('starts_on', { ascending: false }).limit(200),
    /* Closed and open are the runs' own word, never the calendar's: a period that has ended
       can still have its run open, and its processing date still to come. */
    /* The newest 400 runs: with no order a capped read could leave out an open run once there
       are more than 400 (about ten years of runs at today's pace); newest first never does. */
    pdb.from('payroll_runs').select('id, run_type, status, closed_at, payroll_periods(*)')
      .order('created_at', { ascending: false }).limit(400),
  ]);

  /* Each open contractors & payroll run, and the one thing to do on it now. The card reads
     the run's stored state and never works the run out here: a stale copy is refreshed
     after this page has gone out, and the run page itself always reads a fresh one. */
  /* Management by exception: each open run says one line when it is on course, and grows only
     when it is not — a stalled approval, prep still open after Friday, open exceptions, a skipped
     step and its reason. Everything is read from the run's stored state, never worked out here. */
  const nows = (await Promise.all((openRuns ?? []).map(async (r: any) => {
    const s = audience ? await stored<any>('guide', r.id, audience) : null;
    if (audience === 'admin' && !s?.fresh) after(() => warmRun(r.id).catch(() => null));
    const g = s?.value;
    const base = `/payroll/runs/${r.id}`;
    if (!g) return { id: r.id, title: periodLabel(r.payroll_periods), step: null, processBy: null, issues: [] as Issue[], doneN: 0, of: STEP_COUNT, waitingOn: null };
    const step = g.steps.find((x: any) => x.key === g.currentKey);
    const issues: Issue[] = [];
    const link = g.steps.find((x: any) => x.key === 'tovi')?.data?.link;
    if (link?.sentAt && !link.answeredAt && !link.stale && Date.now() - Date.parse(link.sentAt) > APPROVAL_STALL_H * 3600_000) {
      issues.push({ tone: 'warn', text: `The approval has been waiting ${since(link.sentAt)} (sent ${fmtDateTime(link.sentAt)})`, href: `${base}?step=tovi`, go: 'Open Step 7' });
    }
    /* Prep is due by the Friday before payroll Monday: the period's last working day. */
    const ends = r.payroll_periods?.ends_on as string | undefined;
    const friday = ends ? new Date(Date.parse(`${ends}T12:00:00Z`) - 86400000).toISOString().slice(0, 10) : null;
    const prepLeft = g.steps.filter((x: any) => g.phases?.[0]?.steps?.includes(x.key) && !['done', 'skipped'].includes(x.status));
    if (friday && today > friday && prepLeft.length) {
      issues.push({ tone: 'warn', text: `Prep was due by Friday, ${day(friday)}, and ${prepLeft.length} step${prepLeft.length === 1 ? ' is' : 's are'} still open: ${prepLeft.map((x: any) => x.title).join(', ')}`,
        href: `${base}?step=${prepLeft[0].key}`, go: 'Open the step' });
    }
    const review = g.steps.find((x: any) => x.key === 'review');
    /* The same count as Step 2 and the review page (lib/payroll-review-counts), said with its parts. */
    const counts = review?.data?.counts;
    if (Number(counts?.open ?? 0) > 0) {
      issues.push({ tone: 'info', text: `Time-card exceptions: ${openLine(counts)}`, href: `${base}?step=review`, go: 'Open the review' });
    }
    /* What the portal could not do on its own for the run (a pull refused, an email that did not go), said
       here too: the scheduler's health line only sees whether its calls were answered, not what failed inside. */
    for (const b of (g.background ?? []) as any[]) {
      issues.push({ tone: b.tone === 'stop' ? 'stop' : 'warn', text: <WithHidden text={b.text} />, href: b.fix?.href ?? base, go: b.fix?.label ?? 'Open the run' });
    }
    for (const x of g.steps.filter((x: any) => x.override)) {
      issues.push({ tone: 'info', text: <>Skipped “{x.title}” — {x.override.by ?? 'someone'}, {fmtDateTime(x.override.at)}: “<WithHidden text={x.override.reason} />”</>,
        href: `${base}?step=${x.key}`, go: 'See the step' });
    }
    const doneN = g.steps.filter((x: any) => ['done', 'skipped'].includes(x.status)).length;
    return { id: g.runId, title: g.title, step, processBy: g.header.processBy, issues, doneN, of: g.steps.length, waitingOn: g.header.waitingOn as string | null };
  })));
  // The scheduler's fix is for someone who can change the settings; anyone else is told it is in hand.
  const mayFixScheduler = holds(permsNow, 'payroll.setup', 'edit');
  const health = look ? schedulerHealth(look) : null;
  const issuesOff = nows.reduce((t, n) => t + n.issues.filter((i) => i.tone !== 'info').length, 0) + (health?.bad ? 1 : 0);

  const kinds = (kindsR.data ?? []) as RateKind[];
  // A rate's value is a field of its own: someone without it sees the tiles say Hidden.
  const rates = hideTypedRows(stripColumns((ratesR.data ?? []) as Rate[], 'payroll_rates', rateReader.perms), rateReader.perms);
  const runTypes = (runTypesR.data ?? []) as RunType[];
  const periods = (periodsR.data ?? []) as Period[];
  // A run whose period can't be read is left out of the lists rather than break the page.
  const allRuns = ((runsR.data ?? []) as any[]).filter((r) => r.payroll_periods);

  /* A run past its process date is late here as on Home and in the menu (lib/next-processing), of
     every kind and source: never "on track" (SH-01, PAY-06). One on a step card says so on its card;
     any other is listed on its own below. */
  // New York's day, as Home and the menu count it (todayISO above is the server's clock).
  const late = lateRuns(allRuns, todayNY());
  const lateOf = new Map(late.map((r) => [r.id, r.late]));
  const lateText = (r: any) => `${periodLabel(r.payroll_periods)} is ${r.late} day${r.late === 1 ? '' : 's'} past its process date, ${day(r.payroll_periods.process_on)}`;
  for (const n of nows) {
    const r = late.find((x) => x.id === n.id);
    /* On the run's own card the card's title already names the period: the line says only how late. */
    if (r) n.issues.unshift({ tone: 'stop', text: `${r.late} day${r.late === 1 ? '' : 's'} past its process date, ${day(r.payroll_periods.process_on)}`, href: `/payroll/runs/${r.id}`, go: 'Open the run' });
  }
  const lateElsewhere = late.filter((r) => !nows.some((n) => n.id === r.id));
  /* The pay calendar has run out (lib/payroll-next-run says so only to the watcher's log): the last period
     of a kind has its run and its process day is past, and there is no period after it. Nothing opens by
     itself then, so "The next one opens by itself" would not be true. */
  const calendarOut = runTypes.map((rt) => {
    const mine = periods.filter((p) => p.run_type === rt.key).sort((a, b) => a.ends_on.localeCompare(b.ends_on));
    const last = mine[mine.length - 1];
    return last && allRuns.some((r) => r.payroll_periods?.id === last.id) && last.process_on < todayNY() ? { rt, last } : null;
  }).filter(Boolean) as { rt: RunType; last: Period }[];
  const offCourse = issuesOff + late.length;

  // The first row for a kind is the one in force, because the query is already
  // filtered to dates on or before today and sorted newest first.
  const inForce = (key: string) => rates.find((r) => r.kind_key === key) ?? null;

  /* Every other open run, soonest to process first: the side list beside the work. A run that
     already has its card or its late row in the main column is not listed again (a run said once). */
  const shown = new Set([...nows.map((n) => n.id), ...lateElsewhere.map((r) => r.id)]);
  const openList = allRuns.filter((r) => r.status !== 'closed' && !shown.has(r.id))
    // A run whose period cannot be read sorts last instead of breaking the page.
    .sort((a, b) => String(a.payroll_periods?.process_on ?? '9999').localeCompare(String(b.payroll_periods?.process_on ?? '9999')));
  const typeLabel = (k: string) => runTypes.find((t) => t.key === k)?.label ?? k;

  const shared = [
    { v: props.properties.filter((x) => x.active).length, label: 'Properties', sub: 'Named once, for both modules' },
    { v: blds.count ?? 0,  label: 'Buildings',  sub: 'Where the units are counted' },
    { v: ents.count ?? 0,  label: 'Entities',   sub: 'The LLCs bills are raised against' },
    { v: gl.count ?? 0,    label: 'GL accounts', sub: 'Where a cost posts in Rent Manager' },
  ];

  return (
    <Page template="dashboard">
      <PageHead title={offCourse ? `${offCourse} thing${offCourse === 1 ? ' needs' : 's need'} a look` : nows.length ? 'Payroll is on track' : 'No run open right now'}
        lede={offCourse ? 'Each is marked below in its run, with the way to it.' : nows.length ? 'Nothing needs you. The run’s next step is below.'
          : 'Runs open by themselves before payroll day, and are filled by the 7:00 AM weekday pull from Fingercheck.'} />

      {health?.bad && (
        <Alert tone="warn" title={`${health.label}.`} action={{ href: '/payroll/setup#diagnostics', label: 'The scheduler’s calls' }}>
          {health.warning} {mayFixScheduler ? health.fix : 'Tell whoever looks after the portal.'}
        </Alert>
      )}

      {/* Two columns only when there is an open run to list beside the work; otherwise one, at the reading width. */}
      <div className={openList.length > 0 ? 'n-dash' : 'n-dash solo'}>
      <div>
      {nows.map((n) => (
        <Card key={n.id} clip>
          {/* The rows under the head are the ways into the run (its step, or each thing to look at),
              so the head carries no button of its own: one way to open the run, not two. */}
          <CardHead title={<>Contractors &amp; payroll, {n.title}</>}
            sub={n.step || n.waitingOn || n.processBy ? <>{n.step ? <>Step {n.step.n} of {n.of}&nbsp;· {n.step.title}</> : null}
              {n.waitingOn ? `${n.step ? '\u00a0· ' : ''}waiting on ${n.waitingOn}` : ''}{n.processBy ? `${n.step || n.waitingOn ? '\u00a0· ' : ''}process by ${day(n.processBy)}` : ''}</> : undefined} />
          {/* The progress is known only once the run's guide is stored; until then the head says so
              in words and no empty bar is drawn (PAY-20). */}
          {n.step && (
          <CardBody>
            <div className="n-stack tight">
              <span className="n-sub">{n.doneN} of {n.of} steps done</span>
              <div className="n-progress" role="img" aria-label={`${n.doneN} of ${n.of} steps done`}><span style={{ '--w': `${Math.round((n.doneN / Math.max(n.of, 1)) * 100)}%` } as React.CSSProperties} /></div>
            </div>
          </CardBody>
          )}
          {n.issues.length === 0 && n.step && (
            <QueueRow state="now" title={n.step.title} line={<WithHidden text={n.step.statusText} />} href={`/payroll/runs/${n.id}?step=${n.step.key}`} go="Go to the step" />
          )}
          {n.issues.map((i, k) => (
            <QueueRow key={k} state={i.tone === 'info' ? 'todo' : 'attention'} title={i.text} href={i.href} go={i.go} />
          ))}
          {/* Where the run stands is not stored yet and nothing is wrong with it: one row says so and opens it. */}
          {n.issues.length === 0 && !n.step && (
            <QueueRow state="now" title="Open the run to see where it stands" href={`/payroll/runs/${n.id}`} go="Open the run" />
          )}
        </Card>
      ))}
      {lateElsewhere.length > 0 && (
        <Card aria-label="Runs past their process date">
          <CardHead title="Past the process date" sub="Open runs whose process date has gone by." />
          {lateElsewhere.map((r) => (
            <QueueRow key={r.id} state="attention" title={`${typeLabel(r.run_type)}, ${lateText(r)}`}
              badge={<Badge tone="stop">{r.late} day{r.late === 1 ? '' : 's'} late</Badge>} href={`/payroll/runs/${r.id}`} go="Open the run" />
          ))}
        </Card>
      )}
      {calendarOut.length > 0 && (
        <Issues title="The pay calendar has run out">
          {calendarOut.map(({ rt, last }) => (
            <Issue key={rt.key} tone="stop" what={`No ${rt.label ?? rt.key} period after ${periodLabel(last)}`}
              item="No run can open by itself until the next periods are added."
              fix={{ label: 'Add the next periods', href: '/payroll/setup#calendar' }} />
          ))}
        </Issues>
      )}
      {nows.length === 0 && lateElsewhere.length === 0 && calendarOut.length === 0 && <Card><Empty ok title="No run open right now">The next one opens by itself before payroll day.</Empty></Card>}

      <Fold title="Reference" summary="Periods, the rates a run would use, where the figures come from, how a run works">
        <div className="n-grid c2">
          {runTypes.map((rt) => {
            const mine = periods.filter((p) => p.run_type === rt.key);
            const runs = allRuns.filter((r) => r.run_type === rt.key)
              .sort((a, b) => String(b.payroll_periods.ends_on).localeCompare(String(a.payroll_periods.ends_on)));
            const closed: Period | null = runs.find((r) => r.status === 'closed')?.payroll_periods ?? null;
            const open: Period | null = [...runs].reverse().find((r) => r.status !== 'closed')?.payroll_periods
              ?? [...mine].reverse().find((p) => p.ends_on > today) ?? null;
            return (
              <div key={rt.key} className="n-stack tight">
                <h3 className="n-h3">{rt.label}</h3>
                <DL items={[
                  { label: 'Latest closed period', value: <>{closed ? periodLabel(closed) : 'None closed yet'}<div className="n-sub">{closed ? `Processed ${day(closed.process_on)}` : ''}</div></> },
                  { label: 'Now open', value: <>{open ? periodLabel(open) : 'None open'}<div className="n-sub">{open ? `Due to be processed ${day(open.process_on)}` : ''}</div></> },
                ]} />
              </div>
            );
          })}
        </div>

        <div className="n-row between"><h3 className="n-h3">Rates a run dated today would read</h3>
          <LinkButton size="sm" variant="ghost" href="/payroll/setup#rates">Change them</LinkButton></div>
        {[...RATE_GROUPS, ['Other', kinds.map((k) => k.key).filter((k) => !RATE_GROUPS.some(([, ks]) => ks.includes(k)))] as [string, string[]]]
          .filter(([, keys]) => keys.some((key) => kinds.some((k) => k.key === key)))
          .map(([group, keys]) => (
            <Figures key={group} label={group} items={keys.map((key) => kinds.find((k) => k.key === key)).filter(Boolean).map((k) => {
              const cur = inForce(k!.key);
              return { label: `${group}: ${k!.label}`, value: cur ? (cur.value == null ? <Hidden /> : showRate(cur.value, k!.unit)) : 'Not set',
                word: !cur, sub: cur ? `since ${day(cur.effective_from)}` : 'nothing set' };
            })} />
          ))}

        <h3 className="n-h3">Shared with the insurance side</h3>
        <Figures label="Shared with the insurance side" items={shared.map((x) => ({ label: x.label, value: x.v, sub: x.sub }))} />

        <h3 className="n-h3">How a run works</h3>
        <ol className="n-marks">
          {GUIDE_STEPS.map((st) => (
            <li key={st.key}><Mark state="todo">{st.n}</Mark><span><strong className="n-strong">{st.title}</strong> — {st.line}</span><span /></li>
          ))}
        </ol>
        <p className="n-sub n-m0">{STEP_COUNT} steps. Steps 1–3 can be done in any order; each later step says what it is waiting for.</p>

        <h3 className="n-h3">Where the figures come from</h3>
        <DL items={SOURCES.map((x) => ({ label: x.what, value: x.from }))} />

        <p className="n-sub n-m0">Access to this section is granted per person on the <a href="/users">People</a> page, under Administration.</p>
      </Fold>
      </div>

      {/* Beside the work: every run that is open, of every kind (the menu counts them all, and a
          commission run has no step card above), each one tap away. */}
      {openList.length > 0 && (
      <div>
        <Card clip>
          <CardHead title={<>{nows.length + lateElsewhere.length > 0 ? 'Other open runs' : 'Open runs'} <Count n={openList.length} tone="quiet" /></>} />
            <ul className="n-linklist">
              {openList.map((r) => (
                <li key={r.id}>
                  <Link href={`/payroll/runs/${r.id}`}>
                    <span className="n-grow"><strong className="n-strong">{typeLabel(r.run_type)}</strong>
                      <span className="n-sub n-block">{periodLabel(r.payroll_periods)}&nbsp;· process by {day(r.payroll_periods.process_on)}</span></span>
                    {lateOf.has(r.id) && <Badge tone="stop">{lateOf.get(r.id)} day{lateOf.get(r.id) === 1 ? '' : 's'} late</Badge>}
                    <Icon name="chevronRight" size={16} />
                  </Link>
                </li>
              ))}
            </ul>
        </Card>
      </div>
      )}
      </div>
    </Page>
  );
}
