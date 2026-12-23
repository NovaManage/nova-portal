import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadItems, loadOpenFlags, loadPeople, loadPieces, loadSettings, loadUnitsById, unitLabel } from '@/lib/inventory-data';
import { todayNY } from '@/lib/dates';
import { readAll } from '@/lib/supabase/read-all';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import AppliancesView from './AppliancesView';

export const dynamic = 'force-dynamic';

/**
 * Every appliance by its own serial number (plan 3.2): where it is, how long it has waited, what it cost, and
 * what the field flagged (a box nothing expected, one not in the portal, one installed somewhere unplanned).
 * The list has the property filter every module shares, by the unit an appliance is in or meant for.
 */
export default async function AppliancesPage() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.appliances', 'view')) notFound();
  // Read together: each is its own round trip. Costs are read whole (Supabase stops at 1,000 rows).
  const [pieces, items, flags, settings, p, foundation, costs, earlyBills] = await Promise.all([loadPieces(sb), loadItems(sb, { all: true }), loadOpenFlags(sb), loadSettings(sb), myPermissions(),
    loadPropertyFoundation(sb), readAll<{ piece_id: string; cents: number }>(() => sb.from('inventory_piece_costs').select('piece_id, cents').order('piece_id')),
    // Billed early to their planned unit (owner, Dec 23 2026), so the list says so.
    readAll<{ piece_id: string }>(() => sb.from('inventory_moves').select('piece_id').eq('kind', 'planned').is('voided_at', null).order('id'))]);
  const billedEarly = new Set(earlyBills.data.map((m) => m.piece_id));
  const cost = new Map<string, number>(costs.data.map((c) => [c.piece_id, c.cents]));
  const [units, people] = await Promise.all([
    loadUnitsById(sb, [...new Set([...pieces.flatMap((x) => [x.current_unit_id, x.intended_unit_id]), ...flags.map((f) => f.unit_id)]
      .filter(Boolean) as string[])]),
    loadPeople(sb, flags.map((f) => f.by)),
  ]);
  const name = new Map(items.map((i) => [i.id, i.name]));
  const today = todayNY();
  const days = (iso: string | null) => (iso ? Math.round((Date.parse(today) - Date.parse(iso.slice(0, 10))) / 86400000) : null);

  return <AppliancesView foundation={foundation} canEdit={holds(p, 'inventory.appliances.appliances', 'edit')} staleDays={settings.stale_days}
    rows={pieces.map((x) => ({
      id: x.id, kind: name.get(x.item_id) ?? '', serial: x.serial ?? '', model: [x.brand, x.model].filter(Boolean).join(' '), status: x.status,
      // Where it is for the property filter: the unit it is in, else the one it is meant for; one in the warehouse has none.
      property_id: units.get(x.current_unit_id ?? x.intended_unit_id ?? '')?.property_id ?? null,
      unit: x.current_unit_id ? unitLabel(units.get(x.current_unit_id)) : x.intended_unit_id
        ? `${billedEarly.has(x.id) ? 'Billed early to' : 'Planned:'} ${unitLabel(units.get(x.intended_unit_id))}` : '',
      cost: (cost.get(x.id) ?? 0) / 100,
      waiting: x.status === 'in_stock' ? days(x.received_at) : x.status === 'ordered' ? days(x.created_at) : null,
    }))}
    flags={flags.map((f) => ({ id: f.id, kind: f.kind, serial: f.serial, model: [f.brand, f.model].filter(Boolean).join(' '), pieceId: f.piece_id,
      unit: f.unit_id ? unitLabel(units.get(f.unit_id)) : '', reason: f.reason, by: people.get(f.by) ?? '', at: f.at, photo: f.photo }))} />;
}
