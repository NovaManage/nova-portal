import { redirect, notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';

/** History is part of Insurance › Reports now (owner, Nov 26 2026). An old link lands on its tab. */
export default async function History() {
  // Reads nothing, but says who it is for like every page: Reports' own page.
  if (await refusal(await supabaseServer(), 'insurance.analytics', 'view', { part: true })) notFound();
  redirect('/analytics?tab=history');
}
