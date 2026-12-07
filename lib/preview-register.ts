/**
 * Fingercheck's Preview check register, as the source of exact figures before
 * a payroll is processed.
 *
 * The API returns no checks until processing, so an estimate from time cards
 * misses everything entered by hand at Payroll Entry — on-call, holiday,
 * bonuses, a flat 1099 payment. The register downloaded at the Preview step
 * has it all: one row per check, each person's gross and employer tax, and a
 * totals row. From it:
 *
 *  - departments: each person's register gross and employer tax, in the
 *    department their hours sit in this period (split by hours, and flagged,
 *    when they span several), else their home department;
 *  - property managers: the register pay of people whose position is PM,
 *    the "always bill as" setting included;
 *  - contractors: unchanged, from punches — the register only checks them.
 *
 * Closing, posting and the import files still wait for the processed checks.
 */

import { firstLast, paidHoursOf, type FcInputs } from '@/lib/fingercheck-inputs';

export type RegisterRow = {
  name: string; number: string; type: string; hours: number; gross: number;
  deductions: number; eeTax: number; erTax: number; directDeposit: number; net: number;
};
export type RegisterTotals = Omit<RegisterRow, 'name' | 'number' | 'type'> & { checks: number };

const clean = (s: unknown) => String(s ?? '').trim();
const num = (v: unknown) => { const n = Number(String(v ?? '').replace(/[$,\s]/g, '')); return Number.isFinite(n) ? n : 0; };
const cents = (n: number) => Math.round(n * 100);
const r2 = (n: number) => Math.round(n * 100) / 100;
const norm = (s: string) => clean(s).toLowerCase().replace(/<br\s*\/?>/g, ' ').replace(/\s+/g, ' ');

const COLUMNS: Record<string, keyof RegisterRow | 'employee'> = {
  'employee': 'employee', 'type': 'type', 'total hours': 'hours', 'gross pay': 'gross',
  'deductions': 'deductions', 'ee taxes': 'eeTax', 'er taxes': 'erTax', 'direct deposit': 'directDeposit',
  'net pay': 'net',
};

/** "Last, First   - 000070" → name and number, split on the last " - ", zeros kept. */
export function splitEmployee(s: unknown) {
  const t = clean(s);
  const at = t.lastIndexOf(' - ');
  return at < 0 ? { name: t, number: '' } : { name: clean(t.slice(0, at)), number: clean(t.slice(at + 3)) };
}

/** The register's rows as read from the sheet: header first, totals last. */
export function parseRegister(sheet: (string | number | null)[][]) {
  const problems: string[] = [];
  const header = (sheet[0] ?? []).map((h) => norm(String(h ?? '')));
  const col = new Map<string, number>();
  header.forEach((h, i) => { const k = COLUMNS[h]; if (k) col.set(k, i); });
  for (const need of ['employee', 'gross', 'erTax']) {
    if (!col.has(need)) problems.push(`The register has no "${need === 'erTax' ? 'ER Taxes' : need === 'gross' ? 'Gross Pay' : 'Employee'}" column.`);
  }
  if (problems.length) return { rows: [] as RegisterRow[], totals: null as RegisterTotals | null, problems };

  const at = (r: any[], k: string) => r[col.get(k) ?? -1];
  const body = sheet.slice(1).filter((r) => r.some((c) => clean(c) !== ''));
  // The totals row is the last one: no "Last, First - number", its values written as text.
  const last = body[body.length - 1];
  const isTotals = last && !splitEmployee(at(last, 'employee')).number;
  const totalsRow = isTotals ? last : null;
  if (!totalsRow) problems.push('The register has no totals row at the bottom.');

  const rows: RegisterRow[] = (isTotals ? body.slice(0, -1) : body).map((r) => {
    const { name, number } = splitEmployee(at(r, 'employee'));
    if (!number) problems.push(`A register row has no employee number: "${clean(at(r, 'employee'))}".`);
    return { name, number, type: clean(at(r, 'type')), hours: num(at(r, 'hours')), gross: num(at(r, 'gross')),
      deductions: num(at(r, 'deductions')), eeTax: num(at(r, 'eeTax')), erTax: num(at(r, 'erTax')),
      directDeposit: num(at(r, 'directDeposit')), net: num(at(r, 'net')) };
  });
  const totals: RegisterTotals | null = totalsRow ? {
    checks: num(at(totalsRow, 'employee')), hours: num(at(totalsRow, 'hours')), gross: num(at(totalsRow, 'gross')),
    deductions: num(at(totalsRow, 'deductions')), eeTax: num(at(totalsRow, 'eeTax')), erTax: num(at(totalsRow, 'erTax')),
    directDeposit: num(at(totalsRow, 'directDeposit')), net: num(at(totalsRow, 'net')),
  } : null;
  return { rows, totals, problems };
}

/** The register's own arithmetic: its rows add up to its totals row, to the cent. */
export function registerTies(rows: RegisterRow[], totals: RegisterTotals | null) {
  const gross = r2(rows.reduce((t, r) => t + r.gross, 0));
  const er = r2(rows.reduce((t, r) => t + r.erTax, 0));
  return { gross, er, ok: Boolean(totals) && cents(gross) === cents(totals!.gross) && cents(er) === cents(totals!.erTax) };
}

/**
 * The run's department and property-manager inputs from the register. The
 * contractor rows come from the estimate built on the same snapshot, so the
 * contractor bills are exactly what punches say.
 */
export function inputsFromRegister(estimate: FcInputs, data: Record<string, any[]>,
  register: { rows: RegisterRow[]; totals: RegisterTotals | null },
  opts: { managerNames: string[]; billAs?: Map<string, string> }): FcInputs & {
    splits: { name: string; parts: { dept: string; hours: number }[] }[]; unmatchedNumbers: string[] } {
  const employees = (data.employees ?? []) as any[];
  const byNumber = new Map(employees.map((e) => [clean(e.EmployeeNumber), e]));
  const deptNames = new Map<string, string>();
  for (const c of data.cost_centers_1 ?? []) deptNames.set(clean(c.Code), clean(c.Description));

  // Where each person's hours sit this period.
  const hoursBy = new Map<string, Map<string, number>>();
  for (const p of paidHoursOf(data)) {
    const dept = clean(p.cc1Code);
    if (!dept) continue;
    const m = hoursBy.get(String(p.EmployeeID)) ?? new Map<string, number>();
    m.set(dept, (m.get(dept) ?? 0) + num(p.Hours));
    hoursBy.set(String(p.EmployeeID), m);
  }

  const unmatched: string[] = [];
  const unmatchedNumbers: string[] = [];
  const splits: { name: string; parts: { dept: string; hours: number }[] }[] = [];
  const dept = new Map<string, { gross: number; erTax: number }>();
  const people: FcInputs['people'] = [];
  const pm = new Map<string, { name: string; dept: string; gross: number; erTax: number }>();
  const addDept = (code: string, g: number, e: number) => {
    const cur = dept.get(code) ?? { gross: 0, erTax: 0 };
    cur.gross += g; cur.erTax += e;
    dept.set(code, cur);
  };

  for (const r of register.rows) {
    const e = byNumber.get(r.number);
    if (!e) {
      unmatched.push(`${r.name} (${r.number}) is on the register but not among Fingercheck's employees`);
      unmatchedNumbers.push(r.number);
      continue;
    }
    const id = String(e.EmployeeID);
    const name = clean(e.LastFirst) || r.name;
    const where = [...(hoursBy.get(id) ?? new Map()).entries()].filter(([, h]) => h > 0);
    const home = clean(e.CostCenter1);
    let parts: { dept: string; share: number }[];
    if (where.length > 1) {
      const total = where.reduce((t, [, h]) => t + h, 0);
      parts = where.map(([d, h]) => ({ dept: d, share: h / total }));
      splits.push({ name, parts: where.map(([d, h]) => ({ dept: d, hours: Math.round(h * 100) / 100 })) });
    } else if (where.length === 1) parts = [{ dept: where[0][0], share: 1 }];
    else if (home) parts = [{ dept: home, share: 1 }];
    else {
      unmatched.push(`${name}: on the register with no hours and no home department`);
      continue;
    }
    // Split to the cent, the last part taking what rounding leaves.
    let gLeft = r.gross, eLeft = r.erTax;
    parts.forEach((p, i) => {
      const lastPart = i === parts.length - 1;
      const g = lastPart ? gLeft : r2(r.gross * p.share);
      const t = lastPart ? eLeft : r2(r.erTax * p.share);
      gLeft = r2(gLeft - g); eLeft = r2(eLeft - t);
      addDept(p.dept, g, t);
      people.push({ employee: name, number: r.number, department: p.dept,
        role: opts.billAs?.get(id) ?? clean(e.CostCenter2), gross: r2(g), erTax: r2(t) });
    });

    const position = opts.billAs?.get(id) ?? clean(e.CostCenter2);
    if (position.toUpperCase() === 'PM') {
      const main = parts.slice().sort((a, b) => b.share - a.share)[0].dept;
      pm.set(id, { name, dept: main, gross: r.gross, erTax: r.erTax });
    }
  }

  const department = [...dept.entries()].filter(([, t]) => Math.abs(t.gross) > 0.004 || Math.abs(t.erTax) > 0.004)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, t], i) => ({ sourceRow: i + 1, rowKey: `dept:${code}`, code, description: deptNames.get(code) ?? null,
      gross: r2(t.gross), erTax: r2(t.erTax), total: r2(r2(t.gross) + r2(t.erTax)) }));

  const managerByNorm = new Map(opts.managerNames.map((m) => [m.toLowerCase().replace(/\s+/g, ' ').trim(), m]));
  const property_manager = [...pm.entries()].map(([id, m], i) => {
    const asAssigned = managerByNorm.get(firstLast(m.name).toLowerCase().replace(/\s+/g, ' ').trim());
    if (!asAssigned) unmatched.push(`${firstLast(m.name)} is paid as a property manager but is not on the manager assignments`);
    return { sourceRow: i + 1, rowKey: `pm:${id}`, department: m.dept, name: asAssigned ?? firstLast(m.name),
      gross: r2(m.gross), erTax: r2(m.erTax), total: r2(r2(m.gross) + r2(m.erTax)) };
  });

  const sum = (rows: any[], f: string) => r2(rows.reduce((t, r) => t + Number(r[f] ?? 0), 0));
  const ties = registerTies(register.rows, register.totals);
  const matched = register.rows.length - unmatchedNumbers.length;
  const checks: FcInputs['checks'] = [
    { label: 'Register gross against its totals row', note: `${register.rows.length} checks on the register`,
      expected: register.totals?.gross ?? 0, billed: sum(department, 'gross'),
      difference: r2(sum(department, 'gross') - (register.totals?.gross ?? 0)),
      ok: ties.ok && cents(sum(department, 'gross')) === cents(register.totals?.gross ?? NaN) },
    { label: 'Register employer tax against its totals row',
      expected: register.totals?.erTax ?? 0, billed: sum(department, 'erTax'),
      difference: r2(sum(department, 'erTax') - (register.totals?.erTax ?? 0)),
      ok: ties.ok && cents(sum(department, 'erTax')) === cents(register.totals?.erTax ?? NaN) },
    { label: 'Register employees found in Fingercheck', note: unmatchedNumbers.length
        ? `not found: ${unmatchedNumbers.join(', ')}` : undefined,
      expected: register.rows.length, billed: matched, difference: matched - register.rows.length,
      ok: unmatchedNumbers.length === 0 },
  ];

  return {
    mode: 'preview',
    bySource: { contractor: estimate.bySource.contractor ?? [], department, property_manager },
    controls: {
      department: department.length ? { gross: sum(department, 'gross'), erTax: sum(department, 'erTax'),
        total: sum(department, 'total') } : null,
      property_manager: property_manager.length ? { gross: sum(property_manager, 'gross'),
        erTax: sum(property_manager, 'erTax'), total: sum(property_manager, 'total') } : null,
    },
    checks,
    unmatched: [...new Set([...unmatched, ...estimate.unmatched.filter((u) => /job|rate/i.test(u))])],
    assumptions: [],
    people: people.sort((a, b) => a.department.localeCompare(b.department) || a.employee.localeCompare(b.employee)),
    splits, unmatchedNumbers,
  };
}

const WORKED = new Set(['RG1', 'RG2', 'OT1', 'OT2']);
const OVERTIME = new Set(['OT1', 'OT2']);

/**
 * Each contractor's register gross against what their punches pay, as
 * Fingercheck pays them: every worked hour at the Base rate in effect that
 * day, half again only on a line coded overtime, and gas as paid. (The
 * contractor bills charge the overtime premium on weekly hours past forty;
 * that is billing, not what Fingercheck pays, so it is not in this check.)
 * A difference means a punch the run cannot see, or a rate it does not know.
 */
/** One line of a contractor's working: a punch (or gas) and what Fingercheck pays for it. */
export type WorkingLine = { date: string; code: string; job: string; hours: number; rate: number;
  times: number; amount: number; carried: boolean };
export type ContractorDiff = { name: string; number: string; register: number; punches: number; difference: number;
  /** The register's own hours for them, and the time cards' worked hours. */
  registerHours: number; punchHours: number;
  /** Every line behind `punches`, so the figure can be followed like a formula. */
  lines: WorkingLine[];
  /** What the gap looks like, in words, worked out from the gap itself; empty when it ties. */
  explain: string[];
  /** With the register PDF's line items: each pay type on the register against the punches, in cents,
      and the on-call the register pays them (expense requests, never on a punch). */
  byType?: { name: string; register: number; punches: number; registerHours: number; punchHours: number }[];
  onCallOnRegister?: number;
  /** Holiday pay on the register's own lines, in cents: standard pay typed in at Payroll Entry, never on a punch. */
  holidayOnRegister?: number;
  /** True when the register's own lines account for the whole gap as on-call and holiday pay, to five cents. */
  onCallExplains?: boolean };

/* Punch earning codes in the register's own words (lib/register-lines lineName). */
const TYPE_NAME: Record<string, string> = { RG1: 'Regular 1', RG2: 'Regular 2', OT1: 'Overtime 1', OT2: 'Overtime 2', Gas: 'Gas reimbursement' };

/**
 * A contractor's register lines against their punches, pay type by pay type (owner, Nov 24 2026: "this
 * should remove the alert completely and maybe resolve future discrepancies too"). On-call is paid from
 * expense requests and is never on a punch, so a gap that is exactly the register's On-call lines is
 * accounted for; anything else is named by the pay type it is in, rather than guessed from the amount.
 */
export function compareByType(regLines: { name: string; hours: number; amount: number }[], punchLines: WorkingLine[], difference: number) {
  const m = new Map<string, { name: string; register: number; punches: number; registerHours: number; punchHours: number }>();
  const at = (name: string) => m.get(name) ?? m.set(name, { name, register: 0, punches: 0, registerHours: 0, punchHours: 0 }).get(name)!;
  for (const l of regLines) { const x = at(l.name); x.register += Math.round(Number(l.amount)); x.registerHours += Number(l.hours) || 0; }
  for (const l of punchLines) {
    const x = at(TYPE_NAME[l.code] ?? l.code);
    x.punches += Math.round(l.amount * 100); x.punchHours += l.hours;
  }
  const byType = [...m.values()].map((x) => ({ ...x, registerHours: r2(x.registerHours), punchHours: r2(x.punchHours) }));
  const onCall = byType.filter((x) => x.name === 'On-call').reduce((t, x) => t + x.register, 0);
  /* Holiday pay is standard pay (owner, Dec 7 2026: "Holiday pay should be standard not back charged and
     shouldn't be flagged"). It is typed in at Payroll Entry, so it is never on a punch, and it is never on
     the contractor back bill: like on-call, a gap that is exactly it is accounted for. */
  const holiday = byType.filter((x) => x.name === 'Holiday').reduce((t, x) => t + x.register - x.punches, 0);
  const expected = onCall + Math.max(0, holiday);
  const gap = Math.round(difference * 100);
  return { byType, onCall, holiday: Math.max(0, holiday), explains: expected > 0 && Math.abs(gap - expected) <= 5 };
}

/** The gap in words from the register's own lines: each pay type that is not the same on both. */
export function explainByType(name: string, byType: NonNullable<ContractorDiff['byType']>, explains: boolean): string[] {
  const off = byType.filter((x) => Math.abs(x.register - x.punches) > 1);
  const usd = (c: number) => money2(c / 100);
  const out = off.map((x) => x.name === 'Holiday' && !x.punches
    ? `Holiday: ${usd(x.register)} on the register${x.registerHours ? ` (${hrs(x.registerHours)})` : ''}: standard holiday pay, typed in at Payroll Entry. Expected, and never on the contractor back bill.`
    : x.name === 'On-call'
    ? `On-call: ${usd(x.register)} on the register${x.registerHours ? ` (${hrs(x.registerHours)})` : ''}, from ${name}’s expense requests — never on a punch.`
    : !x.punches ? `${x.name}: ${usd(x.register)} on the register${x.registerHours ? ` (${hrs(x.registerHours)})` : ''}, not on any punch: typed in at Payroll Entry.`
    : !x.register ? `${x.name}: ${usd(x.punches)} on the punches (${hrs(x.punchHours)}), not on the register: taken off at Payroll Entry, or held for a later payroll.`
    : `${x.name}: ${usd(x.register)} on the register (${hrs(x.registerHours)}), ${usd(x.punches)} on the punches (${hrs(x.punchHours)}).`);
  if (explains) {
    const what = [byType.some((x) => x.name === 'On-call' && x.register) ? 'on-call' : '',
      byType.some((x) => x.name === 'Holiday' && x.register > x.punches) ? 'holiday pay' : ''].filter(Boolean).join(' and ');
    out.push(`The whole gap is the ${what} on the register’s own lines, so it does not hold the run. ${what[0].toUpperCase()}${what.slice(1)} is never on the contractor back bill.`);
  }
  return out;
}

const money2 = (n: number) => `$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hrs = (n: number) => `${Math.round(n * 100) / 100} h`;

/**
 * What a gap between a contractor's register pay and their punches most likely is, from the gap
 * alone: extra hours at their rate, at time and a half, or a flat amount. The portal cannot see
 * pay typed in at Payroll Entry before the payroll is processed, so it says what the number looks
 * like and where to look, rather than leave a bare difference (owner, Nov 23 2026: "I can't figure
 * out where to look").
 */
export function explainGap(d: { name: string; difference: number; registerHours: number; punchHours: number; rate: number | null;
  /** Paid by 1099: never paid overtime, so extra hours at time and a half are on-call. */
  ten99?: boolean }): string[] {
  const g = r2(d.difference);
  if (Math.abs(g) <= 0.05) return [];
  const out: string[] = [];
  const more = g > 0;
  const dh = r2(d.registerHours - d.punchHours);
  const rate = d.rate ?? 0;
  /* On-call is paid from an approved expense request at time and a half, never from a punch (owner,
     Nov 23 2026: the 7.5 h on a contractor's register were on-call). A 1099 is never paid overtime,
     so for them hours at 1.5 × the rate are on-call; for anyone else they are on-call or overtime. */
  let onCall = false;
  if (Math.abs(dh) >= 0.01) {
    const per = g / dh;
    const timeAndHalf = Boolean(rate) && Math.abs(per - rate * 1.5) <= 0.02;
    onCall = timeAndHalf && dh > 0;
    const what = timeAndHalf ? ` (${money2(rate)} × 1.5: ${d.ten99 ? 'on-call' : 'on-call or overtime'})`
      : rate && Math.abs(per - rate) <= 0.02 ? ' (their Base rate)' : '';
    out.push(`The register has ${hrs(Math.abs(dh))} ${dh > 0 ? 'more' : 'fewer'} than the time cards, paid at about ${money2(per)} an hour${what}: `
      + `${hrs(Math.abs(dh))} × ${money2(per)} = ${money2(g)}.`);
  } else {
    // Same hours: money paid without hours. It may still be hours typed in as an amount, so say that too.
    const asHours = rate && Math.abs(g - (Math.round(g / rate * 4) / 4) * rate) < 0.005
      ? `; it is also exactly ${hrs(Math.abs(g / rate))} at their ${money2(rate)} rate, so it may be hours typed in as an amount` : '';
    out.push(`The same hours on both, so it is a flat amount of ${money2(g)} (on-call, a bonus, a reimbursement or a 1099 payment)${asHours}.`);
  }
  out.push(onCall
    ? `Where to look: ${d.name}’s approved expense requests in Fingercheck (on-call), which reach Payroll Entry by themselves. The portal `
      + 'cannot read expense requests, so it cannot list them. On-call is never on the contractor back bill: in a property’s department the '
      + 'owner pays it with that department; in Nova’s own department it is held as a mistake once the payroll is processed.'
    : more
    ? `Where to look: Fingercheck › Payroll Entry, ${d.name}: a line the time cards do not have, typed in by hand, an expense request, or carried from an adjustment. `
      + 'It is paid but not on any punch, so it is not billed to an owner; if it should be, it needs a punch with a job code.'
    : `Where to look: Fingercheck › Payroll Entry, ${d.name}: hours on the time cards that are not being paid (taken off, or held for a later payroll).`);
  return out;
}

export function contractorDifferences(register: RegisterRow[], data: Record<string, any[]>,
  rateOn: (employeeId: unknown, day: string) => number | null): ContractorDiff[] {
  const byNumber = new Map((data.employees ?? []).map((e: any) => [clean(e.EmployeeNumber), e]));
  const carriedRows = new Set<any>(data.carried_hours ?? []);
  const out: ContractorDiff[] = [];
  for (const r of register) {
    const e = byNumber.get(r.number);
    if (!e) continue;
    const rows = paidHoursOf(data).filter((p: any) => String(p.EmployeeID) === String(e.EmployeeID));
    if (!rows.some((p: any) => clean(p.cc2Code).toLowerCase() === 'contractor')) continue;
    const lines: WorkingLine[] = [];
    let lastRate: number | null = null;
    for (const p of rows) {
      const code = clean(p.EarningCode);
      const date = clean(p.DateWorked).slice(0, 10);
      const carried = carriedRows.has(p);
      if (WORKED.has(code)) {
        const rate = rateOn(p.EmployeeID, date) ?? num(p.Rate);
        const times = OVERTIME.has(code) ? 1.5 : 1;
        lastRate = rate;
        lines.push({ date, code, job: clean(p.JobPunch), hours: num(p.Hours), rate, times, amount: num(p.Hours) * rate * times, carried });
      } else if (code.toLowerCase() === 'gas') {
        const amount = num(p.Amount) || num(p.Hours) * num(p.Rate);
        lines.push({ date, code: 'Gas', job: clean(p.JobPunch), hours: 0, rate: amount, times: 1, amount, carried });
      }
    }
    lines.sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
    const punches = r2(lines.reduce((t, l) => t + l.amount, 0));
    const punchHours = r2(lines.reduce((t, l) => t + l.hours, 0));
    const difference = r2(r.gross - punches);
    const name = clean(e.LastFirst);
    const regLines = Array.isArray((r as any).lines) ? (r as any).lines as { name: string; hours: number; amount: number }[] : [];
    const typed = regLines.length ? compareByType(regLines, lines, difference) : null;
    out.push({ name, number: r.number, register: r.gross, punches, difference,
      registerHours: r2(r.hours), punchHours,
      lines: lines.map((l) => ({ ...l, amount: r2(l.amount) })),
      /* The register's own lines say where the gap is; without them it is read from the amount. */
      explain: typed && Math.abs(difference) > 0.05 ? explainByType(firstLast(name), typed.byType, typed.explains)
        : explainGap({ name: firstLast(name), difference, registerHours: r.hours, punchHours, rate: lastRate,
          ten99: clean(e.EETaxType).toUpperCase().startsWith('NEC') }),
      ...(typed ? { byType: typed.byType, onCallOnRegister: typed.onCall, holidayOnRegister: typed.holiday, onCallExplains: typed.explains } : {}) });
  }
  return out;
}

/* --------------------------------------------------------- on-call, marked at the register */

/**
 * A register gap the office marked as on-call requests (owner, Nov 23 2026): the portal cannot read
 * Fingercheck's expense requests, so at the register the office says what the gap is. Kept on the run
 * (`payroll_run_adjustments`, kind `on_call`, keyed by employee number) with the gap as the portal
 * worked it out, in cents, never typed. It explains the gap only while the gap is still that amount.
 */
export type OnCallMark = { number: string; cents: number; by: string | null; at: string };
export const parseOnCall = (key: string, value: string | null): OnCallMark | null => {
  try {
    const v = JSON.parse(value ?? '');
    return Number.isInteger(v?.cents) ? { number: key, cents: v.cents, by: v.by ?? null, at: String(v.at ?? '') } : null;
  } catch { return null; }
};
const numKey = (s: unknown) => String(s ?? '').trim().replace(/^0+(?=\d)/, '');

/**
 * A register gap the office accepted as it is (owner, Nov 24 2026): pay Nova gives a contractor and does
 * not bill (a bonus, a reimbursement), or hours held for a later payroll. Kept on the run
 * (`payroll_run_adjustments`, kind `register_accept`, keyed by employee number) with the gap in cents,
 * never typed, and the reason, which is required. Like an on-call mark, it explains the gap only while
 * the gap is still that amount to the cent.
 */
export type AcceptMark = OnCallMark & { reason: string };
export const parseAccept = (key: string, value: string | null): AcceptMark | null => {
  const m = parseOnCall(key, value);
  if (!m) return null;
  try { const v = JSON.parse(value ?? ''); return String(v?.reason ?? '').trim() ? { ...m, reason: String(v.reason).trim() } : null; }
  catch { return null; }
};

/** Each register gap, with whether a mark explains it: same person, same amount to the cent. */
export function withOnCall(diffs: ContractorDiff[], marks: OnCallMark[], accepts: AcceptMark[] = []) {
  return diffs.map((d) => {
    const m = marks.find((x) => numKey(x.number) === numKey(d.number)) ?? null;
    const a = accepts.find((x) => numKey(x.number) === numKey(d.number)) ?? null;
    const gapCents = Math.round(d.difference * 100);
    const accepted = Boolean(a && a.cents === gapCents && gapCents !== 0);
    /* Explained by a mark at the register for the gap to the cent, by the register's own on-call lines,
       or accepted as it is for the gap to the cent, with a reason. */
    return { ...d, onCall: m, accept: a, accepted,
      explained: Boolean(m && m.cents === gapCents && gapCents !== 0) || Boolean(d.onCallExplains) || accepted };
  });
}

/** What each person was paid as on-call (code OC) on the checks, in cents. */
export type OnCallPaid = { number: string; name: string; cents: number };

/**
 * Once the payroll is processed: each mark held to the on-call on that person's checks, to the cent.
 * A mark with no on-call on the checks, or a different amount, holds the run and says so.
 */
export function onCallAgainstChecks(marks: OnCallMark[], paid: OnCallPaid[], nameOf: (number: string) => string) {
  const rows = marks.map((m) => {
    const p = paid.find((x) => numKey(x.number) === numKey(m.number));
    const got = p?.cents ?? 0;
    /* A mark is the whole register gap, and the gap carries Fingercheck's rounding of each punch line as well as
       the on-call: Joel Paulo Avila's $292.53 was $292.50 of on-call and 3 cents of rounding (Nov 24 2026).
       Held to five cents, the same allowance the register step gives a contractor's gap; anything wider holds the run. */
    return { number: m.number, name: p?.name ?? nameOf(m.number), marked: m.cents, paid: got, ok: got > 0 && Math.abs(got - m.cents) <= 5 };
  });
  const usd = (c: number) => `$${(c / 100).toFixed(2)}`;
  const bad = rows.filter((r) => !r.ok);
  return {
    label: 'On-call marked at the register, against the processed checks',
    note: rows.length === 0 ? 'none marked'
      : bad.length ? bad.map((r) => `${r.name}: marked ${usd(r.marked)} on-call at the register, the checks pay ${usd(r.paid)} on-call`).join('; ')
        + '. Find the difference in Fingercheck (the expense requests, or Payroll Entry) before the figures go further.'
      : rows.map((r) => `${r.name}: ${usd(r.paid)} on-call on the checks, as marked`).join('; '),
    expected: rows.reduce((t, r) => t + r.marked, 0) / 100,
    billed: rows.reduce((t, r) => t + r.paid, 0) / 100,
    difference: rows.reduce((t, r) => t + r.paid - r.marked, 0) / 100,
    ok: bad.length === 0,
    rows,
  };
}
