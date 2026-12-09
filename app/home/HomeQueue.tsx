'use client';

import { Badge, Card, CardHead, Count, Empty, QueueRow, Pills, useSticky } from '@/components/ui';
import type { QueueItem } from '@/lib/home-queue';

const LABEL: Record<string, string> = { insurance: 'Insurance', payroll: 'Payroll', collections: 'Collections', compliance: 'Compliance', leasing: 'Leasing', inventory: 'Inventory' };
const ORDER = ['insurance', 'payroll', 'collections', 'compliance', 'leasing', 'inventory'];

/** The count in the row's mark, unless the title already starts with it: "45" beside "45 cases have a late
    next step" said the number twice. The mark then carries its state's own shape. */
const markCount = (i: QueueItem) => {
  if (!i.count || i.count < 2) return undefined;
  const n = i.count.toLocaleString('en-US');
  return i.title.startsWith(`${n} `) || i.title === n ? undefined : i.count;
};

/** "Needs you today", a card per module, filtered by the pills above it (remembered for the session). */
export default function HomeQueue({ items }: { items: QueueItem[] }) {
  type F = 'all' | 'late' | 'waiting';
  const [f, setF] = useSticky<F>('home.filter', 'all');
  const late = items.filter((i) => (i.late ?? -1) > 0);
  const waiting = items.filter((i) => i.waiting);
  const shown = f === 'late' ? late : f === 'waiting' ? waiting : items;
  const pills = [
    { key: 'all' as F, label: 'Everything', count: items.length },
    { key: 'late' as F, label: 'Past due', count: late.length },
    ...(waiting.length ? [{ key: 'waiting' as F, label: 'Waiting on others', count: waiting.length }] : []),
  ];
  const groups = ORDER.map((m) => ({ m, rows: shown.filter((i) => i.module === m) })).filter((g) => g.rows.length);

  const badge = (i: QueueItem) => i.badge
    ? <Badge tone={i.tone === 'stop' ? 'stop' : i.tone === 'warn' ? 'warn' : 'neutral'}>{i.badge}</Badge> : undefined;

  // One card per module: on a laptop they stack in the module order; from 1600px they sit two
  // across (three on an ultrawide), so a wide screen shows the whole day without a long
  // stretched row between each item and the way to it.
  return (
    <section className="n-stack" aria-labelledby="queue-title">
      <div className="n-section-title"><h2 id="queue-title">Needs you today</h2></div>
      {items.length > 0 && <Pills label="Show" items={pills} value={f} onChange={setF} />}
      {!items.length ? (
        <Card><Empty ok title="Nothing needs you today">Every module is on track. Anything that comes up will be listed here.</Empty></Card>
      ) : !groups.length ? (
        <Card><Empty title="Nothing in this view">Choose Everything to see the full list.</Empty></Card>
      ) : (
        <div className="n-wide-cols c3">
          {groups.map((g) => (
            <Card key={g.m} clip aria-labelledby={`queue-${g.m}`}>
              <CardHead id={`queue-${g.m}`} level={3} title={LABEL[g.m] ?? g.m}
                actions={<Count n={g.rows.length} tone="quiet" label={`${g.rows.length} ${g.rows.length === 1 ? 'item' : 'items'}`} />} />
              {g.rows.map((i, k) => (
                <QueueRow key={k} state={i.state} count={markCount(i)}
                  title={i.title} line={i.line} href={i.href} go={i.go} badge={badge(i)} />
              ))}
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}
