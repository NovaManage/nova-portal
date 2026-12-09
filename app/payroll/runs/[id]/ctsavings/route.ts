import { downloadRefused } from '@/lib/download-refused';
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { payReader } from '@/lib/permissions/pay-reader';
import { F } from '@/lib/permissions/redact';
import { refusal } from '@/lib/permissions/server';
import { classifyChecks } from '@/lib/fingercheck-classify';
import { contributionRows, contributionSheet } from '@/lib/ctsavings-contributions';
import { matchParticipants } from '@/lib/ctsavings-crosscheck';
import { writeXlsx } from '@/lib/xlsx-write';

export const dynamic = 'force-dynamic';

/**
 * The MyCTSavings contribution upload for a run (owner, Nov 24 2026): each person's contribution on the
 * processed checks, in MyCTSavings' own template (lib/ctsavings-contributions). Only once the payroll is
 * processed: before that the amounts do not exist, and a preview's could still change.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return downloadRefused(req, id, 401, 'Not signed in', 'process');

  // Each person's contribution is their deduction: for someone who may see deductions.
  const noDeductions = await refusal(sb, F.deductions, 'view');
  if (noDeductions) return downloadRefused(req, id, 403, noDeductions, 'process');
  const reader = await payReader(sb);
  if (reader.refused) return downloadRefused(req, id, 403, reader.refused, 'process');
  const db = reader.db;

  const [{ data: run }, { data: snap }, { data: code }, { data: uploads }, { data: confirmed }] = await Promise.all([
    db.from('payroll_runs').select('id, run_type, payroll_periods(starts_on, ends_on)').eq('id', id).maybeSingle(),
    db.from('payroll_fc_snapshots').select('mode, check_date, details:data->check_details, employees:data->employees, checks:data->checks')
      .eq('run_id', id).order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('payroll_settings').select('value').eq('key', 'ctsavings_code').maybeSingle(),
    db.from('payroll_ctsavings_uploads').select('rows').order('uploaded_at', { ascending: false }).limit(1),
    db.from('payroll_ctsavings_matches').select('participant_id, employee_id'),
  ]);
  if (!run) return downloadRefused(req, id, 404, 'No such run', 'process');
  const s: any = snap ?? {};
  const mode = snap ? classifyChecks({ checks: s.checks ?? [], check_details: s.details ?? [] }, s.mode).mode : 'estimate';
  if (mode !== 'actual') {
    return downloadRefused(req, id, 409, 'The payroll is not processed yet: the contributions come from the processed checks. '
      + 'Process it in Fingercheck, let the portal find the checks, then download this file.', 'process');
  }

  /* The names MyCTSavings knows them by, where its last export matched them to a Fingercheck employee. */
  const employees = ((s.employees ?? []) as any[]).map((e) => ({ id: String(e.EmployeeID), number: String(e.EmployeeNumber ?? ''),
    name: String(e.LastFirst ?? ''), tax: String(e.EETaxType ?? ''), hireDate: null, terminationDate: null, position: '', lastActivity: null }));
  const participants = ((uploads ?? [])[0]?.rows ?? []) as any[];
  const matches = matchParticipants(participants, employees as any,
    new Map(((confirmed ?? []) as any[]).map((c) => [String(c.participant_id), String(c.employee_id)])));
  const byEmployee = new Map<string, { first: string; last: string; externalId: string | null }>();
  for (const m of matches) {
    if (m.employeeId) byEmployee.set(m.employeeId, { first: m.participant.first, last: m.participant.last, externalId: m.participant.externalId });
  }

  const rows = contributionRows({ checkDetails: s.details ?? [], employees: s.employees ?? [], code: (code as any)?.value, participants: byEmployee });
  const bytes = writeXlsx([contributionSheet(rows)]);
  const checkDate = String(s.check_date ?? (run as any).payroll_periods?.ends_on ?? '').slice(0, 10);
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="MyCTSavings contributions ${checkDate}.xlsx"`,
      'cache-control': 'no-store',
    },
  });
}
