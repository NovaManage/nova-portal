'use client';

import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  Badge, Button, Card, DataTable, Empty, Icon, PageHead, Pills, Toolbar, fmtDate, type Column, type Tone,
} from '@/components/ui';
import { PAY_TYPE_LABEL } from '@/lib/format';
import { todayNY } from '@/lib/dates';
import { categoryTone } from './tones';
import { useCan } from '@/components/Session';
import { STATES, usePolicyFilters, inPropertyOrGroup, PropertySelect, type StateKey } from './usePolicyFilters';

type Row = {
  id: string;
  policy_number: string;
  effective_date: string;
  expiration_date: string;
  total_premium: string;
  pay_type: string | null;
  status: string;
  is_draft: boolean;
  source_row: number | null;
  policy_type: string; category: string; carrier: string | null; brokerage: string | null;
  effective_status: string; has_successor: boolean;
  policy_allocations: { premium: string | null; properties: { name: string } | null }[];
};


// States only: green is in force, amber needs finishing, brick ended badly; the rest are quiet.
export const STATUS_TONE: Record<string, Tone> = {
  'in force': 'ok', upcoming: 'outline', draft: 'warn', expired: 'neutral', cancelled: 'stop', rewritten: 'neutral',
  // A past policy, for the record (lib/past-policy): ended before the portal tracked it.
  past: 'neutral',
};

/** Days from today to an ISO date, in New York. */
const daysTo = (iso: string) => Math.round((Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${todayNY()}T12:00:00Z`)) / 86_400_000);
const RENEWAL_WINDOW = 90;

export default function PolicyTable({ rows, groups, parentOf, intro, introShort, action, error }: {
  rows: Row[]; groups: any[]; parentOf: Record<string, string>;
  intro?: React.ReactNode; introShort?: React.ReactNode; action?: React.ReactNode; error?: React.ReactNode;
}) {
  // Filters persist for the session, so opening a policy and coming back does
  // not silently reset the list you were working through. The register beside each
  // policy record reads the same pill.
  // Premiums are Policies › Money and accruals: without it the column isn't there at all (the
  // database gives no premium either; security review H2).
  const seesMoney = useCan('insurance.policies.money');
  const { q, setQ, state, setState, property, setProperty, clear } = usePolicyFilters();
  const params = useSearchParams();

  useEffect(() => {
    // A link that names a view (the menu's "drafts to finish") wins over the saved one.
    const asked = params.get('show');
    if (asked && STATES.some((s) => s.key === asked)) { setState(asked as StateKey); setQ(''); setProperty(''); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  /**
   * Every name a policy can be found under: the properties on it, the Rent
   * Manager parent those roll up to, and — for a policy written at entity level
   * with no property — the entity. Without the last two, some policies would be
   * unreachable from this filter entirely.
   */
  const namesFor = (p: Row): string[] => {
    const out = new Set<string>();
    for (const a of p.policy_allocations ?? []) {
      const n = a.properties?.name;
      if (n) {
        out.add(n);
        const parent = parentOf[n];
        if (parent) out.add(parent);
      } else if ((a as any).entities?.name) {
        out.add((a as any).entities.name);
      }
    }
    return [...out];
  };

  const inProperty = (p: Row) => inPropertyOrGroup(property, namesFor(p), groups);
  const namesPerPolicy = useMemo(() => rows.map(namesFor),
  // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, parentOf]);
  // Everything is already loaded, so filtering happens as you type — no round
  // trip, and the search covers carrier and property, not just policy number.
  const matchesText = (p: Row) => {
    const needle = q.trim().toLowerCase();
    if (!needle) return true;
    return [p.policy_number, p.carrier, p.brokerage, p.policy_type, p.pay_type ? PAY_TYPE_LABEL[p.pay_type] : '',
      ...(p.policy_allocations ?? []).map((a) => a.properties?.name)].filter(Boolean).join(' ').toLowerCase().includes(needle);
  };
  const narrowedRows = rows.filter((p) => inProperty(p) && matchesText(p));
  const matcher = (STATES.find((s) => s.key === state) ?? STATES[0]).match;
  const filtered = narrowedRows.filter((p) => matcher(p.effective_status));
  const counts = Object.fromEntries(STATES.map((st) => [st.key, narrowedRows.filter((p) => st.match(p.effective_status)).length]));

  const noun = state === 'draft' ? 'drafts' : state === 'ended' ? 'ended policies' : state === 'current' ? 'current policies' : 'policies';
  const narrowed = Boolean(q || property);

  const cols: Column<Row>[] = [
    { key: 'policy_number', label: 'Policy', className: 'n-nowrap', render: (p) => (
      <Link href={`/policies/${p.id}`}>{p.policy_number}</Link>
    ) },
    { key: 'policy_type', label: 'Type', render: (p) => <Badge tone={categoryTone(p.category)}>{p.policy_type}</Badge> },
    { key: 'carrier', label: 'Carrier', render: (p) => p.carrier ?? <Badge tone="stop">Missing</Badge> },
    /* On a phone each row is a card: the property list and the pay type wrapped word by word
       and made each card half a screen. Both stay on the desk table and on the policy itself. */
    { key: 'properties', label: 'Properties', phoneHide: true, sortValue: (p) => namesFor(p)[0] ?? null, render: (p) => {
      const props = (p.policy_allocations ?? []).map((a) => a.properties?.name).filter(Boolean);
      const needsBreakdown = seesMoney && (p.policy_allocations ?? []).some((a) => a.premium === null);
      return (
        <>
          {props.length ? props.join(', ') : <span className="n-sub">entity level</span>}
          {needsBreakdown && props.length > 1 && <div><Badge tone="warn">Needs breakdown</Badge></div>}
        </>
      );
    } },
    { key: 'expiration_date', label: 'Expires', render: (p) => {
      // Expiry leads, with how far off it is.
      const d = daysTo(p.expiration_date);
      const live = ['in force', 'upcoming'].includes(p.effective_status);
      const soon = live && d >= 0 && d <= RENEWAL_WINDOW;
      return (
        <>
          <div className={soon ? 'n-strong' : undefined}>{fmtDate(p.expiration_date)}</div>
          <div className="n-sub">{live && d >= 0 ? `in ${d} day${d === 1 ? '' : 's'}` : `from ${fmtDate(p.effective_date)}`}</div>
        </>
      );
    } },
    { key: 'pay_type', label: 'Pay type', phoneHide: true, sortValue: (p) => (p.pay_type ? PAY_TYPE_LABEL[p.pay_type] : null),
      render: (p) => (p.pay_type ? PAY_TYPE_LABEL[p.pay_type] : <Badge tone="warn">Not set</Badge>) },
    ...(seesMoney ? [{ key: 'total_premium', label: 'Premium', kind: 'money', sortValue: (p: Row) => Number(p.total_premium), total: 'sum' } as Column<Row>] : []),
    { key: 'effective_status', label: 'State', render: (p) => (
      <><Badge tone={STATUS_TONE[p.effective_status] ?? 'neutral'}>{String(p.effective_status).replace(/^./, (c) => c.toUpperCase())}</Badge>
        {p.has_successor && <div><Badge>Renewed</Badge></div>}</>
    ) },
  ];

  return (
    <>
      {/* The title says what is on screen, not what is in the database. */}
      <PageHead title={<>{filtered.length} {noun}{narrowed && <span className="n-muted"> of {counts[state]}</span>}</>}
        lede={intro} short={introShort} actions={action} />
      {error}
      <Card clip>
        <Toolbar end={<>
          <span className="n-sub n-tabular">{filtered.length} of {rows.length}</span>
          {(q || property || state !== 'current') && (
            <Button size="sm" onClick={clear}>Clear filters</Button>
          )}
        </>}>
          <div className="n-search"><Icon name="search" />
            <input className="n-input sm" type="search" value={q} onChange={(e) => setQ(e.target.value)}
              placeholder="Find a policy" aria-label="Find a policy" />
          </div>
          <PropertySelect value={property} onChange={setProperty} groups={groups} namesPerPolicy={namesPerPolicy} />
          <Pills label="Show" value={state} onChange={setState}
            items={STATES.map((s) => ({ key: s.key, label: s.label, count: counts[s.key] }))} />
        </Toolbar>
        <DataTable columns={cols} rows={filtered} rowKey={(p) => p.id} rowHref={(p) => `/policies/${p.id}`}
          stickyKey="ins.policies" caption={`${filtered.length} ${noun}`}
          // Whatever expires next, first: that is the question this page usually gets opened to answer.
          defaultSort={{ key: 'expiration_date', dir: 'asc' }}
          totalsLabel={(rs) => `Total, ${rs.length} ${rs.length === 1 ? 'policy' : 'policies'}`}
          empty={state === 'draft' && !narrowed
            ? <Empty ok title="No drafts left to finish" />
            : <Empty title={`No ${noun} match`} action={<Button size="sm" onClick={() => { setQ(''); setProperty(''); setState('all'); }}>Show all {rows.length}</Button>} />} />
      </Card>
    </>
  );
}
