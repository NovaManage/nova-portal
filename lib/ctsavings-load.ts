/** The MyCTSavings cross-check for one run, from the database: matches, work states, and the lines. */

import { matchParticipants, crossCheck, requirement, type Employee } from '@/lib/ctsavings-crosscheck';
import type { Participant } from '@/lib/ctsavings-export';
import { personName } from '@/lib/payroll-words';

export async function loadCrossCheck(db: any, runId: string) {
  const [{ data: run }, { data: snap }, { data: uploads }, { data: confirmed }, { data: states }, { data: settings }] = await Promise.all([
    db.from('payroll_runs').select('id, payroll_periods(starts_on, ends_on)').eq('id', runId).maybeSingle(),
    db.from('payroll_fc_snapshots').select('employees:data->employees, paid:data->paid_hours, checks:data->check_details, '
      + 'last:data->last_check_details, prior:data->prior_checks, punches:data->raw_punches')
      .eq('run_id', runId).order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('payroll_ctsavings_uploads').select('id, uploaded_at, rows, run_id, file_name').order('uploaded_at', { ascending: false }).limit(2),
    db.from('payroll_ctsavings_matches').select('participant_id, employee_id'),
    db.from('payroll_employee_work_state').select('employee_id, state, sui_code, check_date'),
    db.from('payroll_employee_settings').select('employee_id, cts_required, cts_reason'),
  ]);
  const upload = (uploads ?? [])[0] ?? null;
  /* The latest day each person punched or was paid: a termination date before it does not count. */
  const last = new Map<string, string>();
  const seen = (id: unknown, d: unknown) => {
    const x = String(d ?? '').slice(0, 10);
    if (x && x > (last.get(String(id)) ?? '')) last.set(String(id), x);
  };
  const sn: any = snap ?? {};
  for (const p of sn.paid ?? []) seen(p.EmployeeID, p.DateWorked);
  for (const p of sn.punches ?? []) seen(p.EmployeeID, p.Date ?? p.ActualTime);
  for (const d of [...(sn.checks ?? []), ...(sn.last ?? []), ...(sn.prior ?? [])]) seen(d.EmployeeID, d.CheckDate);
  const employees: Employee[] = ((sn.employees ?? []) as any[]).map((e) => ({
    id: String(e.EmployeeID), number: String(e.EmployeeNumber ?? ''), name: personName(e.LastFirst),
    tax: String(e.EETaxType ?? ''), hireDate: e.HireDate ? String(e.HireDate).slice(0, 10) : null,
    terminationDate: e.TerminationDate ? String(e.TerminationDate).slice(0, 10) : null, position: String(e.CostCenter2 ?? '').trim(),
    lastActivity: last.get(String(e.EmployeeID)) ?? null }));
  const workState = new Map<string, string>((states ?? []).map((s: any) => [String(s.employee_id), s.state]));
  const overrides = new Map<string, any>((settings ?? []).filter((s: any) => s.cts_required).map((s: any) => [String(s.employee_id), s.cts_required]));
  const paid = new Set<string>([...(((snap as any)?.paid ?? []) as any[]).map((p) => String(p.EmployeeID)),
    ...(((snap as any)?.checks ?? []) as any[]).map((d) => String(d.EmployeeID))]);
  const periodStart = (run as any)?.payroll_periods?.starts_on ?? '9999-12-31';
  const previous = (uploads ?? [])[1]?.uploaded_at?.slice(0, 10) ?? periodStart;
  const newSince = previous < periodStart ? previous : periodStart;

  const participants = ((upload?.rows ?? []) as Participant[]).map((p) => ({ ...p, externalId: p.externalId ?? null }));
  const matches = matchParticipants(participants, employees,
    new Map((confirmed ?? []).map((c: any) => [String(c.participant_id), String(c.employee_id)])));
  const lines = upload ? crossCheck({ matches, employees, workState, overrides, paid, newSince }) : [];

  /* Per employee, for the report and the Employees page: work state and whether required. */
  const people = employees.map((e) => {
    const st = (states ?? []).find((s: any) => String(s.employee_id) === e.id);
    const r = requirement(e, st?.state ?? null, overrides.get(e.id) ?? null);
    return { id: e.id, name: e.name, number: e.number, position: e.position, tax: e.tax, state: st?.state ?? null,
      sui: st?.sui_code ?? null, checkDate: st?.check_date ?? null, required: r.required, why: r.why,
      nyOfficeDisagrees: (e.position === 'NY Office') !== (st?.state === 'NY') && Boolean(st?.state) };
  });

  return {
    upload: upload ? { id: upload.id, at: upload.uploaded_at, fileName: upload.file_name, count: participants.length } : null,
    summary: {
      byPayrollId: matches.filter((m) => m.how === 'payroll_id').length,
      byConfirmedName: matches.filter((m) => m.how === 'confirmed').length,
      proposals: matches.filter((m) => !m.employeeId && m.proposal).length,
      notInFingercheck: matches.filter((m) => !m.employeeId && !m.proposal).length,
    },
    matches: matches.map((m) => ({ id: m.participant.id, employeeId: m.employeeId, how: m.how, status: m.participant.status,
      ratePct: m.participant.ratePct })),
    /** Blank-ID participants proposed by name, for "Confirm all": pre-ticked, each can be unticked. */
    proposals: matches.filter((m) => !m.employeeId && m.proposal).map((m) => ({ participantId: m.participant.id,
      name: [m.participant.first, m.participant.middle, m.participant.last].filter(Boolean).join(' '),
      status: m.participant.status, proposal: m.proposal })),
    lines, people,
  };
}
