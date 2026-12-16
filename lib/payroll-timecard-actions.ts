'use server';

/**
 * Opening one person's time card from the time-card review (components/payroll/TimeCard).
 *
 * The same gate as the review itself (lib/payroll-review-actions `reviewRefusal`): the office, with
 * Pay runs › Hours and time cards, on any run; a time-card reviewer only on a run sent to their email.
 * The reviewer holds nothing on the payroll tables, so the card is read with the service client after
 * this gate, and it carries hours only (lib/payroll-timecard): no pay, no rate, no amount.
 */

import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusal, REVIEWER } from '@/lib/permissions/server';
import { readTimeCard, sentToReviewer } from '@/lib/payroll-timecard-load';
import { fingercheckWritesEnabled } from '@/lib/fingercheck-write';
import type { TimeCard } from '@/lib/payroll-timecard';

import type { Result } from '@/lib/actions';
/** The portal's one action answer, carrying the time card. */
export type CardResult = (Extract<Result, { ok: true }> & { card: TimeCard; ms: number; canEdit: boolean; editsOn: boolean }) | Extract<Result, { ok: false }>;

export async function openTimeCard(runId: string, employeeId: string): Promise<CardResult> {
  const t0 = Date.now();
  const sb = await supabaseServer();
  const office = await refusal(sb, 'payroll.runs.hours', 'view');
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The portal is missing its service setting, so time cards cannot be opened.' };
  let reviewer = false;
  if (office) {
    // Not the office: a time-card reviewer, on a run sent to them.
    const asReviewer = await refusal(sb, REVIEWER, 'allow');
    if (asReviewer) return { ok: false, error: office };
    const { data: { user } } = await sb.auth.getUser();
    if (!(await sentToReviewer(admin, runId, user?.email))) return { ok: false, error: 'This run has not been sent to you for review.' };
    reviewer = true;
  }
  const r = await readTimeCard(admin, runId, employeeId);
  if (r.ok === false) return { ok: false, error: r.error };
  /* Whether the card offers changes: the reviewer on her run, or someone allowed to change punches
     (lib/payroll-punch-actions checks it all again on every change). */
  const canEdit = reviewer || !(await refusal(sb, 'payroll.edit_punches', 'allow'));
  return { ok: true, card: r.card, ms: Date.now() - t0, canEdit, editsOn: fingercheckWritesEnabled() };
}
