'use client';

import { useState } from 'react';
import { savePlace } from '@/lib/leasing-autoreply-actions';
import type { PlaceView } from '@/lib/leasing-data';
import { mapLink } from '@/lib/leasing-places-core';
import { useAct } from '@/components/leasing/useAct';
import { Alert, Badge, Button, Card, CardHead, DataTable, Drawer, Field, plural, type Column } from '@/components/ui';


/*
 * Where every building is (owner, Dec 10 2026): each property's own address and each building its units
 * are at, from Rent Manager, with the position the geocoder found and the neighbourhood the team names.
 * The automatic reply offers units near the one a renter asked about from these. Edit on Units names a
 * neighbourhood, or places a building the geocoder couldn't find.
 */
export default function Places({ places, canEdit }: { places: PlaceView[]; canEdit: boolean }) {
  const [open, setOpen] = useState<PlaceView | null>(null);
  if (!places.length) return null;
  const missing = places.filter((p) => p.lat === null).length;
  const cols: Column<PlaceView>[] = [
    { key: 'street', label: 'Address', render: (p) => <>
      <div className="n-strong">{p.street}</div>
      <div className="n-sub">{[p.city, [p.state, p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'No city in Rent Manager'}</div></> },
    { key: 'property_name', label: 'Property', render: (p) => <>{p.property_name}{p.is_property && <div className="n-sub">The property’s own address</div>}</> },
    { key: 'neighbourhood', label: 'Neighbourhood', sortValue: (p) => p.neighbourhood ?? '~', render: (p) => p.neighbourhood ?? <span className="n-sub">Not named</span> },
    { key: 'lat', label: 'On the map', sortValue: (p) => (p.lat === null ? 0 : 1), render: (p) => (p.lat === null
      ? <><Badge tone="warn">Not placed</Badge>{p.locate_error && <div className="n-sub">{p.locate_error}</div>}</>
      : <a className="n-link" href={mapLink(p)} target="_blank" rel="noreferrer">{p.located_by === 'person' ? 'Placed by hand' : 'Found by its address'}</a>) },
    { key: 'units', label: 'Units', kind: 'num', render: (p) => `${p.units.toLocaleString('en-US')}${p.offered ? ` (${p.offered} offered)` : ''}` },
  ];
  return (
    <>
      <Card clip>
        <CardHead title="Where the buildings are" level={2}
          sub={`${plural(places.length, 'address', 'addresses')} from Rent Manager. Automatic replies offer units near the one a renter asked about from these.${missing ? ` ${plural(missing, 'is', 'are')} not on the map yet.` : ''}`} />
        <DataTable columns={cols} rows={places} rowKey={(p) => p.id} onRowClick={canEdit ? (p) => setOpen(p) : undefined}
          defaultSort={{ key: 'units', dir: 'desc' }} stickyKey="leasing.units.places" pageSize={10} attention={(p) => p.lat === null}
          empty="No addresses yet. They arrive with the next read of Rent Manager." />
      </Card>
      {open && <PlaceDrawer place={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function PlaceDrawer({ place: p, onClose }: { place: PlaceView; onClose: () => void }) {
  const { run, busy } = useAct();
  const [hood, setHood] = useState(p.neighbourhood ?? '');
  const [pos, setPos] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = () => run(() => savePlace(p.id, { neighbourhood: hood, position: pos }), { quiet: true })
    .then((r) => { if (r?.ok) onClose(); else if (r) setError((r as any).error); });
  return (
    <Drawer title={p.street} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>Save</Button></>}>
      <div className="n-stack">
        {error && <Alert tone="stop" title={error} />}
        <p className="n-sub">{[p.city, p.state, p.zip].filter(Boolean).join(', ')}. The address is Rent Manager’s: change it there.</p>
        <Field label="Neighbourhood" htmlFor="pl-hood" optional hint="The name renters know it by. Said in replies with the street and city.">
          <input id="pl-hood" className="n-input" value={hood} maxLength={80} onChange={(e) => setHood(e.target.value)} />
        </Field>
        <Field label="Position on the map" htmlFor="pl-pos" optional
          hint={p.lat === null ? 'The geocoder couldn’t find it. Copy its latitude, longitude from a map (41.7637, -72.6851).'
            : `Now ${p.lat}, ${p.lng}${p.located_by === 'person' ? ', placed by hand' : ', found by its address'}. Leave empty to keep it.`}>
          <input id="pl-pos" className="n-input" value={pos} placeholder="latitude, longitude" onChange={(e) => setPos(e.target.value)} />
        </Field>
      </div>
    </Drawer>
  );
}
