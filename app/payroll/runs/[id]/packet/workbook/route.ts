import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { computeRunFull } from '@/lib/payroll-run-compute';
import { packetWorkbook } from '@/lib/payroll-packet';
import { writeXlsx } from '@/lib/xlsx-write';
import { payReader } from '@/lib/permissions/pay-reader';
import { redactFull } from '@/lib/permissions/redact';
import { refusal } from '@/lib/permissions/server';

export const dynamic = 'force-dynamic';

/** The audit workbook for a run, as .xlsx, built from the run as worked out. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const reader = await payReader(sb);
  if (reader.refused) return NextResponse.json({ error: reader.refused }, { status: 403 });
  // The bills and invoices are Pay runs › Billing: without it, none of them (security review M5).
  const noBilling = await refusal(sb, 'payroll.runs.billing', 'view');
  if (noBilling) return NextResponse.json({ error: noBilling }, { status: 403 });
  // Each person's pay in the workbook says Hidden for someone who may not see it.
  const full = redactFull(await computeRunFull(reader.db, id), reader.perms);
  if (!full) return NextResponse.json({ error: 'No such run' }, { status: 404 });

  const bytes = writeXlsx(packetWorkbook(full as any));
  const p = full.run.payroll_periods;
  const mode = full.fc ? ` (${full.fc.mode})` : '';
  const name = `Payroll audit ${p.starts_on} to ${p.ends_on}${mode}.xlsx`;

  return new NextResponse(Buffer.from(bytes), {
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="${name}"`,
      'cache-control': 'no-store',
    },
  });
}
