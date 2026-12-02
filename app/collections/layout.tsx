import { requireModule } from '@/lib/access-server';
import { Suspense } from 'react';
import { supabaseServer } from '@/lib/supabase/server';
import AddTenant from './cases/AddTenant';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Row level security protects the data; this spares someone without the grant a page of nothing. */
export default async function CollectionsLayout({ children }: { children: React.ReactNode }) {
  const sb = await supabaseServer();
  // Opens to anyone who can see any area of Collections; each page then needs its own area.
  await requireModule(sb, 'collections');
  // The NTQ fee, so "Add a tenant" says what it will post (COL-01). Setup unreadable: it says "the NTQ fee".
  const { loadSettings } = await import('@/lib/collections-run');
  const fee = await loadSettings(sb).then((s) => Number(s.ntq_fee)).catch(() => null);
  return <>{children}<Suspense fallback={null}><AddTenant ntqFee={fee} /></Suspense></>;
}
