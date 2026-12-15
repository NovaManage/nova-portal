'use client';

import { useEffect, useMemo, useState } from 'react';
import TenantDetail, { REC } from '@/components/collections/TenantDetail';
import {
  Badge, Button, Card, DataTable, Drawer, Empty, Icon, PropertyFilter, Split, Toolbar, usePropertyPick, useSticky, fmtMoney, type Column,
} from '@/components/ui';
import { matchesPick, NO_PICK, pickIsEmpty, propertyForRm, type Foundation } from '@/lib/property-foundation';

type Flag = '' | 'eviction' | 'dnq' | 'case' | 'promise' | 'broken' | 'files' | 'skipped' | 's8' | 'moveout' | 'vacate';
// Location, portfolio, group and property are the one property filter (usePropertyPick); these are the list's own.
type F = { q: string; pm: string; flag: Flag; min: string };
const EMPTY: F = { q: '', pm: '', flag: '', min: '' };
const FLAG: Record<string, string> = { eviction: 'Eviction open in RM', dnq: 'PM: do not NTQ', promise: 'Promise to pay', case: 'Open case',
  broken: 'Promise not kept on time', files: 'Has a relevant file', skipped: 'Skipped last month', s8: 'Section 8',
  moveout: 'Died or moved out', vacate: 'Notice to vacate' };
const FLAGS = ['moveout', 'vacate', 'dnq', 'promise', 'broken', 'files', 'skipped', 's8', 'eviction', 'case'] as const;
const flagOf = (r: any, k: Flag) => k === 'eviction' ? Boolean(r.rm_eviction) : k === 'dnq' ? Boolean(r.do_not_ntq)
  : k === 'case' ? Boolean(r.in_case) : k === 'promise' ? Boolean(r.promise?.date)
  : k === 'broken' ? (r.promise_checks ?? []).some((c: any) => c.status === 'broken' || c.status === 'partly' || c.status === 'late')
  : k === 'moveout' ? ['deceased', 'moved_out'].includes(r.life_event?.kind) : k === 'vacate' ? r.life_event?.kind === 'notice_to_vacate'
  : k === 'files' ? (r.attachments ?? []).some((f: any) => f.relevant) : k === 'skipped' ? Boolean(r.skipped_before)
  : k === 's8' ? Boolean(r.s8_tenant) : true;
/** Property, then unit, in the order people read them ("100-2" before "100-10"). */
export const propertyKey = (r: any) => `${r.property_name || r.property_short || ''} ${r.unit ?? ''}`;

/**
 * The tenants of a monthly review (or of its preview), with the chosen tenant beside
 * the list: the figures, notes, ledger and calls behind the suggestion, and the decision.
 * The same list and the same filters on the review and on the preview. The filters stay
 * for the session. On a narrow screen the tenant opens in a drawer.
 */
export default function ReviewList({ rows: given, foundation, stickyKey, canPick, picked, onPick, decision, record, extraCols = [], footer }: {
  rows: any[]; stickyKey: string;
  /** The one property foundation: the property filter, and the property of a preview row (which has none stored). */
  foundation: Foundation;
  /** Tick boxes for accepting several suggestions at once. */
  canPick?: boolean; picked?: Set<string>; onPick?: (ids: Set<string>) => void;
  /** The decision cell in the list. */
  decision?: (r: any) => React.ReactNode;
  /** The record beside the list: the decision area for the chosen tenant, and its calls. */
  record: (r: any, next: () => void) => { decide?: React.ReactNode; calls?: React.ReactNode; rmUrl?: string | null };
  extraCols?: Column<any>[]; footer?: React.ReactNode;
}) {
  // A review row has its property (filled by the database); a preview's row is found the same way here.
  const rows = useMemo(() => given.map((r) => (r.property_id ? r
    : { ...r, property_id: propertyForRm(foundation, r.location_id, { short: r.property_short, name: r.property_name }) })), [given, foundation]);
  const [f, setF] = useSticky<F>(`${stickyKey}.filters`, EMPTY);
  const [place, setPlace] = usePropertyPick(stickyKey);
  const [sel, setSel] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  /** Rows passing every filter except the one named: each list offers only what would show something. */
  const own = (r: any, skip?: keyof F) => (skip === 'pm' || !f.pm || r.manager_name === f.pm) && (skip === 'flag' || !f.flag || flagOf(r, f.flag))
    && (skip === 'min' || !f.min || Number(r.owed) >= Number(f.min))
    && (!f.q || `${r.name} ${r.unit ?? ''} ${r.property_short ?? ''}`.toLowerCase().includes(f.q.toLowerCase()));
  const passes = (r: any, skip?: keyof F) => own(r, skip) && matchesPick(foundation, r.property_id, place);
  // The property filter counts what the list's own filters leave.
  const placeRows = useMemo(() => rows.filter((r) => own(r)).map((r) => r.property_id),
  // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, f]);
  const opt = useMemo(() => {
    const uniq = (k: keyof F, get: (r: any) => any) => [...new Set(rows.filter((r) => passes(r, k)).map(get).filter(Boolean))].sort() as string[];
    return {
      pm: uniq('pm', (r) => r.manager_name),
      flag: FLAGS.filter((k) => rows.some((r) => passes(r, 'flag') && flagOf(r, k))),
      min: [1000, 2000, 3000, 5000].filter((x) => rows.some((r) => passes(r, 'min') && Number(r.owed) >= x)),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, f, place]);
  const shown = rows.filter((r) => passes(r));
  const cur = shown.find((r) => r.id === sel) ?? shown[0] ?? null;
  useEffect(() => { if (sel && !shown.some((r) => r.id === sel)) setSel(null); }, [shown, sel]);
  const narrow = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1100px)').matches;
  const open = (r: any) => { setSel(r.id); if (narrow()) setDrawer(true); };
  /** After a decision, the next tenant in the list comes up, so the review keeps moving. */
  const next = () => {
    const i = shown.findIndex((r) => r.id === cur?.id);
    const after = shown[i + 1] ?? null;
    setSel(after?.id ?? null);
    if (!after) setDrawer(false);
  };
  const dirty = JSON.stringify(f) !== JSON.stringify(EMPTY) || !pickIsEmpty(place);
  const all = canPick && picked && shown.length > 0 && shown.every((r) => picked.has(r.id));

  const cols: Column<any>[] = [
    // The box stays beside the name, however long the name: the name wraps, not the row (as on Payments).
    { key: 'name', label: 'Tenant', render: (r) => <><span className="n-row nowrap">
      {canPick && picked && onPick && <label className="n-check n-tap"><input type="checkbox" checked={picked.has(r.id)} aria-label={`Select ${r.name}`}
        onChange={() => { const n = new Set(picked); n.has(r.id) ? n.delete(r.id) : n.add(r.id); onPick(n); }} /></label>}
      <span className="n-strong n-grow">{r.name}</span></span>
      <span className="n-sub">{r.manager_name ? `PM ${r.manager_name}` : 'No PM in Rent Manager or Payroll setup'}</span></> },
    { key: 'property', label: 'Property', sortValue: propertyKey, render: (r) => <>{r.property_short || r.property_name || 'No property'}<span className="n-sub">{r.unit ?? ''}</span></> },
    { key: 'owed', label: 'Owes', kind: 'money', total: 'sum', render: (r) => <>{fmtMoney(r.owed)}<span className="n-sub">rent {fmtMoney(r.rent)}</span></> },
    { key: 'paid_this_month', label: 'Paid this month', render: (r) => <>{r.paid_this_month > 0 ? <span className="n-mono">{fmtMoney(r.paid_this_month)}</span> : 'Nothing'}<span className="n-sub">{r.on_time_6 ?? 0} of 6 on time</span></> },
    { key: 'recommendation', label: 'Suggested', sortValue: (r) => ['ntq', 'intake', 'wait', 'skip'].indexOf(r.recommendation), render: (r) => {
      const rec = REC[r.recommendation] ?? REC.skip;
      return <span className="n-row"><Badge tone={rec.tone}>{rec.label}</Badge>{r.skipped_before && <Badge tone="neutral">Skipped last month</Badge>}
        {r.life_event?.kind === 'deceased' && <Badge tone="stop">Deceased</Badge>}{r.life_event?.kind === 'moved_out' && <Badge tone="warn">Moved out</Badge>}
        {r.life_event?.kind === 'notice_to_vacate' && <Badge tone="info">Notice to vacate</Badge>}{r.do_not_ntq && <Badge tone="warn">PM: do not NTQ</Badge>}{r.rm_eviction && <Badge tone="warn">Eviction in RM</Badge>}</span>;
    } },
    ...extraCols,
    ...(decision ? [{ key: 'decision', label: 'Decision', sortValue: (r: any) => r.decision ?? (r.in_case ? 'case' : ''), render: decision }] : []),
  ];

  const recFor = (r: any) => { const x = record(r, next); return <TenantDetail key={r.id} r={r} rmUrl={x.rmUrl} decide={x.decide} calls={x.calls} />; };

  return (
    <>
      <Split label="The chosen tenant" list={
        <Card clip>
          <Toolbar end={canPick && picked && onPick && shown.length > 0
            ? <label className="n-check"><input type="checkbox" checked={!!all} onChange={() => onPick(all ? new Set() : new Set(shown.map((r) => r.id)))} /> Select all shown</label> : undefined}>
            <div className="n-search"><Icon name="search" />
              <input className="n-input sm" placeholder="Tenant, unit or property" aria-label="Find a tenant" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
            <select className="n-select sm" aria-label="Property manager" value={f.pm} onChange={(e) => setF({ ...f, pm: e.target.value })}>
              <option value="">Every PM</option>{opt.pm.map((x) => <option key={x}>{x}</option>)}</select>
            <PropertyFilter size="sm" foundation={foundation} rows={placeRows} value={place} onChange={setPlace} />
            {(opt.flag.length > 0 || f.flag) && <select className="n-select sm" aria-label="Flags" value={f.flag} onChange={(e) => setF({ ...f, flag: e.target.value as F['flag'] })}>
              <option value="">Every flag</option>{opt.flag.map((k) => <option key={k} value={k}>{FLAG[k]}</option>)}</select>}
            {(opt.min.length > 0 || f.min) && <select className="n-select sm" aria-label="Owes at least" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })}>
              <option value="">Every amount</option>{opt.min.map((x) => <option key={x} value={x}>Owes {fmtMoney(x, { whole: true })}+</option>)}</select>}
            {dirty && <Button size="sm" variant="ghost" onClick={() => { setF(EMPTY); setPlace(NO_PICK); }}>Clear filters</Button>}
          </Toolbar>
          <DataTable columns={cols} rows={shown} rowKey={(r) => r.id} stickyKey={`${stickyKey}.table`} onRowClick={open} pageSize={100}
            selected={(r) => r.id === cur?.id} attention={(r) => Boolean(r.do_not_ntq) && !r.decision}
            totalsLabel={(rs) => `Total, ${rs.length} tenant${rs.length === 1 ? '' : 's'}`} caption="Tenants on the review"
            empty={<Empty title={rows.length ? 'Nobody here.' : 'Nobody on the list.'}>{rows.length ? 'Nothing matches these filters. Clear them to see everyone.' : ''}</Empty>} />
          {footer}
        </Card>
      } record={cur ? <Card><div className="n-card-body">{recFor(cur)}</div></Card>
        : <Card><Empty title="Choose a tenant">Their figures, notes and ledger show here.</Empty></Card>} />
      {drawer && cur && <Drawer context="Monthly review" title={cur.name} onClose={() => setDrawer(false)}>{recFor(cur)}</Drawer>}
    </>
  );
}
