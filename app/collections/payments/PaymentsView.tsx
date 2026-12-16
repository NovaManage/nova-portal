'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useRun, type Res } from '@/lib/useRun';
import { useReason } from '@/components/collections/useReason';
import { useRmRead } from '@/components/collections/useRmRead';
import { LedgerTable } from '@/components/collections/CaseExtras';
import { scanAllocationsNow, fixAllocations, dismissAllocations, recheckAllocation, ledgerFor } from '@/lib/collections-actions';
import type { FixOutcome } from '@/lib/collections-alloc';
import {
  Alert, Badge, Button, Card, CardFoot, CardHead, Confirm, DataTable, DL, Drawer, Empty, Footnote, Mark, Pills, PropertyFilter, Skeleton, Toolbar,
  usePropertyPick, useSticky, fmtDate, fmtMoney, type Column,
} from '@/components/ui';
import { matchesPick, NO_PICK, pickIsEmpty, type Foundation } from '@/lib/property-foundation';

type TabKey = 'proposed' | 'written' | 'dismissed' | 'excluded' | 'problem' | 'impact';
const TABS: Array<[TabKey, string]> = [['proposed', 'To fix'], ['written', 'Fixed'], ['dismissed', 'Left as is'], ['excluded', 'Excluded'], ['problem', 'Problems']];
/**
 * The short word for each of the check's problems (lib/collections-alloc issuesOf), for the badge;
 * the full sentence goes under it as plain text. A whole sentence in an amber pill read as a
 * paragraph in a box (the visual sweep, Nov 18 2026).
 */
const issueWord = (i: string) => /^Current month rent/i.test(i) ? 'This month’s rent open'
  : /^Older rent/i.test(i) ? 'Older rent open' : /Section 8/i.test(i) ? 'On Section 8' : /unapplied/i.test(i) ? 'Left unapplied' : 'Check';
/** The property as the other Collections pages name it: its code, the full name only when there is no code. */
const propOf = (r: any) => r.property_short || r.property_name;
const payType = (t: string) => t.replace(/\s+(VISA|MC|DISC|AMEX|CHK|SAV|Payment)$/i, '').trim() || t;
const line = (l: any) => `${l.type || '?'} ${fmtDate(l.date, { year: false })}\u00a0· ${fmtMoney(l.amount)}`;

/** The day (New York) a row was fixed or left, if it was. */
const decidedDay = (r: any): string | null => r.decided_at
  ? new Date(r.decided_at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) : null;
// Location, portfolio, group and property are the one property filter (usePropertyPick); these are the page's own.
type Filters = { type: string; pm: string; day: string };
const NONE: Filters = { type: '', pm: '', day: '' };

/**
 * The morning check of online payments: where Rent Manager applied each one, where it
 * should be (this month's rent first, then older rent, then other charges; never Section
 * 8), and the fix. A fix writes to Rent Manager, so it asks first and says what it did.
 */
export default function PaymentsView({ rows, fixed, foundation, canEdit, postingOn }: { rows: any[]; fixed: any[]; foundation: Foundation; canEdit: boolean; postingOn: boolean }) {
  const router = useRouter();
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const run = (fn: () => Promise<Res>) => runIt(fn).then((r) => r.ok);
  const { ask, dialog } = useReason();
  const reader = useRmRead(scanAllocationsNow);
  const [tab, setTab] = useSticky<TabKey>('coll.pay.tab', 'proposed');
  const [f, setF] = useSticky<Filters>('coll.pay.filters', NONE);
  const [place, setPlace] = usePropertyPick('coll.pay');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [ledger, setLedger] = useState<any>(null);
  const [confirm, setConfirm] = useState<{ ids: string[]; names: string[]; total: number } | null>(null);
  const [fixing, setFixing] = useState(false);
  const [results, setResults] = useState<FixOutcome[] | null>(null);

  const opts = useMemo(() => ({
    type: [...new Set(rows.flatMap((r) => (r.payments ?? []).map((p: any) => payType(p.type))))].sort(),
    pm: [...new Set(rows.map((r) => r.manager_name).filter(Boolean))].sort(),
    day: [...new Set(rows.map((r) => decidedDay(r)).filter(Boolean) as string[])].sort().reverse(),
  }), [rows]);
  const inTab = (r: any, t: string) => t === 'problem' ? ['failed', 'stale', 'manual'].includes(r.status) : r.status === t;
  // The property filter counts what the tab and the page's own filters leave.
  const own = (r: any) => (!f.type || (r.payments ?? []).some((p: any) => payType(p.type) === f.type)) && (!f.pm || r.manager_name === f.pm) && (!f.day || decidedDay(r) === f.day);
  const match = (r: any) => own(r) && matchesPick(foundation, r.property_id, place);
  const placeRows = useMemo(() => rows.filter((r) => inTab(r, tab) && own(r)).map((r) => r.property_id), [rows, tab, f]);
  const shown = rows.filter((r) => inTab(r, tab) && match(r));
  const count = (t: string) => rows.filter((r) => inTab(r, t) && match(r)).length;
  const selectable = shown.filter((r) => ['proposed', 'failed', 'stale'].includes(r.status));
  const picked = selectable.filter((r) => sel.has(r.id));
  const pickedFix = picked.filter((r) => r.status === 'proposed');
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const sumPays = (list: any[]) => list.reduce((a, r) => a + (r.payments ?? []).reduce((b: number, p: any) => b + Math.round(Number(p.amount ?? 0) * 100), 0), 0) / 100;

  const doFix = async () => {
    if (!confirm) return;
    setFixing(true);
    const r = await fixAllocations(confirm.ids);
    setFixing(false); setConfirm(null); setSel(new Set());
    setResults(r.results.length ? r.results : [{ id: '', name: '', ok: false, text: r.error ?? 'Nothing was fixed.' }]);
    router.refresh();
  };
  const leave = async (ids: string[]) => {
    const r = await ask('Leave as Rent Manager put it', `${ids.length === 1 ? 'This tenant’s payments stay' : `${ids.length} tenants’ payments stay`} as they are in Rent Manager.`, { cta: 'Leave as is' });
    if (r) { await run(() => dismissAllocations(ids, r.note)); setSel(new Set()); }
  };
  const open = async (r: any) => {
    setLedger({ row: r, loading: true });
    const res = await ledgerFor(r.location_id, r.tenant_id);
    setLedger({ row: r, ...res });
  };
  const askFix = (list: any[]) => setConfirm({ ids: list.map((r) => r.id), names: list.map((r) => r.name), total: sumPays(list) });

  const cols: Column<any>[] = [
    { key: 'name', label: 'Tenant', render: (r) => <><span className="n-row nowrap">
      {canEdit && selectable.includes(r) && <label className="n-check n-tap">
        <input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Select ${r.name}`} /></label>}
      <span className="n-strong n-grow">{r.name}</span></span>
      <span className="n-sub">{[propOf(r), r.unit, r.manager_name].filter(Boolean).join('\u00a0· ')}</span></> },
    { key: 'paid', label: 'Payment', kind: 'money', sortValue: (r) => sumPays([r]), total: 'sum', render: (r) => <span className="n-stack tight">{(r.payments ?? []).map((p: any) => (
      <span key={p.payment_id}>{fmtMoney(p.amount)}<span className="n-sub">{fmtDate(p.date, { year: false })}&nbsp;· {p.type}</span></span>))}</span> },
    { key: 'now', label: 'Now in Rent Manager', sortValue: (r) => (r.payments ?? []).map((p: any) => p.current.map(line).join(' ')).join(' '), render: (r) => <span className="n-stack tight n-sub">{(r.payments ?? []).map((p: any) => (
      <span key={p.payment_id}>{p.current.map((l: any) => <span key={l.charge_id} className="n-stack">{line(l)}</span>)}
        {p.unapplied > 0.004 && <Badge tone="warn">Unapplied {fmtMoney(p.unapplied)}</Badge>}</span>))}</span> },
    { key: 'should', label: 'Should be', sortValue: (r) => (r.issues ?? []).join(' '), render: (r) => <span className="n-stack tight">
      {(r.payments ?? []).map((p: any) => <span key={p.payment_id}>{p.proposed.map((l: any) => <span key={l.charge_id} className="n-stack n-strong">{line(l)}</span>)}</span>)}
      {(r.issues ?? []).map((i: string) => <span key={i}><Badge tone="warn">{issueWord(i)}</Badge><span className="n-sub">{i}</span></span>)}
      {['failed', 'stale', 'manual'].includes(r.status) && r.note && <span className="n-sub">{r.note}</span>}
      {r.status === 'excluded' && r.note && <span className="n-sub">{r.note}</span>}
      {r.status === 'dismissed' && r.note && <span className="n-sub">Left: {r.note}</span>}</span> },
    /* The row's two actions in one column of equal width, so the second lines up under the first
       instead of wrapping to a ragged second line (the visual sweep). */
    { key: 'act', label: '', noSort: true, render: (r) => <>
      {canEdit && r.status === 'proposed' && <span className="n-stack tight">
        <Button size="sm" disabled={busy || !postingOn} title={postingOn ? undefined : 'Writing to Rent Manager is switched off'} onClick={() => askFix([r])}>Fix…</Button>
        <Button size="sm" disabled={busy} onClick={() => leave([r.id])}>Leave…</Button></span>}
      {canEdit && ['failed', 'stale', 'manual'].includes(r.status) && <span className="n-stack tight">
        <Button size="sm" disabled={busy} onClick={() => run(() => recheckAllocation(r.id))}>Check again</Button>
        <Button size="sm" disabled={busy} onClick={() => leave([r.id])}>Leave…</Button></span>}
      {r.status === 'written' && <Badge tone="ok">Fixed</Badge>}
      {r.status === 'excluded' && <Badge>Excluded</Badge>}</> },
  ];
  const anyFilter = Boolean(f.type || f.pm || f.day || !pickIsEmpty(place));
  const clearAll = () => { setF(NONE); setPlace(NO_PICK); };

  return (
    <div className="n-stack loose">
      {dialog}
      <div className="n-row between">
        <Pills label="Show" value={tab} onChange={(k) => { setTab(k); setSel(new Set()); }}
          items={[...TABS.map(([k, l]) => ({ key: k, label: l, count: count(k) })), { key: 'impact' as TabKey, label: 'Before and after' }]} />
        {canEdit && <Button busy={reader.reading} onClick={reader.read}>Check Rent Manager now</Button>}
      </div>
      {reader.alert}
      {!postingOn && <Alert tone="warn" title="Writing to Rent Manager is switched off.">Fixes can’t be written until an admin turns on RM_ENABLE_POSTING in Vercel. Leaving a payment as it is still works.</Alert>}
      {results && <Alert tone={results.every((r) => r.ok) ? 'ok' : 'warn'} title={`${results.filter((r) => r.ok).length} fixed${results.some((r) => !r.ok) ? `, ${results.filter((r) => !r.ok).length} not fixed` : ''}.`}
        action={{ label: 'Dismiss', onClick: () => setResults(null) }}>
        <ul>{results.map((r, i) => <li key={i} className="n-row"><Mark state={r.ok ? 'done' : 'blocked'} />{r.ok ? r.text : <span><b>{r.name}</b>: {r.text}{r.id ? ' It is in Problems.' : ''}</span>}</li>)}</ul>
      </Alert>}

      <div className="n-stack">
      {tab === 'impact' ? <Impact rows={fixed} foundation={foundation} /> : <>
        <Card clip>
          {/* Filters only where there is something to filter: an empty tab shows its empty state alone. */}
          {(count(tab) > 0 || anyFilter) && <Toolbar>
            <PropertyFilter size="sm" foundation={foundation} rows={placeRows} value={place} onChange={setPlace} />
            <select className="n-select sm" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} aria-label="Payment type"><option value="">Every payment type</option>{opts.type.map((x) => <option key={x}>{x}</option>)}</select>
            <select className="n-select sm" value={f.pm} onChange={(e) => setF({ ...f, pm: e.target.value })} aria-label="Property manager"><option value="">Every PM</option>{opts.pm.map((x) => <option key={x}>{x}</option>)}</select>
            {opts.day.length > 0 && <select className="n-select sm" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} aria-label="Day fixed"><option value="">Every day fixed</option>
              {opts.day.map((x) => <option key={x} value={x}>Fixed {fmtDate(x)}</option>)}</select>}
            {anyFilter && <Button size="sm" variant="ghost" onClick={clearAll}>Clear filters</Button>}
          </Toolbar>}
          <DataTable columns={cols} rows={shown} rowKey={(r) => r.id} onRowClick={open} stickyKey={`coll.pay.${tab}`} selected={(r) => sel.has(r.id)} pageSize={100}
            totalsLabel={(rs) => `Total, ${rs.length} tenant${rs.length === 1 ? '' : 's'}`} caption="Online payments"
            empty={<Empty ok={tab === 'proposed' && !anyFilter} title={tab === 'proposed' ? 'Every online payment in the window is applied right.' : 'Nothing here.'}>
              {anyFilter ? 'Clear the filters to see every payment.' : ''}</Empty>} />
          {canEdit && picked.length > 0 && <CardFoot>
            <span className="n-strong">{picked.length} selected</span>
            <span className="n-btn-group">
              <Button disabled={busy} onClick={() => leave(picked.map((r) => r.id))}>Leave selected…</Button>
              {pickedFix.length > 0 && <Button variant="primary" disabled={busy || !postingOn} onClick={() => askFix(pickedFix)}>Fix {pickedFix.length} in Rent Manager…</Button>}
            </span>
          </CardFoot>}
        </Card>
        <Footnote>Online means the payment types set in Setup (ePay, Web Pay, Auto Pay, CashPay, FLEX). Each payment is checked against its own month’s rent. Click a tenant for the ledger.</Footnote>
      </>}
      </div>

      {confirm && (
        <Confirm title={confirm.ids.length === 1 ? `Fix ${confirm.names[0]}’s payments` : `Fix ${confirm.ids.length} tenants’ payments`}
          confirmLabel={`Fix ${fmtMoney(confirm.total)} in Rent Manager`} busy={fixing} onClose={() => !fixing && setConfirm(null)} onConfirm={doFix}>
          <p>Each tenant’s online payments are released and re-applied in Rent Manager the way “Should be” shows (this month’s rent first, then older rent, then other charges) and then read back.</p>
          {confirm.ids.length > 1 && <p className="n-sub">{confirm.names.join('\u00a0· ')}</p>}
          <p className="n-sub">What a tenant chose when paying online stays where it is; only the rest of the payment moves.</p>
        </Confirm>
      )}

      {ledger && <Ledger state={ledger} onClose={() => setLedger(null)} />}
    </div>
  );
}

function Ledger({ state, onClose }: { state: any; onClose: () => void }) {
  const r = state.row;
  const fixIds = new Set((r.payments ?? []).map((p: any) => p.payment_id));
  const proposed = new Map((r.payments ?? []).map((p: any) => [p.payment_id, p.proposed]));
  return (
    <Drawer wide context={[propOf(r), r.unit, r.manager_name, r.location_name].filter(Boolean).join('\u00a0· ')} title={`${r.name}: ledger`} onClose={onClose}
      note="The last six months, read live from Rent Manager.">
      {state.loading ? <Skeleton lines={6} /> : state.error ? <Alert tone="stop" title="Rent Manager was not read.">{state.error}</Alert> : <>
        <DL items={[{ label: 'Balance', value: fmtMoney(state.data.balance), mono: true }, { label: 'Payments in this check', value: fixIds.size }]} />
        <LedgerTable data={state.data} stickyKey="coll.pay.ledger" describe={(x: any) => x.kind !== 'payment' ? x.text : (
          <span className="n-stack tight">{x.text}
            <span className="n-row">{(x.allocations ?? []).map((a: any, i: number) => <Badge key={i}>{a.code} {fmtDate(a.date, { year: false })} {fmtMoney(a.amount)}</Badge>)}
              {x.unapplied > 0.004 && <Badge tone="warn">Unapplied {fmtMoney(x.unapplied)}</Badge>}</span>
            {fixIds.has(x.id) && <span className="n-row"><span className="n-sub">Should be:</span>{((proposed.get(x.id) as any[]) ?? []).map((l: any, i: number) =>
              <Badge key={i} tone="gold">{l.type} {fmtDate(l.date, { year: false })} {fmtMoney(l.amount)}</Badge>)}</span>}
          </span>)} />
      </>}
    </Drawer>
  );
}

const KIND_LABEL: Record<string, string> = { current: 'This month’s rent', older: 'Older rent', other: 'Other charges', future: 'Future charges', s8: 'Section 8' };

/**
 * What the fixes changed: where the fixed payments sat before the portal moved them, and
 * where they sit now. Only payments actually fixed count.
 */
function Impact({ rows, foundation }: { rows: any[]; foundation: Foundation }) {
  const months = [...new Set(rows.map((r) => r.month).filter(Boolean))].sort().reverse() as string[];
  const [month, setMonth] = useSticky('coll.pay.impact.month', months[0] ?? '');
  // The one property filter, the same lists as every register (owner, Dec 16 2026); the table below breaks the month down by location.
  const [place, setPlace] = usePropertyPick('coll.pay.impact');
  if (!months.length) return <Card><Empty title="No payments fixed yet.">Once the portal fixes a payment, what it moved shows here.</Empty></Card>;
  const m = months.includes(month) ? month : months[0];
  const inMonth = rows.filter((r) => r.month === m);
  const locs = [...new Set(inMonth.map((r) => r.location_name).filter(Boolean))].sort() as string[];
  const sum = (list: any[]) => {
    const before: Record<string, number> = {}; const after: Record<string, number> = {};
    let unapplied = 0; let payments = 0;
    for (const r of list) for (const p of r.payments ?? []) {
      payments++;
      for (const l of p.current ?? []) before[l.kind] = (before[l.kind] ?? 0) + Number(l.amount);
      for (const l of p.proposed ?? []) after[l.kind] = (after[l.kind] ?? 0) + Number(l.amount);
      unapplied += Number(p.unapplied ?? 0);
    }
    return { before, after, unapplied, payments, tenants: list.length, moved: (after.current ?? 0) - (before.current ?? 0) };
  };
  const t = sum(inMonth.filter((r) => matchesPick(foundation, r.property_id, place)));
  const kinds = ['current', 'older', 'other', 'future'].filter((k) => t.before[k] || t.after[k]);
  const label = (x: string) => new Date(`${x}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  type R = { k: string; label: string; before: number; after: number; change: number };
  const rowsT: R[] = [...kinds.map((k) => ({ k, label: KIND_LABEL[k] ?? k, before: t.before[k] ?? 0, after: t.after[k] ?? 0, change: (t.after[k] ?? 0) - (t.before[k] ?? 0) })),
    ...(t.unapplied > 0.004 ? [{ k: 'unapplied', label: 'Left unapplied', before: t.unapplied, after: 0, change: -t.unapplied }] : [])];
  const picked = inMonth.filter((r) => matchesPick(foundation, r.property_id, place));
  const byLoc = locs.map((l) => { const x = sum(picked.filter((r) => r.location_name === l)); return { l, tenants: x.tenants, payments: x.payments, moved: x.moved }; }).filter((x) => x.tenants > 0);
  return (
    <div className="n-stack loose">
      <Card clip>
        <CardHead title={<>{fmtMoney(t.moved, { sign: true })} more on {label(m)}’s rent</>} sub={`${t.tenants} tenant${t.tenants === 1 ? '' : 's'}\u00a0· ${t.payments} payment${t.payments === 1 ? '' : 's'} fixed`} />
        <Toolbar>
          <select className="n-select sm" value={m} onChange={(e) => { setMonth(e.target.value); setPlace(NO_PICK); }} aria-label="Month">
            {months.map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>
          <PropertyFilter size="sm" foundation={foundation} rows={inMonth.map((r) => r.property_id)} value={place} onChange={setPlace} />
        </Toolbar>
        <DataTable cards={false} columns={[
          { key: 'label', label: 'Applied to' }, { key: 'before', label: 'Before the fix', kind: 'money', total: 'sum' },
          { key: 'after', label: 'After', kind: 'money', total: 'sum' }, { key: 'change', label: 'Change', kind: 'money', total: 'sum', render: (r: R) => fmtMoney(r.change, { sign: true }) },
        ]} rows={rowsT} rowKey={(r) => r.k} stickyKey="coll.pay.impact" totalsLabel={() => 'Total'} caption="Where the fixed payments sat" />
      </Card>
      {byLoc.length > 1 && <Card clip>
        <CardHead title="By location" />
        <DataTable columns={[{ key: 'l', label: 'Location' }, { key: 'tenants', label: 'Tenants', kind: 'num' }, { key: 'payments', label: 'Payments', kind: 'num' },
          { key: 'moved', label: 'More on this month’s rent', kind: 'money', total: 'sum', render: (r: any) => fmtMoney(r.moved, { sign: true }) }]}
          rows={byLoc} rowKey={(r) => r.l} stickyKey="coll.pay.impact.loc" totalsLabel={() => 'Total'} caption="By location" />
      </Card>}
      <Footnote>Only payments the portal fixed count: where each one sat in Rent Manager before the fix, and where it sits after. Pick a month to look back.</Footnote>
    </div>
  );
}
