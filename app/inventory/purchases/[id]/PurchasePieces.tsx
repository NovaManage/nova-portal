'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Badge, Button, Card, CardBody, CardHead, Confirm, TextButton, UnitPicker } from '@/components/ui';
import { plural } from '@/components/ui/format';
import { billPlannedUnit, setIntendedUnit } from '@/lib/inventory-office';
import { findUnits } from '@/lib/inventory-actions';
import { plainError } from '@/lib/plain-error';

export type PieceRow = { id: string; kind: string; serial: string | null; status: string; status_label: string;
  planned: { id: string; name: string } | null; early: boolean };

/**
 * A purchase's appliances, each with its own planned unit (owner, Dec 23 2026: five fridges coming are five
 * units, not one). Someone given "Bill an appliance to its planned unit" can bill each owner now, one at a time
 * or every planned one at once; Weekly runs › Bill now then bills them without waiting for Monday.
 */
export default function PurchasePieces({ pieces, canEdit, canBillEarly }: { pieces: PieceRow[]; canEdit: boolean; canBillEarly: boolean }) {
  const router = useRouter();
  const [picking, setPicking] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<PieceRow[] | null>(null);
  const waiting = (p: PieceRow) => ['ordered', 'in_stock'].includes(p.status);
  // Without the early-bill action an appliance with no serial waits for its serial (the database says the same).
  const canPlan = (p: PieceRow) => canEdit && waiting(p) && !p.early && (!!p.serial || canBillEarly);
  const ready = pieces.filter((p) => canBillEarly && waiting(p) && p.planned && !p.early);
  const plannedCount = pieces.filter((p) => p.planned).length;

  const run = async (key: string, f: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(key); setError(null); setNote(null);
    const r = await f();
    setBusy(null);
    if (!r.ok) setError(plainError(r.error ?? 'It didn’t work.')); else router.refresh();
    return r.ok;
  };
  const billAll = async (rows: PieceRow[]) => {
    setBusy('bill'); setError(null); setNote(null);
    let billed = 0; const refused: string[] = [];
    for (const p of rows) {
      const r = await billPlannedUnit(p.id);
      if (r.ok) billed++; else refused.push(`${p.planned?.name}: ${plainError(r.error ?? 'It didn’t work.')}`);
    }
    setBusy(null); setConfirm(null);
    if (billed) setNote(`${plural(billed, 'owner')} billed. Press Bill now on Weekly runs to send it to Rent Manager today, or it goes on Monday’s run.`);
    if (refused.length) setError(refused.join(' '));
    router.refresh();
  };

  return (
    <Card>
      <CardHead title={plural(pieces.length, 'appliance')}
        sub={plannedCount ? `${plannedCount} of ${pieces.length} have a planned unit.` : 'Set where each one is meant to go.'}
        actions={ready.length > 1 ? <Button size="sm" variant="primary" onClick={() => setConfirm(ready)}>Bill all {ready.length} owners now</Button> : undefined} />
      <CardBody>
        {error && <Alert tone="stop" slim title={error} />}
        {note && <Alert tone="ok" slim title={note} />}
        <ul className="n-list">
          {pieces.map((p) => (
            <li key={p.id}>
              <div className="n-stack">
                <a className="n-link" href={`/inventory/appliances/${p.id}`}>{p.kind}&nbsp;· <span className="n-tabular">{p.serial ?? 'serial when it arrives'}</span></a>
                {picking === p.id
                  ? <UnitPicker label="Planned unit" recent={[]} recentLabel="" placeholder="Type the unit, like 73-C06" empty="No unit matches."
                      onSearch={async (q) => { const r = await findUnits(q); return r.ok ? r.units.map((u) => ({ id: u.id, name: u.name, where: u.address ?? u.property })) : []; }}
                      onPick={async (u) => { setPicking(null); await run(`plan-${p.id}`, () => setIntendedUnit(p.id, u.id)); }} />
                  : <span className="n-sub">{p.planned ? <>{p.early ? 'Billed early to' : 'Planned for'} <strong>{p.planned.name}</strong></> : 'No planned unit'}</span>}
              </div>
              <span className="n-row">
                <Badge tone={p.status === 'installed' ? 'ok' : p.status === 'ordered' ? 'neutral' : p.status === 'in_stock' ? 'info' : 'warn'}>{p.status_label}</Badge>
                {p.early && <Badge tone="info">Billed early</Badge>}
                {canPlan(p) && picking !== p.id && <Button size="sm" busy={busy === `plan-${p.id}`} onClick={() => setPicking(p.id)}>{p.planned ? 'Change' : 'Set a planned unit'}</Button>}
                {picking === p.id && <TextButton onClick={() => setPicking(null)}>Cancel</TextButton>}
                {canBillEarly && waiting(p) && p.planned && !p.early && picking !== p.id && (
                  <Button size="sm" variant="primary" onClick={() => setConfirm([p])}>Bill the owner now</Button>)}
              </span>
            </li>
          ))}
        </ul>
        {canEdit && !canBillEarly && pieces.some((p) => !p.serial && waiting(p)) && (
          <p className="n-sub">An appliance gets its planned unit once its serial number is in.</p>)}
      </CardBody>
      {confirm && (
        <Confirm title={confirm.length > 1 ? `Bill ${confirm.length} owners now?` : `Bill ${confirm[0].planned?.name} now?`}
          confirmLabel={confirm.length > 1 ? `Bill ${confirm.length} owners` : 'Bill the owner'} busy={busy === 'bill'}
          onClose={() => setConfirm(null)} onConfirm={() => billAll(confirm)}>
          <p>{confirm.length > 1 ? 'Each appliance is billed to its planned unit' : 'The appliance is billed to its planned unit'} before it is installed. Installed there later,
            nothing more is billed; installed elsewhere, the owner is credited and the unit it goes to is billed.</p>
          {confirm.length > 1 && <ul>{confirm.map((p) => <li key={p.id}>{p.kind} for {p.planned?.name}</li>)}</ul>}
        </Confirm>
      )}
    </Card>
  );
}
