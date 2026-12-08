/**
 * A run worked out in full — from files or from Fingercheck — with the
 * estimate it replaced, when there is one. The run page and the approval
 * packet both read this, so the packet can never say something the page
 * does not.
 */

import { loadReference, computeRun } from '@/lib/payroll-load';
import { loadRunInputs, type FcState } from '@/lib/payroll-run-inputs';
import { timed, timedSync } from '@/lib/perf';
import { hasChecks } from '@/lib/fingercheck-classify';
import { onCallAgainstChecks, parseAccept, parseOnCall, withOnCall, type AcceptMark, type OnCallMark } from '@/lib/preview-register';

export async function computeRunFull(sb: any, runId: string) {
  const { data: run } = await timed('full.run', sb.from('payroll_runs')
    .select('*, payroll_periods(*), payroll_run_types(*)').eq('id', runId).maybeSingle()) as any;
  /* No period, no dates to work the run out on: the pages say the period can't be read
     instead of failing (a viewer's runs once came back without theirs). */
  if (!run || !run.payroll_periods) return null;

  const { data: adjustments } = await timed('full.adjustments', sb.from('payroll_run_adjustments')
    .select('kind, key, value').eq('run_id', runId)) as any;

  const period = {
    startsOn: run.payroll_periods.starts_on,
    endsOn: run.payroll_periods.ends_on,
    processOn: run.payroll_periods.process_on,
  };
  // Rates as they stood on the period end, so an old run keeps its own figures.
  const ref = await timed('full.reference', loadReference(period.endsOn, sb));

  const { bySource, forView, fc } = await timed('full.inputs', loadRunInputs(sb, run, ref));
  /* Rowan's tubs come from AppWork, decided on the run, not from Fingercheck: they are
     what the bills charge the owners, and what his pay is held to below. */
  if (run.run_type === 'regular') {
    const { tubLinesForRun } = await import('@/lib/appwork-tubs');
    const tubs = await timed('full.tubs', tubLinesForRun(sb, runId, ref.rates));
    if (tubs.length) bySource.tubs = tubs;
    /* The unit paints (owner, Dec 8 2026) come from the make-ready board's Paint tasks, decided on the
       run like the tubs. The board's tables are Compliance's, so they are read with the server's own
       client: whoever reaches this has already been checked for the run (computeRunFull's callers). */
    const { paintLinesForRun } = await import('@/lib/appwork-paint');
    const { supabaseAdmin } = await import('@/lib/supabase/admin');
    const paint = await timed('full.paint', paintLinesForRun(supabaseAdmin() ?? sb, runId, ref.rates));
    if (paint.length) bySource.paint = paint;
  }
  const result: any = timedSync('full.compute', () => computeRun(ref, run.run_type, period, bySource, adjustments ?? []));
  /* An actual run is held to what the checks say was paid; those checks join
     the run's own, so a difference blocks the export like any other. */
  if (fc?.checks.length) result.checks = [...(result.checks ?? []), ...fc.checks];

  /* On the Preview register: each contractor's register gross against what
     their punches pay, within five cents. */
  /* A register gap the office marked as on-call requests (lib/preview-register withOnCall): it
     stops holding the run while the gap is still that amount, and is held to the checks once
     the payroll is processed (below). */
  const onCallMarks = ((adjustments ?? []) as any[]).filter((a) => a.kind === 'on_call')
    .map((a) => parseOnCall(a.key, a.value)).filter(Boolean) as OnCallMark[];
  const accepts = ((adjustments ?? []) as any[]).filter((a) => a.kind === 'register_accept')
    .map((a) => parseAccept(a.key, a.value)).filter(Boolean) as AcceptMark[];
  if (fc?.register?.used) {
    const diffs = withOnCall(fc.register.contractorDiffs ?? [], onCallMarks, accepts);
    fc.register.contractorDiffs = diffs;
    const gap = diffs.filter((d) => Math.abs(d.difference) > 0.05);
    const off = gap.filter((d) => !d.explained);
    const marked = gap.filter((d) => d.explained && !d.onCallExplains && !d.accepted);
    const acceptedGaps = gap.filter((d) => d.accepted && !d.onCallExplains);
    const onCallLines = gap.filter((d) => d.onCallExplains);
    const sum = (f: 'register' | 'punches') => Math.round(diffs.reduce((t, d) => t + d[f], 0) * 100) / 100;
    result.checks = [...(result.checks ?? []), {
      label: 'Contractors: register gross against punch pay',
      /* When someone is out, only who is out (owner, Dec 7 2026: "It is showing me others that does not require
         me to do anything"), and the gap is theirs alone; the explained ones are said once nothing is out. */
      note: (off.length ? [off.map((d) => `${d.name} register $${d.register.toFixed(2)}, punches $${d.punches.toFixed(2)}`
          + (d.onCall ? ` (marked on-call for $${(d.onCall.cents / 100).toFixed(2)}, but the gap is now $${d.difference.toFixed(2)})` : '')).join('; ')] : [
        onCallLines.length ? `${onCallLines.map((d) => `${d.name} $${d.difference.toFixed(2)}`).join('; ')} on-call or holiday pay on the register’s own lines` : '',
        marked.length ? `${marked.map((d) => `${d.name} $${d.difference.toFixed(2)}`).join('; ')} marked on-call, checked again once the payroll is processed` : '',
        acceptedGaps.length ? `${acceptedGaps.map((d) => `${d.name} $${d.difference.toFixed(2)}`).join('; ')} accepted as it is, not billed` : '',
        !gap.length ? `${diffs.length} contractors within $0.05` : '',
      ]).filter(Boolean).join('. '),
      expected: sum('register'), billed: sum('punches'),
      difference: off.length ? Math.round(off.reduce((t, d) => t - d.difference, 0) * 100) / 100
        : Math.round((sum('punches') - sum('register')) * 100) / 100, ok: off.length === 0 }];
  }
  /* Processed (or computed) checks: each on-call mark against the on-call the checks pay that person. */
  /* Only once there are checks: the pull's own reading, not fc.mode, which the Preview register sets to
     'preview' with no checks at all. Read from fc.mode, a mark was held to $0.00 of on-call the moment
     the register was loaded (owner, Nov 24 2026: "Why do I still have this alert"). */
  if (fc && onCallMarks.length && hasChecks(fc)) {
    const { rows, ...check } = onCallAgainstChecks(onCallMarks, fc.onCallPaid ?? [], (n) => `employee ${n}`);
    result.checks = [...(result.checks ?? []), check];
  }

  /* His pay in Fingercheck against the jobs included here. Only once Fingercheck has a figure
     for him — the register or the checks; an estimate cannot see a 1099 with no time card. */
  /* A closed run is left as it was closed: the check is new, and Rowan's earlier pay was
     settled by hand, not against jobs recorded here. */
  if (run.run_type === 'regular' && run.status !== 'closed' && fc && fc.mode !== 'estimate') {
    const tubs = (bySource.tubs ?? []) as any[];
    const { data: t } = await sb.from('payroll_settings').select('value').eq('key', 'appwork_tub_tech').maybeSingle();
    const tech = (() => { try { return JSON.parse(t?.value ?? '{}'); } catch { return {}; } })();
    const num = (x: unknown) => String(x ?? '').trim().replace(/^0+/, '');
    const paid = tech.fcNumber
      ? (fc.people ?? []).filter((p: any) => num(p.number) === num(tech.fcNumber)).reduce((s: number, p: any) => s + Number(p.gross ?? 0), 0)
      : 0;
    const owed = tubs.reduce((s, l) => s + Number(l.pay ?? 0), 0);
    // His tubs marked paid outside the portal on this run: paid in this payroll, billed by hand.
    const { count: settled } = await sb.from('appwork_tub_jobs').select('order_id', { count: 'exact', head: true })
      .eq('run_id', runId).eq('decision', 'paid_elsewhere');
    if (tubs.length || paid) {
      const { workPayTie } = await import('@/lib/payroll-work-tie');
      result.checks = [...(result.checks ?? []), workPayTie({
        label: `${tech.name ?? 'The tub man'}: Fingercheck pay against the tubs included`,
        paid, owed, included: tubs.length, settled: settled ?? 0, job: { one: 'tub', many: 'tubs' },
        fix: tubs.length
          ? 'Type the tubs in at Payroll Entry as the Tubs step says, or change what is included.'
          : 'Include his jobs on the Tubs step, or mark them paid outside the portal.' })];
    }
  }

  /* Each painter's pay in Fingercheck against the paints included here, as the tub man's is: only
     for a painter whose Fingercheck number is set on the Unit paints page, and once Fingercheck has a
     figure (the register or the checks). */
  if (run.run_type === 'regular' && run.status !== 'closed' && fc && fc.mode !== 'estimate') {
    const paint = (bySource.paint ?? []) as any[];
    const { data: ps } = await sb.from('payroll_settings').select('value').eq('key', 'appwork_paint_painters').maybeSingle();
    const painters: any[] = (() => { try { const v = JSON.parse(ps?.value ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } })();
    const num = (x: unknown) => String(x ?? '').trim().replace(/^0+/, '');
    /* Each painter's paints marked paid outside the portal on this run (paid in this payroll, billed
       to the owners by hand), by the task's assignee as the included ones are. */
    const { supabaseAdmin } = await import('@/lib/supabase/admin');
    const adb = supabaseAdmin() ?? sb;
    const { data: settledJobs } = await adb.from('appwork_paint_jobs').select('item_id')
      .eq('run_id', runId).eq('decision', 'paid_elsewhere');
    const settledIds = (settledJobs ?? []).map((j: any) => j.item_id);
    const { data: settledItems } = settledIds.length
      ? await adb.from('compliance_mr_items').select('item_id, assignee_id').in('item_id', settledIds) : { data: [] };
    const { workPayTie } = await import('@/lib/payroll-work-tie');
    for (const p of painters.filter((x) => x?.fcNumber)) {
      const mine = paint.filter((l) => Number(l.painterId) === Number(p.id));
      const paid = (fc.people ?? []).filter((x: any) => num(x.number) === num(p.fcNumber)).reduce((t: number, x: any) => t + Number(x.gross ?? 0), 0);
      const owed = mine.reduce((t, l) => t + Number(l.pay ?? 0), 0);
      if (!mine.length && !paid) continue;
      const settled = ((settledItems ?? []) as any[]).filter((i) => Number(i.assignee_id) === Number(p.id)).length;
      result.checks = [...(result.checks ?? []), workPayTie({
        label: `${p.name || 'A painter'}: Fingercheck pay against the unit paints included`,
        paid, owed, included: mine.length, settled, job: { one: 'unit paint', many: 'unit paints' },
        fix: mine.length
          ? 'Type the paints in at Payroll Entry as the Unit paints page says, or change what is included.'
          : 'Include them on the Unit paints page, or mark them paid outside the portal.' })];
    }
  }

  const estimateResult: any = fc?.estimate
    ? computeRun(ref, run.run_type, period,
        { ...fc.estimate.bySource, ...(bySource.tubs ? { tubs: bySource.tubs } : {}), ...(bySource.paint ? { paint: bySource.paint } : {}) }, adjustments ?? [])
    : null;

  /* A commission run, once Fingercheck has processed it (lib/payroll-commission-fc, kept on the
     run's guide row): its checks, and their gross held to the file's paid total to the cent —
     a check of the run like any other, so a difference holds the bills as the others do. */
  let commissionChecks: { checks: any; at: string | null; tie: any } | null = null;
  if (run.run_type === 'commission') {
    const { data: g } = await sb.from('payroll_run_guide').select('state').eq('run_id', runId).maybeSingle();
    const processed = (g as any)?.state?.commission?.processed ?? null;
    const { checksTie } = await import('@/lib/payroll-commission-fc');
    const filePaid = ((result.review ?? []) as any[]).filter((r) => !r.noBill)
      .reduce((t: number, r: any) => t + Math.round(Number(r.paid ?? 0) * 100), 0);
    const tie = processed?.checks ? checksTie(processed.checks, filePaid) : null;
    commissionChecks = processed ? { checks: processed.checks ?? null, at: processed.at ?? null, tie } : null;
    if (tie) {
      result.checks = [...(result.checks ?? []), {
        label: 'Fingercheck paid against the file',
        note: `${processed.checks.count} commission check${processed.checks.count === 1 ? '' : 's'} dated ${processed.checks.checkDate ?? '—'}`
          + (tie.ok ? '' : ': leave out what Fingercheck did not pay, or load the corrected file'),
        expected: tie.fileCents / 100, billed: tie.fingercheckCents / 100,
        difference: tie.difference / 100, ok: tie.ok }];
    }
  }

  return { run, period, ref, adjustments: adjustments ?? [], bySource, forView,
    fc: fc as FcState | null, result, estimateResult, commissionChecks };
}
