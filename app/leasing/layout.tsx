import { requireModule } from '@/lib/access-server';
import { supabaseServer } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Row level security protects the data; this spares someone without the grant a page of nothing. */
export default async function LeasingLayout({ children }: { children: React.ReactNode }) {
  const sb = await supabaseServer();
  // Opens to anyone who can see any area of Leasing; each page then needs its own area.
  await requireModule(sb, 'leasing');
  return <>{children}</>;
}
