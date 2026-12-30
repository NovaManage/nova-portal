import { notFound, redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadItems, loadPurchase, loadRmMap, loadSettings, loadUnitsById, unitLabel } from '@/lib/inventory-data';
import ReviewForm, { type Draft } from '@/components/inventory/ReviewForm';

export const dynamic = 'force-dynamic';

/**
 * Editing a saved purchase (owner, Dec 29 2026): the review form again, filled with what was saved. Saving
 * replaces the purchase in one transaction, which the database allows only while nothing from it has gone
 * anywhere; once something has, the purchase page says why and this page sends people back to it.
 */
export default async function EditPurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.purchases.purchases', 'edit')) notFound();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const found = await loadPurchase(sb, id);
  if (!found || found.purchase.status === 'void') notFound();
  const { data: lock } = await sb.rpc('inventory_purchase_edit_lock', { pid: id });
  if (lock) redirect(`/inventory/purchases/${id}`);
  const { purchase: p, lines } = found;
  const [items, settings, maps, perms, { data: pieces }, { data: doc }, { data: inRm }] = await Promise.all([
    loadItems(sb), loadSettings(sb), loadRmMap(sb), myPermissions(),
    sb.from('inventory_pieces').select('id, serial, brand, purchase_line_id, intended_unit_id').in('purchase_line_id', lines.map((l) => l.id)),
    p.document_id ? sb.from('inventory_documents').select('file_path, file_name').eq('id', p.document_id).maybeSingle() : Promise.resolve({ data: null }),
    sb.from('inventory_rm_postings').select('id').eq('purchase_id', id).not('rm_id', 'is', null).limit(1),
  ]);
  const units = await loadUnitsById(sb, [...new Set((pieces ?? []).map((pc: any) => pc.intended_unit_id).filter(Boolean))] as string[]);
  const banks = maps.find((m) => m.location_id === settings.billing_location)?.pay_banks ?? [];

  const draft: Draft = {
    documentId: p.document_id, vendor: p.vendor_name, rmVendorId: p.rm_vendor_id ?? null, docKind: p.doc_kind === 'opening' ? 'bill' : p.doc_kind, docNumber: p.doc_number ?? '',
    docDate: p.doc_date, total: p.total_cents, payBankId: p.pay_bank_id ?? null, intendedUnit: null,
    extras: (p.extras ?? []).map((e: any) => ({ kind: e.kind, label: e.label ?? '', cents: e.cents })),
    lines: lines.map((l) => {
      // A line's appliances, those with a serial first: a serial and a planned unit stay on the same appliance.
      const mine = (pieces ?? []).filter((pc: any) => pc.purchase_line_id === l.id)
        .sort((a: any, b: any) => Number(!a.serial) - Number(!b.serial) || String(a.serial ?? '').localeCompare(String(b.serial ?? '')));
      return {
        description: l.description, model: l.model, sku: l.sku, qty: l.qty, cents: l.cents, itemId: l.item_id, stock: l.stock, how: 'none' as const,
        serials: mine.map((pc: any) => pc.serial).filter(Boolean), brand: mine.find((pc: any) => pc.brand)?.brand ?? null,
        planned: mine.length ? mine.map((pc: any) => (pc.intended_unit_id
          ? { id: pc.intended_unit_id, name: unitLabel(units.get(pc.intended_unit_id)), where: '' } : null)) : undefined,
      };
    }),
  };
  const link = doc ? (await supabaseAdmin()!.storage.from('inventory-files').createSignedUrl(doc.file_path, 900)).data?.signedUrl ?? null : null;

  return <ReviewForm draft={draft} fileName={doc?.file_name ?? `${p.vendor_name} ${p.doc_number ?? ''}`.trim()} fileUrl={link} doubts={[]} problem={null}
    paidWith={null} banks={banks} items={items.map((i) => ({ id: i.id, name: i.name, tracked: i.tracked, category: i.category }))}
    canEdit canPlanNoSerial={holds(perms, 'inventory.bill_planned', 'allow')} canCatalog={holds(perms, 'inventory.setup.catalog', 'edit')} replaceId={p.id} inRm={(inRm?.length ?? 0) > 0} />;
}
