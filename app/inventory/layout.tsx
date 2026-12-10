import { requireModule } from '@/lib/access-server';
import { supabaseServer } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/** Row level security protects the data; this spares someone without the grant a page of nothing. */
export default async function InventoryLayout({ children }: { children: React.ReactNode }) {
  const sb = await supabaseServer();
  // Opens to anyone who can see any area of Inventory (the field staff's phone pages included).
  await requireModule(sb, 'inventory');
  return <>{children}</>;
}
