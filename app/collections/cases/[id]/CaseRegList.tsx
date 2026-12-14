'use client';

import { useMemo } from 'react';
import { Badge, MultiSelect, Pills, RegList, useSticky, fmtDate, fmtMoney, type RegItem } from '@/components/ui';
import type { NtqRow } from '@/lib/collections-registers';
import { useNtqFilters } from '../useNtqFilters';
import { LEGAL_START, enrichLegal, legalView, isOverdue, isToday, type LegalFilters } from '../../court/legalFilters';

/** The register beside a case: its own kind only, with the rows its list page has. */
export type Register =
  | { kind: 'ntq'; rows: NtqRow[]; stages: Array<{ key: string; label: string; count: number }>; owedHidden: boolean }
  | { kind: 'legal'; rows: any[]; owedHidden: boolean };

/**
 * The list beside a case, with every filter of its own register (owner, Dec 14 2026: "NTQ options on
 * the NTQ case details and the Legal filter options when I am on a legal case details"; NTQ and legal
 * are two registers and are not mixed). The filters are the list page's own, kept under the same keys,
 * so the list here is the one being worked through there, and a change here is there too.
 */
export default function CaseRegList({ register, currentId, today }: { register: Register; currentId: string; today: string }) {
  return register.kind === 'ntq'
    ? <NtqRegList rows={register.rows} stages={register.stages} owedHidden={register.owedHidden} currentId={currentId} />
    : <LegalRegList rows={register.rows} owedHidden={register.owedHidden} currentId={currentId} today={today} />;
}

const owedOf = (hidden: boolean, v: unknown) => (hidden ? 'Hidden' : fmtMoney(Number(v ?? 0)));

function NtqRegList({ rows, stages, owedHidden, currentId }: { rows: NtqRow[]; stages: Array<{ key: string; label: string; count: number }>; owedHidden: boolean; currentId: string }) {
  // The stage on the NTQ cases page is in its address and kept for the session; here, what was kept.
  const [kept] = useSticky('coll.cases.stage', '');
  const f = useNtqFilters(rows, kept, stages);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  // Every filter of the register, the search included, exactly as the NTQ cases page applies them.
  const match = (it: RegItem) => { const r = byId.get(it.id); return Boolean(r && f.match(r)); };
  const items: RegItem[] = rows.map((r) => ({
    id: r.id, href: `/collections/cases/${r.id}`, a: r.name, b: owedOf(owedHidden, r.owed),
    c: `${r.where} · ${r.stageLabel}${r.test ? ' · test' : ''}`,
    d: r.late ? <Badge tone="stop">Late</Badge> : r.due ? fmtDate(r.due, { year: false }) : '',
    // The register's own search: name, property, unit, PM and location.
    text: `${r.name} ${r.where} ${r.propertySort} ${r.pm ?? ''} ${r.location ?? ''}`,
  }));
  return (
    <RegList title="NTQ cases" label="NTQ cases" items={items} currentId={currentId} stickyKey="coll.cases"
      filters={{
        q: f.q, setQ: f.setQ, pill: '', setPill: () => {}, match,
        extra: <div className="n-row">
          <MultiSelect label="Stage" all="Every open stage" noun="stages" value={f.chosen} onChange={(v) => f.setKept(v.join(','))} items={f.stageItems} />
          <MultiSelect label="Portfolio" all="Every portfolio" noun="portfolios" value={f.ports} onChange={f.setPorts} items={f.portItems} />
          {(f.grpItems.length > 0 || f.grps.length > 0) && <MultiSelect label="Property group" all="Every property group" noun="groups" value={f.grps} onChange={f.setGrps} items={f.grpItems} />}
          <MultiSelect label="Property" all="Every property" noun="properties" value={f.props} onChange={f.setProps} items={f.propItems} />
        </div>,
      }} />
  );
}

function LegalRegList({ rows, owedHidden, currentId, today }: { rows: any[]; owedHidden: boolean; currentId: string; today: string }) {
  const [f, setF] = useSticky<LegalFilters>('coll.legal.filters', LEGAL_START);
  const enriched = useMemo(() => enrichLegal(rows, today), [rows, today]);
  const v = legalView(enriched, f);
  /* The tab is RegList's pill; every other filter is matched here. The other tab counts what it would
     show when chosen (choosing a tab starts its status and focus afresh, as on the Legal cases page). */
  const other = legalView(enriched, { ...f, tab: f.tab === 'cases' ? 'stip' : 'cases', status: [], focus: '' });
  const shownIds = new Set([...v.shown, ...other.shown].map((r: any) => r.id));
  const match = (it: RegItem) => shownIds.has(it.id);
  // Listed in the register's own order (property, then unit); the tab decides which list.
  const items: RegItem[] = [...v.active, ...v.stips].map((r: any) => ({
    id: r.id, href: `/collections/court/${r.id}`, group: r.status === 'Stipulation' ? 'stip' : 'cases',
    a: r.name, b: owedOf(owedHidden, r.owed_now),
    c: `${`${r.property_short ?? ''} ${r.unit ?? ''}`.trim()} · ${r.status === 'Case closed' ? 'Closed' : r.status}${r.is_test ? ' · test' : ''}`,
    d: isOverdue(r) ? <Badge tone="stop">{r.ss ? `${r.missed} missed` : 'Overdue'}</Badge> : isToday(r) ? <Badge tone="warn">Today</Badge>
      : r.held ? <Badge tone="info">On hold</Badge> : r.due && r.status !== 'Case closed' ? fmtDate(r.due, { year: false }) : '',
    text: `${r.name} ${r.property_short ?? ''} ${r.unit ?? ''} ${r.docket_no ?? ''}`,
  }));
  return (
    <RegList title="Legal cases" label="Legal cases" items={items} currentId={currentId} stickyKey="coll.legal"
      pills={[{ key: 'cases', label: 'With the attorney' }, { key: 'stip', label: 'Stipulations' }]}
      filters={{
        q: f.q, setQ: (q) => setF({ ...f, q }), pill: f.tab, setPill: (k) => setF({ ...f, tab: k as LegalFilters['tab'], status: [], focus: '' }), match,
        extra: <>
          <div className="n-row">
            {v.locs.length > 1 && <select className="n-select sm" aria-label="Location" value={f.loc} onChange={(e) => setF({ ...f, loc: e.target.value })}>
              <option value="">Every location</option>{v.locs.map((l) => <option key={l}>{l}</option>)}</select>}
            {f.tab === 'cases' && <MultiSelect label="Status" all="Every status" noun="statuses" value={v.picked} onChange={(s) => setF({ ...f, status: s })} items={v.statusItems} />}
            {f.tab === 'cases' && <label className="n-check"><input type="checkbox" checked={f.closed} onChange={(e) => setF({ ...f, closed: e.target.checked })} /> Closed too</label>}
          </div>
          <Pills label="Focus" value={f.focus} onChange={(k) => setF({ ...f, focus: f.focus === k ? '' : k })} items={[
            { key: 'overdue' as const, label: 'Overdue', count: v.overdue }, ...(f.tab === 'cases' ? [{ key: 'today' as const, label: 'Due today', count: v.dueToday }] : []),
          ]} />
        </>,
      }} />
  );
}
