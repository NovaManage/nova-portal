import { openLine, reviewCounts } from '@/lib/payroll-review-counts';
import { todayNY } from '@/lib/dates';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { fingercheckGet } from '@/lib/fingercheck';
import { pullFingercheckForRun } from '@/lib/fingercheck-pull';
import { morningPull, MORNING_FROM, MORNING_TO } from '@/lib/fingercheck-classify';
import { loadRunExceptions, actionable } from '@/lib/payroll-exceptions-load';
import { notify, jobOutcome } from '@/lib/payroll-notify';
import { periodLabel } from '@/lib/payroll';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const today = () => todayNY();

const days = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const iso = (s: unknown) => (s ? String(s).slice(0, 10) : null);
const fromUs = (s: string) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s ?? '').trim());
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
};

/**
 * The morning pull, weekdays from 7:00 in New York, all year.
 *
 * Schedulers speak UTC. The database scheduler calls every hour from 11:00 to
 * 15:00 UTC, which is 7:00 to 11:00 in New York while daylight saving is on
 * and 6:00 to 10:00 after the clocks go back; this lets through the ones that
 * are 7:00 or later there. Vercel's own cron (its plan allows one run a day)
 * calls at 12:00 UTC as a backup, which is inside the window either way.
 *
 * The first call of the morning does the work and the rest find it done: the
 * reviewer's list is sent once a day and each notice once per run. That is the
 * point of the window — one 7 o'clock call that fails used to cost the day.
 *
 * Every open contractors & payroll run on the API whose period has started is
 * pulled, every weekday, during the period and after it: the time-card review
 * happens while the period runs, so it needs yesterday's punches each morning.
 * After the check date the pull is how the run picks up the checks and moves
 * itself to actual; it stops when the run is closed, or a month after the
 * period if the checks never come. Reads only; nothing is sent or written to
 * Fingercheck.
 *
 * Called by Vercel Cron and by the database scheduler, both with CRON_SECRET.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  const { hour, may } = morningPull();
  if (!may) {
    return NextResponse.json({ ok: true,
      skipped: `It is ${hour}:00 in New York, outside the ${MORNING_FROM}:00–${MORNING_TO}:00 morning window.` });
  }

  const sb = supabaseAdmin();
  if (!sb) return NextResponse.json({ error: 'No service role key' }, { status: 500 });

  const { data: runs, error } = await sb.from('payroll_runs')
    .select('id, status, input_source, run_type, payroll_periods(starts_on, ends_on)')
    .eq('run_type', 'regular').eq('input_source', 'api').neq('status', 'closed');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const up = await fingercheckGet('upcoming', 'v1/payroll/GetUpcomingPayrolls');
  const upcoming = Array.isArray(up.body) ? (up.body as any[]) : [];

  const pulled: any[] = [];
  const skipped: any[] = [];
  for (const run of runs ?? []) {
    const p: any = (run as any).payroll_periods;
    if (!p) continue;
    if (p.starts_on > today()) { skipped.push({ run: run.id, why: 'period not started' }); continue; }

    const hit = upcoming.find((u) => iso(u.StartDate) === p.starts_on && iso(u.EndDate) === p.ends_on);
    // Not among the upcoming payrolls means it has been processed: keep pulling for the checks, a month at most.
    const checkDate = hit ? fromUs(hit.Code) : null;
    if (!checkDate && p.ends_on < today() && days(p.ends_on, today()) > 30) {
      skipped.push({ run: run.id, why: 'period ended over a month ago' }); continue;
    }

    const r = await pullFingercheckForRun(sb, run.id, { trigger: 'cron' });
    pulled.push(r.ok
      ? { run: run.id, mode: r.mode, checkDate: r.checkDate, errors: r.errors }
      : { run: run.id, error: r.error });

    /* The morning's post: the reviewer's list if anything is hers, and the office's notices if anything is theirs. */
    if (r.ok) {
      const x = await loadRunExceptions(sb, run.id).catch(async (e: any) => {
        /* Without the review nothing is sent to the reviewer or the office this morning: said on the run. */
        await jobOutcome(sb, run.id, 'review_read', 'review', false,
          `The time-card review could not be worked out after this morning’s pull: ${String(e?.message ?? e).slice(0, 160)}`);
        return null;
      });
      if (x) await jobOutcome(sb, run.id, 'review_read', 'review', true, 'The time-card review was worked out again.');
      /* The same count as the overview and Step 2 (lib/payroll-review-counts), with its parts named. */
      const c = x ? reviewCounts(x.rules) : null;
      const hers = x ? actionable(x.rules) : [];
      const n = c?.open ?? 0;
      if (n) {
        await notify(sb, 'notify_pull_exceptions', `Payroll ${periodLabel(p)}: ${n} time-card exception${n === 1 ? '' : 's'} open`,
          `After this morning's pull, ${openLine(c!)}.`
            + (hers.length ? ` With the reviewer: ${hers.map((g: any) => `${g.title} (${g.flags.length})`).join(', ')}.` : ''),
          `/payroll/runs/${run.id}`, { runId: run.id, event: `pull_exceptions:${today()}` });
      }
      if (x) {
        const { dailyReviewerEmail, reviewNotices } = await import('@/lib/payroll-review-notices');
        const sent = await dailyReviewerEmail(sb, run.id, x).catch((e: any) => ({ sent: false, why: String(e?.message ?? e) }));
        await reviewNotices(sb, run.id, x).catch((e: any) => jobOutcome(sb, run.id, 'review_notices', 'review', false,
          `The office’s notices about the time-card review did not go: ${String(e?.message ?? e).slice(0, 160)}`));
        pulled[pulled.length - 1].reviewer = sent;
        /* The reviewer's morning email failing is said on the run's Step 2 until one goes (lib/payroll-guide). */
        const failed = !sent.sent && /no reviewer address|no mailer|send failed/.test(sent.why);
        if (sent.sent || failed) {
          await jobOutcome(sb, run.id, 'reviewer_email', 'review', sent.sent, sent.sent ? 'The reviewer’s morning email went.'
            : `The reviewer’s morning email did not go: ${sent.why === 'no reviewer address' ? 'no reviewer address is set'
              : sent.why === 'no mailer' ? 'the portal has no mail server set up' : sent.why.replace(/^send failed: /, 'the email was refused: ')}.`);
        }
      }
    }
  }

  /* Rowan's tubs from AppWork, once a morning: the window calls several times, and a pull
     reads every property, so one within the last three hours is left to stand. */
  let tubs: unknown = null;
  const { appworkConfigured } = await import('@/lib/appwork');
  if (appworkConfigured() && (runs ?? []).length) {
    const { pullTubs, tubSettings } = await import('@/lib/appwork-tubs');
    const last = (await tubSettings(sb)).lastPull;
    tubs = last && !last.error && Date.now() - Date.parse(last.at) < 3 * 3600_000
      ? { skipped: 'read within the last three hours' }
      : await pullTubs(sb, { by: 'the morning pull' }).catch((e: any) => ({ ok: false, error: String(e?.message ?? e) }));
  }

  return NextResponse.json({ ok: true, checked: (runs ?? []).length, pulled, skipped, tubs });
}
