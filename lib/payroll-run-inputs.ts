/**
 * What a run is calculated from — the uploaded files, or the latest
 * Fingercheck snapshot — in the one shape the calculation reads.
 *
 * The run page, the export and the insights all call this, so a run pulled
 * from the API is billed, checked and exported exactly as one built from
 * files: there is no second calculation to drift from the first.
 */

import { inputsFromSnapshot, applyBillAs, rateBook, isOnCallCode, type FcInputs, type BillAsRemap } from '@/lib/fingercheck-inputs';
import { classifyChecks, fromChecks, type RunMode, type Classification } from '@/lib/fingercheck-classify';
import { inputsFromRegister, registerTies, contractorDifferences, type ContractorDiff, type OnCallPaid, type RegisterRow, type RegisterTotals } from '@/lib/preview-register';
import type { Reference } from '@/lib/payroll-load';
import type { CarriedMeta } from '@/lib/fingercheck-carried';

export type FcState = {
  mode: RunMode;
  classification: Classification;
  snapshotId: string;
  pulledAt: string;
  trigger: string;
  checkDate: string | null;
  counts: Record<string, number>;
  errors: string[];
  assumptions: string[];
  unmatched: string[];
  checks: FcInputs['checks'];
  people: FcInputs['people'];
  /** The latest estimate, once the run has moved to actual, for comparison. */
  estimate: { snapshotId: string; pulledAt: string; bySource: Record<string, any[]>;
    people: FcInputs['people'] } | null;
  /** Positions moved by the "always bill as" setting, and the PM total with and without. */
  remap: (BillAsRemap & { pmWith: number; pmWithout: number }) | null;
  /** 'register' when the figures are the Preview register's, before any checks exist. */
  previewSource: 'register' | null;
  register: { fileName: string | null; importedAt: string; checks: number; totals: RegisterTotals | null;
    ties: { gross: number; er: number; ok: boolean }; used: boolean;
    splits: { name: string; parts: { dept: string; hours: number }[] }[]; unmatchedNumbers: string[];
    contractorDiffs: (ContractorDiff & { onCall?: { cents: number; by: string | null; at: string } | null; explained?: boolean })[] } | null;
  /** People an estimate cannot see: paid by 1099, no time card, no earlier check. */
  notInEstimate: string[];
  /** What the latest pull found, as recorded. */
  lastPull: any | null;
  /** Earlier punches this run pays ("Pay with payroll", lib/fingercheck-carried), and how they were found. */
  /** On-call (code OC) on each person's checks, once there are checks: what a mark at the register is held to. */
  onCallPaid: OnCallPaid[];
  carried: { meta: CarriedMeta | null;
    rows: { employee: string; date: string; hours: number; code: string; job: string; position: string }[] };
};

export type RunInputs = {
  bySource: Record<string, any[]>;
  /** The rows as the run page lists them, file or API alike. */
  forView: any[];
  fc: FcState | null;
};

const fcOptions = (ref: Reference) => ({
  otMultiplier: Number((ref as any).engineRates?.otMultiplier ?? 1.5),
  managerNames: ((ref as any).managerAssignments ?? []).map((a: any) => a.manager),
});

export async function loadRunInputs(sb: any, run: any, ref: Reference): Promise<RunInputs> {
  // Only contractors & payroll runs come from the API; commission is always a file.
  if (run.input_source !== 'api' || run.run_type !== 'regular') {
    // The Preview register belongs to a run on the API; a run from files has its own four.
    const { data: inputs } = await sb.from('payroll_run_inputs').select('*').eq('run_id', run.id)
      .neq('source', 'preview_register');
    const bySource: Record<string, any[]> = {};
    for (const i of inputs ?? []) bySource[i.source] = i.rows as any[];
    /* What Rent Manager said about a commission run's lines (lib/payroll-commission-actions) is
       read with the run but is not a file: when it was read rides beside it. */
    const rmCheck = (inputs ?? []).find((i: any) => i.source === 'commission_rm');
    if (rmCheck) bySource.commission_rm_meta = [{ ...(rmCheck.control ?? {}), at: rmCheck.imported_at }];

    /* A unit is never paid, or charged back, twice. Each commission run only holds its own
       file, so the earlier runs' rows — a year of them — ride along for the comparison:
       the same job code and commission type in an earlier run is flagged for a look. */
    if (run.run_type === 'commission' && bySource.commission?.length && run.payroll_periods?.starts_on) {
      const start: string = run.payroll_periods.starts_on;
      const yearBefore = new Date(Date.parse(`${start}T12:00:00Z`) - 400 * 86_400_000).toISOString().slice(0, 10);
      const { data: earlier } = await sb.from('payroll_runs')
        .select('id, payroll_periods!inner(starts_on, ends_on)')
        .eq('run_type', 'commission').neq('id', run.id)
        .lt('payroll_periods.ends_on', start).gte('payroll_periods.ends_on', yearBefore);
      const periodOf = new Map<string, { starts_on: string; ends_on: string }>(
        ((earlier ?? []) as any[]).map((r) => [r.id, r.payroll_periods]));
      if (periodOf.size) {
        const { data: files } = await sb.from('payroll_run_inputs').select('run_id, rows')
          .eq('source', 'commission').in('run_id', [...periodOf.keys()]);
        bySource.commission_prior = ((files ?? []) as any[]).flatMap((f) => ((f.rows ?? []) as any[])
          .filter((r) => r.jobCode && r.code1)
          .map((r) => ({ jobCode: r.jobCode, code1: r.code1, employee: r.employee, amount: Number(r.amount ?? 0),
            startsOn: periodOf.get(f.run_id)?.starts_on, endsOn: periodOf.get(f.run_id)?.ends_on })));
      }
    }

    /* A file has no tax type on it, and a run from the API takes it from Fingercheck:
       nobody on a 1099 is billed an overtime premium. So that both kinds of run bill
       the same person the same way, the file's rows take it from the latest pull, by
       employee number — never by name. */
    if (run.run_type === 'regular' && bySource.contractor?.length) {
      const { data: snap } = await sb.from('payroll_fc_snapshots').select('employees:data->employees')
        .order('pulled_at', { ascending: false }).limit(1).maybeSingle();
      const numberOf = (v: unknown) => String(v ?? '').trim().replace(/^0+(?=\d)/, '');
      const on1099 = new Set((((snap as any)?.employees ?? []) as any[])
        .filter((e) => String(e.EETaxType ?? '').toUpperCase().startsWith('NEC'))
        .map((e) => numberOf(e.EmployeeNumber)).filter(Boolean));
      if (on1099.size) {
        bySource.contractor = bySource.contractor.map((r: any) =>
          numberOf(r.employeeNumber) && on1099.has(numberOf(r.employeeNumber)) ? { ...r, ten99: true } : r);
      }
    }
    return {
      bySource, fc: null,
      forView: (inputs ?? []).filter((i: any) => i.source !== 'commission_rm').map((i: any) => ({ source: i.source, count: i.row_count,
        at: i.imported_at, file_name: i.file_name, rows: i.rows,
        excluded: i.excluded ?? [], control: i.control ?? null,
        gridRows: i.grid_rows ?? null, bytes: i.file_bytes ?? null,
        sha256: i.file_sha256 ?? null })),
    };
  }

  /* The list without the pulled data, then the data of only the snapshots used:
     the latest, and the estimate one when the checks are in. Each is 100–200 kB. */
  const { data: snaps } = await sb.from('payroll_fc_snapshots')
    .select('id, pulled_at, trigger, mode, check_date, period_end, counts, errors')
    .eq('run_id', run.id).order('pulled_at', { ascending: false }).limit(12);
  const dataOf = async (id: string) =>
    ((await sb.from('payroll_fc_snapshots').select('data').eq('id', id).maybeSingle()).data?.data ?? {}) as any;
  const head = (snaps ?? [])[0];
  if (!head) return { bySource: {}, forView: [], fc: null };
  const latest = { ...head, data: await dataOf(head.id) };

  const classification = classifyChecks(latest.data ?? {}, latest.mode);

  /* The "always bill as position" setting, applied before anything is summed, in
     every mode; the run without it is worked out too, to show what it moved. */
  const { data: people } = await sb.from('payroll_employee_settings')
    .select('employee_id, bill_as_position').not('bill_as_position', 'is', null);
  const billAs = new Map<string, string>((people ?? []).map((p: any) => [String(p.employee_id), p.bill_as_position]));
  const { data: remapped, remap } = applyBillAs(latest.data ?? {}, billAs);
  const live = { ...latest, data: remapped, mode: classification.mode };
  const fromSnapshot = inputsFromSnapshot(live, fcOptions(ref));
  let built: FcInputs = fromSnapshot;
  let mode: RunMode = classification.mode;

  /* No checks yet, but the Preview register is loaded: departments and
     property managers come from it, exact; contractors stay on punches. */
  const [{ data: reg }, { data: lastPull }] = await Promise.all([
    sb.from('payroll_run_inputs').select('rows, control, file_name, imported_at, row_count')
      .eq('run_id', run.id).eq('source', 'preview_register').maybeSingle(),
    sb.from('payroll_fc_pull_log').select('*').eq('run_id', run.id)
      .order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  let register: FcState['register'] = null;
  if (reg) {
    const used = classification.mode === 'estimate';
    const rows = (reg.rows ?? []) as RegisterRow[];
    const fromReg = used ? inputsFromRegister(fromSnapshot, remapped, { rows, totals: reg.control },
      { managerNames: fcOptions(ref).managerNames, billAs }) : null;
    if (fromReg) { built = fromReg; mode = 'preview'; }
    register = { fileName: reg.file_name, importedAt: reg.imported_at, checks: rows.length,
      totals: reg.control ?? null, ties: registerTies(rows, reg.control ?? null), used,
      splits: fromReg?.splits ?? [], unmatchedNumbers: fromReg?.unmatchedNumbers ?? [],
      contractorDiffs: used ? contractorDifferences(rows, remapped, rateBook(remapped)) : [] };
  }
  const pmTotal = (b: any) => Number(b.controls?.property_manager?.total ?? 0);
  const remapState = remap ? { ...remap, pmWith: pmTotal(built),
    pmWithout: pmTotal(inputsFromSnapshot({ ...latest, mode: classification.mode }, fcOptions(ref))) } : null;

  let estimate: FcState['estimate'] = null;
  if (register?.used) {
    // The estimate from this same pull, to hold against the register's exact figures.
    estimate = { snapshotId: latest.id, pulledAt: latest.pulled_at,
      bySource: fromSnapshot.bySource, people: fromSnapshot.people };
  } else if (fromChecks(classification.mode)) {
    const estHead = (snaps ?? []).find((s: any) => s.mode === 'estimate');
    const est = estHead ? { ...estHead, data: estHead.id === head.id ? latest.data : await dataOf(estHead.id) } : null;
    if (est) {
      const e = inputsFromSnapshot({ ...est, data: applyBillAs(est.data ?? {}, billAs).data }, fcOptions(ref));
      estimate = { snapshotId: est.id, pulledAt: est.pulled_at,
        bySource: e.bySource, people: e.people };
    }
  }

  const label = register?.used ? `Preview register · ${register.fileName ?? ''}` : `Fingercheck API · ${mode}`;
  const forView = Object.entries(built.bySource)
    .filter(([, rows]) => rows.length)
    .map(([source, rows]) => ({
      source, count: rows.length, at: latest.pulled_at, file_name: label, rows,
      excluded: [], control: built.controls[source] ?? null,
      gridRows: null, bytes: null, sha256: null,
    }));

  return {
    bySource: built.bySource, forView,
    fc: {
      mode, classification, previewSource: register?.used ? 'register' : null, register,
      notInEstimate: fromSnapshot.notInEstimate ?? [], lastPull: lastPull ?? null,
      onCallPaid: fromChecks(classification.mode) ? onCallOnChecks(remapped) : [],
      snapshotId: latest.id, pulledAt: latest.pulled_at,
      trigger: latest.trigger, checkDate: latest.check_date,
      counts: latest.counts ?? {}, errors: latest.errors ?? [],
      assumptions: built.assumptions, unmatched: built.unmatched, checks: built.checks,
      people: built.people,
      estimate,
      remap: remapState,
      carried: {
        meta: ((latest.data?.carried_meta ?? [])[0] ?? null) as CarriedMeta | null,
        rows: ((latest.data?.carried_hours ?? []) as any[]).map((r) => ({
          employee: String(r.LastFirst ?? '').trim(), date: String(r.DateWorked ?? '').slice(0, 10),
          hours: Number(r.Hours ?? 0), code: String(r.EarningCode ?? '').trim(), job: String(r.JobPunch ?? '').trim(),
          position: String(r.cc2Code ?? '').trim() }))
          .sort((a, b) => a.employee.localeCompare(b.employee) || a.date.localeCompare(b.date)),
      },
    },
  };
}

/** Each person's on-call (code OC) on this period's checks, in cents, by employee number. */
function onCallOnChecks(data: Record<string, any[]>): OnCallPaid[] {
  const emp = new Map<string, any>((data.employees ?? []).map((e: any) => [String(e.EmployeeID), e]));
  const by = new Map<string, OnCallPaid>();
  for (const d of data.check_details ?? []) {
    if (d.RecordType !== 'E' || !isOnCallCode(d.Code)) continue;
    const e = emp.get(String(d.EmployeeID));
    const number = String(e?.EmployeeNumber ?? d.EmployeeNumber ?? '').trim();
    const cur = by.get(number) ?? { number, name: String(e?.LastFirst ?? d.LastFirst ?? '').trim(), cents: 0 };
    cur.cents += Math.round(Number(d.Amount ?? 0) * 100);
    by.set(number, cur);
  }
  return [...by.values()];
}
