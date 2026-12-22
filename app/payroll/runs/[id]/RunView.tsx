'use client';

import DownloadRefused from './DownloadRefused';
import { useMemo, useState } from 'react';
import { isHiddenText, noteSeed } from '@/lib/permissions/redact';
import Link from 'next/link';
import { TextButton, Alert, Badge, Button, Card, CardBody, CardHead, DataTable, Empty, Figures, LinkButton, Page, PageHead, Tabs, fmtDateTime, fmtMoney, type Column, fmtDate } from '@/components/ui';
import { Drawer } from '@/components/ui';
import { FileDrop } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { day, periodLabel } from '@/lib/payroll';
import { SOURCES, SOURCES_FOR, type ImportSource } from '@/lib/payroll-import';
import OfficeHours from './OfficeHours';
import SourceRows from './SourceRows';
import Working from './Working';
import FingercheckBar from './FingercheckBar';
import { mayFinalise } from '@/lib/fingercheck-classify';
import { Hidden, WithHidden } from '@/components/Hidden';
import {
  importInto, clearImport, setAdjustment, setRunStatus,
} from '@/lib/payroll-run-actions';

export default function RunView({ run, period, inputs, adjustments, result, groups, properties,
  fc = null, estimateBills = null, initialTab = 'import', guided = false, backStep = null }: any) {
  const { run: act, busy } = useRun();
  const mayEdit = useCan('payroll.runs', 'edit');
  const canClose = useCan('payroll.close_run', 'allow');
  const canEdit = mayEdit && run.status !== 'closed';
  const api = run.input_source === 'api' && run.run_type === 'regular';
  /* A run on the Fingercheck API has no files: its "what it reads" sits on Source rows. */
  const [tab, setTab] = useState<'import' | 'rows' | 'working' | 'review' | 'bills'>(
    api && initialTab === 'import' ? 'rows' : initialTab);
  const [importing, setImporting] = useState<ImportSource | null>(null);
  const [showing, setShowing] = useState<string | null>(null);
  const need = SOURCES_FOR(run.run_type) as ImportSource[];
  const have = new Map<string, any>(inputs.map((i: any) => [i.source, i]));
  const missing = api ? [] : need.filter((s) => !have.has(s));
  const checks: any[] = result.checks ?? [];
  const offBy = checks.filter((c) => c.ok === false);
  /* On Fingercheck, only processed checks may close the run or make the
     Rent Manager files; a preview is exact but can still change. */
  const gate = mayFinalise(run, fc?.mode ?? (api ? 'estimate' : null));
  const blocked = result.problems.length > 0 || missing.length > 0 || offBy.length > 0
    || (api && !fc) || !gate.ok;
  const corrections = (adjustments ?? [])
    .filter((a: any) => (a.kind === 'row_edit' || a.kind === 'row_drop') && a.value !== null).length;

  const billTotals = useMemo(() => groups.map((g: any) => ({
    ...g,
    header: result.bills.find((b: any) => b.group === g.key && b.kind === 'H'),
    lines: result.bills.filter((b: any) => b.group === g.key && b.kind === 'D').length,
  })), [groups, result]);

  const invoiceKinds = useMemo(() => {
    const m = new Map<string, { n: number; total: number }>();
    for (const i of result.invoices) {
      const cur = m.get(i.kind) ?? { n: 0, total: 0 };
      cur.n += 1; cur.total += i.amount; m.set(i.kind, cur);
    }
    return [...m.entries()];
  }, [result]);

  const billSum = billTotals.reduce((s: number, g: any) => s + (g.header?.amount ?? 0), 0);
  const invSum = result.invoices.reduce((s: number, i: any) => s + i.amount, 0);

  /* The lines that cannot be billed, each with the fix that applies to it. */
  /* Only a code that does not resolve belongs in the code-mapping panel. A
     commission row waiting on its rent, or carrying a bad commission type, is
     fixed on the Review tab — offering to "read it as another code" there sent
     people to the wrong place for every Move In and Transfer. */
  const stuck = result.kind === 'regular'
    ? result.lines.filter((l: any) => l.problem && !l.office)
    : result.review.filter((r: any) => r.mappingProblem);
  const toReview = result.kind === 'commission'
    ? result.review.filter((r: any) => r.chargeProblem && !r.mappingProblem)
    : [];

  /* Carried back to the rows themselves, so a problem is visible where the row
     is rather than only in a list above it. A punch is matched to the line it
     was gathered into; a department or commission row by what identifies it. */
  /* Not every check counts money: contractors matched and hours worked read as
     what they are, or the column says $8 when it means eight people. */
  // A figure taken out for this person (one person's pay in a tie-out) is null: Hidden, never $0.00.
  const showCheck = (v: number | null, unit?: string) =>
    v == null && unit !== 'hours' && unit !== 'count' ? <Hidden />
      : unit === 'hours' ? `${(v ?? 0).toFixed(2)} h`
      : unit === 'count' ? String(v ?? 0)
      : fmtMoney(v);

  /* The rate note is about the contractor, so it is put back on every punch of
     theirs — against the file as it arrived, which is what this view shows. */
  const rowNotes = useMemo(() => {
    const byEmployee: Record<string, string> = result.rateNotes ?? {};
    const out: Record<string, string> = {};
    (inputs.find((i: any) => i.source === 'contractor')?.rows ?? [])
      .forEach((r: any, i: number) => {
        const hit = byEmployee[r.employee];
        if (hit && String(r.item ?? '').trim().toLowerCase() !== 'gas') {
          out[`contractor|${r.rowKey ?? i}`] = hit;
        }
      });
    return out;
  }, [inputs, result]);

  const rowProblems = useMemo(() => {
    const out: Record<string, string> = {};
    const byLine = new Map<string, string>();
    for (const l of result.lines ?? []) {
      if (l.problem) byLine.set(`${l.employee}|${l.date}|${l.code}`, l.problem);
    }
    (inputs.find((i: any) => i.source === 'contractor')?.rows ?? [])
      .forEach((r: any, i: number) => {
        const hit = byLine.get(`${r.employee}|${r.date}|${r.code}`);
        if (hit) out[`contractor|${r.rowKey ?? i}`] = hit;
      });

    const byCommission = new Map<string, string>();
    for (const r of result.review ?? []) {
      if (r.chargeProblem) byCommission.set(`${r.code}|${r.typeCode}`, r.chargeProblem);
    }
    (inputs.find((i: any) => i.source === 'commission')?.rows ?? [])
      .forEach((r: any, i: number) => {
        const hit = byCommission.get(`${r.jobCode}|${r.code1}`);
        if (hit) out[`commission|${r.rowKey ?? i}`] = hit;
      });

    /* A department or manager the run could not place says so against its own
       row, using the words the run used. */
    for (const problem of result.problems ?? []) {
      for (const source of ['department', 'property_manager']) {
        (inputs.find((i: any) => i.source === source)?.rows ?? [])
          .forEach((r: any, i: number) => {
            const id = source === 'department' ? r.code : r.name;
            if (id && problem.startsWith(`${id} `)) out[`${source}|${r.rowKey ?? i}`] = problem;
            else if (id && problem.includes(`Department ${id} `)) out[`${source}|${r.rowKey ?? i}`] = problem;
            else if (id && problem.startsWith(`${id} is paid`)) out[`${source}|${r.rowKey ?? i}`] = problem;
          });
      }
    }
    return out;
  }, [result, inputs]);

  return (
    <Page template="detail">
      <PageHead
        crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, guided ? { label: periodLabel({ starts_on: period.startsOn, ends_on: period.endsOn }), href: `/payroll/runs/${run.id}${backStep ? `?step=${backStep}` : ''}` } : { label: periodLabel({ starts_on: period.startsOn, ends_on: period.endsOn }) }, ...(guided ? [{ label: 'Every figure' }] : [])]}
        title={<>{run.payroll_run_types?.label ?? run.run_type}, {periodLabel({ starts_on: period.startsOn, ends_on: period.endsOn })}</>}
        badge={<Badge tone={run.status === 'closed' ? 'neutral' : 'ok'}>{run.status === 'closed' ? 'Closed' : 'Open'}</Badge>}
        lede={<>Normally processed {day(period.processOn)}. Rates are read as they stood on {day(period.endsOn)}, so this run keeps its own
          figures however they change later. Codes, units and properties come from{' '}
          <Link href="/payroll/setup#properties">Properties &amp; codes</Link>.</>}
        actions={<>
          {guided && <LinkButton size="sm" href={`/payroll/runs/${run.id}${backStep ? `?step=${backStep}` : ''}`}>&larr; Back to the run</LinkButton>}
          {mayEdit && canClose && (
            <Button size="sm" disabled={busy || (run.status !== 'closed' && !gate.ok)}
              title={run.status !== 'closed' && !gate.ok ? gate.reason : undefined}
              onClick={() => act(() => setRunStatus(run.id, run.status === 'closed' ? 'open' : 'closed'))}>
              {run.status === 'closed' ? 'Re-open' : 'Close the run'}
            </Button>
          )}
        </>} />

      <FingercheckBar run={run} fc={fc} act={act} busy={busy} />

      {missing.length > 0 && (
        <Alert tone="warn" title={`Waiting on ${missing.length} file${missing.length === 1 ? '' : 's'}`}>
          {missing.map((s) => SOURCES[s].file).join(', ')}. Nothing is calculated until they
          are in.
        </Alert>
      )}

      {toReview.length > 0 && (
        <Alert tone="warn" title={`${toReview.length} row${toReview.length === 1 ? '' : 's'} need${toReview.length === 1 ? 's' : ''} something entered on Review`}
          action={{ label: 'Go to Review', onClick: () => setTab('review') }}>
          {toReview.filter((r: any) => r.rentAmount === null).length > 0 && (
            <>Move In and Transfer charges are worked out from the rent, so each needs its rent
              typed in the Rent column. </>
          )}
          <div className="n-tabular n-sub n-mt-4">
            {toReview.map((r: any) => `${r.unit ?? r.code} (${r.type})`).join('\u00a0· ')}
          </div>
        </Alert>
      )}

      {result.kind === 'regular' && result.lines.some((l: any) => l.office) && (
        <OfficeHours runId={run.id} lines={result.lines.filter((l: any) => l.office)}
          canEdit={canEdit} adjustments={adjustments} act={act} busy={busy} />
      )}

      {stuck.length > 0 && (
        <FixPanel runId={run.id} kind={result.kind} rows={stuck} properties={properties}
          canEdit={canEdit} adjustments={adjustments} act={act} busy={busy} />
      )}

      {/* Said here once, in full: what holds the export. A problem that could not be pinned to a
          row used to hold the export while appearing nowhere at all. */}
      {(offBy.length > 0 || result.problems.length > 0) && (
        <Alert tone="stop" title={`The export is held: ${offBy.length ? 'the money does not add up' : ''}${offBy.length && result.problems.length ? ', and ' : ''}${result.problems.length ? (result.problems.length === 1 ? 'one thing is outstanding' : `${result.problems.length} things are outstanding`) : ''}.`}>
          <ul className="n-bullets">
            {offBy.map((c: any) => <li key={c.label}>{c.label} is out by {c.difference == null ? <Hidden /> : fmtMoney(c.difference)}</li>)}
            {result.problems.map((p: string, i: number) => <li key={i}><WithHidden text={p} /></li>)}
          </ul>
          {corrections > 0 && (
            <p className="n-m0 n-mt-4">
              {corrections === 1 ? 'One correction is' : `${corrections} corrections are`} being
              applied to the files this run read. A correction left over from an earlier attempt
              can cause exactly this: check them under{' '}
              <TextButton onClick={() => setTab('rows')}>Source rows</TextButton>.
            </p>
          )}
        </Alert>
      )}

      <DownloadRefused />
      {/* Never "Nothing outstanding" in green while the bills and invoices differ (Dec 2026). */}
      {!blocked && (Math.abs(billSum - invSum) < 0.005
        ? <Alert tone="ok" title="Nothing outstanding">Bills {fmtMoney(billSum)}, invoices {fmtMoney(invSum)}: they agree.</Alert>
        : <Alert tone="stop" title={`Bills and invoices don’t match: out by ${fmtMoney(Math.abs(billSum - invSum))}`}
            action={{ label: 'See the bills', onClick: () => setTab('bills' as any) }}>
            Bills {fmtMoney(billSum)}, invoices {fmtMoney(invSum)}. Find the gap before anything is sent.</Alert>)}

      <Tabs<string> label="The run’s figures" idPrefix="run" value={tab as string} onChange={(k) => setTab(k as any)} items={[
        ...(!api ? [{ key: 'import', label: 'Files', count: inputs.length }] : []),
        { key: 'rows', label: 'Source rows', count: inputs.reduce((a: number, i: any) => a + (i.rows?.length ?? 0), 0) },
        { key: 'working', label: 'Working', count: (result.trace ?? []).length },
        { key: 'review', label: result.kind === 'commission' ? 'Review' : 'Summary', count: result.kind === 'commission' ? result.review.length : result.lines.length },
        { key: 'bills', label: 'Bills & export', count: billTotals.filter((g: any) => g.header).length },
      ]} />

      {tab === 'rows' && api && (
        <div className="n-card">
          <header className="n-card-head"><h2>What this run reads from Fingercheck</h2></header>
          <DataTable<any> stickyKey="payroll.run.feeds" caption="What this run reads from Fingercheck"
            rows={inputs} rowKey={(i) => i.source}
            empty={<Empty title="Nothing pulled yet" />}
            columns={[
              { key: 'source', label: 'Feeds', sortValue: (i) => (SOURCES as any)[i.source]?.label ?? i.source,
                render: (i) => <>{(SOURCES as any)[i.source]?.label ?? i.source}
                  <span className="n-sub"> — replaces the{' '}{(SOURCES as any)[i.source]?.file ?? i.source} upload</span></> },
              { key: 'count', label: 'Rows', kind: 'num' },
            ]} />
          {fc && (
            <div className="n-card-body n-sub">
              Pulled: {Object.entries(fc.counts ?? {}).map(([k, n]: any) => `${k} ${n}`).join('\u00a0· ')}.
              The Payroll Entry Earnings file is not needed: each hour is priced at the Base
              rate Fingercheck had in effect that day.
            </div>
          )}
        </div>
      )}

      {tab === 'import' && !api && (
        <div className="n-card">
          <header className="n-card-head"><h2>The files this run reads</h2></header>
          <DataTable<{ s: ImportSource; got: any }> stickyKey="payroll.run.files" caption="The files this run reads"
            rows={need.map((s) => ({ s, got: have.get(s) }))} rowKey={(r) => r.s}
            columns={[
              { key: 's', label: 'Export', sortValue: (r) => SOURCES[r.s].label, render: ({ s }) => <>
                <div className="n-strong">{SOURCES[s].label}</div>
                <div className="n-mono n-sub">{SOURCES[s].file}</div>
                <div className="n-footnote n-measure">{SOURCES[s].blurb}</div>
              </> },
              { key: 'read', label: 'Read', kind: 'num', sortValue: (r) => r.got?.count ?? null,
                render: ({ got }) => (got ? got.count : <Badge tone="warn">None</Badge>) },
              { key: 'out', label: 'Left out', kind: 'num', sortValue: (r) => r.got?.excluded?.length ?? null,
                render: ({ s, got }) => (!got ? '—' : got.excluded?.length
                  ? <TextButton onClick={() => setShowing(showing === s ? null : s)}>{got.excluded.length}</TextButton>
                  : <span className="n-muted">0</span>) },
              { key: 'at', label: 'Loaded', kind: 'date', sortValue: (r) => r.got?.at ?? null, render: ({ got }) => (got ? (
                <span className="n-sub">
                  {fmtDateTime(got.at)}
                  {got.file_name && <div className="n-mono n-footnote">{got.file_name}</div>}
                  {got.sha256 && (
                    <div className="n-mono n-footnote" title={got.sha256}>
                      {(got.bytes ?? 0).toLocaleString()} bytes&nbsp;· {got.sha256.slice(0, 12)}
                    </div>
                  )}
                </span>
              ) : '—') },
              { key: 'act', label: '', noSort: true, className: 'num n-nowrap', render: ({ s, got }) => (canEdit ? (
                <>
                  <Button size="sm" onClick={() => setImporting(s)}>{got ? 'Replace' : 'Upload'}</Button>{' '}
                  {got && <Button size="sm" disabled={busy} onClick={() => act(() => clearImport(run.id, s))}>Remove the file</Button>}
                </>
              ) : null) },
            ]} />
          {showing && have.get(showing)?.excluded?.length > 0 && (
            <div className="n-card-body n-stack tight">
              <h3 className="n-h3 n-m0">
                Rows in {SOURCES[showing as ImportSource].file} that this run did not read
              </h3>
              <DataTable<any> stickyKey="payroll.run.excluded" caption="Rows this run did not read"
                rows={have.get(showing).excluded.map((e: any, i: number) => ({ ...e, i }))} rowKey={(e) => String(e.i)}
                columns={[
                  { key: 'sourceRow', label: 'Row', kind: 'num' },
                  { key: 'reason', label: 'Why', render: (e) => <span className="n-small">{e.reason}</span> },
                  { key: 'cells', label: 'What was on it', sortValue: (e) => e.cells.filter((c: string) => c !== '').join('\u00a0· '),
                    render: (e) => <span className="n-mono n-sub">{e.cells.filter((c: string) => c !== '').join('\u00a0· ')}</span> },
                ]} />
            </div>
          )}

          <div className="n-card-body n-stack tight">
            {need.map((s) => {
              const got = have.get(s);
              if (!got?.control) return null;
              /* Gross on the rows is someone's own pay: without it, the file's own total is all
                 there is to say (the rows were read in full on the server either way). */
              if ((got.rows ?? []).some((r: any) => r.__hidden?.includes('gross'))) {
                return (
                  <p key={s} className="n-footnote n-m0">
                    {SOURCES[s].file} totals {fmtMoney(got.control.gross)} gross on its own last line.
                  </p>
                );
              }
              const read = (got.rows ?? []).reduce((t: number, r: any) => t + Number(r.gross ?? 0), 0);
              const agrees = Math.abs(read - got.control.gross) < 0.005;
              return (
                <p key={s} className={agrees ? 'n-footnote n-m0' : 'n-error n-m0'}>
                  {SOURCES[s].file} totals {fmtMoney(got.control.gross)} gross on its own last line;
                  the rows read come to {fmtMoney(read)}
                  {agrees ? ' — the whole file is in.' : ' — something in the file was not read.'}
                </p>
              );
            })}
            <p className="n-footnote n-measure n-m0">
              Manager assignments are not here on purpose — they are a setting on each
              property, because they stay put from one run to the next.
            </p>
          </div>
        </div>
      )}

      {tab === 'rows' && (
        <SourceRows runId={run.id} inputs={inputs} adjustments={adjustments}
          rowProblems={rowProblems} rowNotes={rowNotes}
          canEdit={canEdit} act={act} busy={busy} />
      )}

      {tab === 'working' && <Working steps={result.trace ?? []} />}

      {tab === 'review' && result.kind === 'commission' && (
        <CommissionReview runId={run.id} rows={result.review} canEdit={canEdit}
          adjustments={adjustments} act={act} busy={busy} />
      )}
      {tab === 'review' && result.kind === 'regular' && (
        <ContractorReview lines={result.lines} />
      )}

      {tab === 'bills' && (
        <>
          {checks.length > 0 && (
            <div className="n-card" id="checks">
              <header className="n-card-head"><h2>Does it add up</h2></header>
              <DataTable<any> stickyKey="payroll.run.checks" caption="Does it add up" rows={checks} rowKey={(c) => c.label}
                columns={[
                  { key: 'label', label: 'Check', render: (c) => <>
                    <div className="n-strong">{c.label}</div>
                    {c.note && <div className="n-sub"><WithHidden text={c.note} /></div>}
                  </> },
                  { key: 'expected', label: 'From the files', kind: 'num', render: (c) => showCheck(c.expected, c.unit) },
                  { key: 'billed', label: 'On the bills', kind: 'num', render: (c) => showCheck(c.billed, c.unit) },
                  { key: 'difference', label: 'Difference', kind: 'num', sortValue: (c) => (c.ok ? 0 : c.difference),
                    render: (c) => (c.ok
                      ? <Badge tone="ok">Agrees</Badge>
                      : <Badge tone="stop">{showCheck(c.difference, c.unit)}</Badge>) },
                ]} />
            </div>
          )}

          {/* What holds the export is listed once, at the top of the page. */}
          {blocked && (
            <Alert tone="stop" title="Export is closed while anything is outstanding.">
              A bill with an unresolved row would go into Rent Manager short, and the header would not match its own lines.
              {missing.length > 0 && <> Waiting on {missing.map((s) => SOURCES[s].file).join(', ')}.</>} What is outstanding is listed at the top of the page.
            </Alert>
          )}
          <div className="n-card">
            <header className="n-card-head"><h2>Bills</h2></header>
            {/* The bill files, then the invoice files. The invoices are the same money as the bills
                seen another way, so the table carries no total that would add the two together. */}
            <DataTable<any> stickyKey="payroll.run.bills" caption="Bills"
              rows={[
                ...billTotals.map((g: any) => ({ id: `g:${g.key}`, label: g.label, lines: g.lines || null,
                  amount: g.header ? g.header.amount : null, est: estimateBills?.[g.key] ?? null,
                  diff: g.header && estimateBills?.[g.key] != null ? g.header.amount - estimateBills[g.key] : null,
                  has: !!g.header, href: `/payroll/runs/${run.id}/export?group=${g.key}`, invoice: false })),
                ...invoiceKinds.map(([kind, v]: any) => ({ id: `i:${kind}`,
                  label: kind === 'contractor' ? 'Contractors Invoices'
                    : kind === 'payroll' ? 'Payroll Invoices' : kind === 'tubs' ? 'Tub Invoices' : 'Commission Invoices',
                  lines: v.n, amount: v.total, est: null, diff: null, has: true,
                  href: `/payroll/runs/${run.id}/export?group=${kind}_invoices`, invoice: true })),
              ]}
              rowKey={(r) => r.id} rowClass={(r) => (r.has ? undefined : 'dim')}
              columns={[
                { key: 'label', label: 'File', render: (r) => (r.invoice ? <span className="n-strong">{r.label}</span> : r.label) },
                { key: 'lines', label: 'Lines', kind: 'num' },
                { key: 'amount', label: 'Amount', kind: 'money', render: (r) => (r.amount == null ? '—' : fmtMoney(r.amount)) },
                ...(estimateBills ? [
                  { key: 'est', label: 'Estimate', kind: 'money', render: (r: any) => (r.invoice ? null : r.est != null ? <span className="n-muted">{fmtMoney(r.est)}</span> : '—') },
                  { key: 'diff', label: 'Actual − estimate', kind: 'money', render: (r: any) => (r.invoice ? null : r.diff != null ? fmtMoney(r.diff) : '—') },
                ] as Column<any>[] : []),
                { key: 'act', label: '', noSort: true, className: 'num', render: (r) => (r.has && (blocked
                  ? <Badge>Blocked</Badge>
                  : <a className="n-btn sm" href={r.href}>Download</a>)) },
              ]} />
            <div className="n-card-body">
              <p className="n-footnote n-measure n-m0">
                Each file opens with the two header rows Rent Manager maps its columns from —
                what an H row carries, then what a D row carries — exactly as the importer
                block is laid out.
              </p>
            </div>
          </div>

          <div className="n-card">
            <header className="n-card-head"><h2>Every line</h2></header>
            {/* Headers (H) and their lines (D) carry the same money, so no total is summed here. */}
            <DataTable<any> stickyKey="payroll.run.lines" caption="Every line"
              rows={result.bills.map((b: any, i: number) => ({ ...b, i }))} rowKey={(b) => String(b.i)}
              rowClass={(b) => (b.kind === 'H' ? 'strong' : undefined)}
              columns={[
                { key: 'group', label: 'Bill', sortValue: (b) => groups.find((g: any) => g.key === b.group)?.label ?? b.group,
                  render: (b) => <span className="n-small">{b.kind === 'H' ? (groups.find((g: any) => g.key === b.group)?.label ?? b.group) : ''}</span> },
                { key: 'kind', label: 'Row', render: (b) => <Badge tone={b.kind === 'H' ? 'gold' : 'neutral'}>{b.kind}</Badge> },
                { key: 'name', label: 'Property', sortValue: (b) => (b.kind === 'H' ? b.accountName : b.shortName),
                  render: (b) => <span className="n-mono n-small">{b.kind === 'H' ? b.accountName : b.shortName}</span> },
                { key: 'gl', label: 'GL', render: (b) => <span className="n-mono n-small">{b.gl ?? ''}</span> },
                { key: 'unit', label: 'Unit', render: (b) => <span className="n-mono n-small">{b.unit ?? ''}</span> },
                { key: 'amount', label: 'Amount', kind: 'money' },
                { key: 'comment', label: 'Comment', render: (b) => <span className="n-sub">{b.comment}</span> },
              ]} />
          </div>
        </>
      )}

      {importing && (
        <Drawer title={SOURCES[importing].label} onClose={() => setImporting(null)}>
          <FileDrop
            busy={busy} accept=".csv,.txt,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            label={SOURCES[importing].file}
            hint={<>Columns: {SOURCES[importing].columns.join('\u00a0· ')}. The header row is
              recognised and skipped, and the file is kept exactly as it arrived.</>}
            onFile={async (text) => {
              const r = await act(() => importInto(run.id, importing, text));
              if (r.ok) setImporting(null);
            }}
          />
        </Drawer>
      )}

    </Page>
  );
}

/* ------------------------------------------------- the rows that are stuck */

function FixPanel({ runId, kind, rows, properties, canEdit, adjustments, act, busy }: any) {
  const mappedTo = (code: string) =>
    adjustments.find((a: any) => a.kind === 'code_map' && a.key === code)?.value ?? '';

  /* One entry per code — but a row with no code at all is its own entry, or a
     dozen unrelated punches would collapse into a single blank line. */
  const byCode = new Map<string, any>();
  rows.forEach((r: any, i: number) => {
    const k = r.code ? `code:${r.code}` : `row:${i}`;
    if (!byCode.has(k)) byCode.set(k, r);
  });
  const list = [...byCode.values()];

  return (
    <div className="n-card stop">
      <header className="n-card-head">
        <h2>{list.length} row{list.length === 1 ? '' : 's'} need a decision</h2>
      </header>
      <div className="n-card-body">
        <p className="n-sub n-measure n-m0">
          Work is always billed against a unit — that is what makes it a charge an owner can
          see against a particular apartment — so a code that does not resolve to one cannot
          go on a bill. The lasting fix is the listing: add the code there and load it again
          on the <Link href="/payroll/setup#properties" className="n-link">Properties &amp; codes</Link> page. To get this
          one run out without waiting, say which existing code the one in the file was meant
          to be. That is kept with the run, changes nothing in the listing, and the file goes
          on showing what was actually typed.
        </p>
      </div>
      <DataTable<any> stickyKey="payroll.run.fix" caption="Rows that need a decision"
        rows={list.map((r: any, i: number) => ({ ...r, __i: i }))} rowKey={(r) => `${r.code}|${r.__i}`}
        columns={[
          { key: 'code', label: 'Code in the file', render: (r) => <span className="n-mono">
            {r.code || <Badge tone="stop">Empty</Badge>}
            {!r.code && (
              <div className="n-footnote n-mt-4">
                {r.employee}&nbsp;· {/^\d{4}-\d{2}-\d{2}$/.test(String(r.date ?? '')) ? fmtDate(r.date) : r.date}&nbsp;· {r.hours} h
              </div>
            )}
          </span> },
          { key: 'problem', label: 'What is wrong', sortValue: (r) => r.problem ?? r.mappingProblem ?? '',
            render: (r) => <span className="n-error">
              {r.problem ?? r.mappingProblem
                ?? (!r.unit ? 'No unit is mapped to this code'
                    : 'The property has no commission location')}
            </span> },
          { key: 'mapped', label: 'Read it as this code, just for this run', sortValue: (r) => (r.code ? mappedTo(r.code) : ''),
            render: (r) => (!r.code ? (
              <span className="n-sub">
                Nothing to read it as — put the code on the row under Source rows, or
                leave the row out of the run.
              </span>
            ) : canEdit ? (
              <input className="n-input n-mono" defaultValue={mappedTo(r.code)} disabled={busy}
                placeholder="an existing code" aria-label={`Read ${r.code} as`}
                onBlur={(e) => {
                  if (e.target.value.trim() === mappedTo(r.code)) return;
                  act(() => setAdjustment(runId, 'code_map', r.code, e.target.value.trim()));
                }} />
            ) : <span className="n-mono">{mappedTo(r.code) || '—'}</span>) },
        ]} />
    </div>
  );
}

/* ------------------------------------------------------------- review tabs */

function CommissionReview({ runId, rows, canEdit, adjustments, act, busy }: any) {
  const rentOf = (r: any) =>
    adjustments.find((a: any) => a.kind === 'rent_amount' && a.key === `${r.code}|${r.typeCode}`)?.value ?? '';
  const noteOf = (r: any) =>
    adjustments.find((a: any) => a.kind === 'note' && a.key === `${r.code}|${r.typeCode}`)?.value ?? '';

  return (
    <div className="n-card">
      <header className="n-card-head">
        <h2>Commission review <span className="n-tabular n-sub">{rows.length}</span></h2>
      </header>
      <div className="n-card-body">
        <p className="n-sub n-measure n-m0">
          This is the page where the judgement is yours rather than the calculation’s. One row
          per unit and commission type — a unit with two types gets two rows, and two people
          paid on the same one are added together. Move In and Transfer cannot be worked out
          at all until the rent is entered here, and a flag you have looked at and are happy
          with is cleared by putting <span className="n-tabular">k</span> in the note. Everything
          entered here is kept with the run, so re-loading the file does not undo it.
        </p>
      </div>
      <DataTable<any> stickyKey="payroll.run.commission" caption="Commission review"
        rows={rows} rowKey={(r) => `${r.code}|${r.typeCode}`}
        empty={<Empty title="Nothing loaded yet" />}
        totalsLabel={(rs) => `Total, ${rs.length} row${rs.length === 1 ? '' : 's'}`}
        columns={[
          { key: 'unit', label: 'Unit', sortValue: (r) => r.unit ?? r.code,
            render: (r) => <span className="n-mono">{r.unit ?? <Badge tone="stop">{r.code}</Badge>}</span> },
          { key: 'type', label: 'Type' },
          { key: 'shortName', label: 'Property', render: (r) => r.shortName ?? <Badge tone="warn">Not set</Badge> },
          { key: 'location', label: 'Bills to', render: (r) => r.location ?? <Badge tone="warn">Not set</Badge> },
          { key: 'who', label: 'Who was paid', render: (r) => <span className="n-sub n-prewrap">{r.who}</span> },
          { key: 'paid', label: 'Paid', kind: 'money', render: (r) => (r.paid == null ? <Hidden /> : fmtMoney(r.paid)) },
          { key: 'rent', label: 'Rent', kind: 'money', sortValue: (r) => (rentOf(r) === '' ? null : Number(rentOf(r))),
            render: (r) => (canEdit ? (
              <input className="n-input money narrow" defaultValue={rentOf(r)} aria-label={`Rent for ${r.unit ?? r.code}`}
                onBlur={(e) => {
                  if (e.target.value === rentOf(r)) return;
                  act(() => setAdjustment(runId, 'rent_amount', `${r.code}|${r.typeCode}`, e.target.value));
                }} />
            ) : <span className="n-mono">{rentOf(r) || '—'}</span>) },
          { key: 'charge', label: 'Owner charge', kind: 'money', total: 'sum',
            render: (r) => (r.charge !== null ? fmtMoney(r.charge) : <Badge tone="warn">{r.chargeProblem}</Badge>) },
          { key: 'note', label: 'Note', sortValue: (r) => noteOf(r), render: (r) => (canEdit ? (
            /* Never seeded with the "Note hidden" marker: over a hidden note the box starts
               empty, says so, and saves only what is typed into it. */
            <span>
              <input className="n-input narrow" defaultValue={noteSeed(noteOf(r))} aria-label={`Note for ${r.unit ?? r.code}`}
                placeholder={isHiddenText(noteOf(r)) ? 'Hidden' : undefined}
                title={isHiddenText(noteOf(r)) ? 'Note hidden: type a new note to replace it' : undefined}
                onBlur={(e) => {
                  if (e.target.value === noteSeed(noteOf(r))) return;
                  act(() => setAdjustment(runId, 'note', `${r.code}|${r.typeCode}`, e.target.value));
                }} />
            </span>
          ) : <span><WithHidden text={noteOf(r)} /></span>) },
          { key: 'verify', label: 'Flag', render: (r) => (r.verify ? <Badge tone="warn"><WithHidden text={r.verify} /></Badge> : '') },
        ]} />
    </div>
  );
}

function ContractorReview({ lines }: any) {
  const good = lines.filter((l: any) => !l.problem);
  const t = (f: (l: any) => number) => good.reduce((a: number, l: any) => a + f(l), 0);
  const stat = [
    { label: 'Hours', v: t((l) => l.hours).toFixed(2) },
    { label: 'Of which overtime', v: t((l) => l.overtime).toFixed(2) },
    { label: 'Contractors', v: String(new Set(good.map((l: any) => l.employee)).size) },
    { label: 'Back-charged', v: fmtMoney(t((l) => l.total)) },
  ];

  /** The same money twice over — by who did it, and by where it was done. */
  const roll = (of: (l: any) => string) => {
    const m = new Map<string, { key: string; hours: number; ot: number; total: number; n: number }>();
    for (const l of good) {
      const k = of(l) || '—';
      const cur = m.get(k) ?? { key: k, hours: 0, ot: 0, total: 0, n: 0 };
      cur.hours += l.hours; cur.ot += l.overtime; cur.total += l.total; cur.n += 1;
      m.set(k, cur);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  };

  const table = (title: string, label: string, rows: any[]) => (
    <div className="n-card">
      <header className="n-card-head"><h2>{title} <span className="n-tabular n-sub">{rows.length}</span></h2></header>
      <DataTable<any> stickyKey={`payroll.run.by.${label}`} caption={title} rows={rows} rowKey={(r) => r.key}
        totalsLabel={(rs) => `Total, ${rs.length}`}
        columns={[
          { key: 'key', label, render: (r) => <span className="n-strong">{r.key}</span> },
          { key: 'n', label: 'Lines', kind: 'num', total: 'sum' },
          // Hours read to two places in the rows, so their totals do too.
          { key: 'hours', label: 'Hours', kind: 'num', render: (r) => r.hours.toFixed(2),
            total: rows.reduce((t: number, r: any) => t + r.hours, 0).toFixed(2) },
          { key: 'ot', label: 'Overtime', kind: 'num', render: (r) => r.ot.toFixed(2),
            total: rows.reduce((t: number, r: any) => t + r.ot, 0).toFixed(2) },
          { key: 'total', label: 'Back-charged', kind: 'money', total: 'sum' },
        ]} />
    </div>
  );

  return (
    <>
      <div className="n-card">
        <header className="n-card-head"><h2>Where this run came out</h2></header>
        <div className="n-card-body">
          <p className="n-sub n-measure n-m0">
            The shape of the run at a glance, so an odd fortnight shows up before it is
            exported — a contractor with far more hours than usual, a property taking work it
            does not normally take. Anything that needs a decision is at the top of the page;
            how any of these figures was arrived at is under <em>Working</em>; the rows
            exactly as the files gave them are under <em>Source rows</em>.
          </p>
        </div>
      </div>

      <Figures label="Where this run came out" items={stat.map((s) => ({ label: s.label, value: s.v }))} />

      {table('By contractor', 'Contractor', roll((l: any) => l.employee))}
      {table('By property', 'Property', roll((l: any) => (l.novaCost ? 'Nova’s own cost' : l.shortName)))}

      {lines.length === 0 && (
        <div className="n-card"><Empty title="Nothing loaded yet." /></div>
      )}
    </>
  );
}
