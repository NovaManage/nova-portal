'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAct } from '@/components/collections/useAct';
import { useReason } from '@/components/collections/useReason';
import { bulkCaseAction, sendPrequitNow } from '@/lib/collections-actions';
import { BULK_STEPS, todayNY, type StageKey } from '@/lib/collections';
import { Badge, Button, Card, Confirm, DataTable, Empty, Icon, MultiSelect, Toolbar, useSticky, fmtDate, fmtMoney, type Column } from '@/components/ui';

type Row = {
  id: string; name: string; where: string; location: string; pm: string | null; stage: string; stageLabel: string; stageOrder: number;
  property: string;
  /** The property's full name, the portfolios and the other property groups it is in (owner, Nov 30 2026: full names in the filters). */
  propertyFull: string; portfolios: string[]; groups: string[];
  propertySort: string; unit: string; intake: boolean;
  owed: number; test: boolean; paid: boolean; noSsn: boolean; noDob: boolean; next: string; due: string | null; late: boolean;
  /** The PM calls: the list sent, or the quit-day audit (pre-quit and quit-day stages only). */
  calls: string | null; callsTone: 'ok' | 'warn' | 'stop' | 'neutral' | null; owes: boolean;
};

/** A refresh of the register is handled once per page load (a later visit in the same load is not a refresh). */
let refreshSeen = false;

/** What can be chosen in one filter: only what has cases under the other filters, with how many; what is chosen always stays. */
function optionsOf(rows: Row[], key: (r: Row) => string | string[], chosen: string[], label?: (k: string) => string) {
  const n = new Map<string, number>();
  for (const r of rows) for (const k of [key(r)].flat()) n.set(k, (n.get(k) ?? 0) + 1);
  for (const k of chosen) if (!n.has(k)) n.set(k, 0);
  return [...n.entries()].filter(([k]) => k).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([k, count]) => ({ key: k, label: label ? label(k) : k, count }));
}

/**
 * The NTQ register: one compact line of filters (find a tenant, the stage, the portfolio, the property), then every
 * case. The stage is kept in the address (Today links to a stage) and, like the search,
 * for the rest of the session. Every column sorts; each row opens the case.
 */
export default function CasesTable({ rows: all, stage, stages, owedHidden = false, canEdit = false }: { rows: Row[]; stage: string; stages: Array<{ key: string; label: string; count: number }>;
  /** NTQ and legal cases › Balances and ledger is None for them: the column goes (the figures never came). */
  owedHidden?: boolean;
  /** May change cases: the bulk step is offered. */
  canEdit?: boolean }) {
  const router = useRouter();
  const { run, busy } = useAct();
  const { ask, dialog } = useReason();
  /* A step that needs only a date (or a date and one reason for all) can be done for many cases at
     once, on one stage at a time (owner, Nov 2026). Choose the stage, tick the cases, give the date. */
  // Several stages can be chosen at once (owner, Nov 2026); a step for many cases is offered on one stage at a time.
  const chosen = stage.split(',').filter(Boolean);
  const one = chosen.length === 1 ? chosen[0] : '';
  const bulk = canEdit ? BULK_STEPS[one as StageKey] : undefined;
  const [sel, setSel] = useState<Set<string>>(new Set());
  useEffect(() => { setSel(new Set()); }, [stage]);
  const [q, setQ] = useSticky('coll.cases.q', '');
  const [kept, setKept] = useSticky('coll.cases.stage', '');
  // The portfolio, the property group and the property (owner, Nov 30 2026), any number of each; none is every one.
  const [ports, setPorts] = useSticky<string[]>('coll.cases.portfolio', []);
  const [grps, setGrps] = useSticky<string[]>('coll.cases.group', []);
  const [props, setProps] = useSticky<string[]>('coll.cases.property', []);
  /* A refresh starts clean (owner, Nov 30 2026). The search, portfolio and property are kept in memory
     only, so a refresh clears them already; the stage is in the address (Today links to one), so a
     refresh of the register takes it out. Only the load that was a refresh, and only once. */
  useEffect(() => {
    if (refreshSeen) return;
    refreshSeen = true;
    const nav = performance.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type === 'reload' && new URL(nav.name).pathname === '/collections/cases' && stage) router.replace('/collections/cases');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Back on the register without a stage in the address, the stage chosen earlier this session returns.
  useEffect(() => {
    if (!stage && kept) router.replace(`/collections/cases?stage=${kept}`);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kept]);
  const pick = (v: string) => { setKept(v); router.push(v ? `/collections/cases?stage=${v}` : '/collections/cases'); };
  const t = q.trim().toLowerCase();
  // Every case comes from the server; the stage, portfolio and property are chosen here. No stage: every open one.
  const byStage = (r: Row) => chosen.length ? chosen.includes(r.stage) : r.stage !== 'closed';
  const byPort = (r: Row) => !ports.length || r.portfolios.some((x) => ports.includes(x));
  const byGrp = (r: Row) => !grps.length || r.groups.some((x) => grps.includes(x));
  const byProp = (r: Row) => !props.length || props.includes(r.propertyFull);
  const bySearch = (r: Row) => !t || `${r.name} ${r.where} ${r.propertySort} ${r.pm ?? ''} ${r.location}`.toLowerCase().includes(t);
  const rows = all.filter(byStage);
  const shown = all.filter((r) => byStage(r) && byPort(r) && byGrp(r) && byProp(r) && bySearch(r));
  /* Each list offers only what has cases (owner, Nov 30 2026: "only show sections if there are any
     cases at that stage"), counted under the other filters; what is chosen stays, to untick. */
  const openNow = all.filter((r) => r.stage !== 'closed' && byPort(r) && byGrp(r) && byProp(r) && bySearch(r));
  const stageItems = stages.filter((x) => chosen.includes(x.key) || (x.key === 'closed' ? x.count > 0 : openNow.some((r) => r.stage === x.key)))
    .map((x) => ({ key: x.key, label: x.label, count: x.key === 'closed' ? x.count : openNow.filter((r) => r.stage === x.key).length }));
  const portItems = optionsOf(all.filter((r) => byStage(r) && byGrp(r) && byProp(r) && bySearch(r)), (r) => r.portfolios, ports);
  const grpItems = optionsOf(all.filter((r) => byStage(r) && byPort(r) && byProp(r) && bySearch(r)), (r) => r.groups, grps);
  const propItems = optionsOf(all.filter((r) => byStage(r) && byPort(r) && byGrp(r) && bySearch(r)), (r) => r.propertyFull, props);
  const filtered = Boolean(stage || q || ports.length || grps.length || props.length);
  const real = shown.filter((r) => !r.test);
  const closed = one === 'closed';
  // The location under each name tells cases apart only when the rows shown span more than one.
  const manyLocations = new Set(shown.map((r) => r.location ?? '')).size > 1;

  const picked = shown.filter((r) => sel.has(r.id));
  const allOn = shown.length > 0 && picked.length === shown.length;
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const goBulk = async () => {
    if (!bulk || !picked.length) return;
    const r = await ask(`${bulk.label}: ${picked.length} case${picked.length === 1 ? '' : 's'}`,
      `Records “${bulk.label.toLowerCase()}” on each case ticked, with this date.${bulk.note ? ' This is an override, so it needs a reason; the same reason goes on every case.' : ' A note is optional; the same note goes on every case.'} Each case is checked on its own; one that can’t take the step is listed and the rest go on.`,
      { date: todayNY(), dateLabel: bulk.label, optional: !bulk.note, cta: `Record for ${picked.length}` });
    if (!r?.date) return;
    const ok = await run(() => bulkCaseAction(picked.map((x) => x.id), one, r.date!, r.note || undefined));
    if (ok) setSel(new Set());
  };
  /* The call review (owner, Nov 2026): the cases due their PM calls, checked over here, then one
     email of the call list to the supervisor for the ones ticked. A tenant who owes nothing is
     never on it. */
  const callStage = one === 'pre_quit';
  const toCall = picked.filter((r) => r.owes && !r.test);
  const [mailing, setMailing] = useState(false);
  const mailList = async () => {
    if (!toCall.length) return;
    const ok = await run(() => sendPrequitNow(toCall.map((x) => x.id)));
    if (ok) { setSel(new Set()); setMailing(false); }
  };

  const cols: Column<Row>[] = [
    ...(bulk ? [{ key: 'pick', label: '', noSort: true, width: '2.75rem', render: (r: Row) => <input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Select ${r.name}`} /> } as Column<Row>] : []),
    { key: 'name', label: 'Tenant', render: (r) => <><Link href={`/collections/cases/${r.id}`}>{r.name}</Link>{manyLocations && <span className="n-sub">{r.location || 'No location'}</span>}</> },
    // Sorts by property, then unit, as the Eviction Status sheet did.
    { key: 'property', label: 'Property', sortValue: (r) => r.propertySort, render: (r) => <>{r.property || 'No property'}<span className="n-sub">{r.unit}</span></> },
    { key: 'pm', label: 'PM', render: (r) => r.pm ?? 'Not set' },
    { key: 'stage', label: 'Stage', sortValue: (r) => r.stageOrder, render: (r) => <span className="n-row">
      <Badge tone={r.stage === 'closed' ? 'neutral' : r.stage === 'quit_review' || r.stage === 'attorney_prep' ? 'warn' : 'info'}>{r.stageLabel}</Badge>
      {r.intake && r.stage !== 'intake' && <Badge tone="slate">Intake</Badge>}{r.paid && r.stage !== 'closed' && <Badge tone="ok">Paid</Badge>}{r.test && <Badge tone="warn">Test</Badge>}
      {r.stage !== 'closed' && r.noSsn && <Badge tone="stop">No SSN</Badge>}{r.stage !== 'closed' && r.noDob && <Badge tone="stop">No DOB</Badge>}</span> },
    // A test case's balance is made up, so the total leaves it out and says so.
    ...(owedHidden ? [] : [{ key: 'owed', label: 'Owes', kind: 'money', total: fmtMoney(real.reduce((a, r) => a + Math.round(r.owed * 100), 0) / 100) } as Column<Row>]),
    ...(rows.some((r) => r.calls) && chosen.some((k) => ['pre_quit', 'quit_review', 'attorney_prep'].includes(k))
      ? [{ key: 'calls', label: 'PM calls', render: (r: Row) => r.calls ? <Badge tone={r.callsTone === 'neutral' ? undefined : r.callsTone ?? undefined}>{r.calls}</Badge> : '' } as Column<Row>] : []),
    { key: 'next', label: closed ? 'Outcome' : 'Next step' },
    { key: 'due', label: closed ? 'Closed' : 'Due', render: (r) => r.due ? <span className="n-row">{fmtDate(r.due, { year: false })}{r.late && <Badge tone="stop">Late</Badge>}</span> : 'No date' },
  ];

  return (
    <Card clip>
      <Toolbar>
        <div className="n-search"><Icon name="search" />
          <input className="n-input sm" placeholder="Tenant, property, unit or PM" aria-label="Find a case" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <MultiSelect label="Stage" all="Every open stage" noun="stages" value={chosen} onChange={(v) => pick(v.join(','))} items={stageItems} />
        <MultiSelect label="Portfolio" all="Every portfolio" noun="portfolios" value={ports} onChange={setPorts} items={portItems} />
        {/* Groups other than portfolios (a location group, say); offered only when some case is in one. */}
        {(grpItems.length > 0 || grps.length > 0) && <MultiSelect label="Property group" all="Every property group" noun="groups" value={grps} onChange={setGrps} items={grpItems} />}
        <MultiSelect label="Property" all="Every property" noun="properties" value={props} onChange={setProps} items={propItems} />
        {filtered && <Button size="sm" variant="ghost" onClick={() => { setQ(''); setPorts([]); setGrps([]); setProps([]); pick(''); }}>Clear filters</Button>}
      </Toolbar>
      {dialog}
      {bulk && shown.length > 0 && <div className="n-toolbar">
        <label className="n-check"><input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(shown.map((r) => r.id)))} /> Select all</label>
        <span className="n-sub">{picked.length ? `${picked.length} ticked.` : `Tick cases to record “${bulk.label.toLowerCase()}” for all of them at once.`}</span>
        {callStage && picked.length > 0 && <Button size="sm" variant="primary" busy={busy} disabled={!toCall.length} onClick={() => setMailing(true)}>Email the call list ({toCall.length})…</Button>}
        {picked.length > 0 && <Button size="sm" variant={callStage ? 'secondary' : 'primary'} busy={busy} onClick={goBulk}>{callStage ? 'Given by hand' : bulk.label} ({picked.length})…</Button>}
      </div>}
      {mailing && <Confirm title={`Email the call list: ${toCall.length} tenant${toCall.length === 1 ? '' : 's'}`} confirmLabel="Send the call list" busy={busy}
        onClose={() => setMailing(false)} onConfirm={mailList}>
        <p>One email to the supervisor, grouped by PM, with what to say. Each case records the list as sent today; the calls are audited from the notes on the quit date.</p>
        {picked.length > toCall.length && <p className="n-sub">{picked.length - toCall.length} ticked {picked.length - toCall.length === 1 ? 'case is' : 'cases are'} left off: nothing owed (no call needed) or a test case.</p>}
        <ul>{toCall.slice(0, 40).map((r) => <li key={r.id}>{r.name} · {r.where}{r.pm ? ` · ${r.pm}` : ''}</li>)}</ul>
      </Confirm>}
      <DataTable columns={cols} rows={shown} rowKey={(r) => r.id} rowHref={(r) => `/collections/cases/${r.id}`} stickyKey="coll.cases" selected={(r) => sel.has(r.id)}
        attention={(r) => r.late} caption="NTQ cases"
        totalsLabel={() => `Total, ${real.length} case${real.length === 1 ? '' : 's'}${real.length < shown.length ? ` (${shown.length - real.length} test left out)` : ''}`}
        empty={<Empty title="No cases here.">{filtered ? 'Nothing matches these filters. Clear them to see every open case.' : 'Every NTQ starts from the monthly review, under the Monthly review tab.'}</Empty>} />
    </Card>
  );
}
