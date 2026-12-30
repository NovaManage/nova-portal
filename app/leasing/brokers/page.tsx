import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { myPermissions, refusal } from '@/lib/permissions/server';
import { brokerOnly } from '@/lib/access';
import { signedIn } from '@/lib/supabase/who';
import { loadBrokerUnits } from '@/lib/leasing-brokers';
import { todayNY } from '@/lib/dates';
import BrokersView from './BrokersView';

export const dynamic = 'force-dynamic';

/**
 * Units for brokers (owner, Dec 29 2026): the units Nova shares with outside brokers, while each is vacant, offered and
 * not reserved. An outside broker sees the ones shared with every broker or with them; Nova's own people see every shared
 * unit and who it is shared with. Read with the service client after the person's own check: a broker can't read
 * Leasing's tables.
 */
export default async function BrokerUnits() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.brokers.units', 'view')) notFound();
  const me = await signedIn(sb);
  if (!me) notFound();
  const db = supabaseAdmin();
  if (!db) throw new Error('The portal has no service key to read with.');
  const today = todayNY();
  // A broker by their permissions: only this page (lib/access brokerOnly).
  const page = await loadBrokerUnits(db, me.id, today, brokerOnly(await myPermissions()));
  return <BrokersView {...page} />;
}
