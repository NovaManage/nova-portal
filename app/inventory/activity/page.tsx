import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadItems, loadMoves, loadPeople, loadProperties, loadUnitsById, unitLabel } from '@/lib/inventory-data';
import { weekOf } from '@/lib/inventory-money';
import { todayNY } from '@/lib/dates';
import ActivityView from './ActivityView';

export const dynamic = 'force-dynamic';

const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const id = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);

/** Every take, bring-back, install and move (plan 3.7), a week at a time, by unit, property, person and kind. */
export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.activity', 'view')) notFound();
  const q = await searchParams;
  const week = weekOf(day(q.week) ?? todayNY());
  const kinds = ['take', 'return', 'install', 'move', 'receive', 'count', 'damage', 'vendor_return'];
  const [moves, items, properties, p] = await Promise.all([
    loadMoves(sb, { from: week.start, to: week.end, property: id(q.property), person: id(q.person), item: id(q.item),
      kind: kinds.includes(q.kind ?? '') ? q.kind : undefined }),
    loadItems(sb, { all: true }), loadProperties(sb), myPermissions(),
  ]);
  const [units, people] = await Promise.all([
    loadUnitsById(sb, [...new Set(moves.map((m) => m.unit_id).filter(Boolean) as string[])]), loadPeople(sb, moves.map((m) => m.by)),
  ]);
  const name = new Map(items.map((i) => [i.id, i.name]));
  const prop = new Map(properties.map((x) => [x.id, x.name]));

  return <ActivityView week={week} filters={{ property: id(q.property) ?? '', person: id(q.person) ?? '', item: id(q.item) ?? '', kind: q.kind ?? '' }}
    canVoid={holds(p, 'inventory.activity.moves', 'edit') || holds(p, 'inventory.stock.stock', 'edit')}
    items={items.map((i) => ({ id: i.id, name: i.name }))} properties={properties}
    people={[...people].map(([pid, n]) => ({ id: pid, name: n }))}
    rows={moves.map((m) => ({
      id: m.id, at: m.at, kind: m.kind, item: name.get(m.item_id) ?? '', qty: m.kind === 'move' ? 1 : Math.abs(m.qty),
      unit: m.unit_id ? unitLabel(units.get(m.unit_id)) : m.property_id ? `Common area, ${prop.get(m.property_id) ?? ''}` : '',
      by: people.get(m.by) ?? '', reason: m.reason, note: m.note, noteLang: m.note_lang, photos: m.photos ?? [],
      billed: !!m.run_id, voided: m.voided_at ? (m.void_reason ?? 'Voided') : null,
    }))} />;
}
