'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { TurnView, UnitView } from '@/lib/leasing-data';
import { matchesPick, NO_PICK, type Foundation } from '@/lib/property-foundation';
import { SEP, UNIT_KINDS, unitShape } from '@/lib/leasing-units-core';
import { releaseReservation, saveReservedNote, setReservedMoveIn } from '@/lib/leasing-unit-actions';
import { useRun } from '@/lib/useRun';
import {
  Badge, Button, Card, DataTable, Dialog, Field, PropertyFilter, TextButton, Toolbar, fmtDate, fmtMoney, plural, usePropertyPick, useSticky, type Column,
} from '@/components/ui';

/**
 * Units › Reserved (owner, Dec 29 2026): every unit reserved in Rent Manager, with its move-in, the team's note and the
 * turn on the make-ready board. The move-in is Rent Manager's (the prospect's reservation): changing it here changes it
 * there, and the make-ready board shows it as the turn's deadline. No Offered switch and no floor and access (a reserved
 * unit isn't offered), and the asking rent without the specials.
 */
export default function Reserved({ units, foundation, turns, today, canEdit, canMoveIn, canRelease = false, onOpen }: {
  units: UnitView[]; foundation: Foundation; turns: Record<string, TurnView>; today: string;
  canEdit: boolean; canMoveIn: boolean;
  /** May take a reservation off, in Rent Manager and the portal (Reserve units in Rent Manager; owner, Dec 30 2026). */
  canRelease?: boolean; onOpen: (u: UnitView) => void;
}) {
  const [place, setPlace, placed] = usePropertyPick('leasing.reserved');
  const [beds, setBeds] = useSticky('leasing.reserved.beds', '');
  const [kind, setKind] = useSticky('leasing.reserved.kind', '');
  const [due, setDue] = useSticky('leasing.reserved.due', '');
  const [turn, setTurn] = useSticky('leasing.reserved.turn', '');
  const [q, setQ] = useSticky('leasing.reserved.q', '');
  const [moving, setMoving] = useState<UnitView | null>(null);
  const [noting, setNoting] = useState<UnitView | null>(null);
  const [releasing, setReleasing] = useState<UnitView | null>(null);
  const turnOf = (u: UnitView) => turns[`${u.rm_location_id}:${u.rm_unit_id}`] ?? null;

  const words = q.trim().toLowerCase();
  const filters: Record<string, (u: UnitView) => boolean> = {
    place: (u) => matchesPick(foundation, u.property_id, place),
    beds: (u) => beds === '' || String(u.bedrooms) === beds,
    kind: (u) => !kind || u.kind === kind,
    // When the renter moves in: overdue, within two weeks, later, or not set.
    due: (u) => !due || (due === 'none' ? !u.reserved_move_in : !!u.reserved_move_in && (due === 'past' ? u.reserved_move_in < today
      : due === 'soon' ? u.reserved_move_in >= today && u.reserved_move_in <= addDays(today, 14) : u.reserved_move_in > addDays(today, 14))),
    turn: (u) => !turn || (turn === 'none' ? !turnOf(u) : turn === 'done' ? !!turnOf(u)?.done : !!turnOf(u) && !turnOf(u)!.done),
    words: (u) => !words || [u.name, u.street, u.property_name, u.building_name, u.held_for, u.reserved_note].some((x) => x?.toLowerCase().includes(words)),
  };
  const except = (skip: string) => units.filter((u) => Object.entries(filters).every(([k, f]) => k === skip || f(u)));
  const rows = units.filter((u) => Object.values(filters).every((f) => f(u)));
  const placeRows = useMemo(() => except('place').map((u) => u.property_id), [units, beds, kind, due, turn, words]);
  const bedChoices = [...new Set(except('beds').map((u) => u.bedrooms).filter((b): b is number => b !== null))].sort((a, b) => a - b);
  const kindChoices = UNIT_KINDS.filter((k) => except('kind').some((u) => u.kind === k.key));
  const filtered = !!(placed || beds !== '' || kind || due || turn || words);

  const cols: Column<UnitView>[] = [
    { key: 'name', label: 'Unit', render: (u) => <>
      <div className="n-strong">{u.name}</div><div className="n-sub">{u.street ?? 'No address in Rent Manager'}</div></> },
    { key: 'property_name', label: 'Property', render: (u) => <>
      <div>{u.property_name}</div>{u.building_name && <div className="n-sub">{u.building_name}</div>}</> },
    { key: 'bedrooms', label: 'Type', sortValue: (u) => (u.kind === 'residential' ? (u.bedrooms ?? -1) * 10 + (u.bathrooms ?? 0) : 1000),
      render: (u) => unitShape({ ...u, sqft: null }) || <span className="n-sub">Size not in Rent Manager</span> },
    { key: 'rent_cents', label: 'Asking rent', kind: 'money', sortValue: (u) => u.rent_cents ?? -1,
      render: (u) => (u.rent_cents === null ? <span className="n-sub">Not set</span> : fmtMoney(u.rent_cents / 100)) },
    { key: 'held_for', label: 'Reserved for', sortValue: (u) => u.held_for ?? '', render: (u) => (
      <span className="n-stack tight" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {u.held_for ?? <span className="n-sub">Not named in Rent Manager</span>}
        {canRelease && u.rm_prospect_id && <span><TextButton size="sm" onClick={() => setReleasing(u)}>Remove the reservation</TextButton></span>}
      </span>) },
    { key: 'reserved_move_in', label: 'Move-in', kind: 'date', sortValue: (u) => u.reserved_move_in ?? '9999', render: (u) => (
      <span className="n-stack tight" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {u.reserved_move_in
          ? <span className={u.reserved_move_in < today ? 'n-tone-stop' : undefined}>{fmtDate(u.reserved_move_in)}</span>
          : <span className="n-sub">Not set in Rent Manager</span>}
        {canMoveIn && <span><TextButton size="sm" onClick={() => setMoving(u)}>{u.reserved_move_in ? 'Change' : 'Set the move-in'}</TextButton></span>}
      </span>) },
    { key: 'reserved_note', label: 'Notes', noSort: true, render: (u) => (
      <span className="n-stack tight" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {u.reserved_note ? <span>{u.reserved_note}</span> : <span className="n-sub">No note</span>}
        {canEdit && <span><TextButton size="sm" onClick={() => setNoting(u)}>{u.reserved_note ? 'Change' : 'Add a note'}</TextButton></span>}
      </span>) },
    { key: 'turn', label: 'Turn', sortValue: (u) => (turnOf(u) ? (turnOf(u)!.done ? 2 : 1) : 0), render: (u) => {
      const t = turnOf(u);
      if (!t) return <span className="n-sub">Not on the make-ready board</span>;
      return (
        <span className="n-stack tight" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <span><Badge tone={t.done ? 'ok' : 'warn'}>{t.done ? 'Complete' : `Not complete${SEP}${t.words}`}</Badge></span>
          <Link className="n-link" href={`/compliance/make-ready?open=${t.planId}`}>Open in Make Ready</Link>
        </span>);
    } },
  ];

  const select = (label: string, value: string, set: (v: string) => void, all: string, opts: [string, string][]) => (
    opts.length || value ? <select className="n-select" aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{all}</option>
      {opts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select> : null);

  return (
    <Card>
      <Toolbar>
        <input className="n-input n-search" type="search" aria-label="Find a reserved unit" placeholder="Unit, street, property, renter or note"
          value={q} onChange={(e) => setQ(e.target.value)} />
        <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={place} onChange={setPlace} />
        {select('Kind of unit', kind, setKind, 'Every kind', kindChoices.map((k) => [k.key, k.label]))}
        {select('Bedrooms', beds, setBeds, 'Any bedrooms', bedChoices.map((b) => [String(b), b === 0 ? 'Studio' : `${b} bedroom${b === 1 ? '' : 's'}`]))}
        {select('Move-in', due, setDue, 'Any move-in', [['past', 'Move-in passed'], ['soon', 'In the next two weeks'], ['later', 'Later'], ['none', 'No move-in set']])}
        {select('Turn', turn, setTurn, 'Any turn', [['open', 'Turn not complete'], ['done', 'Turn complete'], ['none', 'Not on the board']])}
        {filtered && <Button size="sm" onClick={() => { setPlace(NO_PICK); setBeds(''); setKind(''); setDue(''); setTurn(''); setQ(''); }}>Clear filters</Button>}
      </Toolbar>
      <DataTable columns={cols} rows={rows} rowKey={(u) => u.id} onRowClick={onOpen} caption={plural(rows.length, 'reserved unit')}
        defaultSort={{ key: 'reserved_move_in', dir: 'asc' }} stickyKey="leasing.reserved" pageSize={50}
        attention={(u) => !!u.reserved_move_in && u.reserved_move_in <= addDays(today, 14) && !turnOf(u)?.done}
        empty={units.length ? 'No reserved unit matches. Clear the filters.' : 'No unit is reserved in Rent Manager.'} />
      {moving && <MoveInDialog unit={moving} today={today} onClose={() => setMoving(null)} />}
      {noting && <NoteDialog unit={noting} onClose={() => setNoting(null)} />}
      {releasing && <ReleaseDialog unit={releasing} onClose={() => setReleasing(null)} />}
    </Card>
  );
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Take the reservation off in Rent Manager, then in the portal (owner, Dec 30 2026). */
function ReleaseDialog({ unit: u, onClose }: { unit: UnitView; onClose: () => void }) {
  const { run, busy } = useRun();
  const save = () => run(() => releaseReservation(u.id)).then((r) => { if (r.ok) onClose(); });
  return (
    <Dialog title={`Remove the reservation of ${u.name}?`} onClose={onClose}
      footer={<><Button onClick={onClose}>Keep it</Button><Button variant="danger" busy={busy} onClick={() => void save()}>Remove in Rent Manager</Button></>}>
      <p className="n-m0">{u.property_name}, {u.name} is taken off {u.held_for ? `${u.held_for}’s` : 'the'} prospect in Rent Manager and goes back to vacant, in Rent Manager and in the portal.</p>
    </Dialog>
  );
}

function MoveInDialog({ unit: u, today, onClose }: { unit: UnitView; today: string; onClose: () => void }) {
  const { run, busy } = useRun();
  const [day, setDay] = useState(u.reserved_move_in ?? today);
  const save = () => run(() => setReservedMoveIn(u.id, day)).then((r) => { if (r.ok) onClose(); });
  return (
    <Dialog title={`${u.name}: move-in date`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={!day || day === u.reserved_move_in} onClick={() => void save()}>Save in Rent Manager</Button></>}>
      <div className="n-stack tight">
        <Field label="Move-in" htmlFor="res-move-in" hint={`Saved on ${u.held_for ? `${u.held_for}’s` : 'the'} reservation in Rent Manager, and shown on the make-ready board as the day the unit must be ready.`}>
          <input id="res-move-in" type="date" className="n-input" value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function NoteDialog({ unit: u, onClose }: { unit: UnitView; onClose: () => void }) {
  const { run, busy } = useRun();
  const [note, setNote] = useState(u.reserved_note ?? '');
  const save = () => run(() => saveReservedNote(u.id, note)).then((r) => { if (r.ok) onClose(); });
  return (
    <Dialog title={`${u.name}: note`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={note === (u.reserved_note ?? '')} onClick={() => void save()}>Save the note</Button></>}>
      <Field label="Note for the team" htmlFor="res-note" optional hint="Kept in the portal only: keys, paperwork still to come, what the renter asked for.">
        <textarea id="res-note" className="n-textarea" rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Dialog>
  );
}
