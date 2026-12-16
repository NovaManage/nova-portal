'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Page, PageHead, Card, CardHead, CardBody, DataTable, Badge, Button, Alert, Pills, PropertyFilter, TextButton, Toolbar, Empty, usePropertyPick, useSticky, type Column } from '@/components/ui';
import { matchesPick, NO_PICK, type Foundation } from '@/lib/property-foundation';
import { fmtDateTime, plural } from '@/components/ui/format';
import { reasonWords } from '@/lib/inventory-words';
import { resolveFlag } from '@/lib/inventory-office';
import { fileLink } from '@/lib/inventory-actions';
import { plainError } from '@/lib/plain-error';

type Row = { id: string; kind: string; serial: string; model: string; status: string; property_id: string | null; unit: string; cost: number; waiting: number | null };
type Flag = { id: string; kind: string; serial: string | null; model: string; pieceId: string | null; unit: string; reason: string | null;
  by: string; at: string; photo: string | null };

export const STATUS: Record<string, [string, 'ok' | 'info' | 'neutral' | 'warn']> = {
  ordered: ['Expected', 'neutral'], in_stock: ['In the warehouse', 'info'], installed: ['Installed', 'ok'], damaged: ['Damaged', 'warn'], returned: ['Returned', 'warn'],
};
const FLAG: Record<string, string> = {
  unexpected_box: 'A box arrived that nothing expected', unknown_appliance: 'An appliance not in the portal', other_unit: 'Installed or moved somewhere unplanned',
};

export default function AppliancesView({ rows: all, flags, canEdit, staleDays, foundation }: { rows: Row[]; flags: Flag[]; canEdit: boolean; staleDays: number; foundation: Foundation }) {
  const router = useRouter();
  // Remembered between visits, like every list's filters.
  const [show, setShow] = useSticky<string>('inventory.appliances.show', 'all');
  /* The property filter every module shares (location, portfolio, group, property; owner, Dec 16 2026), by the unit
     an appliance is in or meant for (a building counts under its property). One in the warehouse, with no unit,
     shows only when no place is picked. */
  const [place, setPlace, placed] = usePropertyPick('inventory.appliances');
  const placeRows = useMemo(() => all.map((r) => r.property_id), [all]);
  const rows = useMemo(() => (placed ? all.filter((r) => matchesPick(foundation, r.property_id, place)) : all), [all, placed, foundation, place]);
  const [doing, setDoing] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const shown = show === 'all' ? rows : show === 'waiting' ? rows.filter((r) => (r.waiting ?? 0) > staleDays) : rows.filter((r) => r.status === show);
  const waiting = rows.filter((r) => (r.waiting ?? 0) > staleDays).length;

  const columns: Column<Row>[] = [
    // A real link as well as the row click, so the keyboard (and the layout check) can open an appliance.
    { key: 'kind', label: 'Appliance', render: (r) => <Link href={`/inventory/appliances/${r.id}`}>{r.kind}</Link> },
    { key: 'serial', label: 'Serial', render: (r) => <span className="n-tabular">{r.serial || 'Not scanned yet'}</span> },
    { key: 'status', label: 'Status', render: (r) => <Badge tone={STATUS[r.status]?.[1] ?? 'neutral'}>{STATUS[r.status]?.[0] ?? r.status}</Badge> },
    { key: 'unit', label: 'Unit' },
    { key: 'waiting', label: 'Waiting', kind: 'num', render: (r) => (r.waiting == null ? '' : `${plural(r.waiting, 'day')}`), phoneHide: true },
    { key: 'cost', label: 'Cost', kind: 'money', total: 'sum', phoneHide: true },
  ];

  async function settle(id: string) {
    setError(null);
    const r = await resolveFlag(id, doing[id] ?? '');
    if (!r.ok) setError(plainError(r.error)); else router.refresh();
  }
  async function photo(path: string) {
    const r = await fileLink(path);
    if (r.ok) window.open(r.url, '_blank', 'noopener');
  }

  return (
    <Page template="list">
      <PageHead title={plural(rows.length, 'appliance')} lede="One record per appliance, found by its own serial number."
        short="Each appliance by its serial." />
      {error && <Alert tone="stop" slim title={error} />}
      {flags.length > 0 && (
        <Card>
          <CardHead title={`${plural(flags.length, 'thing')} the field flagged`} sub="Say what was done to clear each one." />
          <CardBody>
            <ul className="n-list">
              {flags.map((f) => (
                <li key={f.id}>
                  <span>
                    <strong>{FLAG[f.kind]}</strong>
                    <br /><span className="n-muted">{[f.serial && `Serial ${f.serial}`, f.model, f.unit, f.reason && reasonWords(f.reason), f.by,
                      fmtDateTime(f.at)].filter(Boolean).join('\u00a0· ')}</span>
                    {f.pieceId && <> <a className="n-link" href={`/inventory/appliances/${f.pieceId}`}>Open the appliance</a></>}
                    {f.photo && <> <TextButton onClick={() => photo(f.photo!)}>See the photo</TextButton></>}
                  </span>
                  {canEdit && <span className="n-row">
                    <input className="n-input" aria-label="What was done" placeholder="What was done"
                      value={doing[f.id] ?? ''} onChange={(e) => setDoing({ ...doing, [f.id]: e.target.value })} />
                    <Button size="sm" disabled={!(doing[f.id] ?? '').trim()} onClick={() => settle(f.id)}>Cleared</Button>
                  </span>}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}
      <Toolbar>
        <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={place} onChange={setPlace} />
        {placed && <TextButton onClick={() => setPlace(NO_PICK)}>Clear filters</TextButton>}
        <Pills label="Show" value={show} onChange={setShow} items={[
          { key: 'all', label: `Every appliance (${rows.length})` },
          { key: 'ordered', label: 'Expected' }, { key: 'in_stock', label: 'In the warehouse' }, { key: 'installed', label: 'Installed' },
          ...(waiting ? [{ key: 'waiting', label: `Waiting over ${staleDays} days (${waiting})` }] : []),
        ]} />
      </Toolbar>
      {shown.length === 0 ? <Empty title="No appliances here">{placed ? 'None is in or meant for a unit at the places picked. Pick other places, or press Clear filters.' : undefined}</Empty>
        : <DataTable columns={columns} rows={shown} rowKey={(r) => r.id} rowHref={(r) => `/inventory/appliances/${r.id}`}
            defaultSort={{ key: 'waiting', dir: 'desc' }} stickyKey="inventory-appliances" caption="Appliances" totalsLabel={(rs) => plural(rs.length, 'appliance')} />}
    </Page>
  );
}
