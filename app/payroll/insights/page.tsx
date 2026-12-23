import { supabaseServer } from '@/lib/supabase/server';
import { readAll } from '@/lib/payroll-db';
import { loadReference, computeRun } from '@/lib/payroll-load';
import { withWorkLines } from '@/lib/payroll-work-lines';
import { loadRunInputs } from '@/lib/payroll-run-inputs';
import { type RunSlice } from '@/lib/payroll-insights';
import { periodLabel } from '@/lib/payroll';
import InsightsView from './InsightsView';
import { notFound } from 'next/navigation';
import { payReader } from '@/lib/permissions/pay-reader';
import { redactInsightSlices, insightHides } from '@/lib/permissions/redact';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

import { Footnote, Page, PageHead } from '@/components/ui';
export const dynamic = 'force-dynamic';

/** How many runs are worked out again for this page. A year of fortnights. */
const MOST_RECENT = 26;

export default async function Insights() {
  /* Every run is read for whoever may see Insights (lib/permissions/pay-reader) and worked
     out here on the server. What goes to the browser is stripped first: without Cost by
     person no line names a person, and a pay figure they may not see is not sent at all. */
  const user = await supabaseServer();
  const reader = await payReader(user, 'payroll.insights');
  if (reader.refused) notFound();
  const sb = reader.db;

  const { data: runs } = await sb.from('payroll_runs')
    .select('*, payroll_periods(*)')
    .order('created_at', { ascending: false })
    .limit(MOST_RECENT);

  const ids = (runs ?? []).map((r: any) => r.id);
  const [{ data: inputs }, { data: adjustments }] = ids.length
    ? await Promise.all([
      readAll(() => sb.from('payroll_run_inputs').select('*').in('run_id', ids).order('id')),
      readAll(() => sb.from('payroll_run_adjustments')
        .select('run_id, kind, key, value').in('run_id', ids).order('id')),
    ])
    : [{ data: [] as any[] }, { data: [] as any[] }];

  /* Every run is worked out again from its own files rather than read from a
     stored total, so these are the same figures the bills were made from and
     cannot drift away from them. Rates are read as at each period's end, which
     is what that run was calculated on. Only the parts these views need are
     carried to the browser — the full working stays on the run itself. */
  const slices: RunSlice[] = [];
  /* A run whose period can't be read has no dates to work out on: it is left out and the
     footnote says how many (a report shows what it can, never fails). */
  let noPeriod = 0;
  for (const run of runs ?? []) {
    if (!run.payroll_periods) { noPeriod++; continue; }
    const period = {
      startsOn: run.payroll_periods.starts_on,
      endsOn: run.payroll_periods.ends_on,
      processOn: run.payroll_periods.process_on,
    };
    const ref = await loadReference(period.endsOn, sb);

    /* A run pulled from Fingercheck has no files; its latest snapshot stands
       in for them, through the same adapter the run page uses. */
    let bySource: Record<string, any[]> = {};
    if (run.input_source === 'api' && run.run_type === 'regular') {
      bySource = (await loadRunInputs(sb, run, ref)).bySource;
      if (!Object.values(bySource).some((rows) => rows.length)) continue;
    } else {
      const mine = (inputs ?? []).filter((i: any) => i.run_id === run.id);
      if (!mine.length) continue;
      for (const i of mine) bySource[i.source] = i.rows as any[];
    }
    await withWorkLines(sb, run, ref.rates, bySource);
    const workOf = new Map<string, string>(ref.groups.map((g: any) => [g.key, g.kind]));
    const full: any = computeRun(ref, run.run_type, period,
      bySource, (adjustments ?? []).filter((a: any) => a.run_id === run.id));

    slices.push({
      id: run.id,
      runType: run.run_type as 'regular' | 'commission',
      status: run.status,
      label: periodLabel({ starts_on: period.startsOn, ends_on: period.endsOn }),
      startsOn: period.startsOn,
      endsOn: period.endsOn,
      result: {
        /* `work`: the jobs a line bills (tubs or unit paints), from its bill's own kind, never its account. */
        bills: (full.bills ?? []).map((b: any) => ({ ...b, work: workOf.get(b.group) ?? null })),
        lines: (full.lines ?? []).map((l: any) => ({
          employee: l.employee, code: l.code, rmUnit: l.rmUnit, shortName: l.shortName,
          location: l.location, hours: l.hours, regular: l.regular, overtime: l.overtime,
          regularPay: l.regularPay, overtimePay: l.overtimePay, gas: l.gas, load: l.load,
          total: l.total, problem: l.problem,
        })),
        review: (full.review ?? []).map((r: any) => ({
          type: r.type, typeCode: r.typeCode, shortName: r.shortName,
          paid: r.paid, charge: r.charge,
        })),
        managerSlices: (full.trace ?? []).find((s: any) => s.key === 'managers')?.rows ?? [],
      },
      inputs: {
        department: bySource.department ?? [],
        property_manager: bySource.property_manager ?? [],
      },
    });
  }

  const properties = (await readAll(() => sb.from('v_payroll_properties')
    .select('short_name, units, portfolio, payroll_location, commission_location, rm_property')
    .eq('active', true).order('short_name'))).data ?? [];
  /* The property filter every module shares, on the views by property (owner, Dec 16 2026). Each short
     name's portal property, hidden ones too (an older run can bill a property since hidden); read apart
     from the list above so the views' own figures are worked out exactly as before. */
  const [foundation, linked] = await Promise.all([loadPropertyFoundation(user),
    readAll(() => sb.from('v_payroll_properties').select('short_name, property_id').not('property_id', 'is', null).order('short_name'))]);

  return (
    <Page template="list">
      <PageHead title="What the runs add up to"
        lede="Worked out from the runs themselves: every figure here is one that went on a bill. Choose which runs to look across and what to look at." />

      <InsightsView
        runs={JSON.parse(JSON.stringify(redactInsightSlices(slices, reader.perms)))}
        properties={properties}
        foundation={foundation}
        propertyIds={(linked.data ?? []) as { short_name: string; property_id: string }[]}
        hides={insightHides(reader.perms)}
      />
      {noPeriod > 0 && <Footnote>{noPeriod} run{noPeriod === 1 ? ' is' : 's are'} left out: {noPeriod === 1 ? 'its' : 'their'} pay period can’t be read.</Footnote>}
    </Page>
  );
}
