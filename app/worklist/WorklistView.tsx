'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import {
  Badge, Button, Card, DataTable, Empty, Figures, Icon, Seg, Toolbar, fmtDate, useSticky, type Column,
} from '@/components/ui';
import type { Foundation } from '@/lib/property-foundation';
import { NO_PICK } from '@/lib/property-foundation';
import { PolicyPlaceFilter, policyInPick } from '../policies/usePolicyFilters';
import { usePropertyPick } from '@/components/ui';
import { categoryTone } from '../policies/tones';
import { useCan } from '@/components/Session';
import { GO_LIVE, needsOf } from '@/lib/insurance-worklist';

type Row = {
  policy_id: string; policy_number: string; carrier: string | null;
  policy_type: string; category: string | null; effective_date: string;
  total_premium: string; missing: string[] | null; properties: string[]; is_draft: boolean;
  /** The properties (or parts) it covers, for the shared property filter. */
  propertyIds: string[];
};

/**
 * The worklist, grouped by the first thing each policy needs.
 *
 * A list of 69 incomplete policies is a chore; the same 69 sorted into "needs a
 * breakdown", "needs finance terms", "needs a document" is a plan. Each policy
 * sits under the first thing it needs, so nothing is counted twice and every group
 * is genuinely actionable.
 */
const STEPS = [
  { key: 'carrier', label: 'Needs a carrier' },
  { key: 'pay type', label: 'Needs a pay type' },
  { key: 'premium breakdown per property', label: 'Needs a breakdown' },
  { key: 'finance terms', label: 'Needs finance terms' },
  { key: 'installment schedule', label: 'Needs a schedule' },
  { key: 'policy number', label: 'Needs a number' },
  { key: 'policy document', label: 'Needs the document' },
  // A draft with every field filled: it only has to go live (lib/insurance-worklist).
  { key: GO_LIVE, label: 'Ready to go live' },
];
const firstNeed = (r: Row) => STEPS.find((s) => needsOf(r).includes(s.key));

export default function WorklistView({ rows, foundation }: { rows: Row[]; foundation: Foundation }) {
  // Premiums are Policies › Money and accruals (security review H2).
  const seesMoney = useCan('insurance.policies.money');
  const [carrier, setCarrier] = useSticky('ins.worklist.carrier', '');
  // The property filter every module shares (location, portfolio, group, property; a part counts under its property).
  const [place, setPlace, property] = usePropertyPick('ins.worklist');
  const [type, setType] = useSticky('ins.worklist.type', '');
  const [q, setQ] = useSticky('ins.worklist.q', '');
  const [step, setStep] = useSticky<string>('ins.worklist.step', '');
  const [view, setView] = useSticky<'grouped' | 'list'>('ins.worklist.view', 'grouped');

  const options = useMemo(() => ({
    carriers: [...new Set(rows.map((r) => r.carrier).filter(Boolean))].sort() as string[],
    types: [...new Set(rows.map((r) => r.policy_type))].sort(),
  }), [rows]);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => (!carrier || r.carrier === carrier) && (!type || r.policy_type === type)
      && (!property || policyInPick(foundation, r.propertyIds, place))
      && (!t || [r.policy_number, r.carrier, r.policy_type, ...r.properties].join(' ').toLowerCase().includes(t)));
  }, [rows, carrier, property, place, foundation, type, q]);
  // The other filters' rows, for the property filter's counts.
  const idsPerPolicy = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => (!carrier || r.carrier === carrier) && (!type || r.policy_type === type)
      && (!t || [r.policy_number, r.carrier, r.policy_type, ...r.properties].join(' ').toLowerCase().includes(t))).map((r) => r.propertyIds);
  }, [rows, carrier, type, q]);
  const stepIndex = (r: Row) => { const i = STEPS.findIndex((s) => s.key === firstNeed(r)?.key); return i < 0 ? STEPS.length : i; };
  // Grouped, the rows run in the order of the steps so each group is one band.
  const shown = (step ? filtered.filter((r) => firstNeed(r)?.key === step) : filtered)
    .slice().sort((a, b) => (view === 'grouped' ? stepIndex(a) - stepIndex(b) : 0));

  // Two numbers matter and they are different: how many policies are blocked on
  // this step right now, and how many will need it eventually.
  const figures = STEPS.map((s) => ({
    s, now: filtered.filter((r) => firstNeed(r)?.key === s.key).length,
    later: filtered.filter((r) => needsOf(r).includes(s.key)).length,
  })).filter((f) => f.later > 0);

  const anyFilter = carrier || property || type || q || step;
  const cols: Column<Row>[] = [
    { key: 'policy_number', label: 'Policy', render: (r) => <Link href={`/policies/${r.policy_id}`}>{r.policy_number}</Link> },
    { key: 'carrier', label: 'Carrier', render: (r) => r.carrier ?? <Badge tone="stop">Missing</Badge> },
    { key: 'policy_type', label: 'Type', render: (r) => <Badge tone={categoryTone(r.category)}>{r.policy_type}</Badge> },
    { key: 'properties', label: 'Properties', sortValue: (r) => r.properties.join(', ') || null,
      render: (r) => r.properties.length ? <>{r.properties.slice(0, 2).join(', ')}{r.properties.length > 2 && ` +${r.properties.length - 2}`}</> : '—' },
    { key: 'effective_date', label: 'Effective', render: (r) => fmtDate(r.effective_date) },
    ...(seesMoney ? [{ key: 'total_premium', label: 'Premium', kind: 'money', sortValue: (r: Row) => Number(r.total_premium), total: 'sum' } as Column<Row>] : []),
    { key: 'missing', label: 'What is missing', sortValue: (r) => (r.missing ?? []).length,
      render: (r) => (r.missing ?? []).length
        ? <span className="n-row tight">{(r.missing ?? []).map((m) => <Badge key={m} tone="warn" className="wrap">{m}</Badge>)}</span>
        : <span className="n-muted">Nothing: ready to go live</span> },
  ];

  return (
    <>
      {figures.length > 0 && (
        <Figures label="What the policies need next" items={figures.map((f) => ({
          label: f.s.label, value: String(f.now), sub: `blocked on this now\u00a0· ${f.later} will need it`,
          onClick: () => setStep(step === f.s.key ? '' : f.s.key), pressed: step === f.s.key,
        }))} />
      )}
      <Card clip>
        <Toolbar end={<>
          <span className="n-sub n-tabular">{shown.length} of {rows.length}</span>
          {anyFilter && <Button size="sm" onClick={() => { setCarrier(''); setPlace(NO_PICK); setType(''); setQ(''); setStep(''); }}>Clear filters</Button>}
          <Seg label="Show" value={view} onChange={setView} items={[{ key: 'grouped', label: 'By next step' }, { key: 'list', label: 'One list' }]} />
        </>}>
          <div className="n-search"><Icon name="search" />
            <input className="n-input sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a policy, carrier or property" aria-label="Find a policy, carrier or property" />
          </div>
          <select className="n-select sm" aria-label="Carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)}>
            <option value="">Every carrier</option>
            {options.carriers.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <PolicyPlaceFilter foundation={foundation} idsPerPolicy={idsPerPolicy} value={place} onChange={setPlace} />
          <select className="n-select sm" aria-label="Policy type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Every type</option>
            {options.types.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </Toolbar>
        <DataTable columns={cols} rows={shown} rowKey={(r) => r.policy_id} rowHref={(r) => `/policies/${r.policy_id}`}
          stickyKey="ins.worklist" caption="Incomplete policies" pageSize={50}
          groupBy={view === 'grouped' ? (r) => firstNeed(r)?.label ?? 'Something else' : undefined}
          totalsLabel={(rs) => `Total, ${rs.length} policies`}
          empty={<Empty ok={!anyFilter} title={anyFilter ? 'Nothing outstanding matches those filters' : 'Every policy is complete'}>
            {anyFilter ? 'Clear the filters to see every incomplete policy.' : 'Nothing is waiting to be filled in.'}</Empty>} />
      </Card>
    </>
  );
}
