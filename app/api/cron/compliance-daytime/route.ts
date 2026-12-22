import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { runComplianceDaytime } from '@/lib/compliance-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Compliance read again in the working day, every three hours (pg_cron, public.trigger_compliance_daytime;
 * owner, Dec 22 2026). Only the read itself: the make-ready board and Violations stay with the morning.
 * Guarded by CRON_SECRET. A read already running (the morning's, or a Refresh) makes this one skip.
 */
export async function GET(req: NextRequest) {
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const out = await runComplianceDaytime(db);
  return NextResponse.json(out, { status: out.ok || ('skipped' in out && out.skipped) ? 200 : 500 });
}
