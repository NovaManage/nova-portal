import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { signedIn } from '@/lib/supabase/who';
import { loadCountLines, loadItems, loadOpenCount } from '@/lib/inventory-data';
import { myLang, itemName } from '../lang';
import CountFlow from './CountFlow';

export const dynamic = 'force-dynamic';

/**
 * The monthly count from the shelf (plan 3.4): how many of each counted item, and a sticker picture of each
 * appliance. The phone never sees what the portal expects: the count is blind, and the office compares.
 */
export default async function CountPage() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.field', 'edit', { part: true })) notFound();
  const me = await signedIn(sb);
  const lang = await myLang(sb, me!.id);
  const count = await loadOpenCount(sb);
  const [items, lines] = count ? await Promise.all([loadItems(sb), loadCountLines(sb, count.id)]) : [[], []];
  return <CountFlow lang={lang} countId={count?.id ?? null}
    items={items.filter((i) => !i.tracked).map((i) => ({ id: i.id, name: itemName(i, lang), unit: i.unit_word,
      counted: lines.find((l) => l.item_id === i.id && !l.piece_id)?.counted ?? null }))}
    seen={lines.filter((l) => l.piece_id).length} />;
}
