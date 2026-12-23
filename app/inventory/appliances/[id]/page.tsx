import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadItems, loadPeople, loadPiece, loadUnitsById, unitLabel } from '@/lib/inventory-data';
import ApplianceView from './ApplianceView';

export const dynamic = 'force-dynamic';

/**
 * One appliance (plan 3.2, History): its purchase and document, serial and model, who received it, its
 * planned unit, where it was installed and by whom with pictures, and what was billed or refunded.
 */
export default async function AppliancePage({ params }: { params: Promise<{ id: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.appliances', 'view')) notFound();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const piece = await loadPiece(sb, id);
  if (!piece) notFound();
  const [items, p, { data: cost }, { data: moves }, { data: line }] = await Promise.all([
    loadItems(sb, { all: true }), myPermissions(),
    sb.from('inventory_piece_costs').select('cents').eq('piece_id', id).maybeSingle(),
    sb.from('inventory_moves').select('id, kind, unit_id, from_unit_id, reason, note, photos, by, at, run_id, voided_at').eq('piece_id', id).order('at'),
    piece.purchase_line_id
      ? sb.from('inventory_purchase_lines').select('purchase_id, inventory_purchases(vendor_name, doc_number, doc_date)').eq('id', piece.purchase_line_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const unitIds = [piece.current_unit_id, piece.intended_unit_id, ...(moves ?? []).flatMap((m: any) => [m.unit_id, m.from_unit_id])].filter(Boolean) as string[];
  const [units, people] = await Promise.all([loadUnitsById(sb, [...new Set(unitIds)]), loadPeople(sb, (moves ?? []).map((m: any) => m.by))]);
  const unit = (u: string | null) => (u ? unitLabel(units.get(u)) : '');
  const purchase = (line as any)?.inventory_purchases;

  const canEdit = holds(p, 'inventory.appliances.appliances', 'edit');
  // Billed early to its planned unit (owner, Dec 23 2026): the one such entry not taken back.
  const early = (moves ?? []).find((m: any) => m.kind === 'planned' && !m.voided_at);

  return <ApplianceView canEdit={canEdit} canBillEarly={canEdit && holds(p, 'inventory.bill_planned', 'allow')}
    early={early ? { id: early.id, at: early.at, unit: unit(early.unit_id), billedRunId: early.run_id } : null}
    piece={{ id: piece.id, kind: items.find((i) => i.id === piece.item_id)?.name ?? '', serial: piece.serial, brand: piece.brand, model: piece.model,
      status: piece.status, current: unit(piece.current_unit_id), intended: piece.intended_unit_id ? { id: piece.intended_unit_id, name: unit(piece.intended_unit_id) } : null,
      cost: (cost?.cents ?? 0) / 100, received: piece.received_at, installed: piece.installed_at }}
    purchase={purchase ? { id: (line as any).purchase_id, vendor: purchase.vendor_name, number: purchase.doc_number, date: purchase.doc_date } : null}
    history={(moves ?? []).map((m: any) => ({ id: m.id, kind: m.kind, unit: unit(m.unit_id), from: unit(m.from_unit_id), reason: m.reason, note: m.note,
      photos: m.photos ?? [], by: people.get(m.by) ?? '', at: m.at, runId: m.run_id, voided: !!m.voided_at }))} />;
}
