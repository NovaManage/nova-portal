'use client';

/**
 * The renewals list. Each renewal is worked on its own page, step by step
 * (/renewals/[id]); this page only answers three questions: which renewals are
 * under way and where each one is, what is coming up next, and what Nova's
 * standards are.
 */

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Alert, Badge, Button, Card, CardHead, DataTable, Empty, Footnote, Mark, Tabs, TextButton, Toolbar, fmtDate, fmtMoney, plural, usePropertyPick, useSticky, type Column, type MarkState } from '@/components/ui';
import { NO_PICK } from '@/lib/property-foundation';
import { PolicyPlaceFilter, policyInPick } from '../policies/usePolicyFilters';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { STAGE_LABEL } from '@/lib/renewal';
import { buildFlow, rateQuotes, stepMark } from '@/lib/renewal-flow';
import { reviewPoints, answeredKeys } from '@/lib/renewal-review';
import { openRenewalCycle } from '@/lib/actions';
import { SentEmails } from './shared';
import { followUpDue } from '@/lib/renewal-flow';

/* Renewals is for renewals only: Our standards and Reminders moved to Insurance › Setup (owner, Nov 26 2026). */
type Tab = 'progress' | 'coming' | 'expired' | 'finished' | 'emails';
const TABS: Tab[] = ['progress', 'coming', 'expired', 'finished', 'emails'];


export default function RenewalsView(props: any) {
  const {
    settings, rawSettings, runs = [], upcoming, gaps: allGaps, cycles: allCycles, exclusions, sublimits, standards,
    policyTypes, blocks = [], emails: allEmails = [], people = {}, foundation, placesOf = {},
  } = props;
  /* The property filter every module shares (location, portfolio, group, property; owner, Dec 16 2026), over
     every tab. A renewal is at the properties its policy covers, so it shows when any of them is picked (a part
     counts under its property); one at entity level, with no property, only when nothing is picked. */
  const [place, setPlace, placed] = usePropertyPick('ins.renewals');
  const idsOf = (policyId: string | null | undefined): string[] => (policyId ? placesOf[policyId] ?? [] : []);
  const inPlace = (policyId: string | null | undefined) => !placed || policyInPick(foundation, idsOf(policyId), place);
  const everyPolicy = [...new Set([...(allCycles as any[]).map((c) => c.policy_id), ...(upcoming as any[]).map((p) => p.id),
    ...(allGaps as any[]).map((g) => g.policy_id)])];
  const idsPerPolicy = everyPolicy.map(idsOf);
  const cycles = (allCycles as any[]).filter((c) => inPlace(c.policy_id));
  const gaps = (allGaps as any[]).filter((g) => inPlace(g.policy_id));
  const cyclePolicy = new Map((allCycles as any[]).map((c) => [c.id, c.policy_id]));
  // An email to a broker follows its renewal's policy.
  const emails = (allEmails as any[]).filter((e) => inPlace(cyclePolicy.get(e.cycle_id)));
  const router = useRouter();
  const { run, busy } = useRun();
  const canEdit = useCan('insurance.renewals', 'edit');
  const seesMoney = useCan('insurance.policies.money');

  const openCycles = (cycles as any[]).filter((c) => !c.closed_at
    && !['policy_received', 'abandoned'].includes(c.stage));
  const finished = (cycles as any[]).filter((c) => !openCycles.includes(c))
    .sort((a, b) => String(b.closed_at ?? '').localeCompare(String(a.closed_at ?? '')));
  const [tab, setTab] = useSticky<Tab>('ins.renewals.tab', openCycles.length ? 'progress' : 'coming');
  const params = useSearchParams();
  useEffect(() => {
    // A link that names a tab (the Overview's "See them", "Start renewals") wins.
    const asked = params.get('tab') as Tab | null;
    if (asked && TABS.includes(asked)) setTab(asked);
    // A tab remembered from before Our standards and Reminders moved to Setup.
    else if (!TABS.includes(tab)) setTab(openCycles.length ? 'progress' : 'coming');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const blockFor = (policyId: string) =>
    (blocks as any[]).find((b: any) => b.policy_id === policyId) ?? null;

  /** Where each open renewal is, worked out the same way as on its own page. */
  const exById = Object.fromEntries((exclusions as any[]).map((e) => [e.id, e]));
  const flowOf = (c: any) => {
    const inc = (c.renewal_quotes ?? []).find((q: any) => q.is_incumbent);
    const baseInput = (q: any) => ({
      isIncumbent: q.is_incumbent, status: q.status,
      sameBroker: !q.is_incumbent && !!inc?.brokerage_id && q.brokerage_id === inc.brokerage_id,
      premium: q.premium == null ? null : Number(q.premium),
      coverage: q.coverage, additionalInsured: q.additional_insured,
      exclusions: (q.quote_exclusions ?? []).map((x: any) => exById[x.exclusion_id]).filter(Boolean)
        .map((e: any) => ({ id: e.id, name: e.name, stance: e.stance })),
      sublimits: [],
      standards: (standards as any[])
        .filter((st) => !(st.policy_type_ids ?? []).length
          || st.policy_type_ids.includes(c.policies?.policy_type_id))
        .map((st) => ({ id: st.id, name: st.name, severity: st.severity,
          status: (q.quote_standards ?? []).find((x: any) => x.standard_id === st.id)?.status ?? null })),
    });
    /* The broker's answers that still apply, as the renewal's own page counts them: the points this list can
       see (exclusions, standards, additional insured, cover) read the same here as there (lib/renewal-review). */
    const toInput = (q: any) => {
      const b = baseInput(q);
      const pts = reviewPoints({ received: true, exclusions: b.exclusions, novaExclusions: [], confirmed: true,
        standards: b.standards, sublimits: [], additionalInsured: q.additional_insured, coverage: q.coverage,
        premium: null, taxesAndFees: null, expiringPremium: null, validUntil: null, today: '',
        answers: Object.fromEntries((q.quote_review_answers ?? []).map((a: any) => [a.point_key,
          { outcome: a.outcome, note: null, at: a.answered_at, text: a.point_text }])) });
      return { ...b, answered: answeredKeys(pts) };
    };
    // Last term's premium when the current carrier gave no figure, as the renewal page measures it.
    const base = inc?.premium != null ? Number(inc.premium)
      : c.incumbent_premium != null ? Number(c.incumbent_premium)
      : c.policies?.total_premium != null ? Number(c.policies.total_premium) : null;
    return buildFlow({ cycle: c, settings, policyHasDoc: !!c.policyHasDoc, lossRunDocs: c.lossRunDocs ?? 0,
      successor: c.successor ?? null, emails: (emails as any[]).filter((e) => e.cycle_id === c.id),
      rated: rateQuotes(c.renewal_quotes ?? [], toInput, base, settings) });
  };

  /* The sent emails: each one's renewal and quote, and how many are waiting for an answer. */
  const cycleOf: Record<string, any> = Object.fromEntries((cycles as any[]).map((c) => [c.id, c]));
  const allQuotes = (cycles as any[]).flatMap((c) => c.renewal_quotes ?? []);
  const allEvents = (cycles as any[]).flatMap((c) => c.renewal_events ?? []);
  const dueN = (emails as any[]).filter((e) => followUpDue(e, allQuotes.find((q) => q.id === e.quote_id), emails, undefined, allEvents,
    cycleOf[e.cycle_id] ?? null)).length;

  const propsOf = (c: any) => [...new Set(((c.policies?.policy_allocations ?? []) as any[])
    .filter((a) => !a.ended_date).map((a) => a.properties?.name ?? a.entities?.name).filter(Boolean))] as string[];

  // A renewal already under way is on In progress, not here.
  const comingUp = (upcoming as any[]).filter((p) => (!p.cycle_id
    || ['policy_received', 'abandoned'].includes(p.stage)) && inPlace(p.id));

  const noneHere = <Empty title="Nothing here at the places picked">Pick other places, or press Clear filters.</Empty>;

  const startRenewal = async (policyId: string) => {
    const r: any = await run(() => openRenewalCycle(policyId), false);
    if (r.ok && r.id) router.push(`/renewals/${r.id}`);
  };


  const progressCols: Column<any>[] = [
    { key: 'property', label: 'Property', sortValue: (c) => propsOf(c)[0] ?? null, render: (c) => {
      const props = propsOf(c);
      return <><span className="n-strong">{props[0] ?? '—'}</span>{props.length > 1 && <div className="n-sub">+ {props.length - 1} more</div>}</>;
    } },
    { key: 'policy', label: 'Policy', sortValue: (c) => c.policies?.policy_number ?? null, render: (c) => (
      <>{c.policies?.policy_types?.name ?? '—'}
        <div className="n-sub"><Link href={`/policies/${c.policy_id}`}>{c.policies?.policy_number}</Link>&nbsp;· {c.policies?.carriers?.name ?? 'no carrier'}</div></>
    ) },
    { key: 'expiration_date', label: 'Expires', render: (c) => {
      const f = flowOf(c);
      return <>{fmtDate(c.expiration_date)}<div className="n-sub">{f.expiresIn === 0 ? 'today' : f.expiresIn < 0 ? `${plural(-f.expiresIn, 'day')} ago` : `in ${plural(f.expiresIn, 'day')}`}</div></>;
    } },
    { key: 'progress', label: 'Where it stands', sortValue: (c) => { const f = flowOf(c); return f.steps.findIndex((x) => x.key === f.currentKey); }, render: (c) => {
      const f = flowOf(c);
      const step = f.steps.find((x) => x.key === f.currentKey)!;
      return (
        <div className="n-stack tight">
          <span className="n-marks-row" role="img" aria-label={`Step ${step.n} of ${f.steps.length}: ${step.title}`}>
            {f.steps.map((x) => <Mark key={x.key} state={stepMark(x, f.currentKey)}>{x.status === 'done' ? undefined : x.n}</Mark>)}
          </span>
          <span className="n-small">{step.title}</span>
          {blockFor(c.policy_id) && <span><Badge tone="stop">carrier holding for inspection work</Badge></span>}
        </div>
      );
    } },
    // No Open button: the whole row opens the renewal (rowHref), as on every register.
  ];

  const comingCols: Column<any>[] = [
    { key: 'properties', label: 'Property', sortValue: (p) => p.properties?.[0] ?? null,
      render: (p) => (p.properties?.length ? p.properties.join(', ') : '—') },
    { key: 'policy_number', label: 'Policy', render: (p) => <><Link href={`/policies/${p.id}`}>{p.policy_number}</Link><div className="n-sub">{p.policy_types?.name}</div></> },
    { key: 'carrier', label: 'Carrier and broker', sortValue: (p) => p.carriers?.name ?? null, render: (p) => (
      <>{p.carriers?.name ?? '—'}{p.brokerages?.name && <div className="n-sub">{p.brokerages.name}{p.broker_contacts?.name ? `\u00a0· ${p.broker_contacts.name}` : ''}</div>}</>
    ) },
    // Premiums are Policies › Money and accruals (security review H2).
    ...(seesMoney ? [{ key: 'total_premium', label: 'Premium', kind: 'money', sortValue: (p: any) => Number(p.total_premium), total: 'sum' } as Column<any>] : []),
    { key: 'start', label: 'Shop from', sortValue: (p) => p.milestones.start, render: (p) => fmtDate(p.milestones.start) },
    { key: 'incumbentDue', label: 'Current broker due', sortValue: (p) => p.milestones.incumbentDue, render: (p) => fmtDate(p.milestones.incumbentDue) },
    { key: 'othersDue', label: 'Others due', sortValue: (p) => p.milestones.othersDue, render: (p) => fmtDate(p.milestones.othersDue) },
    { key: 'expiration_date', label: 'Expires', render: (p) => <>{fmtDate(p.expiration_date)}<div className="n-sub">{p.days < 0 ? 'expired' : `${p.days} days`}</div></> },
    { key: 'act', label: '', noSort: true, render: (p) => p.cycle_id ? (
      <Link className="n-btn sm" href={`/renewals/${p.cycle_id}`}>{p.stage === 'abandoned' ? 'Cancelled: view' : 'View'}</Link>
    ) : canEdit ? (
      <Button size="sm" variant={p.shoppingOpen ? 'primary' : 'secondary'} disabled={busy} onClick={() => startRenewal(p.id)}>Start the renewal</Button>
    ) : null },
  ];

  const gapCols: Column<any>[] = [
    { key: 'properties', label: 'Property', render: (g) => g.properties ?? '—' },
    { key: 'policy_number', label: 'Policy', render: (g) => <><Link href={`/policies/${g.policy_id}`}>{g.policy_number}</Link><div className="n-sub">{g.policy_type}&nbsp;· {g.carrier ?? 'no carrier'}</div></> },
    { key: 'expiration_date', label: 'Expired', render: (g) => fmtDate(g.expiration_date) },
    { key: 'days_lapsed', label: 'Days lapsed', kind: 'num' },
    { key: 'act', label: '', noSort: true, render: (g) => g.being_shopped ? <Badge tone="warn">being shopped</Badge>
      : canEdit ? <Button size="sm" disabled={busy} onClick={() => startRenewal(g.policy_id)}>Start the renewal</Button> : null },
  ];

  const changeOf = (c: any) => {
    const was = c.policies?.total_premium != null ? Number(c.policies.total_premium) : null;
    const chosen = (c.renewal_quotes ?? []).find((q: any) => q.id === c.chosen_quote_id);
    const now = c.successor?.total_premium ?? (chosen?.premium != null ? Number(chosen.premium) : null);
    if (c.stage === 'abandoned' || !was || now == null) return null;
    const diff = Math.round((now - was) * 100) / 100;
    return { was, now, diff, pct: (diff / was) * 100 };
  };
  const finishedCols: Column<any>[] = [
    { key: 'property', label: 'Property', sortValue: (c) => propsOf(c).join(', ') || null, render: (c) => propsOf(c).join(', ') || '—' },
    { key: 'policy', label: 'Policy', sortValue: (c) => c.policies?.policy_number ?? null,
      render: (c) => <><Link href={`/policies/${c.policy_id}`}>{c.policies?.policy_number}</Link><div className="n-sub">{c.policies?.policy_types?.name}</div></> },
    { key: 'closed_at', label: 'Closed', render: (c) => (c.closed_at ? fmtDate(c.closed_at.slice(0, 10)) : '—') },
    { key: 'outcome', label: 'Outcome', sortValue: (c) => c.stage, render: (c) => (c.stage === 'abandoned' ? 'Cancelled'
      : c.successor ? <>Renewed as <Link href={`/policies/${c.successor.id}`}>{c.successor.policy_number}</Link></> : STAGE_LABEL[c.stage]) },
    /* What the coverage costs now against last term, whoever the carrier (owner, Nov 30 2026): the new
       policy's premium, else the chosen quote's. */
    ...(seesMoney ? [{ key: 'change', label: 'Premium change', kind: 'num', sortValue: (c: any) => changeOf(c)?.pct ?? null,
      render: (c: any) => { const ch = changeOf(c); return ch == null ? <span className="n-muted">Not renewed</span>
        : <>{ch.diff === 0 ? 'Same' : `${ch.diff > 0 ? '+' : '−'}${fmtMoney(Math.abs(ch.diff))}`}
            <div className="n-sub">{fmtMoney(ch.was)} → {fmtMoney(ch.now)}{ch.diff ? ` (${ch.pct > 0 ? '+' : '−'}${Math.abs(ch.pct).toFixed(1)}%)` : ''}</div></>; } } as Column<any>] : []),
    // The row opens the finished renewal (rowHref); no View button on every row.
  ];

  return (
    <>
      {gaps.length > 0 && tab !== 'expired' && (
        <Alert tone="stop" title={`${gaps.length} ${gaps.length === 1 ? 'policy has' : 'policies have'} expired with no renewal recorded`}
          action={{ label: 'See them', onClick: () => setTab('expired') }}>
          {(gaps as any[]).slice(0, 3).map((g) => g.policy_number).join(', ')}{gaps.length > 3 ? ' and others' : ''}.
          Either the renewal was placed and never recorded, or the property is uninsured today.
        </Alert>
      )}

      {foundation && <Toolbar>
        <PolicyPlaceFilter size="md" foundation={foundation} idsPerPolicy={idsPerPolicy} value={place} onChange={setPlace} />
        {placed && <TextButton onClick={() => setPlace(NO_PICK)}>Clear filters</TextButton>}
      </Toolbar>}

      <Tabs label="Renewals" value={tab} onChange={setTab} idPrefix="rtab" items={[
        { key: 'progress', label: 'In progress', count: openCycles.length },
        { key: 'coming', label: 'Coming up', count: comingUp.length },
        ...(allGaps.length ? [{ key: 'expired' as Tab, label: 'Expired, no renewal', count: gaps.length }] : []),
        { key: 'finished', label: 'Finished', count: finished.length || null },
        { key: 'emails', label: 'Sent emails', count: dueN || null },
      ]} />

      <div role="tabpanel" id={`rtab-panel-${tab}`} aria-labelledby={`rtab-${tab}`} className="n-stack">
      {tab === 'progress' && (
        <Card clip>
          <DataTable columns={progressCols} rows={openCycles} rowKey={(c) => c.id} rowHref={(c) => `/renewals/${c.id}`}
            stickyKey="ins.renewals.progress" caption="Renewals in progress"
            empty={placed ? noneHere : <Empty title="No renewal is under way">One opens by itself {settings.days_before_start} days before a policy expires, or start one from Coming up.</Empty>} />
        </Card>
      )}
      {/* The step marks carry no words of their own, so say once what each one means
          (stepMark above: done, now, waiting, and the rest still to come). */}
      {tab === 'progress' && openCycles.length > 0 && (
        <Footnote>In “Where it stands”, a tick is a step done, a dark number is a step to work on now, an amber number is waiting for an answer, and an outlined number is still to come.</Footnote>
      )}

      {tab === 'coming' && (
        <Card clip>
          <CardHead title="Coming up" sub={`A renewal opens ${settings.days_before_start} days before expiry. One already under way is under In progress.`} />
          <DataTable columns={comingCols} rows={comingUp} rowKey={(p) => p.id} stickyKey="ins.renewals.coming" caption="Renewals coming up"
            defaultSort={{ key: 'expiration_date', dir: 'asc' }} totalsLabel={(rs) => `Total, ${rs.length}`}
            empty={placed ? noneHere : <Empty ok title="Nothing else coming up">Every policy due soon already has a renewal under way.</Empty>} />
        </Card>
      )}

      {tab === 'expired' && (
        <Card clip>
          <CardHead title="Expired with no renewal recorded" sub="Either the renewal was placed and never recorded (link it on the policy's History tab) or the property is uninsured today." />
          <DataTable columns={gapCols} rows={gaps} rowKey={(g) => g.policy_id} stickyKey="ins.renewals.expired" caption="Expired policies with no renewal"
            empty={placed ? noneHere : <Empty ok title="Nothing has lapsed" />} />
        </Card>
      )}

      {tab === 'finished' && (
        <Card clip>
          <DataTable columns={finishedCols} rows={finished} rowKey={(c) => c.id} rowHref={(c) => `/renewals/${c.id}`}
            stickyKey="ins.renewals.finished" caption="Finished renewals" empty={placed ? noneHere : <Empty title="No renewal has finished yet" />} />
        </Card>
      )}

      {tab === 'emails' && (
        <Card clip>
          <CardHead title="Emails to brokers" sub={`The last four months: sent by the portal (with a copy in the office mailbox) or recorded as sent from someone’s own email.${dueN ? ` ${dueN} waiting more than three working days for an answer.` : ''}`} />
          <div className="n-card-body">
            <SentEmails emails={emails} quotes={allQuotes} people={people} editable={canEdit} events={allEvents} cycles={cycles}
              where={(e) => { const c = cycleOf[e.cycle_id]; return c ? <Link href={`/renewals/${c.id}`}>{c.policies?.policy_number ?? 'Renewal'}
                {propsOf(c).length ? ` · ${propsOf(c).join(', ')}` : ''}</Link> : null; }} />
          </div>
        </Card>
      )}

      </div>
    </>
  );
}
