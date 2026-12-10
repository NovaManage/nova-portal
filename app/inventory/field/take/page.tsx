import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { signedIn } from '@/lib/supabase/who';
import { loadItems, loadProperties, recentUnits } from '@/lib/inventory-data';
import { myLang, itemName } from '../lang';
import TakeFlow from './TakeFlow';

export const dynamic = 'force-dynamic';

/** Taking counted stock to a unit, or bringing it back (plan 3.3): one question a screen. */
export default async function TakePage() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.field', 'edit', { part: true })) notFound();
  const me = await signedIn(sb);
  const lang = await myLang(sb, me!.id);
  const [items, recent, properties] = await Promise.all([loadItems(sb), recentUnits(sb, me!.id), loadProperties(sb, { open: true })]);
  return <TakeFlow lang={lang}
    items={items.filter((i) => !i.tracked).map((i) => ({ id: i.id, name: itemName(i, lang), unit: i.unit_word, photo: i.photo_required }))}
    recent={recent.map((u) => ({ id: u.id, name: u.name, where: u.address ?? u.property }))}
    properties={properties.map((p) => ({ id: p.id, name: p.name }))} />;
}
