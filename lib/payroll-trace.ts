/**
 * The working, written out.
 *
 * A pay run should not have to be taken on trust. Every figure on a bill comes
 * from a rule applied to a row in a file, and this turns that chain into
 * something a person can read from end to end: what came in, what each rule
 * did, what it produced, and where the money finally landed. It derives
 * everything from the same values the calculation itself used rather than
 * working them out a second way, so the working cannot say one thing while the
 * bill says another.
 */

import * as E from '@/lib/payroll-engine';
import { fmtMoney } from '@/components/ui/format';

/** `hidden`: the column's figures were taken out for this person (lib/permissions/redact). */
export type Col = { key: string; label: string; kind?: 'text' | 'num' | 'money' | 'hours'; hidden?: boolean };
export type Step = {
  key: string;
  title: string;
  /** The rule, in plain words. */
  what: string;
  /** The arithmetic, when there is some. */
  formula?: string;
  columns: Col[];
  rows: Record<string, any>[];
  total?: { label: string; value: number | null; hidden?: boolean };
  note?: string;
};

const n4 = (x: number) => Math.round(x * 10000) / 10000;
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/* --------------------------------------------------------------- regular */

export function regularTrace(args: {
  rates: E.Rates;
  wcDepartments: number;
  wcManagers: number;
  headMaintenancePerUnit: number;
  punches: any[];
  entries?: E.PayrollEntry[];
  lines: E.ContractorLine[];
  contractorBills: E.BillLine[];
  departments: Map<string, E.Department>;
  managers: E.ManagerPay[];
  assignments: E.ManagerAssignment[];
  properties: E.PropertyRef[];
  groups: { key: string; label: string; location: string; departmentCode: string }[];
  contractorGroups: { key: string; label: string; location: string }[];
  payrollBills: E.BillLine[];
}): Step[] {
  const steps: Step[] = [];
  const { rates, lines, punches, departments, managers, assignments, properties, groups } = args;

  /* 1. The rates this run read. */
  steps.push({
    key: 'rates',
    title: 'The rates this run read',
    what: 'Rates are read as they stood on the last day of the period rather than as they '
      + 'stand today, so a run keeps the figures it was calculated with however they change '
      + 'afterwards. They do not all apply to everything: the tax, fee, overtime and hourly '
      + 'comp rates are contractor rates only. Department and manager pay comes out of '
      + 'Fingercheck already taxed and already settled for overtime, so the only thing added '
      + 'to it here is workers compensation.',
    columns: [{ key: 'applies', label: 'Applies to' }, { key: 'what', label: 'Rate' },
      { key: 'value', label: 'Value' }, { key: 'used', label: 'Where it is used' }],
    rows: [
      { applies: 'Contractors only', what: 'Employer tax',
        value: `${n4(rates.employerTaxPct * 100)}%`,
        used: 'Added to a contractor’s pay, overtime and gas. Departments and managers carry '
          + 'their employer tax in the payroll file itself, so this is not applied to them.' },
      { applies: 'Contractors only', what: 'Our fee',
        value: `${n4(rates.managementFeePct * 100)}%`,
        used: 'Added to the same base as employer tax. Not applied to payroll.' },
      { applies: 'Contractors only', what: 'Combined load',
        value: `${n4(E.combinedLoad(rates) * 100)}%`,
        used: 'The two above together — what contractor money is marked up by' },
      { applies: 'Contractors only', what: 'Workers comp, hourly',
        value: `${fmtMoney(rates.workersCompHourly)} an hour`,
        used: 'A flat amount on hours, not on money. Payroll comp is a percentage instead.' },
      { applies: 'Contractors only', what: 'Overtime',
        value: `×${rates.otMultiplier} past ${rates.otThresholdHours} hours`,
        used: 'Per contractor, per week, and only for a contractor on payroll. Nobody paid by '
          + '1099 is owed overtime or paid any, so none is billed on their hours. Department '
          + 'and manager pay arrives already settled, so no overtime is worked out for them.' },
      { applies: 'Contractors only', what: 'Week starts on',
        value: WEEKDAY[rates.weekStartsOn] ?? String(rates.weekStartsOn),
        used: 'Which days pool together for that overtime' },
      { applies: 'Payroll departments', what: 'Workers comp',
        value: `${n4(args.wcDepartments * 100)}% of gross`,
        used: 'Worked out here — it is not in the payroll file' },
      { applies: 'Property managers', what: 'Workers comp',
        value: `${n4(args.wcManagers * 100)}% of gross`,
        used: 'The clerical class rate, much lower than the trades' },
      { applies: 'Payroll bills', what: 'Head maintenance',
        value: `${fmtMoney(args.headMaintenancePerUnit)} a unit`,
        used: 'Added to every payroll bill, from no file' },
    ],
  });

  /* 2. Punches collapsed to lines. */
  const isGas = (p: any) => String(p.item ?? '').toLowerCase() === 'gas';
  steps.push({
    key: 'group',
    title: 'Punches gathered into lines',
    what: 'The punch file has a row per clock-in. Everything one person did on one day at one '
      + 'code is a single piece of work, so those rows are added together into one line — '
      + 'which is also why a punch appearing twice cannot double the charge. Gas is money '
      + 'rather than time and is set aside here, to be shared out further down.',
    formula: 'one line per contractor + date + code, hours added together',
    columns: [{ key: 'what', label: 'What' }, { key: 'count', label: 'Count', kind: 'num' }],
    rows: [
      { what: 'Rows read from the punch file', count: punches.length },
      { what: 'Of those, gas rather than hours', count: punches.filter(isGas).length },
      { what: 'Lines of work after gathering', count: lines.length },
      { what: 'Contractors', count: new Set(lines.map((l) => l.employee)).size },
      { what: 'Codes worked', count: new Set(lines.map((l) => l.code)).size },
      { what: 'Hours', count: n4(lines.reduce((t, l) => t + l.hours, 0)) },
    ],
  });

  /* 3. The hourly rate, taken from the payroll entry. */
  const byEmployee = new Map<string, E.ContractorLine>();
  for (const l of lines) if (!byEmployee.has(l.employee)) byEmployee.set(l.employee, l);
  const rateRows = [...byEmployee.entries()].map(([emp, l]) => {
    const seen = [...new Set(punches
      .filter((p: any) => p.employee === emp && !isGas(p) && Number(p.rate) > 0)
      .map((p: any) => Number(p.rate)))].sort((a, b) => a - b);
    return {
      employee: emp,
      rate: l.rate,
      seen: seen.map((r) => fmtMoney(r)).join(', ') || '—',
      why: l.rateSource === 'fingercheck'
        ? (l.cardRate !== null
            ? 'Fingercheck\u2019s Base rate in effect on each day worked; the time card '
              + `priced ${fmtMoney(l.cardRate)}`
            : 'Fingercheck\u2019s Base rate in effect on each day worked')
        : l.rateSource === 'entry'
        ? (l.cardRate !== null
            ? `The time card priced this period at ${fmtMoney(l.cardRate)}; payroll pays `
              + `${fmtMoney(l.rate)}`
            : 'The time card agrees with the payroll entry')
        : l.rateSource === 'time card'
          ? 'No row in the payroll entry — the lowest rate on the time card, provisionally'
          : l.rateSource === 'list'
            ? 'No row in the payroll entry and no rate on the time card — the kept list'
            : 'No rate anywhere for this contractor',
    };
  }).sort((a, b) => a.employee.localeCompare(b.employee));
  steps.push({
    key: 'rate',
    title: 'The hourly rate for each contractor',
    what: 'The rate comes from the Payroll Entry Earnings file — the Base Rate Fingercheck '
      + 'will actually pay — matched on employee number. The time card carries a rate too, '
      + 'but it can be behind a rise that took effect mid-period: Javier Moran\u2019s card '
      + 'still priced $23 after 28 September while every hour was paid at $25. Where the two '
      + 'differ the card figure is shown beside it, and the run bills what payroll pays.',
    columns: [{ key: 'employee', label: 'Contractor' },
      { key: 'rate', label: 'Base Rate — paid', kind: 'money' },
      { key: 'seen', label: 'Rates on the time card' },
      { key: 'why', label: 'Note' }],
    rows: rateRows,
  });

  /* 4. Overtime, weekly. */
  const weeks = new Map<string, any>();
  for (const l of lines) {
    const k = `${l.employee}|${l.weekStart}`;
    const cur = weeks.get(k)
      ?? { employee: l.employee, weekStart: l.weekStart, hours: 0, regular: 0, overtime: 0, codes: 0,
        paid: l.ten99 ? '1099 — no overtime' : 'On payroll' };
    cur.hours += l.effectiveHours;
    cur.regular += l.regular;
    cur.overtime += l.overtime;
    cur.codes += 1;
    weeks.set(k, cur);
  }
  const weekRows = [...weeks.values()]
    .map((w) => ({ ...w, hours: n4(w.hours), regular: n4(w.regular), overtime: n4(w.overtime) }))
    .sort((a, b) => a.employee.localeCompare(b.employee) || a.weekStart.localeCompare(b.weekStart));
  steps.push({
    key: 'overtime',
    title: 'Overtime, worked out a week at a time',
    what: 'Overtime is owed on a week, not on a job. Each contractor’s hours are totalled for '
      + 'the week and anything past the threshold is overtime. That overtime is then spread '
      + 'back across every code they worked that week in proportion to the hours each took, '
      + 'so no single owner is landed with the premium merely because their job came last in '
      + 'the week. Anyone paid by 1099 is left out of all of it: no overtime is owed them, '
      + 'none is paid, and their long weeks are billed as straight time throughout.',
    formula: 'straight hours = hours × min(1, threshold ÷ hours that week); the rest is overtime — '
      + 'on 1099, every hour is straight',
    columns: [{ key: 'employee', label: 'Contractor' },
      { key: 'paid', label: 'Paid as' },
      { key: 'weekStart', label: 'Week beginning' },
      { key: 'codes', label: 'Lines', kind: 'num' },
      { key: 'hours', label: 'Hours that week', kind: 'hours' },
      { key: 'regular', label: 'Straight', kind: 'hours' },
      { key: 'overtime', label: 'Overtime', kind: 'hours' }],
    rows: weekRows,
    total: { label: 'Overtime hours', value: n4(weekRows.reduce((t, w) => t + w.overtime, 0)) },
  });

  /* 5. Gas. */
  const gasRows = lines.filter((l) => l.gas !== 0).map((l) => ({
    employee: l.employee, date: l.date, code: l.code, hours: n4(l.hours), gas: E.r2(l.gas),
  })).sort((a, b) => a.date.localeCompare(b.date) || a.employee.localeCompare(b.employee));
  if (gasRows.length) {
    steps.push({
      key: 'gas',
      title: 'Gas shared over the day it belongs to',
      what: 'A gas line is money with no job code against it, so it cannot be billed on its '
        + 'own. It belongs to the day it was claimed for, and is divided over that day’s work '
        + 'in proportion to hours.',
      formula: 'this line’s gas = the day’s gas × this line’s hours ÷ the day’s hours',
      columns: [{ key: 'employee', label: 'Contractor' }, { key: 'date', label: 'Date' },
        { key: 'code', label: 'Code' }, { key: 'hours', label: 'Hours', kind: 'hours' },
        { key: 'gas', label: 'Gas carried', kind: 'money' }],
      rows: gasRows,
      total: { label: 'Gas', value: E.r2(gasRows.reduce((t, r) => t + r.gas, 0)) },
    });
  }

  /* 6. Line by line. */
  steps.push({
    key: 'lines',
    title: 'What each line costs',
    what: 'Pay is hours at the rate, overtime at the multiplied rate, plus that line’s share '
      + 'of gas. The load on top is two different things added together: a percentage on the '
      + 'money, and a flat amount on the hours.',
    formula: 'load = (gas + pay + overtime pay) × combined load + hours × workers comp',
    columns: [{ key: 'employee', label: 'Contractor' }, { key: 'date', label: 'Date' },
      { key: 'code', label: 'Code' }, { key: 'unit', label: 'Unit' },
      { key: 'property', label: 'Property' },
      { key: 'regular', label: 'Straight h', kind: 'hours' },
      { key: 'overtime', label: 'OT h', kind: 'hours' },
      { key: 'regularPay', label: 'Pay', kind: 'money' },
      { key: 'overtimePay', label: 'OT pay', kind: 'money' },
      { key: 'gas', label: 'Gas', kind: 'money' },
      { key: 'load', label: 'Load', kind: 'money' },
      { key: 'total', label: 'Line total', kind: 'money' }],
    rows: lines.map((l) => ({
      employee: l.employee, date: l.date,
      code: l.readAs ? `${l.code} → ${l.readAs}` : l.code,
      unit: l.rmUnit ?? '—', property: l.shortName ?? '—',
      regular: n4(l.regular), overtime: n4(l.overtime),
      regularPay: E.r2(l.regularPay), overtimePay: E.r2(l.overtimePay),
      gas: E.r2(l.gas), load: E.r2(l.load), total: l.total,
      problem: l.problem,
    })),
    total: { label: 'Contractors, billable',
      value: E.r2(lines.filter((l) => !l.problem).reduce((t, l) => t + l.total, 0)) },
  });

  /* 7. Contractor lines gathered onto the bill. */
  const cDetails = args.contractorBills.filter((b) => b.kind === 'D');
  steps.push({
    key: 'contractor-bill',
    title: 'Contractor lines gathered onto each bill',
    what: 'A bill goes to the owner of a group of properties, so each contractor line is '
      + 'placed by the location of the property its code belongs to. Inside that bill, work '
      + 'by the same person at the same code on the same property becomes one detail line '
      + 'however many days it took. A code that names a unit posts against that unit; a code '
      + 'that is the property itself — general maintenance, a common area — posts to the '
      + 'property with no unit, on its own account.',
    formula: 'one detail line per contractor + property + code; unit account where there is a '
      + 'unit, property account where there is not',
    columns: [{ key: 'group', label: 'Bill' }, { key: 'lines', label: 'Detail lines', kind: 'num' },
      { key: 'amount', label: 'Amount', kind: 'money' }],
    rows: args.contractorGroups.map((g) => ({
      group: g.label,
      lines: cDetails.filter((b) => b.group === g.key).length,
      amount: E.r2(cDetails.filter((b) => b.group === g.key)
        .reduce((t, b) => t + b.amount, 0)),
    })),
    total: { label: 'Contractor bills',
      value: E.r2(cDetails.reduce((t, b) => t + b.amount, 0)) },
  });

  /* 8. Departments spread over properties. */
  const billedProps = properties.filter((p) => (p.units ?? 0) > 0
    && groups.some((g) => g.location === p.payrollLocation));
  const coverOf = (code: string) => billedProps.filter((p) =>
    p.maintenanceDept === code || p.janitorDept === code
    || p.addMaintenanceDept === code || p.securityDept === code);

  const deptRows: Record<string, any>[] = [];
  for (const d of departments.values()) {
    const covered = coverOf(d.code);
    const asGroup = groups.find((g) => g.departmentCode === d.code);
    const isSecurity = billedProps.some((p) => p.securityDept === d.code);
    const scope = covered.length
      ? covered
      : (asGroup ? billedProps.filter((p) => p.payrollLocation === asGroup.location) : []);
    const units = scope.reduce((t, p) => t + (p.units ?? 0), 0);
    const spread = isSecurity ? E.r2(d.total + d.wc) : E.r2(d.gross + d.erTax + d.wc);
    deptRows.push({
      code: d.code,
      description: d.description ?? '—',
      gross: d.gross, erTax: d.erTax, wc: d.wc,
      basis: isSecurity ? 'Whole cost' : 'Gross + tax + comp',
      spread,
      over: scope.length
        ? (covered.length ? scope.map((p) => p.shortName).join(', ')
          : `every property on ${asGroup?.label ?? 'the bill'}`)
        : 'nothing',
      units,
      perUnit: units ? E.r2(spread / units) : 0,
    });
  }
  steps.push({
    key: 'departments',
    title: 'Each department spread over the properties it covers',
    what: 'The payroll file gives one figure per department. A department that is one person '
      + 'covering named properties is divided across those properties by units; a department '
      + 'belonging to a whole portfolio is divided across every property on that bill. '
      + 'Workers compensation is not in the file at all — it is worked out here from the gross '
      + 'at the department rate. Security is the one exception to what gets spread: its whole '
      + 'cost crosses over, not only its gross and tax, and it posts to its own account.',
    formula: 'a property’s share = the department’s cost × its units ÷ the units the department '
      + 'covers',
    columns: [{ key: 'code', label: 'Department' }, { key: 'description', label: 'Who' },
      { key: 'gross', label: 'Gross', kind: 'money' },
      { key: 'erTax', label: 'Employer tax', kind: 'money' },
      { key: 'wc', label: 'Comp', kind: 'money' },
      { key: 'basis', label: 'What is spread' },
      { key: 'spread', label: 'Amount spread', kind: 'money' },
      { key: 'units', label: 'Units', kind: 'num' },
      { key: 'perUnit', label: 'Per unit', kind: 'money' },
      { key: 'over', label: 'Over' }],
    rows: deptRows,
  });

  /* 9. Managers. */
  const alloc = E.allocateManagers(managers, assignments);
  const assigned = new Set(assignments.map((a) => a.manager));
  steps.push({
    key: 'managers',
    title: 'Property manager pay split between their properties',
    what: 'A manager is paid once and looks after several properties, so their pay is divided '
      + 'by units. The split is done on a running total rather than property by property: each '
      + 'property takes the difference between the rounded total up to and including it and the '
      + 'rounded total before it. The pieces therefore always add back to exactly what the '
      + 'manager was paid, with no stray cent left over.',
    formula: 'slice = round(pay × units so far ÷ total units) − round(pay × units before ÷ '
      + 'total units)',
    columns: [{ key: 'manager', label: 'Manager' }, { key: 'property', label: 'Property' },
      { key: 'units', label: 'Units', kind: 'num' },
      { key: 'wage', label: 'Wage', kind: 'money' },
      { key: 'tax', label: 'Employer tax', kind: 'money' },
      { key: 'comp', label: 'Comp', kind: 'money' }],
    rows: alloc.map((a) => ({
      manager: a.manager, property: a.property, units: a.units,
      wage: a.wage, tax: a.tax, comp: a.comp,
    })),
    total: { label: 'Allocated',
      value: E.r2(alloc.reduce((t, a) => t + a.wage + a.tax + a.comp, 0)) },
    note: managers.length
      ? `Paid in the file: ${managers.map((m) =>
        `${m.name} ${fmtMoney(E.r2(m.gross))}${assigned.has(m.name) ? '' : ' (not assigned)'}`)
        .join(', ')}.`
      : undefined,
  });

  /* 10. Head maintenance. */
  steps.push({
    key: 'head',
    title: 'Head maintenance',
    what: 'A flat amount for every unit at every property on a payroll bill. It is in no file '
      + '— it is added here, at the rate above.',
    formula: `units × ${fmtMoney(args.headMaintenancePerUnit)}`,
    columns: [{ key: 'group', label: 'Bill' }, { key: 'units', label: 'Units', kind: 'num' },
      { key: 'amount', label: 'Amount', kind: 'money' }],
    rows: groups.map((g) => {
      const units = billedProps.filter((p) => p.payrollLocation === g.location)
        .reduce((t, p) => t + (p.units ?? 0), 0);
      return { group: g.label, units, amount: E.r2(units * args.headMaintenancePerUnit) };
    }),
    total: { label: 'Head maintenance',
      value: E.r2(billedProps.reduce((t, p) => t + (p.units ?? 0), 0)
        * args.headMaintenancePerUnit) },
  });

  /* 11. Where each payroll bill's lines came from. */
  const pDetails = args.payrollBills.filter((b) => b.kind === 'D');
  steps.push({
    key: 'payroll-bill',
    title: 'What is on each payroll bill',
    what: 'Wages, the employer tax on them and workers compensation each post to their own '
      + 'account, and security posts to a fourth. Every property on the bill carries a line '
      + 'for each kind of cost that reached it.',
    columns: [{ key: 'group', label: 'Bill' }, { key: 'gl', label: 'Account' },
      { key: 'what', label: 'For' }, { key: 'lines', label: 'Lines', kind: 'num' },
      { key: 'amount', label: 'Amount', kind: 'money' }],
    rows: (() => {
      const m = new Map<string, any>();
      for (const b of pDetails) {
        const k = `${b.group}|${b.gl}|${b.comment}`;
        const cur = m.get(k) ?? { group: groups.find((g) => g.key === b.group)?.label ?? b.group,
          gl: b.gl, what: b.comment, lines: 0, amount: 0 };
        cur.lines += 1;
        cur.amount = E.r2(cur.amount + b.amount);
        m.set(k, cur);
      }
      return [...m.values()];
    })(),
    total: { label: 'Payroll bills', value: E.r2(pDetails.reduce((t, b) => t + b.amount, 0)) },
  });

  /* 12. Rounding. */
  const allBills = [...args.contractorBills, ...args.payrollBills];
  const allGroups = [...args.contractorGroups, ...groups];
  steps.push({
    key: 'rounding',
    title: 'Rounding, so a bill adds up to its own lines',
    what: 'Every detail line is rounded to the cent and the header is the sum of those rounded '
      + 'lines, never the unrounded total rounded afterwards. Where dividing leaves a fraction '
      + 'of a cent over it goes to the lines with the largest fraction first, one cent each, '
      + 'until header and lines agree exactly. Rent Manager rejects a bill where they do not.',
    columns: [{ key: 'bill', label: 'Bill' }, { key: 'lines', label: 'Lines', kind: 'num' },
      { key: 'sum', label: 'Lines add to', kind: 'money' },
      { key: 'header', label: 'Header says', kind: 'money' },
      { key: 'agree', label: '' }],
    rows: [...new Set(allBills.map((b) => b.group))].map((k) => {
      const header = allBills.find((b) => b.group === k && b.kind === 'H');
      const details = allBills.filter((b) => b.group === k && b.kind === 'D');
      const sum = E.r2(details.reduce((t, b) => t + b.amount, 0));
      return {
        bill: allGroups.find((g) => g.key === k)?.label ?? k,
        lines: details.length, sum, header: header?.amount ?? 0,
        agree: Math.abs(sum - (header?.amount ?? 0)) < 0.005 ? 'agrees' : 'does not agree',
      };
    }),
  });

  return steps;
}

/* ------------------------------------------------------------ commission */

export function commissionTrace(args: {
  rows: any[];
  review: E.CommissionReviewRow[];
  types: Map<string, E.CommissionType>;
  bills: E.BillLine[];
  groups: { key: string; label: string; location: string }[];
}): Step[] {
  const { rows, review, types } = args;
  const steps: Step[] = [];

  steps.push({
    key: 'gather',
    title: 'Approved commission gathered by unit and kind',
    what: 'The file is one row per payment to an employee. Two people can be paid on the same '
      + 'unit for the same thing, so rows are gathered by the unit and the kind of commission '
      + 'and their payments added together. A unit that had both a renewal and an inspection '
      + 'gets a line for each. Only approved rows are read.',
    columns: [{ key: 'what', label: 'What' }, { key: 'count', label: 'Count', kind: 'num' }],
    rows: [
      { what: 'Approved rows read', count: rows.length },
      { what: 'Lines after gathering', count: review.length },
      { what: 'Units involved', count: new Set(review.map((r) => r.code)).size },
      { what: 'Paid out in total', count: E.r2(review.reduce((t, r) => t + r.paid, 0)) },
    ],
  });

  steps.push({
    key: 'types',
    title: 'What each kind of commission is charged back at',
    what: 'What Nova pays an employee and what the owner is charged are two different figures '
      + 'with two different rules. This is the second of them.',
    columns: [{ key: 'label', label: 'Kind' }, { key: 'rule', label: 'Charged back' },
      { key: 'verify', label: 'Queried when paid over' }],
    rows: [...types.values()].map((t) => ({
      label: t.label,
      rule: t.chargeMode === 'none' ? 'Nothing — it is not charged back'
        : t.chargeMode === 'fixed'
          ? `The amount entered on the line, or ${fmtMoney(t.fixedAmount ?? 0)} where none is`
          : t.chargeMode === 'percent'
            ? `${n4((t.percentOfRent ?? 0) * 100)}% of the rent, which has to be entered`
            : `${n4((t.percentOfRent ?? 0) * 100)}% of the rent when it is over `
              + `${fmtMoney(t.percentFloor ?? 0)}, otherwise the rent itself`,
      verify: t.verifyPaidOver === null ? '—' : fmtMoney(t.verifyPaidOver),
    })),
  });

  steps.push({
    key: 'review',
    title: 'Line by line',
    what: 'What was paid out, what the owner is charged, and anything worth a second look '
      + 'before it goes. Inspections are never charged back.',
    columns: [{ key: 'unit', label: 'Unit' }, { key: 'type', label: 'Kind' },
      { key: 'property', label: 'Property' },
      { key: 'paid', label: 'Paid out', kind: 'money' },
      { key: 'rent', label: 'Rent entered', kind: 'money' },
      { key: 'charge', label: 'Charged back', kind: 'money' },
      { key: 'verify', label: 'Query' }],
    rows: review.map((r) => ({
      unit: r.unit ?? r.code, type: r.type, property: r.shortName ?? '—',
      paid: r.paid, rent: r.rentAmount, charge: r.charge,
      verify: r.verify ?? '', problem: r.chargeProblem,
    })),
    total: { label: 'Charged back',
      value: E.r2(review.filter((r) => (r.charge ?? 0) > 0 && r.typeCode !== 'INS')
        .reduce((t, r) => t + (r.charge ?? 0), 0)) },
  });

  const details = args.bills.filter((b) => b.kind === 'D');
  steps.push({
    key: 'bills',
    title: 'Onto the bills',
    what: 'Each charge goes to the bill for the group its property sits in. A line with no '
      + 'charge, or an inspection, does not appear.',
    columns: [{ key: 'group', label: 'Bill' }, { key: 'lines', label: 'Lines', kind: 'num' },
      { key: 'amount', label: 'Amount', kind: 'money' }],
    rows: args.groups.map((g) => ({
      group: g.label,
      lines: details.filter((b) => b.group === g.key).length,
      amount: E.r2(details.filter((b) => b.group === g.key).reduce((t, b) => t + b.amount, 0)),
    })).filter((r) => r.lines > 0),
    total: { label: 'Commission bills', value: E.r2(details.reduce((t, b) => t + b.amount, 0)) },
  });

  return steps;
}
