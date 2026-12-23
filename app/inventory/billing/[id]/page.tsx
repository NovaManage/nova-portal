import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadItems, loadRmMap, loadRun, CATEGORY_LABEL } from '@/lib/inventory-data';
import RunView from './RunView';
import { refundsPaidBy } from '@/lib/inventory-run-core';
import { runName } from '../words';

export const dynamic = 'force-dynamic';

/** One weekly run (plan 3.4): its checks, each line by unit, what's done by hand, what was held back, and Post. */
export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.billing', 'view')) notFound();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [found, items, map, p, { data: customers }] = await Promise.all([
    loadRun(sb, id), loadItems(sb, { all: true }), loadRmMap(sb), myPermissions(),
    sb.from('inventory_rm_customers').select('customer_id, properties(name)'),
  ]);
  if (!found) notFound();
  const { run, bills, lines, posts } = found;
  const item = new Map(items.map((i) => [i.id, i.name]));
  const place = new Map(map.map((m) => [m.location_id, m.location_name]));
  // A location's own account is named after the location; a portfolio inside it, after its property.
  const owner = new Map<number, string>([
    ...map.filter((m) => m.customer_id != null).map((m) => [m.customer_id!, m.location_name] as [number, string]),
    ...(customers ?? []).map((c: any) => [c.customer_id, c.properties?.name ?? `Customer ${c.customer_id}`] as [number, string]),
  ]);

  const movesOf = (id: string) => lines.filter((l) => l.bill_id === id).flatMap((l) => l.move_ids ?? []);
  return <RunView canPost={holds(p, 'inventory.billing.runs', 'edit') && holds(p, 'inventory.post_rm', 'allow')}
    run={{ id: run.id, name: runName(run), now: run.kind === 'now', weekStart: run.week_start, weekEnd: run.week_end, status: run.status, postedAt: run.posted_at,
      // One line a reason: the same missing setup on several entries is said once, with their count.
      blocked: [...(run.summary?.blocked ?? []).reduce((m: Map<string, number>, b: any) => m.set(String(b.why ?? ''), (m.get(String(b.why ?? '')) ?? 0) + (b.moves ?? 0)), new Map<string, number>())]
        .map(([why, moves]) => ({ moves, why })) }}
    bills={bills.map((b) => ({
      id: b.id, kind: b.kind, place: place.get(b.location_id) ?? `Location ${b.location_id}`, owner: b.customer_id ? owner.get(b.customer_id) ?? `Customer ${b.customer_id}` : '',
      category: CATEGORY_LABEL[b.category] ?? b.category, part: b.part, parts: b.parts, total: b.total_cents / 100, doneRef: b.done_ref, doneAt: b.done_at,
      lines: lines.filter((l) => l.bill_id === b.id).map((l) => ({
        id: l.id, item: item.get(l.item_id) ?? '', unit: (l.unit_label ?? '').replace(/ +·/g, '\u00a0·'), qty: l.qty, each: (l.unit_cents + l.markup_cents) / 100,
        total: (l.qty * (l.unit_cents + l.markup_cents)) / 100,
      })),
      posts: posts.filter((x) => x.bill_id === b.id).map((x) => ({ id: x.id, kind: x.kind, state: x.state, ref: x.rm_ref, error: x.error, paidAt: x.paid_at, paidRef: x.paid_ref })),
      // A refund that came with one of this run's bills: the check that pays that bill is the refund.
      paidBy: b.kind === 'refund' ? bills.find((o) => o.kind === 'bill'
        && refundsPaidBy([{ id: b.id, moveIds: movesOf(b.id) }], movesOf(o.id)).length > 0)?.id ?? null : null,
    }))} />;
}
