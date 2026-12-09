import Link from 'next/link';
import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { loadReference, computeRun } from '@/lib/payroll-load';
import { inputsFromSnapshot, applyBillAs, type FcInputs } from '@/lib/fingercheck-inputs';
import { inputsFromRegister } from '@/lib/preview-register';
import { classifyChecks } from '@/lib/fingercheck-classify';
import { periodLabel } from '@/lib/payroll';
import ComparePull from './ComparePull';
import { payReader } from '@/lib/permissions/pay-reader';
import { can } from '@/lib/permissions/redact';
import { Hidden } from '@/components/Hidden';

import { Badge, Card, CardBody, CardHead, Empty, LinkButton, Page, PageHead, ServerTable, fmtDate, fmtDateTime, fmtMoney, type ServerColumn, type ServerRow } from '@/components/ui';
import { backTo } from '@/components/payroll/backTo';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// The portal's money: cents, a negative difference in brackets; a figure a reading lacks says so.
const money = (n: number | null | undefined) => fmtMoney(n, { missing: 'Not in this reading' });
const r2 = (n: number) => Math.round(n * 100) / 100;
const stamp = (iso: string) => fmtDateTime(iso);

type Col = { key: string; label: string; sub?: string; inputs: FcInputs | null;
  files?: Record<string, any[]>; result: any };

/**
 * The run worked out every way there is evidence for, side by side: from its
 * uploaded files; as the estimate from hours and rates; from Fingercheck's
 * preview checks, computed but not processed; and from the processed checks.
 *
 * Nothing about the run changes here. This is how a run is checked before it
 * is switched over, and how a preview is held against what was finally paid.
 */
export default async function Compare({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> }) {
  const back = backTo((await searchParams).back);
  const { id } = await params;
  /* Read for whoever may see the run (lib/permissions/pay-reader). This page shows bills,
     totals and each department's totals only — nobody’s own pay but the contractors’ pay row, which goes with contractor pay. */
  const reader = await payReader(await supabaseServer());
  if (reader.refused) notFound();
  const sb = reader.db;
  const seesContractorPay = can(reader.perms, 'contractor');

  const { data: run } = await sb.from('payroll_runs')
    .select('*, payroll_periods(*)').eq('id', id).maybeSingle();
  if (!run) notFound();
  const period = { startsOn: run.payroll_periods.starts_on, endsOn: run.payroll_periods.ends_on,
    processOn: run.payroll_periods.process_on };
  const ref = await loadReference(period.endsOn, sb);

  const [{ data: inputs }, { data: adjustments }, { data: list }, { data: log }] = await Promise.all([
    sb.from('payroll_run_inputs').select('source, rows').eq('run_id', id),
    sb.from('payroll_run_adjustments').select('kind, key, value').eq('run_id', id),
    sb.from('payroll_fc_snapshots').select('id, pulled_at, mode')
      .eq('run_id', id).order('pulled_at', { ascending: false }).limit(40),
    sb.from('payroll_fc_pull_log').select('*').eq('run_id', id)
      .order('pulled_at', { ascending: false }).limit(20),
  ]);
  /* Read as the run reads them: the always-bill-as setting applied to every
     Fingercheck column, and the Preview register kept apart from the files. */
  const [{ data: billRows }, { data: reg }] = await Promise.all([
    sb.from('payroll_employee_settings').select('employee_id, bill_as_position').not('bill_as_position', 'is', null),
    sb.from('payroll_run_inputs').select('rows, control, file_name, imported_at')
      .eq('run_id', id).eq('source', 'preview_register').maybeSingle(),
  ]);
  const billAs = new Map<string, string>((billRows ?? []).map((b: any) => [String(b.employee_id), b.bill_as_position]));
  const asRun = (snap: any) => snap ? { ...snap, data: applyBillAs(snap.data ?? {}, billAs).data } : snap;

  const opts = {
    otMultiplier: Number((ref as any).engineRates?.otMultiplier ?? 1.5),
    managerNames: ((ref as any).managerAssignments ?? []).map((a: any) => a.manager),
  };
  const compute = (bySource: Record<string, any[]>) =>
    computeRun(ref, run.run_type, period, bySource, adjustments ?? []);

  /* The latest snapshot of each kind. Stored labels are only a first guess;
     each candidate is classified from its own check lines. */
  const load = async (sid: string) => (await sb.from('payroll_fc_snapshots')
    .select('id, pulled_at, mode, period_end, data').eq('id', sid).maybeSingle()).data;
  const latestOf = async (want: string) => {
    for (const s of list ?? []) {
      if (want === 'estimate' ? s.mode !== 'estimate' : s.mode === 'estimate') continue;
      const full = await load(s.id);
      if (full && classifyChecks(full.data ?? {}, full.mode).mode === want) return full;
    }
    return null;
  };
  const [estSnap, prevSnap, actSnap] = await Promise.all(
    ['estimate', 'preview', 'actual'].map(latestOf));

  /* With no estimate pulled, one is made from the newest snapshot with its
     checks taken out — what a pull before Preview would have held. */
  const basis = estSnap ?? prevSnap ?? actSnap;
  const estSource = estSnap ?? (basis ? { ...basis, data: { ...basis.data, checks: [], check_details: [] } } : null);

  const cols: Col[] = [];
  const files: Record<string, any[]> = {};
  for (const i of (inputs ?? []).filter((x: any) => x.source !== 'preview_register')) files[i.source] = i.rows as any[];
  if (Object.keys(files).length) {
    cols.push({ key: 'files', label: 'Files', inputs: null, files, result: compute(files) });
  }
  if (estSource) {
    const inp = inputsFromSnapshot({ ...asRun(estSource as any), mode: 'estimate' }, opts);
    cols.push({ key: 'estimate', label: 'Estimate',
      sub: estSnap ? stamp(estSnap.pulled_at) : 'from the newest pull, checks left out',
      inputs: inp, result: compute(inp.bySource) });
    if (reg) {
      const r = inputsFromRegister(inp, asRun(estSource as any).data, { rows: reg.rows as any[], totals: reg.control },
        { managerNames: opts.managerNames, billAs });
      cols.push({ key: 'register', label: 'Preview (register)', sub: reg.file_name ?? stamp(reg.imported_at),
        inputs: r, result: compute(r.bySource) });
    }
  }
  for (const [key, label, snap] of [['preview', 'Preview', prevSnap], ['actual', 'Actual', actSnap]] as const) {
    if (!snap) continue;
    const inp = inputsFromSnapshot({ ...asRun(snap as any), mode: key }, opts);
    cols.push({ key, label, sub: stamp(snap.pulled_at), inputs: inp, result: compute(inp.bySource) });
  }

  // The differences that matter: estimate to preview, preview to actual, and
  // estimate to actual when there was no preview between them.
  const api = cols.filter((c) => c.key !== 'files');
  const diffs = api.slice(1).map((c, i) => ({ from: api[i], to: c }));

  const groups = (ref.groups as any[]).filter((g) => g.run_type === run.run_type);
  const head = (res: any, key: string) =>
    Number((res?.bills ?? []).find((b: any) => b.group === key && b.kind === 'H')?.amount ?? 0);
  const total = (res: any) => r2((res?.bills ?? []).filter((b: any) => b.kind === 'H')
    .reduce((t: number, b: any) => t + b.amount, 0));
  const pay = (res: any) => r2((res?.lines ?? []).reduce((t: number, l: any) => t + l.regularPay + l.overtimePay, 0));
  const hours = (res: any) => Math.round((res?.lines ?? []).reduce((t: number, l: any) => t + l.hours, 0) * 10000) / 10000;
  const rowsOf = (c: Col, source: string) => (c.files ?? c.inputs?.bySource ?? {})[source] ?? [];
  const dept = (c: Col, code: string) => rowsOf(c, 'department').find((d: any) => d.code === code);
  const deptCodes = [...new Set(cols.flatMap((c) => rowsOf(c, 'department').map((d: any) => d.code)))].sort();

  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: periodLabel(run.payroll_periods), href: `/payroll/runs/${id}` }, { label: 'Every reading' }]} title={<>Every reading of this run, {periodLabel(run.payroll_periods)}</>}
        lede={<>The run from its uploaded files, as the estimate from hours and rates, from the checks
          Fingercheck computed on Preview, and from the checks once processed. Nothing about the{' '}
          <Link className="n-link" href={`/payroll/runs/${id}`}>run</Link> changes here.</>}
        actions={<>
          <ComparePull runId={id} pulledAt={(list ?? [])[0]?.pulled_at ?? null} />
          <LinkButton size="sm" href={back?.href ?? `/payroll/runs/${id}?step=register`}>&larr; {back?.label ?? 'Back to the run'}</LinkButton>
        </>} />

      {cols.length > 0 && (
        <>
          {cols.some((c) => c.sub) && (
            <p className="n-footnote n-m0">
              {cols.filter((c) => c.sub).map((c) => `${c.label}: ${c.sub}`).join('\u00a0· ')}
            </p>
          )}
          {/* The bills beside the contractors and the checks from 1600px, so a wide screen shows
              them at once instead of narrow tables stretched across it. */}
          <div className="n-pair-wide">
          <Card>
            <CardHead title="Bills" />
            <ServerTable cards={false} stickyKey="payroll.compare.bills" caption="Bills"
              totalsLabel="Total"
              columns={[
                { key: 'label', label: 'Bill' },
                ...cols.map((c): ServerColumn => ({ key: c.key, label: c.label, kind: 'money', show: `${c.key}_s`,
                  total: money(total(c.result)) })),
                ...diffs.map((d): ServerColumn => ({ key: `d_${d.to.key}`, label: `${d.to.label} − ${d.from.label}`, kind: 'money',
                  show: `d_${d.to.key}_s`, total: money(r2(total(d.to.result) - total(d.from.result))) })),
              ]}
              rows={groups.map((g): ServerRow => ({ id: g.key, label: g.label,
                ...Object.fromEntries(cols.flatMap((c) => [[c.key, head(c.result, g.key)], [`${c.key}_s`, money(head(c.result, g.key))]])),
                ...Object.fromEntries(diffs.flatMap((d) => {
                  const v = r2(head(d.to.result, g.key) - head(d.from.result, g.key));
                  return [[`d_${d.to.key}`, v], [`d_${d.to.key}_s`, money(v)]];
                })),
              }))} />
          </Card>

          <div className="n-stack">
          <Card>
            <CardHead title="Contractors" />
            <ServerTable cards={false} stickyKey="payroll.compare.contractors" caption="Contractors"
              columns={[
                { key: 'label', label: 'Figure' },
                ...cols.map((c): ServerColumn => ({ key: c.key, label: c.label, kind: 'num', show: `${c.key}_s` })),
              ]}
              rows={[
                { id: 'rows', label: 'Punch rows read',
                  ...Object.fromEntries(cols.flatMap((c) => [[c.key, rowsOf(c, 'contractor').length], [`${c.key}_s`, rowsOf(c, 'contractor').length]])) },
                { id: 'hours', label: 'Hours',
                  ...Object.fromEntries(cols.flatMap((c) => [[c.key, hours(c.result)], [`${c.key}_s`, hours(c.result)]])) },
                /* What the contractors were paid goes with contractor pay (owner, Nov 2026): on a
                   run with one contractor it is that one person's pay. Without it the figure is not
                   even sent to sort on. */
                { id: 'pay', label: 'Pay (straight and overtime)',
                  ...Object.fromEntries(cols.flatMap((c) => [[c.key, seesContractorPay ? pay(c.result) : null],
                    [`${c.key}_s`, <>{seesContractorPay ? money(pay(c.result)) : <Hidden />}</>]])) },
              ]} />
          </Card>
          <Card>
            <CardHead title="Checks and what could not be placed" />
            <CardBody><div className="n-stack">
              {api.map((c) => (
                <div key={c.key}>
                  <strong>{c.label}:</strong>{' '}
                  <span className="n-row">
                    {(c.inputs?.checks ?? []).map((k: any) => (
                      <span key={k.label}>
                        <Badge tone={k.ok ? 'ok' : 'stop'}>{k.ok ? 'Ties' : 'Out'}</Badge>{' '}
                        {k.label}: checks {money(k.expected)}, departments {money(k.billed)}
                      </span>
                    ))}
                  </span>
                  {(c.inputs?.unmatched ?? []).length
                    ? <ul className="n-bullets">{c.inputs!.unmatched.map((u, i) => <li key={i}>{u}</li>)}</ul>
                    : ' everything placed.'}
                </div>
              ))}
            </div></CardBody>
          </Card>
          </div>
          </div>

          <Card>
            <CardHead title="Departments: gross, then employer tax" />
            <ServerTable cards={false} stickyKey="payroll.compare.departments" caption="Departments: gross, then employer tax"
              columns={[
                { key: 'code', label: 'Dept', className: 'n-mono' },
                ...cols.map((c): ServerColumn => ({ key: `g_${c.key}`, label: `Gross\u00a0· ${c.label}`, kind: 'money', show: `g_${c.key}_s` })),
                ...cols.map((c): ServerColumn => ({ key: `e_${c.key}`, label: `ER\u00a0· ${c.label}`, kind: 'money', show: `e_${c.key}_s` })),
                ...diffs.map((d): ServerColumn => ({ key: `d_${d.to.key}`, label: `Gross + ER\u00a0· ${d.to.label} − ${d.from.label}`,
                  kind: 'money', show: `d_${d.to.key}_s` })),
              ]}
              rows={deptCodes.map((code): ServerRow => ({ id: code, code,
                ...Object.fromEntries(cols.flatMap((c) => [
                  [`g_${c.key}`, dept(c, code)?.gross ?? null], [`g_${c.key}_s`, money(dept(c, code)?.gross)],
                  [`e_${c.key}`, dept(c, code)?.erTax ?? null], [`e_${c.key}_s`, money(dept(c, code)?.erTax)]])),
                ...Object.fromEntries(diffs.flatMap((d) => {
                  const v = r2(Number(dept(d.to, code)?.total ?? 0) - Number(dept(d.from, code)?.total ?? 0));
                  return [[`d_${d.to.key}`, v], [`d_${d.to.key}_s`, Math.abs(v) > 0.005 ? <span className="n-tone-stop">{money(v)}</span> : money(v)]];
                })),
              }))} />
          </Card>
        </>
      )}

      <Card>
        <CardHead title="Pull log" sub="Every read of Fingercheck for this run, newest first." />
        <ServerTable stickyKey="payroll.compare.pulls" caption="Pull log"
          empty={<Empty title="Nothing pulled for this run yet">Pull from Fingercheck to read its checks.</Empty>}
          columns={[
            { key: 'pulled_at', label: 'Pulled', kind: 'date', show: 'pulled_s' },
            { key: 'trigger', label: 'By' },
            { key: 'check_date', label: 'Check date', kind: 'date', show: 'check_s' },
            { key: 'mode', label: 'Mode' },
            { key: 'checks_count', label: 'Checks', kind: 'num' },
            { key: 'details_count', label: 'Detail lines', kind: 'num' },
            { key: 'preview_rows', label: 'Preview lines', kind: 'num' },
            { key: 'processed_rows', label: 'Processed lines', kind: 'num' },
            /* A pull Fingercheck did not answer in full is kept here with why, not as a row of blanks. */
            { key: 'errors', label: 'What went wrong' },
          ]}
          rows={(log ?? []).map((l: any): ServerRow => ({ id: String(l.id), pulled_at: l.pulled_at, pulled_s: stamp(l.pulled_at),
            trigger: l.trigger, check_date: l.check_date ?? '', check_s: l.check_date ? fmtDate(l.check_date) : 'None', mode: l.mode ?? (!l.snapshot_id && (l.errors ?? []).length ? 'Not kept' : ''),
            errors: (l.errors ?? []).join('; '), checks_count: l.checks_count,
            details_count: l.details_count, preview_rows: l.preview_rows, processed_rows: l.processed_rows }))} />
      </Card>
    </Page>
  );
}
