/**
 * The jobs decided on a run — the tubs and the unit paints — put beside its pay, as the calculation reads
 * them. They are in no file and no pull, so everything that works a run's bills out has to add them: the run
 * itself (lib/payroll-run-compute), the bill and invoice downloads, and Insights. Until Dec 22 2026 only the
 * run did, so a tub or paint bill could not be downloaded and Insights left both out of what was billed.
 */
import { timed } from '@/lib/perf';

export async function withWorkLines(sb: any, run: { id: string; run_type: string }, rates: any[], bySource: Record<string, any[]>) {
  if (run.run_type !== 'regular') return bySource;
  /* Rowan's tubs come from AppWork, decided on the run, not from Fingercheck: they are what the bills
     charge the owners, and what his pay is held to. */
  const { tubLinesForRun } = await import('@/lib/appwork-tubs');
  /* The unit paints (owner, Dec 8 2026) come from the make-ready board's Paint tasks, decided on the run
     like the tubs. The board's tables are Compliance's, so they are read with the server's own client:
     every caller has already checked the person for the run. */
  const { paintLinesForRun } = await import('@/lib/appwork-paint');
  const { supabaseAdmin } = await import('@/lib/supabase/admin');
  const [tubs, paint] = await Promise.all([
    timed('full.tubs', tubLinesForRun(sb, run.id, rates)),
    timed('full.paint', paintLinesForRun(supabaseAdmin() ?? sb, run.id, rates)),
  ]);
  if (tubs.length) bySource.tubs = tubs;
  if (paint.length) bySource.paint = paint;
  return bySource;
}
