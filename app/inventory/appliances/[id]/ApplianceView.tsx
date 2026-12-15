'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Page, PageHead, Detail, Card, CardHead, CardBody, DL, Badge, Button, Alert, Timeline, TextButton, UnitPicker, Confirm } from '@/components/ui';
import { fmtDate, fmtDateTime, fmtMoney } from '@/components/ui/format';
import { reasonWords } from '@/lib/inventory-words';
import { setIntendedUnit, writeOffAppliance } from '@/lib/inventory-office';
import { fileLink, findUnits } from '@/lib/inventory-actions';
import { STATUS } from '../AppliancesView';
import { plainError } from '@/lib/plain-error';

type Piece = { id: string; kind: string; serial: string | null; brand: string | null; model: string | null; status: string; current: string;
  intended: { id: string; name: string } | null; cost: number; received: string | null; installed: string | null };
type Event = { id: string; kind: string; unit: string; from: string; reason: string | null; note: string | null; photos: string[]; by: string;
  at: string; runId: string | null; voided: boolean };

const WHAT: Record<string, string> = { receive: 'Received', install: 'Installed', move: 'Moved', damage: 'Marked damaged', vendor_return: 'Returned to the vendor', count: 'Seen in the count' };

export default function ApplianceView({ piece, purchase, history, canEdit }: {
  piece: Piece; purchase: { id: string; vendor: string; number: string | null; date: string } | null; history: Event[]; canEdit: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [off, setOff] = useState<'damaged' | 'returned' | null>(null);
  const [why, setWhy] = useState('');
  const done = (r: { ok: boolean; error?: string }) => { if (!r.ok) setError(plainError(r.error ?? 'It didn’t work.')); else { setError(null); router.refresh(); } };
  const open = async (path: string) => { const r = await fileLink(path); if (r.ok) window.open(r.url, '_blank', 'noopener'); };
  const waiting = ['ordered', 'in_stock'].includes(piece.status);

  const main = (
    <Card>
      <CardHead title="History" />
      <CardBody>
        {history.length === 0 ? <p className="n-muted">Nothing yet: it is expected from the vendor.</p> : (
          <Timeline items={history.map((e) => ({
            when: fmtDateTime(e.at),
            what: <>
              {WHAT[e.kind] ?? e.kind}{e.unit && ` in ${e.unit}`}{e.from && ` from ${e.from}`}{e.reason && `\u00a0· ${reasonWords(e.reason)}`}
              {e.note && <>&nbsp;· {e.note}</>}{e.voided && <> <Badge tone="neutral">Voided</Badge></>}
              {e.runId && <>&nbsp;· <a className="n-link" href={`/inventory/billing/${e.runId}`}>Billed</a></>}
              {e.photos.map((ph, i) => <span key={ph}> <TextButton onClick={() => open(ph)}>Photo {i + 1}</TextButton></span>)}
            </>,
            who: e.by,
          }))} />
        )}
      </CardBody>
    </Card>
  );
  const side = (
    <>
      <Card>
        <CardHead title="The appliance" />
        <CardBody>
          <DL items={[
            { label: 'Serial', value: piece.serial ?? 'Read from the box sticker when it arrives', mono: !!piece.serial },
            (piece.brand || piece.model) && { label: 'Brand and model', value: [piece.brand, piece.model].filter(Boolean).join(' ') },
            { label: 'Cost', value: fmtMoney(piece.cost) },
            piece.current && { label: 'Installed in', value: piece.current },
            piece.received && { label: 'Received', value: fmtDate(piece.received) },
            purchase && { label: 'Bought', value: <a className="n-link" href={`/inventory/purchases/${purchase.id}`}>{purchase.vendor} {purchase.number ?? ''}, {fmtDate(purchase.date)}</a> },
          ]} />
        </CardBody>
      </Card>
      {waiting && (
        <Card>
          <CardHead title="Planned unit" sub="Optional: where it’s meant to go. The charge always follows where it’s installed." />
          <CardBody>
            {piece.intended && !picking && <p><strong>{piece.intended.name}</strong></p>}
            {canEdit && (picking
              ? <UnitPicker label="Planned unit" recent={[]} recentLabel="" placeholder="Type the unit, like 73-C06" empty="No unit matches."
                  onSearch={async (q) => { const r = await findUnits(q); return r.ok ? r.units.map((u) => ({ id: u.id, name: u.name, where: u.address ?? u.property })) : []; }}
                  onPick={async (u) => { setPicking(false); done(await setIntendedUnit(piece.id, u.id)); }} />
              : <span className="n-row">
                  <Button size="sm" onClick={() => setPicking(true)}>{piece.intended ? 'Change it' : 'Set a planned unit'}</Button>
                  {piece.intended && <TextButton onClick={async () => done(await setIntendedUnit(piece.id, null))}>Clear it</TextButton>}
                </span>)}
          </CardBody>
        </Card>
      )}
      {canEdit && waiting && (
        <Card>
          <CardHead title="Write it off" sub="Its cost is Nova’s, never billed." />
          <CardBody>
            <span className="n-row">
              <Button size="sm" variant="quiet-danger" onClick={() => setOff('damaged')}>Damaged</Button>
              <Button size="sm" variant="quiet-danger" onClick={() => setOff('returned')}>Returned to the vendor</Button>
            </span>
          </CardBody>
        </Card>
      )}
    </>
  );

  return (
    <Page template="detail">
      <PageHead crumbs={[{ label: 'Appliances', href: '/inventory/appliances' }]} title={`${piece.kind}${piece.serial ? `\u00a0· ${piece.serial}` : ''}`}
        badge={<Badge tone={STATUS[piece.status]?.[1] ?? 'neutral'}>{STATUS[piece.status]?.[0] ?? piece.status}</Badge>} />
      {error && <Alert tone="stop" slim title={error} />}
      <Detail main={main} side={side} />
      {off && <Confirm title={off === 'damaged' ? 'Mark it damaged?' : 'Mark it returned to the vendor?'} confirmLabel="Write it off" danger
        onClose={() => setOff(null)} onConfirm={async () => { const r = await writeOffAppliance(piece.id, off, why); setOff(null); done(r); }}>
        <label className="n-field"><span className="n-label">What happened</span>
          <input className="n-input" value={why} onChange={(e) => setWhy(e.target.value)} /></label>
      </Confirm>}
    </Page>
  );
}
