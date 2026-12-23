import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadItems, loadMoves, loadPeople, loadUnitsById, unitLabel } from '@/lib/inventory-data';
import { propertyLabel } from '@/lib/property-foundation';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { weekOf } from '@/lib/inventory-money';
import { todayNY } from '@/lib/dates';
import ActivityView from './ActivityView';

export const dynamic = 'force-dynamic';

const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

/**
 * Every take, bring-back, install and move (plan 3.7), a week at a time. The week is read whole and filtered on the
 * page by property (the shared property filter), person, item and kind, each remembered (sweep, Dec 15 2026).
 */
export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.activity', 'view')) notFound();
  const q = await searchParams;
  const week = weekOf(day(q.week) ?? todayNY());
  const [moves, items, p, foundation, { data: last }] = await Promise.all([
    loadMoves(sb, { from: week.start, to: week.end }),
    loadItems(sb, { all: true }), myPermissions(), loadPropertyFoundation(sb),
    // The latest day anything was entered, so an empty week can point to where the entries are.
    sb.from('inventory_moves').select('day').order('day', { ascending: false }).limit(1),
  ]);
  const thisWeek = weekOf(todayNY()).start;
  const [units, people] = await Promise.all([
    loadUnitsById(sb, [...new Set(moves.map((m) => m.unit_id).filter(Boolean) as string[])]), loadPeople(sb, moves.map((m) => m.by)),
  ]);
  const name = new Map(items.map((i) => [i.id, i.name]));

  return <ActivityView week={week} foundation={foundation} current={week.start >= thisWeek}
    latest={last?.[0]?.day ? weekOf(last[0].day).start : null}
    canVoid={holds(p, 'inventory.activity.moves', 'edit') || holds(p, 'inventory.stock.stock', 'edit')}
    items={items.map((i) => ({ id: i.id, name: i.name }))}
    people={[...people].map(([pid, n]) => ({ id: pid, name: n }))}
    rows={moves.map((m) => ({
      id: m.id, at: m.at, kind: m.kind, item: name.get(m.item_id) ?? '', item_id: m.item_id, property_id: m.property_id ?? null, by_id: m.by, qty: m.kind === 'move' || m.kind === 'planned' ? 1 : Math.abs(m.qty),
      unit: m.unit_id ? unitLabel(units.get(m.unit_id)) : m.property_id ? `Common area, ${propertyLabel(foundation, m.property_id, '')}` : '',
      by: people.get(m.by) ?? '', reason: m.reason, note: m.note, noteLang: m.note_lang, photos: m.photos ?? [],
      billed: !!m.run_id, voided: m.voided_at ? (m.void_reason ?? 'Voided') : null,
    }))} />;
}
