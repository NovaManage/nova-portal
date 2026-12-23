import { downloadRefused } from '@/lib/download-refused';
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { loadReference, computeRun } from '@/lib/payroll-load';
import { withWorkLines } from '@/lib/payroll-work-lines';
import { loadRunInputs } from '@/lib/payroll-run-inputs';
import { mayFinalise } from '@/lib/fingercheck-classify';
import { usDate } from '@/lib/payroll-engine';
import { invoiceFileName } from '@/lib/payroll';
import { activeOverrides, withOverriddenAccounts } from '@/lib/rm-overrides';
import { payReader } from '@/lib/permissions/pay-reader';
import { redactResult } from '@/lib/permissions/redact';
import { refusal } from '@/lib/permissions/server';

/** A cell that is safe inside a comma-separated file. */
const cell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  /* Text that a spreadsheet would run as a formula is made plain text. A number
     keeps its sign: "-12.50" is an amount, "=1+1" and "-cmd|..." are not. */
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const line = (cells: unknown[]) => cells.map(cell).join(',');

/**
 * The two rows Rent Manager reads as the header of a bill file: what an H row
 * carries, then what a D row carries. They are rows 1 and 2 of the block in the
 * workbook and the import maps its columns from them, so they are part of the
 * file rather than decoration.
 */
const BILL_HEADER = {
  withUnit: [
    ['H', 'Account Name', 'Post Date', 'Bill Date', 'Amount', 'Comment'],
    ['D', 'Property Short Name', 'GLAccount ID', 'Unit', 'Detail Amount', 'Detail Comment'],
  ],
  withoutUnit: [
    ['H', 'Account Name', 'Post Date', 'Bill Date', 'Amount', 'Comment'],
    ['D', 'Property Short Name', 'GLAccount ID', 'Detail Amount', 'Detail Comment', ''],
  ],
};
const INVOICE_HEADER = {
  amountFirst: ['Account Number', 'Date', 'Charge Type', 'Amount', 'Comment'],
  commentFirst: ['Account Number', 'Date', 'Charge Type', 'Comment', 'Amount'],
};

export async function GET(
  req: Request, { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const which = new URL(req.url).searchParams.get('group') ?? '';
  /* The files are bills and invoices, the same for everyone who may see the run; it is read
     for someone who may not read the pay snapshots themselves (lib/permissions/pay-reader). */
  const reader = await payReader(await supabaseServer());
  if (reader.refused) return downloadRefused(req, id, 403, reader.refused, 'figures');
  // The bills and invoices are Pay runs › Billing: without it, none of them (security review M5).
  const noBilling = await refusal(await supabaseServer(), 'payroll.runs.billing', 'view');
  if (noBilling) return downloadRefused(req, id, 403, noBilling, 'figures');
  const sb = reader.db;

  const { data: run } = await sb.from('payroll_runs')
    .select('*, payroll_periods(*)').eq('id', id).maybeSingle();
  if (!run) return downloadRefused(req, id, 404, 'No such run', 'figures');

  const period = {
    startsOn: run.payroll_periods.starts_on,
    endsOn: run.payroll_periods.ends_on,
    processOn: run.payroll_periods.process_on,
  };
  const ref = await loadReference(period.endsOn, sb);
  const { data: adjustments } = await sb.from('payroll_run_adjustments')
    .select('kind, key, value').eq('run_id', id);
  const { bySource, fc } = await loadRunInputs(sb, run, ref);
  await withWorkLines(sb, run, ref.rates, bySource);

  /* Rent Manager gets what was paid: on Fingercheck that means processed
     checks. A preview is exact but can still change before Process. */
  const gate = mayFinalise(run, fc?.mode ?? (run.input_source === 'api' ? 'estimate' : null));
  if (!gate.ok) return downloadRefused(req, id, 409, gate.reason, 'figures');

  const result: any = computeRun(ref, run.run_type, period, bySource, adjustments ?? []);
  // The same checks the run page shows: an actual run off its checks is held here too.
  if (fc?.checks.length) result.checks = [...(result.checks ?? []), ...fc.checks];

  // A run with a row nobody has resolved would export a bill with a hole in it.
  const offBy = (result as any).checks?.filter((c: any) => c.ok === false) ?? [];
  if (offBy.length) {
    // The files' totals are pay: the figures only for someone who sees all pay (security review M5). The page
    // is told only which checks, by name.
    return downloadRefused(req, id, 409, 'Nothing is exported: the money in the files does not match the money on the bills '
           + `(${offBy.map((c: any) => String(c.label)).join('; ')}). Find the gap on this step.`, 'figures', { problems: offBy.map((c: any) => (reader.full ? `${c.label}: files ${c.expected.toFixed(2)}, `
        + `bills ${c.billed.toFixed(2)}, out by ${c.difference.toFixed(2)}` : String(c.label))) });
  }

  if (result.problems.length) {
    return downloadRefused(req, id, 409, `${result.problems.length} row(s) still need a decision. Fix them on the run `
           + 'before exporting.', 'figures', { problems: redactResult(result, reader.perms).problems.slice(0, 20) });
  }

  const rows: string[] = [];
  let name = which;

  if (which.endsWith('invoices')) {
    const kind = which.replace('_invoices', '');
    const mine = result.invoices.filter((i: any) => i.kind === kind);
    if (!mine.length) return downloadRefused(req, id, 404, 'Nothing to export', 'figures');
    const commentFirst = kind === 'commission';
    rows.push(line(commentFirst ? INVOICE_HEADER.commentFirst : INVOICE_HEADER.amountFirst));
    for (const i of mine) {
      rows.push(commentFirst
        ? line([i.account, usDate(i.date), i.chargeType, i.comment, i.amount.toFixed(2)])
        : line([i.account, usDate(i.date), i.chargeType, i.amount.toFixed(2), i.comment]));
    }
    name = invoiceFileName(kind);
  } else {
    const group = (ref.groups as any[]).find((g) => g.key === which);
    if (!group) return downloadRefused(req, id, 404, 'No such bill', 'figures');
    // The expense-account overrides, so the file and a posted bill agree. Accounts only.
    const { data: overrides } = await sb.from('payroll_rm_gl_overrides').select('*')
      .eq('run_id', id).eq('doc_key', `bill:${which}`).is('cleared_at', null);
    const mine = withOverriddenAccounts<any>(result.bills.filter((x: any) => x.group === which),
      activeOverrides(overrides ?? [], `bill:${which}`));
    if (!mine.length) return downloadRefused(req, id, 404, 'Nothing to export', 'figures');

    for (const h of (group.has_unit ? BILL_HEADER.withUnit : BILL_HEADER.withoutUnit)) {
      rows.push(line(h));
    }
    for (const b of mine) {
      rows.push(b.kind === 'H'
        ? line(['H', b.accountName, usDate(b.postDate), usDate(b.billDate),
                b.amount.toFixed(2), b.comment])
        : group.has_unit
          ? line(['D', b.shortName, b.gl, b.unit, b.amount.toFixed(2), b.comment])
          : line(['D', b.shortName, b.gl, b.amount.toFixed(2), b.comment, '']));
    }
    name = group.label;
  }

  const file = `${name.replace(/[^A-Za-z0-9 &-]+/g, '')} ${period.processOn}.csv`;
  return new NextResponse(rows.join('\r\n') + '\r\n', {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${file}"`,
    },
  });
}
