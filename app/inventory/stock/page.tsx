import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { CATEGORY_LABEL, loadCountLines, loadItems, loadOnHand, loadOpenCount, loadPeople } from '@/lib/inventory-data';
import StockView from './StockView';

export const dynamic = 'force-dynamic';

/**
 * Stock (plan 3.4): on hand for each counted item and what it cost, never typed (received − taken + brought
 * back ± counts), its reorder point, and the monthly count with each difference and why.
 */
export default async function StockPage() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.stock', 'view')) notFound();
  const [items, onHand, count, p] = await Promise.all([loadItems(sb), loadOnHand(sb), loadOpenCount(sb), myPermissions()]);
  const lines = count ? await loadCountLines(sb, count.id) : [];
  const people = await loadPeople(sb, [...new Set(lines.map((l) => l.by))]);
  const { data: pieces } = await sb.from('inventory_pieces').select('item_id, status').in('status', ['ordered', 'in_stock']);
  const counted = items.filter((i) => !i.tracked);

  return <StockView canEdit={holds(p, 'inventory.stock.stock', 'edit')}
    rows={counted.map((i) => {
      const h = onHand.get(i.id);
      return { id: i.id, name: i.name, category: CATEGORY_LABEL[i.category], onHand: h?.on_hand ?? 0, value: (h?.value_cents ?? 0) / 100,
        reorder: i.reorder_point, last: h?.last_received ?? null, low: i.reorder_point != null && (h?.on_hand ?? 0) <= i.reorder_point };
    })}
    appliances={items.filter((i) => i.tracked).map((i) => ({ id: i.id, name: i.name,
      inStock: (pieces ?? []).filter((x: any) => x.item_id === i.id && x.status === 'in_stock').length,
      expected: (pieces ?? []).filter((x: any) => x.item_id === i.id && x.status === 'ordered').length }))}
    count={count ? {
      id: count.id, month: count.month,
      lines: counted.map((i) => {
        const l = lines.find((x) => x.item_id === i.id && !x.piece_id);
        return { lineId: l?.id ?? null, name: i.name, counted: l?.counted ?? null, now: onHand.get(i.id)?.on_hand ?? 0,
          reason: l?.reason ?? '', by: l ? people.get(l.by) ?? '' : '' };
      }),
      appliancesSeen: lines.filter((l) => l.piece_id).length,
    } : null} />;
}
