/**
 * The approval packet for the approver: a summary, the audit workbook, and a short
 * email to send with it. The portal does not send it — the text is there to
 * copy.
 *
 * Every figure comes from the run as worked out on its own page; the
 * workbook's tabs are the run's own explained working, laid out as sheets.
 */

import type { Sheet } from '@/lib/xlsx-write';
import { fmtMoney } from '@/components/ui/format';

type Full = {
  run: any; period: { startsOn: string; endsOn: string };
  ref: any; result: any; estimateResult: any; bySource: Record<string, any[]>; fc: any;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => fmtMoney(n);

export type SummaryRow = { label: string; indent?: boolean; estimate: number | null;
  actual: number | null };

export type BillFigure = { key: string; label: string; amount: number };
/** One kind of back-charge (contractors, payroll, tubs, unit paints): its bills and what they come to. */
export type ChargeSection = { kind: string; label: string; amount: number; bills: BillFigure[] };

/** What each kind of bill is called to the approver, in the order he reads them. */
const SECTIONS: [string, string][] = [['contractor', 'Contractor back-charge'], ['payroll', 'Payroll back-charge'],
  ['tubs', 'Tub back-charge'], ['paint', 'Unit paint back-charge']];

/**
 * What the payroll cost, every bill that goes back to an owner, and what is left with Nova.
 *
 * Every kind of bill the run has is counted. Tubs and unit paints were added to the run later than this
 * summary, which named only contractor and payroll bills: they were billed and posted, but sat in Nova's
 * remainder on the approver's packet (owner, Dec 22 2026). So a kind with no name here is still counted,
 * under "Other back-charge", never left out.
 */
export function figures(result: any, departments: any[], groups: any[]) {
  const header = (g: any) => (result?.bills ?? [])
    .find((b: any) => b.group === g.key && b.kind === 'H');
  const named = new Set(SECTIONS.map(([kind]) => kind));
  const section = (kind: string, label: string, mine: any[]): ChargeSection => {
    const bills = mine.map((g) => ({ key: g.key as string, label: g.label as string, amount: Number(header(g)?.amount ?? 0) }));
    return { kind, label, bills, amount: r2(bills.reduce((t, x) => t + x.amount, 0)) };
  };
  const other = groups.filter((g) => !named.has(g.kind));
  const sections = [
    ...SECTIONS.map(([kind, label]) => section(kind, label, groups.filter((g) => g.kind === kind))),
    ...(other.length ? [section('other', 'Other back-charge', other)] : []),
  ].filter((s) => s.bills.length);
  const total = r2(departments.reduce((t, d) => t + Number(d.total ?? 0), 0));
  const charged = r2(sections.reduce((t, s) => t + s.amount, 0));
  return { total, sections, charged, remainder: r2(total - charged) };
}

export function packetSummary(full: Full) {
  const groups = (full.ref.groups as any[]).filter((g) => g.run_type === 'regular');
  const mode: string = full.fc?.mode ?? 'actual';
  /* Preview and actual are both exact — worked out from checks — so they fill
     the same column; its heading says which. */
  const exactLabel = mode === 'preview'
    ? (full.fc?.previewSource === 'register' ? 'Preview (register)' : 'Preview') : 'Actual';
  const main = figures(full.result, full.bySource.department ?? [], groups);
  const est = mode === 'estimate' ? main
    : full.estimateResult
      ? figures(full.estimateResult, full.fc?.estimate?.bySource?.department ?? [], groups)
      : null;
  const act = mode === 'actual' || mode === 'preview' ? main : null;

  const pair = (pick: (f: ReturnType<typeof figures>) => number) =>
    ({ estimate: est ? pick(est) : null, actual: act ? pick(act) : null });

  const rows: SummaryRow[] = [
    { label: 'Total payroll (gross and employer tax)', ...pair((f) => f.total) },
    ...main.sections.flatMap((s, i) => [
      { label: s.label, ...pair((f) => f.sections[i]?.amount ?? 0) },
      ...s.bills.map((x, j) => ({ label: x.label, indent: true, ...pair((f) => f.sections[i]?.bills[j]?.amount ?? 0) })),
    ]),
    { label: 'Total back-charged', ...pair((f) => f.charged) },
    { label: 'Nova’s remainder', ...pair((f) => f.remainder) },
  ];
  return { mode, rows, est, act, main, exactLabel };
}

export function packetEmail(full: Full) {
  const s = packetSummary(full);
  const f = s.main;
  const period = `${full.period.startsOn} to ${full.period.endsOn}`;
  const list = (xs: { label: string; amount: number }[]) =>
    xs.filter((x) => x.amount).map((x) => `${x.label.replace(/ (Contractor|Payroll|Tub|Paint) Bill$/i, '')} `
      + money(x.amount)).join(', ');
  const cd = full.fc?.checkDate ? `, check date ${full.fc.checkDate}` : '';
  return [
    'Hello,',
    '',
    `Payroll for ${period}${cd} is ready for your approval`
      + (s.mode === 'estimate' ? ' — these are estimated figures, before Fingercheck processes it.'
        : s.mode === 'preview' ? ' — these are the exact figures from Fingercheck\u2019s preview, before '
          + 'the payroll is processed.'
        : '.'),
    '',
    `Total payroll: ${money(f.total)}`,
    ...f.sections.map((x) => `${x.label}: ${money(x.amount)}${x.amount ? ` (${list(x.bills)})` : ''}`),
    `Total back-charged: ${money(f.charged)}`,
    `Nova's remainder: ${money(f.remainder)}`,
    '',
    'The audit workbook is attached.',
    '',
    'Thanks,',
  ].join('\n');
}

/* -------------------------------------------------------------- workbook */

function stepSheet(name: string, step: any): Sheet {
  if (!step) return { name, rows: [[`Nothing to show for ${name.toLowerCase()} in this run.`]] };
  const cols = step.columns as { key: string; label: string; hidden?: boolean }[];
  const rows: Sheet['rows'] = [cols.map((c) => c.label)];
  for (const r of step.rows ?? []) {
    rows.push(cols.map((c) => {
      // A column taken out for this person (lib/permissions/redact) says so, never 0 or blank.
      if (c.hidden) return 'Hidden';
      const v = r[c.key];
      return typeof v === 'number' ? r2(v * 10000) / 10000 : v == null ? null : String(v);
    }));
  }
  if (step.total) rows.push([step.total.label, ...Array(Math.max(0, cols.length - 2)).fill(null),
    step.total.hidden || step.total.value == null ? 'Hidden' : step.total.value]);
  return { name, rows };
}

/** The flat bills (tubs, unit paints) job by job: they have no working to explain, only their lines. */
function flatSheet(name: string, full: Full, kind: string): Sheet[] {
  const keys = new Map((full.ref.groups as any[]).filter((g) => g.run_type === 'regular' && g.kind === kind)
    .map((g) => [g.key as string, g.label as string]));
  const lines = ((full.result?.bills ?? []) as any[]).filter((b) => b.kind === 'D' && keys.has(b.group));
  if (!lines.length) return [];
  return [{ name, rows: [['Bill', 'Property', 'Unit', 'What', 'Billed'],
    ...lines.map((b) => [keys.get(b.group)!, b.shortName ?? '', b.unit ?? '', b.comment ?? '', Number(b.amount)]),
    ['Total', null, null, null, r2(lines.reduce((t, b) => t + Number(b.amount), 0))]] }];
}

export function packetWorkbook(full: Full): Sheet[] {
  const s = packetSummary(full);
  const steps: any[] = full.result?.trace ?? [];
  const step = (key: string) => steps.find((x) => x.key === key);

  const summary: Sheet = { name: 'Summary', rows: [
    ['', ...(s.est ? ['Estimate'] : []), ...(s.act ? [s.exactLabel] : [])],
    ...s.rows.map((r) => [`${r.indent ? '    ' : ''}${r.label}`,
      ...(s.est ? [r.estimate] : []), ...(s.act ? [r.actual] : [])]),
    [],
    ['Period', `${full.period.startsOn} to ${full.period.endsOn}`],
    ['Check date', full.fc?.checkDate ?? ''],
    ['Source', full.fc ? `Fingercheck API (${full.fc.mode}), data as of ${full.fc.pulledAt}`
      : 'Uploaded Fingercheck exports'],
  ] };

  const people = full.fc?.people ?? [];
  const employees: Sheet = people.length ? { name: 'Employees', rows: [
    ['Employee', 'Number', 'Department', 'Role', 'Gross', 'Employer tax', 'Total'],
    ...people.map((p: any) => [p.employee, p.number, p.department, p.role, p.gross ?? 'Hidden', p.erTax ?? 'Hidden',
      p.gross == null || p.erTax == null ? 'Hidden' : r2(p.gross + p.erTax)]),
  ] } : { name: 'Employees', rows: [
    ['Per-person pay comes from Fingercheck; this run was built from uploaded files.'],
  ] };

  const how: Sheet = { name: 'How It Works', rows: [
    ['Step', 'What it does', 'Arithmetic'],
    ...steps.map((x) => [x.title, String(x.what ?? '').split('⟦Hidden⟧').join('Hidden'), x.formula ?? '']),
  ] };

  return [
    summary,
    employees,
    how,
    stepSheet('Contractors', step('lines')),
    stepSheet('Departments', step('departments')),
    stepSheet('Property Managers', step('managers')),
    stepSheet('Head Maintenance', step('head')),
    ...flatSheet('Tubs', full, 'tubs'),
    ...flatSheet('Unit Paints', full, 'paint'),
  ];
}
