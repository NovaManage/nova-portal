'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Page, PageHead, DataTable, Badge, Alert, Toolbar, TextButton, Confirm, Empty, LinkButton, type Column } from '@/components/ui';
import { fmtDate, fmtDateTime, plural } from '@/components/ui/format';
import { reasonWords } from '@/lib/inventory-words';
import { voidMove } from '@/lib/inventory-office';
import { fileLink } from '@/lib/inventory-actions';

type Row = { id: string; at: string; kind: string; item: string; qty: number; unit: string; by: string; reason: string | null; note: string | null;
  noteLang: string | null; photos: string[]; billed: boolean; voided: string | null };

const KIND: Record<string, string> = { take: 'Took', return: 'Brought back', install: 'Installed', move: 'Moved', receive: 'Received', count: 'Count',
  damage: 'Damaged', vendor_return: 'Returned to vendor', opening: 'Opening stock' };
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export default function ActivityView({ rows, week, filters, items, properties, people, canVoid }: {
  rows: Row[]; week: { start: string; end: string }; filters: Record<'property' | 'person' | 'item' | 'kind', string>;
  items: { id: string; name: string }[]; properties: { id: string; name: string }[]; people: { id: string; name: string }[]; canVoid: boolean;
}) {
  const router = useRouter();
  const [target, setTarget] = useState<Row | null>(null);
  const [why, setWhy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const go = (patch: Record<string, string>) => {
    const q = new URLSearchParams({ week: week.start, ...filters, ...patch });
    for (const [k, v] of [...q]) if (!v) q.delete(k);
    router.push(`/inventory/activity?${q}`);
  };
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

  const select = (label: string, key: keyof typeof filters, options: { id: string; name: string }[]) => (
    <select className="n-select" aria-label={label} value={filters[key]} onChange={(e) => go({ [key]: e.target.value })}>
      <option value="">{label}: all</option>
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
          <LinkButton href={`/inventory/activity?week=${addDays(week.start, 7)}`}>Week after</LinkButton>
        </span>} />
      {error && <Alert tone="stop" slim title={error} />}
      <Toolbar>
        {select('Property', 'property', properties)}
        {select('Person', 'person', people)}
        {select('Item', 'item', items)}
        {select('What', 'kind', Object.entries(KIND).map(([id, name]) => ({ id, name })))}
      </Toolbar>
      {rows.length === 0 ? <Empty title="Nothing this week" /> :
        <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} defaultSort={{ key: 'at', dir: 'desc' }} stickyKey="inventory-activity" caption="Activity" />}
      {target && <Confirm title={`Void “${KIND[target.kind]} ${target.qty} ${target.item}”?`} confirmLabel="Void it" danger
        onClose={() => setTarget(null)} onConfirm={async () => {
          const r = await voidMove(target.id, why); setTarget(null);
          if (!r.ok) setError(r.error); else { setError(null); router.refresh(); }
        }}>
        <p>Its stock goes back to where it was taken from.</p>
        <label className="n-field"><span className="n-label">Why</span><input className="n-input" value={why} onChange={(e) => setWhy(e.target.value)} /></label>
      </Confirm>}
    </Page>
  );
}
