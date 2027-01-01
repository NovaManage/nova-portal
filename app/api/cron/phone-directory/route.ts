import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refreshDirectory } from '@/lib/phone-directory';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Every 20 minutes (public.trigger_phone_directory): the accounts the phone receptionist may tell their tenants about,
 * read from Rent Manager and AppWork (lib/phone-directory). Guarded by CRON_SECRET; a part that fails answers 500, so
 * the Overseer hears of it, and the last copy stays.
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  try {
    const out = await refreshDirectory(db);
    if (out.failed.length) console.error('phone-directory:', out.failed.join(' | '));
    return NextResponse.json(out, { status: out.failed.length ? 500 : 200 });
  } catch (e: any) {
    console.error('phone-directory:', String(e?.message ?? e).slice(0, 300));
    return NextResponse.json({ error: String(e?.message ?? e).slice(0, 300) }, { status: 500 });
  }
}
