'use server';

/**
 * Every button in a test run comes through here, and here is the only place a test run can
 * write: one row in `payroll_run_demos`, the person's own.
 *
 * That is the safety, and it is structural rather than careful: there is no branch in this
 * file that can reach Fingercheck, Rent Manager, the mailer, or any payroll table. A test
 * run cannot change real data because the code to do it is not in its path.
 */

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll } from '@/lib/permissions/server';
import { payReader } from '@/lib/permissions/pay-reader';
import { noteTooLong } from '@/lib/permissions/redact';
import { computeRunFull } from '@/lib/payroll-run-compute';
import { runFingerprint } from '@/lib/payroll-guide';
import { applyDemoAct, DEMO_SAYS, type DemoAct } from '@/lib/payroll-demo';

import type { Result } from '@/lib/actions'; // the portal's one action answer

async function me() {
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  if (!data?.user) return { sb, id: null as string | null, name: null as string | null };
  const { data: p } = await sb.from('profiles').select('full_name').eq('id', data.user.id).maybeSingle();
  return { sb, id: data.user.id as string, name: p?.full_name ?? null };
}

/**
 * Starting or working a test run is a permission of its own (Start a test run). The screen
 * offered it to admins only while anyone with Payroll could call these; now both ask.
 */
async function mayTest(sb: any): Promise<string | null> {
  return refusalAll(sb, [['payroll.runs', 'view'], ['payroll.test_runs', 'allow']]);
}

/** The run a test run may be built on: a closed one, so there is nothing live to confuse. */
async function demoable(sb: any, runId: string) {
  const { data } = await sb.from('payroll_runs').select('status, run_type, input_source').eq('id', runId).maybeSingle();
  if (!data) return 'There is no such run.';
  if (data.run_type !== 'regular' || data.input_source !== 'api') {
    return 'A test run is built on a guided contractors & payroll run.';
  }
  if (data.status !== 'closed') {
    return 'Test runs are built on a run that is already closed, so there is no chance of mistaking one for the other. Pick a finished fortnight.';
  }
  return null;
}

/** Start, or start again: the test run goes back to the beginning of that fortnight. */
export async function startDemo(runId: string): Promise<Result> {
  const { sb, id } = await me();
  if (!id) return { ok: false, error: 'Sign in first.' };
  const refused = await mayTest(sb);
  if (refused) return { ok: false, error: refused };
  const no = await demoable(sb, runId);
  if (no) return { ok: false, error: no };
  const { error } = await sb.from('payroll_run_demos')
    .upsert({ profile_id: id, run_id: runId, state: {}, log: [], updated_at: new Date().toISOString() },
      { onConflict: 'profile_id,run_id' });
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: 'Test run started at Step 1. Nothing you do here touches real data.' };
}

/** Put the test run away. The real run was never touched, so there is nothing to undo. */
export async function endDemo(runId: string): Promise<Result> {
  const { sb, id } = await me();
  if (!id) return { ok: false, error: 'Sign in first.' };
  const refused = await mayTest(sb);
  if (refused) return { ok: false, error: refused };
  const { error } = await sb.from('payroll_run_demos').delete().eq('profile_id', id).eq('run_id', runId);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: 'Test run closed.' };
}

/**
 * One act of a test run. It reads the real run to price the fingerprint — the same one the
 * real actions store — so a decision taken here goes stale on a change just as it would on
 * the day, and then writes the person's sandbox row and nothing else.
 */
export async function demoAct(runId: string, act: DemoAct): Promise<Result> {
  const { sb, id, name } = await me();
  if (!id) return { ok: false, error: 'Sign in first.' };
  // A test run caps its typed notes like the real actions do.
  const long = noteTooLong((act as any).note, (act as any).reason);
  if (long) return { ok: false, error: long };
  const refused = await mayTest(sb);
  if (refused) return { ok: false, error: refused };
  const no = await demoable(sb, runId);
  if (no) return { ok: false, error: no };

  const { data: row } = await sb.from('payroll_run_demos').select('state, log')
    .eq('profile_id', id).eq('run_id', runId).maybeSingle();
  if (!row) return { ok: false, error: 'This test run has been put away. Start it again to carry on.' };

  const full = await computeRunFull((await payReader(sb)).db, runId);
  if (!full) return { ok: false, error: 'That run could not be worked out.' };

  const state = applyDemoAct(row.state ?? {}, act, runFingerprint(full), name);
  const said = DEMO_SAYS[act.kind] ?? act.kind;
  const log = [...((row.log ?? []) as any[]), { at: new Date().toISOString(), who: name ?? 'you', text: said }].slice(-80);

  const { error } = await sb.from('payroll_run_demos')
    .update({ state, log, updated_at: new Date().toISOString() })
    .eq('profile_id', id).eq('run_id', runId);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: `${said} — in the test run only.` };
}

/** The sandbox as it stands, for the page to work the guide out against. */
export async function readDemo(runId: string) {
  const { sb, id } = await me();
  if (!id) return null;
  const { data } = await sb.from('payroll_run_demos').select('state, log, created_at')
    .eq('profile_id', id).eq('run_id', runId).maybeSingle();
  return data ?? null;
}
