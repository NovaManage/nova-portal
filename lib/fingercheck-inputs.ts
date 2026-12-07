/**
 * A Fingercheck snapshot, turned into the inputs a run already understands.
 *
 * The billing does not change. The run has always been built from four files
 * — contractor punches, department totals, property manager pay, and the
 * payroll entry — and this produces the same four shapes from the API, so
 * every bill, check and export is worked out exactly as before. Only where
 * the numbers come from is new.
 *
 * Two modes:
 *
 *  - ESTIMATE, before the payroll is processed: hours × the Base rate in
 *    effect on the day worked. Never the time card's own rate, which can be
 *    behind a rise — Moran's card priced $23 after $25 took effect.
 *  - ACTUAL, once checks exist for the check date: what the checks paid, line
 *    by line, which is what the Department Expense Totals, the PM export and
 *    the contractors export were themselves printed from.
 *
 * Every row carries a rowKey built from Fingercheck's own ids, so a
 * correction made on the run survives the next pull.
 */

import { fromChecks, type RunMode } from '@/lib/fingercheck-classify';

/** estimate · preview (checks computed, not processed) · actual · mixed (blocked). */
export type FcMode = RunMode;

export type FcInputs = {
  mode: FcMode;
  bySource: Record<string, any[]>;
  controls: Record<string, { gross: number; erTax: number; total: number } | null>;
  /** Extra checks for the run, in its own Check shape. */
  checks: { label: string; note?: string; expected: number; billed: number;
    difference?: number; ok?: boolean }[];
  /** What could not be placed, in words. */
  unmatched: string[];
  /** Estimated figures that rest on a fallback rather than on the data itself. */
  assumptions: string[];
  /** Each person's pay by department, for the approval workbook. Names and ids only. */
  people: { employee: string; number: string; department: string; role: string;
    gross: number; erTax: number }[];
  /** An estimate only: people it cannot see at all — paid by 1099 with no time card and no earlier check. */
  notInEstimate?: string[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const day = (s: unknown) => (s ? String(s).slice(0, 10) : '');
const clean = (s: unknown) => String(s ?? '').trim();
const norm = (s: string) => clean(s).toLowerCase().replace(/\s+/g, ' ');

/** "Medina, Jonah marco  " → "Jonah marco Medina". */
export const firstLast = (lastFirst: string) => {
  const [last, first] = clean(lastFirst).split(',').map((x) => clean(x));
  return first ? `${first} ${last}` : clean(lastFirst);
};

const WORKED = new Set(['RG1', 'RG2', 'OT1', 'OT2']);
const OVERTIME = new Set(['OT1', 'OT2']);
const AT_BASE = new Set(['PTO', 'SK', 'HO']);
const isGas = (code: string) => code.toLowerCase() === 'gas';

/** Employer tax on a detail row: FUTA and SUI whole, half of SSEC and MEDI. */
const employerShare = (d: any) => {
  if (d.RecordType !== 'T') return 0;
  if (d.CodeType === 'FUTA' || d.CodeType === 'SUI') return num(d.Amount);
  if (d.CodeType === 'SSEC' || d.CodeType === 'MEDI') return num(d.Amount) / 2;
  return 0;
};
const isGross = (d: any) =>
  d.RecordType === 'E' && ['GROSS', 'OT', 'EXEMPT'].includes(d.CodeType);

/* ------------------------------------------------------------------ rates */

/** The Base rate in effect on a day: the latest StartDate on or before it. */
export function rateBook(data: Record<string, any[]>) {
  const byEmp = new Map<string, { start: string; rate: number }[]>();
  const seen = new Set<string>();
  for (const r of [...(data.rates ?? []), ...(data.rates_by_start ?? [])]) {
    if (clean(r.RateCode).toLowerCase() !== 'base') continue;
    const k = `${r.EmployeeID}|${day(r.StartDate)}|${r.Rate}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const list = byEmp.get(String(r.EmployeeID)) ?? [];
    list.push({ start: day(r.StartDate), rate: num(r.Rate) });
    byEmp.set(String(r.EmployeeID), list);
  }
  for (const list of byEmp.values()) list.sort((a, b) => b.start.localeCompare(a.start));
  return (employeeId: unknown, onDay: string): number | null => {
    const list = byEmp.get(String(employeeId));
    return list?.find((x) => x.start <= onDay)?.rate ?? null;
  };
}

/**
 * The hours this run pays: the period's own, less what Fingercheck is told not to send to payroll,
 * and the earlier punches marked to be paid with it (lib/fingercheck-carried). Those keep the day
 * they were worked, which is how the bills show them.
 */
export function paidHoursOf(data: Record<string, any[]>): any[] {
  return [
    ...(data.paid_hours ?? []).filter((p: any) => p.DoNotTransferHoursToPayroll !== true),
    ...(data.carried_hours ?? []),
  ];
}

/**
 * Everyone this period's hours pay, in the employee list. Fingercheck's employee list is its ACTIVE
 * employees only, so someone made inactive before the payroll — but still punched and paid on it — was
 * missing (owner, Dec 7 2026: one person's $1,022.63 left the register "out" on three checks, gross, employer
 * tax and "not found in Fingercheck", and was billed nowhere). Their paid hours carry the same fields, so the
 * record is made from them, marked `fromHours`.
 */
export function withPaidEmployees(data: Record<string, any[]>): Record<string, any[]> {
  const known = new Set((data.employees ?? []).map((e: any) => String(e.EmployeeID)));
  const added = new Map<string, any>();
  for (const p of [...(data.paid_hours ?? []), ...(data.carried_hours ?? [])]) {
    const id = String(p.EmployeeID ?? '');
    if (!id || known.has(id) || added.has(id)) continue;
    added.set(id, { EmployeeID: p.EmployeeID, EmployeeNumber: p.EmployeeNumber, LastFirst: p.LastFirst,
      CostCenter1: p.cc1Code, CostCenter2: p.cc2Code, PayType: p.PayType, EETaxType: p.EETaxType, fromHours: true });
  }
  return added.size ? { ...data, employees: [...(data.employees ?? []), ...added.values()] } : data;
}

/** Nova's own department (NOVA MGMT): its pay is billed to nobody. */
export const NOVA_DEPT = 'NM';
/**
 * On-call's earning code. Nova's Fingercheck calls it "On Call" (the Payroll Preview Register's
 * Report Totals, Nov 24 2026), not the "OC" the portal had assumed, so a check's on-call read as
 * $0.00 and held the run. Either spelling, any case or spacing, is on-call.
 */
export const isOnCallCode = (code: unknown) => ['OC', 'ONCALL'].includes(clean(code).toUpperCase().replace(/[\s_-]+/g, ''));

/**
 * On-call paid to a contractor in Nova's own department. Nova never pays on-call (owner, Nov 2026):
 * a contractor's on-call is in the department of the property it was for, which the owner pays, so a
 * line in NM is a mistake to fix in Fingercheck before the payroll is processed.
 */
export function contractorOnCallInNova(data: Record<string, any[]>) {
  const employees = new Map<string, any>((data.employees ?? []).map((e: any) => [String(e.EmployeeID), e]));
  const contractorLine = (d: any) => clean(d.CC2Code).toLowerCase() === 'contractor'
    || clean(employees.get(String(d.EmployeeID))?.CostCenter2).toLowerCase() === 'contractor';
  return (data.check_details ?? [])
    .filter((d: any) => d.RecordType === 'E' && isOnCallCode(d.Code) && contractorLine(d)
      && (clean(d.CC1Code) || clean(employees.get(String(d.EmployeeID))?.CostCenter1)) === NOVA_DEPT)
    .map((d: any) => ({ employee: firstLast(clean(employees.get(String(d.EmployeeID))?.LastFirst ?? d.LastFirst)),
      date: day(d.ChargeDate), job: clean(d.JobCode), amount: r2(num(d.Amount)) }));
}

/* --------------------------------------------------------------- the run */

export type BillAsRemap = {
  employees: number; hours: number; amount: number;
  /** "CT Office → PM" and the like, each with the people and hours behind it. */
  moves: { from: string; to: string; people: string[]; hours: number }[];
};

/**
 * The "always bill as position" setting: a person's paid hours and check lines are
 * read as that position, whatever Fingercheck put on them — in every mode.
 * Contractor lines are left alone: they are billed as contractor work. The
 * snapshot itself is untouched, so the exceptions still show what Fingercheck
 * did.
 */
export function applyBillAs(data: Record<string, any[]>, billAs: Map<string, string>):
  { data: Record<string, any[]>; remap: BillAsRemap | null } {
  if (!billAs.size) return { data, remap: null };
  const moves = new Map<string, { from: string; to: string; people: Set<string>; hours: number }>();
  let hours = 0, amount = 0;
  const people = new Set<string>();
  const move = (id: string, who: string, from: string, to: string, h: number, a: number) => {
    const k = `${from}→${to}`;
    const m = moves.get(k) ?? { from, to, people: new Set<string>(), hours: 0 };
    m.people.add(who); m.hours += h;
    moves.set(k, m);
    hours += h; amount += a; people.add(id);
  };
  const want = (id: unknown, cc2: unknown) => {
    const to = billAs.get(String(id));
    const from = clean(cc2);
    if (!to || !from || from.toLowerCase() === 'contractor' || from.toLowerCase() === to.toLowerCase()) return null;
    return { from, to };
  };
  const moveHour = (p: any) => {
    const w = want(p.EmployeeID, p.cc2Code);
    if (!w) return p;
    move(String(p.EmployeeID), clean(p.LastFirst), w.from, w.to, num(p.Hours), 0);
    return { ...p, cc2Code: w.to };
  };
  const paid = (data.paid_hours ?? []).map(moveHour);
  // Earlier punches paid with this run are read as the same position as the rest of the run.
  const carried = (data.carried_hours ?? []).map(moveHour);
  const details = (data.check_details ?? []).map((d: any) => {
    const w = want(d.EmployeeID, d.CC2Code);
    if (!w) return d;
    if (d.RecordType === 'E') amount += num(d.Amount);
    return { ...d, CC2Code: w.to };
  });
  if (!people.size && details.every((d: any, i: number) => d === (data.check_details ?? [])[i])) {
    return { data, remap: null };
  }
  return {
    data: { ...data, paid_hours: paid, carried_hours: carried, check_details: details },
    remap: { employees: people.size, hours: Math.round(hours * 100) / 100, amount: Math.round(amount * 100) / 100,
      moves: [...moves.values()].map((m) => ({ from: m.from, to: m.to, people: [...m.people].sort(),
        hours: Math.round(m.hours * 100) / 100 })) },
  };
}

export function inputsFromSnapshot(snap: {
  mode: FcMode; data: Record<string, any[]>; period_end: string;
}, opts: {
  /** Rates and rules: the overtime multiplier. */
  otMultiplier: number;
  /** The managers as the assignments name them, to match "Last, First" to. */
  managerNames: string[];
  /** Job codes the portal can place, to report the ones it cannot. */
  knownCodes?: Set<string>;
}): FcInputs {
  const data = snap.data ?? {};
  const mode = snap.mode;

  /* Some checks processed and some still on preview: the two halves would be
     added together as if they were one payroll. Nothing is summed; the run is
     held with one check that says why. */
  if (mode === 'mixed') {
    return {
      mode, bySource: { contractor: [], department: [], property_manager: [] },
      controls: { department: null, property_manager: null },
      checks: [{ label: 'Processed and preview checks mixed',
        note: 'Fingercheck returned some checks processed and some not for this check date. '
          + 'Pull again once processing has finished.',
        expected: 0, billed: 1, difference: 1, ok: false }],
      unmatched: [], assumptions: [], people: [],
    };
  }
  const unmatched: string[] = [];
  const assumptions: string[] = [];
  const rateOn = rateBook(data);

  const employees = new Map<string, any>();
  for (const e of data.employees ?? []) employees.set(String(e.EmployeeID), e);
  const nameOf = (id: unknown, fallback?: unknown) =>
    clean(employees.get(String(id))?.LastFirst ?? fallback ?? `employee ${id}`);
  const numberOf = (id: unknown, fallback?: unknown) =>
    clean(employees.get(String(id))?.EmployeeNumber ?? fallback ?? '');
  const homeDept = (id: unknown) => clean(employees.get(String(id))?.CostCenter1);
  /* Paid by 1099. Fingercheck pays them no overtime premium — their weeks run well past
     forty on straight time — so nothing billed on their hours carries one either. */
  const isTen99 = (id: unknown, fallback?: unknown) =>
    clean(employees.get(String(id))?.EETaxType ?? fallback).toUpperCase().startsWith('NEC');

  const deptNames = new Map<string, string>();
  for (const c of data.cost_centers_1 ?? []) deptNames.set(clean(c.Code), clean(c.Description));
  const jobCodes = new Set((data.jobs ?? []).map((j: any) => clean(j.Code)));

  const paidHours = paidHoursOf(data);

  /* ------------------------------------------------ contractor punches */

  const isContractor = (cc2: unknown) => clean(cc2).toLowerCase() === 'contractor';
  const contractor: any[] = [];

  if (mode === 'estimate') {
    paidHours.filter((p: any) => isContractor(p.cc2Code)).forEach((p: any) => {
      const code = clean(p.EarningCode);
      if (!WORKED.has(code) && !isGas(code)) return;   // PTO and SK are not billed
      const eff = isGas(code) ? null : rateOn(p.EmployeeID, day(p.DateWorked));
      if (!isGas(code) && eff === null) {
        unmatched.push(`${clean(p.LastFirst)} on ${day(p.DateWorked)}: no Base rate in `
          + 'effect, so the line cannot be priced');
      }
      contractor.push({
        sourceRow: contractor.length + 1,
        rowKey: `ph:${p.TimeClockPaidHourID}`,
        employeeNumber: clean(p.EmployeeNumber), employee: clean(p.LastFirst),
        date: day(p.DateWorked), hours: num(p.Hours),
        code: clean(p.JobPunch), item: code,
        rate: num(p.Rate),
        effectiveRate: eff ?? undefined,
        ten99: isTen99(p.EmployeeID, p.EETaxType),
      });
    });
  } else {
    /* The checks are what was paid; the paid hours carry the exact hours the
       check rounded to two places. Each check line is matched to its paid
       hour on employee, day, code and job — the same four things the punch
       file had. */
    const phIndex = new Map<string, any[]>();
    for (const p of paidHours.filter((p: any) => isContractor(p.cc2Code))) {
      const k = `${p.EmployeeID}|${day(p.DateWorked)}|${clean(p.EarningCode)}|${clean(p.JobPunch)}`;
      phIndex.set(k, [...(phIndex.get(k) ?? []), p]);
    }
    for (const d of data.check_details ?? []) {
      if (d.RecordType !== 'E' || !isContractor(d.CC2Code)) continue;
      const code = clean(d.Code);
      /* Hours and gas only. On-call is never on the contractor back bill (owner, Nov 2026): in a
         property's department the owner pays it with that department; in Nova's it is held below. */
      if (!WORKED.has(code) && !isGas(code)) continue;
      const k = `${d.EmployeeID}|${day(d.ChargeDate)}|${code}|${clean(d.JobCode)}`;
      const ph = phIndex.get(k)?.shift();
      if (!ph) unmatched.push(`${nameOf(d.EmployeeID, d.LastFirst)} ${code} on ${day(d.ChargeDate)}`
        + ` at job ${clean(d.JobCode) || '(none)'}: on the check, no paid hour behind it`);
      const lineRate = num(d.Rate);
      contractor.push({
        sourceRow: contractor.length + 1,
        rowKey: `cd:${d.CheckHeaderID}:${d.SourceRecordID}`,
        employeeNumber: numberOf(d.EmployeeID, d.EmployeeNumber),
        employee: nameOf(d.EmployeeID, d.LastFirst),
        date: day(d.ChargeDate),
        hours: ph ? num(ph.Hours) : num(d.Hours),
        code: clean(d.JobCode), item: code,
        // Gas is money on the day: its own rate times its own hours, as paid.
        rate: isGas(code) ? (num(d.Hours) ? lineRate : num(d.Amount)) : lineRate,
        ...(isGas(code) && !num(d.Hours) ? { hours: 1 } : {}),
        effectiveRate: isGas(code) ? undefined
          : (OVERTIME.has(code) ? lineRate / opts.otMultiplier : lineRate),
        paidAmount: num(d.Amount),
        ten99: isTen99(d.EmployeeID, d.EETaxType),
      });
    }
  }

  for (const c of contractor) {
    if (!c.code) continue;
    if (jobCodes.size && !jobCodes.has(c.code)) {
      unmatched.push(`${c.employee} on ${c.date}: job ${c.code} is not on Fingercheck's job list`);
    }
  }

  /* ---------------------------------------------- what each person cost */

  type Pay = { id: string; name: string; dept: string; cc2: string; gross: number; erTax: number };
  const pay = new Map<string, Pay>();
  const add = (id: string, dept: string, cc2: string, gross: number, erTax: number) => {
    const k = `${id}|${dept}`;
    const cur = pay.get(k) ?? { id, name: nameOf(id), dept, cc2, gross: 0, erTax: 0 };
    cur.gross += gross; cur.erTax += erTax;
    if (!cur.cc2 && cc2) cur.cc2 = cc2;
    pay.set(k, cur);
  };

  if (fromChecks(mode)) {
    for (const d of data.check_details ?? []) {
      const dept = clean(d.CC1Code) || homeDept(d.EmployeeID);
      if (!dept) {
        unmatched.push(`${nameOf(d.EmployeeID, d.LastFirst)}: a check line with no department `
          + 'and no home department');
        continue;
      }
      add(String(d.EmployeeID), dept, clean(d.CC2Code),
        isGross(d) ? num(d.Amount) : 0, employerShare(d));
    }
  } else {
    /* Each person's employer-tax ratio from their last processed check; a
       new starter takes their department's average, and failing that the
       company's. Labelled an estimate wherever it is shown. */
    const lastCheck = new Map<string, any>();
    for (const c of data.prior_checks ?? []) {
      const prev = lastCheck.get(String(c.EmployeeID));
      if (!prev || day(c.CheckDate) > day(prev.CheckDate)) lastCheck.set(String(c.EmployeeID), c);
    }
    const ratioOf = new Map<string, number>();
    const deptRatios = new Map<string, number[]>();
    for (const [id, c] of lastCheck) {
      if (num(c.GrossAmount) <= 0) continue;
      const ratio = num(c.TotalEmployerTaxes) / num(c.GrossAmount);
      ratioOf.set(id, ratio);
      const dept = clean(c.cc1Code) || homeDept(id);
      deptRatios.set(dept, [...(deptRatios.get(dept) ?? []), ratio]);
    }
    const avg = (xs: number[]) => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : 0);
    const companyRatio = avg([...ratioOf.values()]);
    const erRatio = (id: string, dept: string) => {
      if (ratioOf.has(id)) return ratioOf.get(id)!;
      const d = deptRatios.get(dept);
      if (d?.length) {
        assumptions.push(`${nameOf(id)}: no earlier check, so employer tax at the ${dept} average`);
        return avg(d);
      }
      assumptions.push(`${nameOf(id)}: no earlier check and no ${dept} average, so employer tax `
        + 'at the company average');
      return companyRatio;
    };

    const salaried = (id: string) =>
      clean(employees.get(id)?.PayType).toLowerCase().startsWith('sal');

    // Hourly people: their paid hours at the rate in effect each day.
    const hourly = new Map<string, Map<string, number>>();
    for (const p of paidHours) {
      const id = String(p.EmployeeID);
      if (salaried(id)) continue;
      const code = clean(p.EarningCode);
      const dept = clean(p.cc1Code) || homeDept(id);
      if (!dept) {
        unmatched.push(`${clean(p.LastFirst)} on ${day(p.DateWorked)}: no department on the `
          + 'line and no home department');
        continue;
      }
      let amount = 0;
      if (WORKED.has(code) || AT_BASE.has(code)) {
        const eff = rateOn(id, day(p.DateWorked));
        if (eff === null) {
          unmatched.push(`${clean(p.LastFirst)} on ${day(p.DateWorked)}: no Base rate in effect`);
          continue;
        }
        amount = num(p.Hours) * eff * (OVERTIME.has(code) ? opts.otMultiplier : 1);
      } else {
        // Gas and anything else paid as money: its own rate as returned.
        amount = num(p.Amount) || num(p.Hours) * num(p.Rate);
      }
      const byDept = hourly.get(id) ?? new Map<string, number>();
      byDept.set(dept, (byDept.get(dept) ?? 0) + amount);
      hourly.set(id, byDept);
      if (!pay.has(`${id}|${dept}`)) add(id, dept, clean(p.cc2Code), 0, 0);
    }
    for (const [id, byDept] of hourly) {
      for (const [dept, gross] of byDept) {
        const p = pay.get(`${id}|${dept}`)!;
        p.gross += gross;
        p.erTax += gross * erRatio(id, dept);
      }
    }

    // Salaried and flat-paid people: their Base for the period.
    for (const [id, e] of employees) {
      if (!salaried(id)) continue;
      const dept = homeDept(id);
      if (!dept) { unmatched.push(`${nameOf(id)}: salaried with no home department`); continue; }
      let gross = rateOn(id, snap.period_end);
      if (gross === null) {
        const last = lastCheck.get(id);
        if (last) {
          gross = num(last.GrossAmount);
          assumptions.push(`${nameOf(id)}: no Base rate on file, so estimated at the last `
            + `check's gross, $${gross.toFixed(2)}`);
        } else {
          unmatched.push(`${nameOf(id)}: salaried with no Base rate and no earlier check — `
            + 'left out of the estimate');
          continue;
        }
      }
      if (gross <= 0) continue;
      add(id, dept, clean(e.CostCenter2), gross, gross * erRatio(id, dept));
    }
  }

  /* ------------------------------------------------------- departments */

  const deptTotals = new Map<string, { gross: number; erTax: number }>();
  for (const p of pay.values()) {
    const cur = deptTotals.get(p.dept) ?? { gross: 0, erTax: 0 };
    cur.gross += p.gross; cur.erTax += p.erTax;
    deptTotals.set(p.dept, cur);
  }
  const department = [...deptTotals.entries()]
    .filter(([, t]) => Math.abs(t.gross) > 0.004 || Math.abs(t.erTax) > 0.004)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, t], i) => ({
      sourceRow: i + 1, rowKey: `dept:${code}`,
      code, description: deptNames.get(code) ?? null,
      gross: r2(t.gross), erTax: r2(t.erTax), total: r2(r2(t.gross) + r2(t.erTax)),
    }));

  /* -------------------------------------------------- property managers */

  const managerByNorm = new Map(opts.managerNames.map((m) => [norm(m), m]));
  const pmPeople = new Map<string, { name: string; dept: string; gross: number; erTax: number }>();
  for (const p of pay.values()) {
    const cc2 = p.cc2 || clean(employees.get(p.id)?.CostCenter2);
    if (cc2.toUpperCase() !== 'PM') continue;
    const cur = pmPeople.get(p.id) ?? { name: p.name, dept: p.dept, gross: 0, erTax: 0 };
    cur.gross += p.gross; cur.erTax += p.erTax;
    pmPeople.set(p.id, cur);
  }
  const property_manager = [...pmPeople.entries()].map(([id, m], i) => {
    const asAssigned = managerByNorm.get(norm(firstLast(m.name)));
    if (!asAssigned) {
      unmatched.push(`${firstLast(m.name)} is paid as a property manager but is not on the `
        + 'manager assignments');
    }
    return {
      sourceRow: i + 1, rowKey: `pm:${id}`,
      department: m.dept, name: asAssigned ?? firstLast(m.name),
      gross: r2(m.gross), erTax: r2(m.erTax), total: r2(r2(m.gross) + r2(m.erTax)),
    };
  });

  /* ------------------------------------------- controls and the checks */

  const sum = (rows: any[], f: string) => r2(rows.reduce((t, r) => t + num(r[f]), 0));
  const controls: FcInputs['controls'] = {
    department: department.length
      ? { gross: sum(department, 'gross'), erTax: sum(department, 'erTax'),
          total: sum(department, 'total') } : null,
    property_manager: property_manager.length
      ? { gross: sum(property_manager, 'gross'), erTax: sum(property_manager, 'erTax'),
          total: sum(property_manager, 'total') } : null,
  };

  const checks: FcInputs['checks'] = [];
  if (fromChecks(mode)) {
    /* The departments are rebuilt from check lines, so they have to come back
       to what the checks themselves say was paid — a cent out and the run is
       held, with the difference shown. */
    const checksGross = r2((data.checks ?? []).reduce((t: number, c: any) => t + num(c.GrossAmount), 0));
    const checksEr = r2((data.checks ?? []).reduce((t: number, c: any) => t + num(c.TotalEmployerTaxes), 0));
    const deptEr = sum(department, 'erTax');
    const deptGross = sum(department, 'gross');
    checks.push({
      label: 'Employer tax against the checks',
      note: `${(data.checks ?? []).length} checks dated ${day(data.checks?.[0]?.CheckDate)}`,
      expected: checksEr, billed: deptEr,
      difference: r2(deptEr - checksEr), ok: Math.abs(deptEr - checksEr) <= 0.01,
    });
    const onCall = contractorOnCallInNova(data);
    const onCallTotal = r2(onCall.reduce((t, o) => t + o.amount, 0));
    checks.push({
      label: 'Contractor on-call in Nova’s department',
      note: onCall.length
        ? 'Nova never pays on-call. Move it to the property’s department in Fingercheck: '
          + onCall.map((o) => `${o.employee} ${o.date}${o.job ? ` at ${o.job}` : ''} $${o.amount.toFixed(2)}`).join('; ')
        : 'none',
      expected: 0, billed: onCallTotal, difference: onCallTotal, ok: onCall.length === 0,
    });
    checks.push({
      label: 'Gross against the checks',
      expected: checksGross, billed: deptGross,
      difference: r2(deptGross - checksGross), ok: Math.abs(deptGross - checksGross) <= 0.01,
    });
  }

  if (assumptions.length) {
    assumptions.unshift('Employer tax in an estimate is each person’s ratio on their last '
      + 'processed check, applied to this period’s estimated gross.');
  }

  /* A flat 1099 payment is entered by hand at Payroll Entry: no time card, and
     for a new payee no earlier check either. The estimate cannot see it; say so. */
  const notInEstimate: string[] = [];
  if (!fromChecks(mode)) {
    const withHours = new Set(paidHours.map((p: any) => String(p.EmployeeID)));
    const withCheck = new Set((data.prior_checks ?? []).map((c: any) => String(c.EmployeeID)));
    for (const [id, e] of employees) {
      if (!clean(e.EETaxType).toUpperCase().startsWith('NEC')) continue;
      if (withHours.has(id) || withCheck.has(id)) continue;
      notInEstimate.push(`${clean(e.LastFirst)} (${clean(e.CostCenter1)}/${clean(e.CostCenter2)}): paid by 1099, no time card `
        + 'this period and no earlier check');
    }
  }

  const people = [...pay.values()]
    .filter((p) => Math.abs(p.gross) > 0.004)
    .map((p) => ({ employee: p.name, number: numberOf(p.id), department: p.dept,
      role: p.cc2 || clean(employees.get(p.id)?.CostCenter2),
      gross: r2(p.gross), erTax: r2(p.erTax) }))
    .sort((a, b) => a.department.localeCompare(b.department) || a.employee.localeCompare(b.employee));

  return {
    mode,
    bySource: { contractor, department, property_manager },
    controls, checks, unmatched: [...new Set(unmatched)], assumptions, people, notInEstimate,
  };
}
