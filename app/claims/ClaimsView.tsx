'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useCan } from '@/components/Session';
import { Badge, Button, Card, DataTable, Empty, Figures, Icon, Money, PropertyFilter, Toolbar, fmtDate, fmtMoney, usePropertyPick, useSticky, type Column, PageHead } from '@/components/ui';
import { matchesPick, type Foundation } from '@/lib/property-foundation';
import ClaimForm, { CLAIM_STATUS, STATUS_CHIP } from './ClaimForm';

/**
 * The register.
 *
 * Open claims first, because those are the ones costing something today, and
 * the totals across the top are what a broker asks for at renewal: how many,
 * how much reserved, how much paid.
 */
export default function ClaimsView({ claims, policies, properties, carriers, foundation }: {
  claims: any[]; policies: any[]; properties: any[]; carriers: any[]; foundation: Foundation;
}) {
  const canEdit = useCan('insurance.claims', 'edit');
  // Reserve and paid are Claims › Amounts (security review H2).
  const seesAmounts = useCan('insurance.claims.amounts');
  const [adding, setAdding] = useState(false);
  const [status, setStatus] = useSticky<string>('ins.claims.status', 'open');
  // The property filter every module shares (location, portfolio, group, property; a part counts under its
  // property). A claim with no property of its own sits at its policy's properties.
  const [place, setPlace, property] = usePropertyPick('ins.claims');
  const inPlace = (c: any) => {
    const ids: string[] = c.property_ids ?? [];
    return ids.length ? ids.some((id) => matchesPick(foundation, id, place)) : matchesPick(foundation, null, place);
  };
  const [q, setQ] = useSticky('ins.claims.q', '');

  const others = claims.filter((c) => {
    if (status === 'open' && !c.is_open) return false;
    if (status !== 'open' && status !== 'all' && c.status !== status) return false;
    if (q) {
      const hay = [c.policy_number, c.claim_number, c.property, c.carrier, c.cause, c.description].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });
  const shown = property ? others.filter(inPlace) : others;
  // Each claim's properties once, for the filter's counts.
  const placeRows = others.flatMap((c) => [...new Set<string>(c.property_ids ?? [])]);

  const sum = (k: string) => shown.reduce((s, c) => s + Number(c[k] ?? 0), 0);
  const openCount = claims.filter((c) => c.is_open).length;
  const propertyNames = [...new Set(claims.map((c) => c.property).filter(Boolean))].sort() as string[];

  const cols: Column<any>[] = [
    { key: 'claim_number', label: 'Claim', render: (c) => (
      <>
        <Link href={`/claims/${c.id}`}>{c.claim_number ?? 'no claim number'}</Link>
        <div className="n-sub">{c.policy_number}&nbsp;· {c.policy_type}{c.carrier ? `\u00a0· ${c.carrier}` : ''}</div>
        {c.cause && <div className="n-small">{c.cause}</div>}
      </>
    ) },
    { key: 'property', label: 'Property' },
    { key: 'date_of_loss', label: 'Loss', render: (c) => fmtDate(c.date_of_loss) },
    { key: 'status', label: 'Status', render: (c) => <Badge tone={STATUS_CHIP[c.status] ?? 'neutral'}>{CLAIM_STATUS[c.status] ?? c.status}</Badge> },
    ...(seesAmounts ? [
      { key: 'reserve_amount', label: 'Reserve', kind: 'money', total: 'sum',
        sortValue: (c: any) => (c.reserve_amount == null ? null : Number(c.reserve_amount)) },
      // Nothing paid yet is $0.00, as the totals row and the claim itself say (INS-03).
      { key: 'paid_amount', label: 'Paid', kind: 'money', total: 'sum', render: (c: any) => fmtMoney(c.paid_amount ?? 0),
        sortValue: (c: any) => (c.paid_amount == null ? null : Number(c.paid_amount)) },
    ] as any[] : []),
    { key: 'last_contact', label: 'Last contact', render: (c) => (c.last_contact
      ? <>{fmtDate(c.last_contact)}<div className="n-sub">{c.comms} logged</div></>
      : <Badge tone="stop">nothing logged</Badge>) },
  ];

  return (
    <>
      {/* The page's one main action sits in its head (so the menu's own "New policy" stands down), not in the toolbar. */}
      <PageHead title="Claims"
        lede="Every loss against every policy, what the carrier is holding against it, and the log of what was said, by whom and when."
        actions={canEdit ? <Button variant="primary" onClick={() => setAdding(true)}>Record a claim</Button> : undefined} />
      <Figures label="The register in figures" items={[
        { label: 'Open claims', value: String(openCount), tone: openCount ? 'warn' : undefined, sub: `of ${claims.length} on the register`,
          onClick: () => setStatus(status === 'open' ? 'all' : 'open'), pressed: status === 'open' },
        ...(seesAmounts ? [
          { label: 'Reserved', value: <Money value={sum('reserve_amount')} />, sub: 'across what is shown' },
          { label: 'Paid', value: <Money value={sum('paid_amount')} />, sub: 'settled and part-settled' },
        ] : []),
        { label: 'Properties affected', value: String(propertyNames.length), sub: 'with a claim on file' },
      ]} />

      <Card clip>
        <Toolbar>
          <div className="n-search"><Icon name="search" />
            <input className="n-input sm" value={q} onChange={(e) => setQ(e.target.value)}
              placeholder="Policy, claim number, cause" aria-label="Find a claim" />
          </div>
          <select className="n-select sm" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="open">Open: anything not closed</option>
            <option value="all">Everything</option>
            {Object.entries(CLAIM_STATUS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <PropertyFilter size="sm" foundation={foundation} rows={placeRows} value={place} onChange={setPlace} />
        </Toolbar>
        <DataTable columns={cols} rows={shown} rowKey={(c) => c.id} rowHref={(c) => `/claims/${c.id}`}
          stickyKey="ins.claims" caption="Claims" pageSize={50} attention={(c) => c.is_open && !c.last_contact}
          // The column totals, for what is shown: the same sums as the figures above.
          totalsLabel={(rs) => `Total, ${rs.length} ${rs.length === 1 ? 'claim' : 'claims'}`}
          empty={<Empty title={claims.length === 0 ? 'Nothing on the register yet' : 'No claims match'}>
            {claims.length === 0 ? 'A claim recorded here shows on its policy too.' : 'Clear the filters to see every claim.'}</Empty>} />
      </Card>

      {adding && <ClaimForm claim={{}} policies={policies} properties={properties} carriers={carriers} onClose={() => setAdding(false)} />}
    </>
  );
}
