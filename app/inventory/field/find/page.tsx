import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { signedIn } from '@/lib/supabase/who';
import { loadItems, recentUnits } from '@/lib/inventory-data';
import { myLang, itemName } from '../lang';
import FindFlow from './FindFlow';

export const dynamic = 'force-dynamic';

/** An appliance found by a picture of its own sticker (plan 3.2): receive it, install it or move it. */
export default async function FindPage() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.field', 'edit', { part: true })) notFound();
  const me = await signedIn(sb);
  const lang = await myLang(sb, me!.id);
  const [items, recent] = await Promise.all([loadItems(sb), recentUnits(sb, me!.id)]);
  return <FindFlow lang={lang}
    kinds={items.filter((i) => i.tracked).map((i) => ({ id: i.id, name: itemName(i, lang) }))}
    recent={recent.map((u) => ({ id: u.id, name: u.name, where: u.address ?? u.property }))} />;
}
