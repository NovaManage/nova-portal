import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { signedIn } from '@/lib/supabase/who';
import { loadOpenCount } from '@/lib/inventory-data';
import { myLang } from './lang';
import FieldHome from './FieldHome';

export const dynamic = 'force-dynamic';

/**
 * The field's phone home (docs/inventory-plan.md 3.3): three big answers to "What did you do?", the
 * count when one is open, and the language switch. Read with the person's own session: row level
 * security and their property limit decide what they see (hence `part`).
 */
export default async function FieldPage() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.field', 'view', { part: true })) notFound();
  const me = await signedIn(sb);
  const [lang, count] = await Promise.all([myLang(sb, me!.id), loadOpenCount(sb)]);
  return <FieldHome lang={lang} countOpen={!!count} />;
}
