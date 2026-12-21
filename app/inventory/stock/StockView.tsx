'use client';

import { useState } from 'react';
import { Page, PageHead, Card, CardHead, CardBody, DataTable, Badge, Button, Alert, Figures, Footnote, Empty, type Column } from '@/components/ui';
import { fmtDate, fmtMoney, plural } from '@/components/ui/format';
import { closeCount, openCount, setCountReason } from '@/lib/inventory-office';
import { plainError } from '@/lib/plain-error';

type Row = { id: string; name: string; category: string; onHand: number; value: number; reorder: number | null; last: string | null; low: boolean };
type CountLine = { lineId: string | null; name: string; counted: number | null; now: number; reason: string; by: string };

export default function StockView({ rows, appliances, count, canEdit }: {
  rows: Row[]; appliances: { id: string; name: string; inStock: number; expected: number }[];
  count: { id: string; month: string; lines: CountLine[]; appliancesSeen: number } | null; canEdit: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const run = async (f: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true); setError(null);
    const r = await f();
    setBusy(false);
    if (!r.ok) setError(plainError(r.error ?? 'It didn’t work.'));
  };
  const low = rows.filter((r) => r.low);

  const columns: Column<Row>[] = [
    { key: 'name', label: 'Item', render: (r) => <>{r.name} {r.low && <Badge tone="warn">Low</Badge>}</> },
    { key: 'category', label: 'Type', phoneHide: true },
    { key: 'onHand', label: 'On hand', kind: 'num' },
    { key: 'value', label: 'Value at cost', kind: 'money', total: 'sum' },
    { key: 'reorder', label: 'Reorder at', kind: 'num', render: (r) => (r.reorder == null ? 'Not set' : String(r.reorder)), phoneHide: true },
    { key: 'last', label: 'Last received', kind: 'date', render: (r) => (r.last ? fmtDate(r.last) : 'Never'), phoneHide: true },
  ];

  const diffs = count?.lines.filter((l) => l.counted != null && l.counted !== l.now) ?? [];
  /* An item not counted yet holds the close only while the portal has some of it on hand. With none on hand,
     closing writes nothing for it (an uncounted line changes no stock), so an empty warehouse's count can be
     closed without a 0 typed for every item (owner, Dec 21 2026: a count left open with nothing in stock). */
  const notYet = count?.lines.filter((l) => l.counted == null) ?? [];
  const blocking = notYet.filter((l) => l.now > 0);
  const missing = blocking.length;

  return (
    <Page template="list">
      <PageHead title={`${plural(rows.length, 'stocked item')}`} lede="On hand is never typed: received, less taken, plus brought back, and the monthly counts."
        short="On hand, its value, and the monthly count."
        actions={canEdit && !count ? <Button variant="primary" busy={busy} onClick={() => run(openCount)}>Open this month’s count</Button> : undefined} />
      {error && <Alert tone="stop" slim title={error} />}
      <Figures label="Stock" items={[
        { label: 'Value at cost', value: fmtMoney(rows.reduce((s, r) => s + r.value, 0)) },
        // With no reorder point anywhere nothing can be low; the tile says so rather than a reassuring 0.
        { label: 'Low', value: rows.some((r) => r.reorder != null) ? String(low.length) : 'No reorder points set', tone: low.length ? 'warn' : undefined },
        { label: 'Appliances in the warehouse', value: String(appliances.reduce((s, a) => s + a.inStock, 0)) },
        { label: 'Appliances expected', value: String(appliances.reduce((s, a) => s + a.expected, 0)) },
      ]} />

      {count && (
        <Card>
          <CardHead title={`The count for ${fmtDate(count.month)}`}
            sub={`${count.lines.length - notYet.length} of ${count.lines.length} items counted\u00a0· ${plural(count.appliancesSeen, 'appliance')} seen. The phones show “Count the warehouse” until it is closed.`}
            actions={canEdit ? <Button variant="primary" busy={busy} disabled={missing > 0}
              onClick={() => run(() => closeCount(count.id))}>Close the count</Button> : undefined} />
          <CardBody>
            {missing > 0 && <Alert tone="info" slim title={<>Not counted yet: {blocking.map((l) => l.name).join(', ')}. It can be closed once every item the portal has on hand is counted.</>} />}
            {missing === 0 && notYet.length > 0 && <p className="n-muted">Not counted: {notYet.map((l) => l.name).join(', ')}. The portal has none on hand, so closing leaves them at none.</p>}
            {diffs.length === 0 ? <p className="n-muted">No differences so far.</p> : (
              <ul className="n-list">
                {diffs.map((l) => (
                  <li key={l.lineId}>
                    <span><strong>{l.name}</strong>: counted {l.counted}, the portal has {l.now}
                      {' '}({l.counted! > l.now ? '+' : ''}{l.counted! - l.now}){l.by && `\u00a0· counted by ${l.by}`}</span>
                    {canEdit && l.lineId && (
                      <span className="n-row">
                        <input className="n-input" aria-label={`Why ${l.name} differs`} placeholder="Why (needed to close)"
                          value={reasons[l.lineId] ?? l.reason} onChange={(e) => setReasons({ ...reasons, [l.lineId!]: e.target.value })} />
                        <Button size="sm" busy={busy} onClick={() => run(() => setCountReason(l.lineId!, reasons[l.lineId!] ?? l.reason))}>Save</Button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      )}

      {rows.length === 0 ? <Empty title="No counted items in the catalog">Add them in Inventory setup.</Empty>
        : <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} defaultSort={{ key: 'name', dir: 'asc' }} stickyKey="inventory-stock"
            caption="Counted stock" totalsLabel={(rs) => plural(rs.length, 'item')} />}

      {appliances.length > 0 && (
        <Card>
          <CardHead title="Appliances by type and size" sub="One record each: see Appliances." />
          <CardBody>
            <ul className="n-list">
              {appliances.map((a) => <li key={a.id}><span>{a.name}</span><span className="n-tabular">{a.inStock} in stock&nbsp;· {a.expected} expected</span></li>)}
            </ul>
          </CardBody>
        </Card>
      )}
      <Footnote>Value at cost is what each piece cost with its share of tax, shipping and fees. Taking stock uses the oldest first.</Footnote>
    </Page>
  );
}
