/**
 * Where each employee works, by state — from Fingercheck, never guessed.
 *
 * The employee record Fingercheck's API returns carries no work location. The
 * checks do: every check has a state unemployment tax line (SUI, e.g.
 * CTSUIER or NYSUIER), and unemployment tax is owed where the work is done,
 * not where the person lives. So each employee's work state is the state of
 * the SUI line on their latest check. Someone with no check in the last six
 * months has no work state, and is shown as unknown.
 *
 * GET only. Of the check lines, only the SUI ones are kept: employee, code,
 * check date.
 */

import { todayNY } from '@/lib/dates';
import { fingercheckGet } from '@/lib/fingercheck';

export type WorkState = { employeeId: string; number: string; name: string; state: string; code: string; checkDate: string };

/** The latest SUI state per employee, from any check lines. */
export function statesFromDetails(lines: any[]): Map<string, WorkState> {
  const out = new Map<string, WorkState>();
  for (const d of lines ?? []) {
    if (String(d.RecordType) !== 'T' || String(d.CodeType).toUpperCase() !== 'SUI') continue;
    const code = String(d.Code ?? '').trim().toUpperCase();
    const state = /^[A-Z]{2}/.exec(code)?.[0];
    if (!state) continue;
    const id = String(d.EmployeeID);
    const date = String(d.CheckDate ?? '').slice(0, 10);
    const cur = out.get(id);
    if (cur && cur.checkDate >= date) continue;
    out.set(id, { employeeId: id, number: String(d.EmployeeNumber ?? ''), name: String(d.LastFirst ?? '').trim(),
      state, code, checkDate: date });
  }
  return out;
}

async function save(db: any, states: Map<string, WorkState>) {
  if (!states.size) return 0;
  const { data: have } = await db.from('payroll_employee_work_state').select('employee_id, check_date');
  const known = new Map<string, string>((have ?? []).map((h: any) => [String(h.employee_id), String(h.check_date ?? '')]));
  const rows = [...states.values()].filter((s) => (known.get(s.employeeId) ?? '') <= s.checkDate)
    .map((s) => ({ employee_id: s.employeeId, employee_number: s.number, employee_name: s.name, state: s.state,
      sui_code: s.code, check_date: s.checkDate || null, updated_at: new Date().toISOString() }));
  if (rows.length) await db.from('payroll_employee_work_state').upsert(rows, { onConflict: 'employee_id' });
  return rows.length;
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/**
 * Keep the work states current: from this pull's own checks every time, and
 * once a week from six months of checks, so someone not paid lately is known too.
 */
export async function refreshWorkStates(db: any, ownLines: any[] | null) {
  let n = await save(db, statesFromDetails(ownLines ?? []));
  const { data: latest } = await db.from('payroll_employee_work_state').select('updated_at')
    .order('updated_at', { ascending: true }).limit(1).maybeSingle();
  const { count } = await db.from('payroll_employee_work_state').select('employee_id', { count: 'exact', head: true });
  const stale = !count || !latest || Date.now() - Date.parse(latest.updated_at) > 7 * 86400000;
  if (!stale) return n;
  const today = todayNY();
  const r = await fingercheckGet('check_details', 'v1/Reports/GetAllPayrollCheckDetailsForDateRange',
    { startDate: addDays(today, -183), endDate: today });
  if (r.status === 200 && Array.isArray(r.body)) n += await save(db, statesFromDetails(r.body as any[]));
  return n;
}
