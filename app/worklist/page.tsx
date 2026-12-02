import { redirect, notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';

/**
 * The Worklist is part of Insurance › Today now (owner, Nov 26 2026: the Overview and the Worklist
 * as one page). An old link or bookmark lands on that part of it.
 */
export default async function Worklist() {
  // Reads nothing, but says who it is for like every page: Today's own page.
  if (await refusal(await supabaseServer(), 'insurance.overview', 'view', { part: true })) notFound();
  redirect('/insurance#worklist');
}
