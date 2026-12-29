import { notFound, redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadDocument, loadItems, loadRmMap, loadSettings, searchUnits } from '@/lib/inventory-data';
import { proposeItem, toCents, vendorKey, type Learned } from '@/lib/inventory-classify';
import { todayNY } from '@/lib/dates';
import type { DocumentReading } from '@/lib/inventory-read';
import ReviewForm, { type Draft } from '@/components/inventory/ReviewForm';

export const dynamic = 'force-dynamic';

/**
 * Checking a document before it becomes stock (plan 3.1, step 4). What was read is laid out as lines, each
 * matched to the catalog the way this vendor's same line was matched before (or by an appliance's type and
 * size); the person corrects anything, sees each piece's cost with its share of the extras, and saves.
 */
export default async function ReviewPage({ params }: { params: Promise<{ doc: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.purchases', 'view')) notFound();
  const { doc: id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const doc = await loadDocument(sb, id);
  if (!doc) notFound();
  if (doc.status === 'saved') {
    const { data } = await sb.from('inventory_purchases').select('id').eq('document_id', id).eq('status', 'saved').maybeSingle();
    if (data) redirect(`/inventory/purchases/${data.id}`);
  }
  const r: DocumentReading | null = doc.reading ?? null;
  const [items, settings, maps, p] = await Promise.all([loadItems(sb), loadSettings(sb), loadRmMap(sb), myPermissions()]);
  const vk = vendorKey(r?.vendor);
  const { data: learnedRows } = vk
    ? await sb.from('inventory_vendor_lines').select('line_key, item_id, not_stock').eq('vendor_key', vk) : { data: [] };
  const learned: Learned = new Map((learnedRows ?? []).map((l: any) => [l.line_key, { item_id: l.item_id, not_stock: l.not_stock }]));

  // A delivery straight to a unit: that unit becomes the appliances' planned unit (the person can change it).
  const deliverTo = r?.deliver_to?.split(/[\n,]/)[0]?.trim() ?? '';
  const intended = deliverTo.length >= 4 ? (await searchUnits(sb, deliverTo))[0] ?? null : null;
  const banks = maps.find((m) => m.location_id === settings.billing_location)?.pay_banks ?? [];
  const lastFour = r?.paid_with?.match(/(\d{4})\b/)?.[1];
  const bank = lastFour ? banks.find((b) => b.name.includes(lastFour)) : undefined;

  const draft: Draft = {
    documentId: doc.id, vendor: r?.vendor ?? '', docKind: r?.doc_kind ?? 'bill', docNumber: r?.doc_number ?? '',
    docDate: r?.doc_date && /^\d{4}-\d{2}-\d{2}$/.test(r.doc_date) ? r.doc_date : todayNY(),
    total: toCents(r?.total) ?? 0, payBankId: bank?.id ?? null,
    extras: (r?.extras ?? []).map((e) => {
      const c = toCents(e.amount) ?? 0;
      return { kind: e.kind, label: e.label, cents: e.kind === 'discount' ? -Math.abs(c) : c };
    }),
    lines: (r?.lines ?? []).map((l) => {
      const qty = Number(String(l.qty ?? '1').replace(/[^\d.]/g, '')) || 1;
      const cents = toCents(l.amount) ?? Math.round((toCents(l.unit_price) ?? 0) * qty);
      const pr = proposeItem(l, items, learned);
      return { description: l.description, model: l.model, sku: l.sku, qty, cents, itemId: pr.itemId, stock: pr.stock, how: pr.how,
        serials: l.serials ?? [], brand: null, ...(pr.missing ? { missing: pr.missing } : {}) };
    }),
    intendedUnit: intended ? { id: intended.id, name: intended.name, where: intended.address ?? intended.property } : null,
  };
  const { data: link } = await supabaseAdmin()!.storage.from('inventory-files').createSignedUrl(doc.file_path, 900);

  return <ReviewForm draft={draft} fileName={doc.file_name} fileUrl={link?.signedUrl ?? null} doubts={r?.doubts ?? []}
    problem={doc.status === 'failed' ? doc.problem : null} paidWith={r?.paid_with ?? null} banks={banks}
    items={items.map((i) => ({ id: i.id, name: i.name, tracked: i.tracked, category: i.category }))}
    canEdit={holds(p, 'inventory.purchases.purchases', 'edit')} canPlanNoSerial={holds(p, 'inventory.bill_planned', 'allow')}
    canCatalog={holds(p, 'inventory.setup.catalog', 'edit')} />;
}
