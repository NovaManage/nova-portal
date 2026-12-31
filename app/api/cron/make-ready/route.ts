import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { boardConfigured, boardSession, logTechFields } from '@/lib/appwork-board';
import { checkBoard } from '@/lib/compliance-make-ready-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Every five minutes (pg_cron, public.trigger_make_ready): has AppWork's make-ready board changed?
 * Asks AppWork's change feed and reads the board again only when it has, or every half hour.
 * Guarded by CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  if (!boardConfigured()) return NextResponse.json({ skipped: 'AppWork sign-in not set' });
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const out = await checkBoard(db);
  // Temporary: see logTechFields. After the board is kept, so it can't hold the board up.
  if (out.result?.ok) await boardSession(db).then(logTechFields).catch(() => {});
  return NextResponse.json(out, { status: out.result && out.result.ok === false ? 500 : 200 });
}
