'use client';

import { useState } from 'react';
import type { BrokerPage, BrokerUnit } from '@/lib/leasing-brokers';
import { SEP } from '@/lib/leasing-units-core';
import { Alert, Card, DataTable, Empty, Page, PageHead, Toolbar, fmtMoney, plural, useSticky, type Column } from '@/components/ui';

const floorWords = (f: number | null) => (f === null ? null : f === 0 ? 'Ground floor' : f < 0 ? 'Basement' : `Floor ${f}`);
const shape = (u: BrokerUnit) => [u.bedrooms === null ? null : u.bedrooms === 0 ? 'Studio' : `${u.bedrooms} bd`,
  u.bathrooms === null ? null : `${u.bathrooms} ba`, u.den ? 'Den' : null].filter(Boolean).join(', ');
const extras = (u: BrokerUnit) => [floorWords(u.floor), u.elevator === null ? null : u.elevator ? 'Elevator' : 'Stairs only', u.step_free ? 'Step-free' : null,
  u.parking_included === null ? null : u.parking_included ? `Parking${u.parking_type ? `: ${u.parking_type}` : ' included'}` : 'No parking',
  u.heat_included === null ? null : u.heat_included ? 'Heat included' : 'Heat not included'].filter(Boolean).join(SEP);

/** The shared units, one row each, with a town and size filter and a search. */
export default function BrokersView({ broker, inactive, units }: BrokerPage) {
  const [town, setTown] = useSticky('leasing.brokers.town', '');
  const [beds, setBeds] = useSticky('leasing.brokers.beds', '');
  const [q, setQ] = useState('');
  const words = q.trim().toLowerCase();
  const towns = [...new Set(units.map((u) => u.city).filter((c): c is string => !!c))].sort();
  const bedChoices = [...new Set(units.map((u) => u.bedrooms).filter((b): b is number => b !== null))].sort((a, b) => a - b);
  const rows = units.filter((u) => (!town || u.city === town) && (beds === '' || String(u.bedrooms) === beds)
    && (!words || [u.name, u.street, u.city, u.property_name].some((x) => x?.toLowerCase().includes(words))));
  const staff = !broker;
  const cols: Column<BrokerUnit>[] = [
    { key: 'name', label: 'Unit', render: (u) => <><div className="n-strong">{u.street ? `${u.street}, ${u.name}` : u.name}</div>
      <div className="n-sub">{[u.city, u.property_name].filter(Boolean).join(SEP)}</div></> },
    { key: 'bedrooms', label: 'Size', sortValue: (u) => (u.bedrooms ?? -1) * 10 + (u.bathrooms ?? 0), render: (u) => <>
      <div>{shape(u) || 'Size not listed'}</div>{u.sqft ? <div className="n-sub">{u.sqft.toLocaleString('en-US')} sq ft</div> : null}</> },
    { key: 'rent_cents', label: 'Rent', kind: 'money', sortValue: (u) => u.rent_cents ?? -1, render: (u) => <>
      {u.rent_cents === null ? <span className="n-sub">Ask the leasing team</span> : fmtMoney(u.rent_cents / 100)}
      {u.specials.map((s) => <div key={s} className="n-sub">{s}</div>)}</> },
    { key: 'extras', label: 'Floor, parking and heat', noSort: true, render: (u) => extras(u) || <span className="n-sub">Not listed</span> },
    ...(staff ? [{ key: 'shared', label: 'Shared with', sortValue: (u: BrokerUnit) => u.shared ?? '', render: (u: BrokerUnit) => u.shared }] as Column<BrokerUnit>[] : []),
  ];
  const select = (label: string, value: string, set: (v: string) => void, all: string, opts: [string, string][]) => (
    opts.length > 1 || value ? <select className="n-select" aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{all}</option>{opts.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select> : null);

  return (
    <Page template="list">
      <PageHead title={plural(rows.length, 'unit')} short="Units shared with outside brokers."
        lede={staff ? 'Every unit shared with outside brokers that is vacant, offered and not reserved, and who sees it. A unit is shared from Units, the make-ready board or Move-outs.'
          : `Units Nova Management offers through ${broker!.firm ?? broker!.name}. Each is vacant and free to lease; one that is reserved leaves this list. Specials are shown only where you may offer them.`} />
      {inactive && <Alert tone="warn" title="Your broker access is paused">Nova Management has paused the units shared with you. Ask the leasing team to turn it back on.</Alert>}
      {!inactive && (
        <Card>
          <Toolbar>
            <input className="n-input n-search" type="search" aria-label="Find a unit" placeholder="Street, unit or town" value={q} onChange={(e) => setQ(e.target.value)} />
            {select('Town', town, setTown, 'Every town', towns.map((t) => [t, t]))}
            {select('Bedrooms', beds, setBeds, 'Any bedrooms', bedChoices.map((b) => [String(b), b === 0 ? 'Studio' : `${b} bedroom${b === 1 ? '' : 's'}`]))}
          </Toolbar>
          {units.length ? (
            <DataTable columns={cols} rows={rows} rowKey={(u) => u.id} defaultSort={{ key: 'rent_cents', dir: 'asc' }} stickyKey="leasing.brokers" pageSize={50}
              caption="Units shared with brokers" empty="No unit matches. Clear the filters." />
          ) : <Empty title="No units shared right now">{staff ? 'Share a vacant unit from Units, the make-ready board or Move-outs.' : 'New units show here as soon as Nova shares them with you.'}</Empty>}
        </Card>)}
    </Page>
  );
}
