'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll } from '@/lib/permissions/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { rmConfigured } from '@/lib/rm-client';
import { todayNY } from '@/lib/collections';
import { runDashboard } from '@/lib/collections-dashboard-run';

type Result = { ok: true; message: string } | { ok: false; error: string };

/**
 * Refresh: the dashboard worked out again now, through today. Needs Refresh collections
 * data; it only reads Rent Manager.
 */
export async function refreshDashboard(): Promise<Result> {
  const sb = await supabaseServer();
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return { ok: false, error: 'Not signed in.' };
  // The figures are saved with the service-role client, so the check is made here.
  const refused = await refusalAll(sb, [['collections.performance', 'view'], ['collections.refresh', 'allow']]);
  if (refused) return { ok: false, error: refused };
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected (RM_* settings in Vercel).' };
  const db = supabaseAdmin();
  if (!db) return { ok: false, error: 'The portal has no service key to save the figures with.' };
  const r = await runDashboard(db, { asOf: todayNY(), trigger: 'refresh', by: u.user.id });
  revalidatePath('/collections/performance');
  if (r.ok === false) return { ok: false, error: r.error };
  return { ok: true, message: `Refreshed through today · ${r.counts.owes_rows} tenants owe $${r.counts.owed.toLocaleString('en-US', { minimumFractionDigits: 2 })}` };
}
