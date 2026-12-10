'use server';

/**
 * Leasing setup › Learn from the inbox (owner, Dec 10 2026): start or stop the reading of 24 months of the
 * leasing inbox (lib/leasing-research.ts). Needs Edit on Leasing setup's general part and the action
 * "Read everything now" (leasing.read_inbox), checked here before the service client writes the run.
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { signedIn } from '@/lib/supabase/who';
import { refusalAll } from '@/lib/permissions/server';
import { loadLeasingSettings } from '@/lib/leasing-data';
import { googleConfigured } from '@/lib/google-workspace';
import { startResearch, stopResearch } from '@/lib/leasing-research';

type Result = { ok: true; message: string } | { ok: false; error: string };

async function allowed(): Promise<{ sb: any; id: string } | { error: string }> {
  const sb = await supabaseServer();
  const me = await signedIn(sb);
  if (!me) return { error: 'Not signed in.' };
  const refused = await refusalAll(sb, [['leasing.settings.general', 'edit'], ['leasing.read_inbox', 'allow']]);
  return refused ? { error: refused } : { sb, id: me.id };
}

export async function startInboxResearch(): Promise<Result> {
  const me = await allowed();
  if ('error' in me) return { ok: false, error: me.error };
  const settings = await loadLeasingSettings(me.sb);
  if (!settings.mailbox || !googleConfigured()) return { ok: false, error: 'The leasing inbox isn’t connected: set it above first.' };
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The server isn’t set up to read the inbox.' };
  const r = await startResearch(admin, settings.mailbox, me.id);
  if (r.ok === false) return { ok: false, error: r.error };
  revalidatePath('/leasing/setup');
  return { ok: true, message: 'Started. It reads a little every five minutes; this page shows how far it has got.' };
}

export async function stopInboxResearch(): Promise<Result> {
  const me = await allowed();
  if ('error' in me) return { ok: false, error: me.error };
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The server isn’t set up to read the inbox.' };
  await stopResearch(admin);
  revalidatePath('/leasing/setup');
  return { ok: true, message: 'Stopped. What it read so far is kept.' };
}
