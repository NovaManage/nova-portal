import { downloadRefused } from '@/lib/download-refused';
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { computeRunFull } from '@/lib/payroll-run-compute';
import { packetWorkbook, packetSummary, packetEmail } from '@/lib/payroll-packet';
import { writeXlsx, zip } from '@/lib/xlsx-write';
import { fmtMoney as money } from '@/components/ui/format';
import { payReader } from '@/lib/permissions/pay-reader';
import { emailTextFor, redactFull } from '@/lib/permissions/redact';
import { refusal } from '@/lib/permissions/server';

export const dynamic = 'force-dynamic';

/**
 * The approver's packet in one file: the summary, the audit workbook and the Preview
 * register as it was uploaded. The portal never sends it — an admin attaches it to
 * his own email.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return downloadRefused(req, id, 401, 'Not signed in', 'tovi');

  const reader = await payReader(sb);
  if (reader.refused) return downloadRefused(req, id, 403, reader.refused, 'tovi');
  // The bills and invoices are Pay runs › Billing: without it, none of them (security review M5).
  const noBilling = await refusal(sb, 'payroll.runs.billing', 'view');
  if (noBilling) return downloadRefused(req, id, 403, noBilling, 'tovi');
  // The summary and email are bills and totals; the workbook's per-person pay says Hidden where it must.
  const full = redactFull(await computeRunFull(reader.db, id), reader.perms);
  if (!full) return downloadRefused(req, id, 404, 'No such run', 'tovi');
  const p = full.run.payroll_periods;
  const s = packetSummary(full as any);

  const summary = [
    `Payroll ${p.starts_on} to ${p.ends_on}`,
    `Figures: ${s.mode === 'estimate' ? 'Estimate' : s.exactLabel}`,
    '',
    ...s.rows.map((r: any) => `${r.indent ? '   ' : ''}${String(r.label).padEnd(r.indent ? 37 : 40)} `
      + `${money(r.actual ?? r.estimate ?? 0)}${r.actual != null && r.estimate != null ? `   (estimate ${money(r.estimate)})` : ''}`),
    '',
    '— Email text —',
    '',
    emailTextFor(packetEmail(full as any), reader.perms),
  ].join('\r\n');

  const files: { name: string; data: Uint8Array }[] = [
    { name: 'Summary.txt', data: new TextEncoder().encode(summary) },
    { name: `Payroll audit ${p.starts_on} to ${p.ends_on}.xlsx`, data: writeXlsx(packetWorkbook(full as any)) },
  ];
  /* The Preview register is everyone's gross and tax, check by check: it goes in the packet
     only for someone who holds every pay figure; anyone else is told it was left out. */
  const { data: reg } = reader.full ? await sb.from('payroll_run_inputs').select('file_name, file_b64')
    .eq('run_id', id).eq('source', 'preview_register').maybeSingle() : { data: null as any };
  if (!reader.full) {
    files.push({ name: 'Preview register left out.txt', data: new TextEncoder().encode(
      'The Preview check register shows each person’s pay, which you do not have access to, so it is not in this packet.\r\n'
      + 'Someone who can see individual pay can download the full packet from the run.\r\n') });
  } else if (reg?.file_b64) {
    files.push({ name: reg.file_name || 'Preview check register.xls', data: new Uint8Array(Buffer.from(reg.file_b64, 'base64')) });
  }

  return new NextResponse(Buffer.from(zip(files)), {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="Payroll packet ${p.starts_on} to ${p.ends_on}.zip"`,
      'cache-control': 'no-store',
    },
  });
}
