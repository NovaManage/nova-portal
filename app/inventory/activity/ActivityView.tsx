'use client';

import { useMemo, useState } from 'react';
import { Page, PageHead, DataTable, Badge, Alert, Button, Toolbar, TextButton, Confirm, Empty, LinkButton, PropertyFilter, usePropertyPick, useSticky, type Column } from '@/components/ui';
import { matchesPick, NO_PICK, type Foundation } from '@/lib/property-foundation';
import { fmtDate, fmtDateTime, plural } from '@/components/ui/format';
import { reasonWords } from '@/lib/inventory-words';
import { voidMove } from '@/lib/inventory-office';
import { fileLink } from '@/lib/inventory-actions';
import { plainError } from '@/lib/plain-error';

type Row = { id: string; at: string; kind: string; item: string; item_id: string; property_id: string | null; by_id: string; qty: number; unit: string; by: string; reason: string | null; note: string | null;
  noteLang: string | null; photos: string[]; billed: boolean; voided: string | null };

const KIND: Record<string, string> = { take: 'Took', return: 'Brought back', install: 'Installed', move: 'Moved', receive: 'Received', count: 'Count',
  damage: 'Damaged', vendor_return: 'Returned to vendor', opening: 'Opening stock', planned: 'Billed to planned unit' };
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export default function ActivityView({ rows: all, week, current, latest, foundation, items, people, canVoid }: {
  rows: Row[]; week: { start: string; end: string }; current: boolean; latest: string | null; foundation: Foundation;
  items: { id: string; name: string }[]; people: { id: string; name: string }[]; canVoid: boolean;
}) {
  const [target, setTarget] = useState<Row | null>(null);
  const [why, setWhy] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Remembered between visits, like every list's filters: the shared property filter, then who, what item and what kind.
  const [place, setPlace, placed] = usePropertyPick('inventory.activity');
  const [person, setPerson] = useSticky('inventory.activity.person', '');
  const [item, setItem] = useSticky('inventory.activity.item', '');
  const [kind, setKind] = useSticky('inventory.activity.kind', '');
  const others = useMemo(() => all.filter((r) => (!person || r.by_id === person) && (!item || r.item_id === item) && (!kind || r.kind === kind)),
    [all, person, item, kind]);
  const placeRows = useMemo(() => others.map((r) => r.property_id), [others]);
  const rows = useMemo(() => others.filter((r) => matchesPick(foundation, r.property_id, place)), [others, foundation, place]);
  const filtered = placed || !!person || !!item || !!kind;
  const open = async (path: string) => { const r = await fileLink(path); if (r.ok) window.open(r.url, '_blank', 'noopener'); };

  const columns: Column<Row>[] = [
    { key: 'at', label: 'When', kind: 'date', render: (r) => fmtDateTime(r.at) },
    { key: 'kind', label: 'What', render: (r) => <>{KIND[r.kind] ?? r.kind} {r.voided && <Badge tone="neutral">Voided</Badge>}{r.billed && <Badge tone="ok">Billed</Badge>}</> },
    { key: 'item', label: 'Item' },
    { key: 'qty', label: 'Qty', kind: 'num' },
    { key: 'unit', label: 'Unit' },
    { key: 'by', label: 'Who', phoneHide: true },
    { key: 'reason', label: 'Why', phoneHide: true, render: (r) => <>
      {reasonWords(r.reason)}{r.note && <span className="n-muted">&nbsp;· {r.note}{r.noteLang === 'es' ? ' (in Spanish)' : ''}</span>}
      {r.voided && <span className="n-muted">&nbsp;· voided: {r.voided}</span>}
    </> },
    { key: 'photos', label: 'Photo', noSort: true, render: (r) => r.photos.map((p, i) => <TextButton key={p} onClick={() => open(p)}>{i ? `${i + 1}` : 'See it'}</TextButton>) },
    ...(canVoid ? [{ key: 'void', label: '', noSort: true, render: (r: Row) => (['take', 'return'].includes(r.kind) && !r.billed && !r.voided
      ? <TextButton onClick={() => { setWhy(''); setTarget(r); }}>Void</TextButton> : null) }] : []),
  ];

  const select = (label: string, value: string, set: (v: string) => void, every: string, options: { id: string; name: string }[]) => (
    <select className="n-select" aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{every}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  );

  return (
    <Page template="list">
      <PageHead title={`${plural(rows.length, 'entry', 'entries')} for the week of ${fmtDate(week.start)}`}
        lede={`${fmtDate(week.start)} to ${fmtDate(week.end)}. A take or bring-back is voided only before it’s billed; after that, bring it back and the next run credits it.`}
        short={`${fmtDate(week.start)} to ${fmtDate(week.end)}.`}
        actions={<span className="n-row">
          <LinkButton href={`/inventory/activity?week=${addDays(week.start, -7)}`}>Week before</LinkButton>
          {!current && <LinkButton href={`/inventory/activity?week=${addDays(week.start, 7)}`}>Week after</LinkButton>}
        </span>} />
      {error && <Alert tone="stop" slim title={error} />}
      <Toolbar>
        <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={place} onChange={setPlace} />
        {select('Person', person, setPerson, 'Every person', people)}
        {select('Item', item, setItem, 'Every item', items)}
        {select('What', kind, setKind, 'Every kind of entry', Object.entries(KIND).map(([id, name]) => ({ id, name })))}
        {filtered && <Button size="sm" onClick={() => { setPlace(NO_PICK); setPerson(''); setItem(''); setKind(''); }}>Clear filters</Button>}
      </Toolbar>
      {rows.length === 0 ? <Empty title={filtered ? 'Nothing this week matches the filters' : 'Nothing this week'}
        action={!filtered && latest && latest !== week.start
          ? <LinkButton href={`/inventory/activity?week=${latest}`}>{`Go to the latest entries: week of ${fmtDate(latest)}`}</LinkButton> : undefined}>
        {!filtered && !latest ? 'Nothing has been entered yet. Takes, bring-backs and installs from the phone show here.' : undefined}</Empty> :
        <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} defaultSort={{ key: 'at', dir: 'desc' }} stickyKey="inventory-activity" caption="Activity" />}
      {target && <Confirm title={`Void “${KIND[target.kind]} ${target.qty} ${target.item}”?`} confirmLabel="Void it" danger
        onClose={() => setTarget(null)} onConfirm={async () => {
          const r = await voidMove(target.id, why); setTarget(null);
          if (!r.ok) setError(plainError(r.error)); else setError(null);
        }}>
        <p>Its stock goes back to where it was taken from.</p>
        <label className="n-field"><span className="n-label">Why</span><input className="n-input" value={why} onChange={(e) => setWhy(e.target.value)} /></label>
      </Confirm>}
    </Page>
  );
}
