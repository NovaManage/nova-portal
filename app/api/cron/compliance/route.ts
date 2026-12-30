import { cronRefusal } from '@/lib/cron-auth';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { recordBoardCheck, recordJobTime, runComplianceMorning } from '@/lib/compliance-run';
import { readBoard } from '@/lib/compliance-make-ready-run';
import { boardConfigured } from '@/lib/appwork-board';
import { runViolationsMorning } from '@/lib/compliance-violations-run';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Compliance, read each morning for yesterday by pg_cron (public.trigger_compliance). Called
 * twice; the second call finds the day done and does nothing. Guarded by CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const began = Date.now();
  const refused = cronRefusal(req);
  if (refused) return refused;
  const db = supabaseAdmin();
  if (!db) return NextResponse.json({ error: 'No service key' }, { status: 500 });
  const out = await runComplianceMorning(db);
  /* Then AppWork's make-ready board, after the inspections are read (a unit starts on the board when
     its inspection is done). Reading it every morning also keeps the portal's AppWork session alive:
     AppWork lets it lapse after a day unused. Its failure is kept on the board's own state, not here. */
  const board = boardConfigured() ? await readBoard(db) : null;
  // Then every unit on it, checked against AppWork.
  const checked = await recordBoardCheck(db, out);
  /* Then Violations and Section 8: each case's work orders from AppWork, each Section 8 unit's housing
     payment from Rent Manager, and the morning email when Setup has it on (once a day: the second call
     finds it sent). Its own trouble is reported, never thrown, so the rest of the morning stands. */
  const violations = await runViolationsMorning(db);
  await recordJobTime(db, checked, began);
  return NextResponse.json({ ...out, board, violations }, { status: out.ok || ('skipped' in out && out.skipped) ? 200 : 500 });
}
