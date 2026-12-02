/**
 * Regular payroll on the approval page, person by person the way the approver reviewed it in Fingercheck
 * (owner, Nov 24 2026): each person's hours and amount by pay type, and their time card day by
 * day (in, out, job, hours), with totals by pay type for everyone. It stands in for the two reports
 * he used to read, Fingercheck's Weekly Time Card and its Payroll Preview Register.
 *
 * Before the payroll is processed the pay types come from the time card (the paid hours, priced
 * as the estimate prices them: worked and time-off hours at the Base rate in effect that day, half
 * again on overtime, gas at its own amount). Whatever the person's gross has beyond the time card
 * was typed in at Payroll Entry or came from an expense request, which Fingercheck's API does not
 * give (its support, Nov 24 2026). It is said as its own line, worked out from the gap itself:
 * whole quarter hours at 1.5 × their Base rate is on-call (owner: Javier Selby's register was
 * about $1,800 over his time card, all of it on-call and the employer tax on it).
 *
 * Once processed, the pay types are the checks' own lines, on-call with its date and job.
 *
 * Pure (no database), so scripts/test-approval-paytypes.mts can feed it a run and check it.
 * Every amount is integer cents. Names, departments, jobs, times, hours and money only: no ids,
 * employee numbers, addresses, photos or notes reach the page.
 */

import { rateBook, paidHoursOf, isOnCallCode } from '@/lib/fingercheck-inputs';
import { pairDay, toPunch, earningName, type TcPunch } from '@/lib/payroll-timecard';
import { deptPortfolio } from '@/lib/payroll-approval-breakdown';

/** One pay type on a person's pay: Regular 1, Overtime 2, Gas reimbursement, On-call... */
export type PayTypeLine = { name: string; hours: number; amount: number };

/** What the person's gross has beyond their time card, and what it looks like. */
export type NotOnCard = {
  /** on_call: whole quarter hours at 1.5 × Base. at_rate: hours at their Base rate. other: a flat amount.
      held: less than the time card (hours taken off, or held for a later payroll). */
  kind: 'on_call' | 'at_rate' | 'other' | 'held';
  amount: number;
  /** The hours it comes to, and the hourly figure, when it is hours. */
  hours: number | null; rate: number | null;
};

export type TimeCardDay = {
  date: string;
  /** In and out pairs as the clock has them: "8:09 AM", job and department codes, hours. */
  punches: { in: string | null; out: string | null; job: string | null; department: string | null; hours: number | null }[];
  /** The day's pay, by pay type, as Fingercheck pays it. */
  paid: PayTypeLine[];
};

/**
 * One pay type held against the time card: the hours the time card has for it, and the hours and
 * amount actually paid (the register's line items, or the checks). Where they differ it says how.
 */
export type PayCompare = { name: string; cardHours: number; hours: number; amount: number;
  differs: boolean; note: string | null;
  /** Cents of this pay type that the time card does not account for (0 where it does). */
  extra: number };

export type PersonPayTypes = {
  key: string;
  employee: string;
  portfolio: string;
  /** The department most of their pay sits in, in words; others are said after it. */
  department: string;
  /** Where the pay types come from: the register's line items (the PDF), the processed checks, or,
      with neither, the time card priced at each person's rate. */
  source: 'register' | 'checks' | 'time card';
  /** Their pay by pay type, from `source`. */
  lines: PayTypeLine[];
  /** Register or checks: each pay type against the time card's hours for it. Null when priced from the time card. */
  compare: PayCompare[] | null;
  /** Cents of their gross the time card does not account for: exact from the register or checks, else read from the gap. */
  extra: number;
  /** Cents: the pay types above, added up. */
  listed: number;
  /** Before processing: what the gross has beyond the time card, when it is more than rounding. */
  notOnCard: NotOnCard | null;
  /** Cents left over that are only rounding (Fingercheck rounds each line; the portal rounds each line too). */
  rounding: number;
  /** On-call on the checks, with when and where, once processed. */
  onCall: { date: string; job: string | null; hours: number; amount: number }[];
  gross: number; erTax: number; cost: number;
  hours: number;
  days: TimeCardDay[];
};

export type PayTypeTotals = {
  /** Every pay type across everyone, plus the lines not on any time card. */
  lines: PayTypeLine[];
  /** The time card's hours for each pay type, everyone together, to set beside them. */
  cardHours: Record<string, number>;
  gross: number; erTax: number; cost: number; hours: number;
};

const s = (v: unknown) => (v == null ? '' : String(v).trim());
const num = (v: unknown) => { const n = Number(String(v ?? '').replace(/[$,\s]/g, '')); return Number.isFinite(n) ? n : 0; };
const cents = (n: number) => Math.round(n * 100);
const r2 = (n: number) => Math.round(n * 100) / 100;
const day = (v: unknown) => s(v).slice(0, 10);
const numKey = (v: unknown) => s(v).replace(/^0+(?=\d)/, '');

const WORKED = new Set(['RG1', 'RG2', 'OT1', 'OT2']);
const OVERTIME = new Set(['OT1', 'OT2']);
const AT_BASE = new Set(['PTO', 'SK', 'HO']);

/** A pay type in the words Fingercheck's own reports use. */
export function payTypeName(code: unknown, description?: unknown): string {
  const c = s(code).toUpperCase();
  if (c === 'GAS') return 'Gas reimbursement';
  if (isOnCallCode(c)) return 'On-call';
  if (c === 'SA' || c === 'SAL') return 'Salary';
  const named = earningName(c);
  return named !== c ? named : (s(description) || c || 'Other pay');
}

/* The order the reports list them in: regular, overtime, time off, then the rest. */
const ORDER = ['Salary', 'Regular 1', 'Regular 2', 'Overtime 1', 'Overtime 2', 'Paid time off', 'Sick', 'Holiday', 'On-call', 'Gas reimbursement'];
const rank = (name: string) => { const i = ORDER.indexOf(name); return i < 0 ? ORDER.length : i; };
const byOrder = (a: PayTypeLine, b: PayTypeLine) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name);

/** "2026-11-10T08:09:00" (Fingercheck's local time, no zone) → "8:09 AM". Read as written, never shifted. */
export function clock(t: string | null | undefined): string | null {
  const m = /T(\d{2}):(\d{2})/.exec(s(t));
  if (!m) return null;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Adds a line into a list by name: cents, and hours as they are (rounded once, when shown: `hundredths`). */
function addLine(list: PayTypeLine[], name: string, hours: number, amount: number) {
  const cur = list.find((l) => l.name === name);
  if (cur) { cur.hours += hours; cur.amount += amount; }
  else list.push({ name, hours, amount });
}

/**
 * What a gap between a person's gross and their time card looks like, from the gap alone. Whole
 * quarter hours at 1.5 × the Base rate is on-call (paid from an approved expense request, never from
 * a punch); at the Base rate it is hours typed in (a holiday, hours from another period); anything
 * else is a flat amount. Allows a cent per line either way, as both sides round each line.
 */
export function readGap(gap: number, rate: number | null, lines: number): { notOnCard: NotOnCard | null; rounding: number } {
  const room = Math.max(10, lines);
  if (Math.abs(gap) <= room) return { notOnCard: null, rounding: gap };
  if (gap < 0) return { notOnCard: { kind: 'held', amount: gap, hours: null, rate: null }, rounding: 0 };
  if (rate && rate > 0) {
    for (const [kind, per] of [['on_call', rate * 1.5], ['at_rate', rate]] as const) {
      const hours = Math.round((gap / 100 / per) * 4) / 4;
      if (!hours) continue;
      const amount = cents(hours * per);
      if (Math.abs(gap - amount) <= room) return { notOnCard: { kind, amount, hours, rate: r2(per) }, rounding: gap - amount };
    }
  }
  return { notOnCard: { kind: 'other', amount: gap, hours: null, rate: null }, rounding: 0 };
}

export function approvalPayTypes(input: {
  /** Fingercheck's pay per person and department (fc.people): gross and employer tax, in dollars. */
  people: { employee: string; number: string; department: string; gross: number; erTax: number }[];
  /** The run's latest Fingercheck read: employees, paid hours, punches, rates, and check details once processed. */
  data: Record<string, any[]>;
  /** Department code → its name. */
  departments: Map<string, string>;
  /** Who is left out (contractors, under Contracting), by name as fc.people writes it. */
  leaveOut: Set<string>;
  /** True once the payroll is processed: the pay types are the checks' own. */
  fromChecks: boolean;
  periodEnd: string;
  /** The Payroll Preview Register's line items by employee number (lib/register-lines), when loaded. */
  registerLines?: Map<string, { name: string; hours: number; rate: number; amount: number }[]>;
}): { people: PersonPayTypes[]; totals: PayTypeTotals } {
  const data = input.data ?? {};
  const rateOn = rateBook(data);
  const byNumber = new Map<string, any>((data.employees ?? []).map((e: any) => [numKey(e.EmployeeNumber), e]));
  const paid = paidHoursOf(data);
  const deptName = (code: string) => input.departments.get(code) ?? code;

  /* One person, all their departments together: the department most of their pay sits in leads. */
  const grouped = new Map<string, { employee: string; number: string; depts: Map<string, number>; gross: number; erTax: number }>();
  for (const p of input.people ?? []) {
    if (input.leaveOut.has(s(p.employee))) continue;
    const k = numKey(p.number) || s(p.employee);
    const cur = grouped.get(k) ?? { employee: s(p.employee), number: s(p.number), depts: new Map(), gross: 0, erTax: 0 };
    cur.gross += cents(num(p.gross)); cur.erTax += cents(num(p.erTax));
    cur.depts.set(s(p.department), (cur.depts.get(s(p.department)) ?? 0) + cents(num(p.gross)));
    grouped.set(k, cur);
  }

  const out: PersonPayTypes[] = [];
  const totalsCard: Record<string, number> = {};
  let i = 0;
  for (const g of grouped.values()) {
    const e = byNumber.get(numKey(g.number));
    const id = e ? String(e.EmployeeID) : null;
    const mine = (r: any) => (id != null && String(r?.EmployeeID) === id) || (g.number && numKey(r?.EmployeeNumber) === numKey(g.number));
    const depts = [...g.depts.entries()].sort((a, b) => b[1] - a[1]).map(([d]) => d);
    const lead = depts[0] ?? s(e?.CostCenter1);

    const lines: PayTypeLine[] = [];
    const card: PayTypeLine[] = [];
    const daysPaid = new Map<string, PayTypeLine[]>();
    const onCall: PersonPayTypes['onCall'] = [];
    let rows = 0;

    if (input.fromChecks) {
      /* The checks' own earning lines: exact, on-call included, with its date and job. */
      for (const d of (data.check_details ?? []).filter((x: any) => x.RecordType === 'E' && mine(x))) {
        const code = s(d.Code).toUpperCase();
        const amount = cents(num(d.Amount));
        const hours = num(d.Hours);
        addLine(lines, payTypeName(code, d.Description), hours, amount);
        rows += 1;
        if (isOnCallCode(code)) onCall.push({ date: day(d.ChargeDate), job: s(d.JobCode) || null, hours: r2(hours), amount });
      }
    }
    /* Salaried: paid a salary whatever they punch, so their punched hours are paid nothing by the hour,
       as Fingercheck's own time card shows them ($0.00). Their Base rate is the salary for the period, so a
       Base no hourly rate comes near is read as a salary too (owner, Nov 24 2026: Alvaro Dumont punches on
       a $2,000 salary, and his 71 hours at $2,000 an hour showed as $140,366.60 not paid). */
    const base = id != null ? rateOn(id, input.periodEnd) : null;
    const salaried = s(e?.PayType).toLowerCase().startsWith('sal') || (base ?? 0) > SALARY_FLOOR;
    const regLines = input.registerLines?.get(numKey(g.number)) ?? null;
    const source: PersonPayTypes['source'] = input.fromChecks ? 'checks' : regLines?.length ? 'register' : 'time card';
    if (source === 'register') {
      for (const l of regLines!) { addLine(lines, l.name, num(l.hours), Math.round(num(l.amount))); rows += 1; }
    }
    /* The time card's pay, line by line and day by day: shown under each day always, and as the pay
       types themselves when there is neither register nor checks. Priced as the estimate prices hourly pay. */
    for (const p of paid.filter(mine)) {
      const code = s(p.EarningCode).toUpperCase();
      const hours = num(p.Hours);
      let amount: number;
      if (salaried && (WORKED.has(code) || AT_BASE.has(code))) amount = 0;
      else if (WORKED.has(code) || AT_BASE.has(code)) {
        const rate = (id != null ? rateOn(id, day(p.DateWorked)) : null) ?? num(p.Rate);
        amount = cents(hours * rate * (OVERTIME.has(code) ? 1.5 : 1));
      } else {
        amount = cents(num(p.Amount) || hours * num(p.Rate));
      }
      const name = payTypeName(code, p.EarningDescription);
      const list = daysPaid.get(day(p.DateWorked)) ?? [];
      addLine(list, name, hours, amount);
      daysPaid.set(day(p.DateWorked), list);
      addLine(card, name, hours, amount);
      if (source === 'time card') { addLine(lines, name, hours, amount); rows += 1; }
    }

    if (source === 'time card' && salaried && !lines.some((l) => l.amount)) {
      addLine(lines, 'Salary', 0, g.gross - lines.reduce((t, l) => t + l.amount, 0)); rows += 1;
    }
    lines.sort(byOrder);
    const listed = lines.reduce((t, l) => t + l.amount, 0);
    const gap = g.gross - listed;
    const read = source !== 'time card' ? { notOnCard: null, rounding: gap } : readGap(gap, salaried ? null : base, rows);
    const compare = source === 'time card' ? null : compareToCard(lines, card, salaried);
    const extra = compare ? compare.reduce((t, c) => t + c.extra, 0)
      : read.notOnCard && read.notOnCard.kind !== 'held' ? read.notOnCard.amount : 0;

    /* The time card, day by day: each in and out as the clock has it, and the day's pay. */
    const punches = (data.raw_punches ?? []).filter(mine).map(toPunch).filter(Boolean) as TcPunch[];
    const dates = [...new Set([...punches.map((p) => p.date), ...daysPaid.keys()])].sort();
    const days: TimeCardDay[] = dates.map((date) => ({
      date,
      punches: pairDay(punches.filter((p) => p.date === date)).pairs.map((pr) => ({
        in: clock(pr.in?.time), out: clock(pr.out?.time),
        job: pr.in?.job ?? pr.out?.job ?? null, department: pr.in?.department ?? pr.out?.department ?? null, hours: pr.hours,
      })),
      paid: hundredths((daysPaid.get(date) ?? []).sort(byOrder)),
    }));

    out.push({
      key: `p${i++}`, employee: g.employee, portfolio: deptPortfolio(lead),
      department: [deptName(lead), ...depts.slice(1).map(deptName)].filter(Boolean).join(', '),
      source, lines: hundredths(lines), compare, extra, listed, notOnCard: read.notOnCard, rounding: read.rounding, onCall,
      gross: g.gross, erTax: g.erTax, cost: g.gross + g.erTax,
      hours: r2(workedHours(lines) + (read.notOnCard?.hours ?? 0)),
      days,
    });
    for (const c of card) totalsCard[c.name] = (totalsCard[c.name] ?? 0) + c.hours;
  }
  out.sort((a, b) => a.portfolio.localeCompare(b.portfolio) || a.department.localeCompare(b.department) || a.employee.localeCompare(b.employee));

  const totals: PayTypeTotals = { lines: [], gross: 0, erTax: 0, cost: 0, hours: 0,
    cardHours: Object.fromEntries(Object.entries(totalsCard).map(([k, h]) => [k, r2(h)])) };
  for (const p of out) {
    for (const l of p.lines) addLine(totals.lines, l.name, l.hours, l.amount);
    if (p.notOnCard) addLine(totals.lines, notOnCardName(p.notOnCard), p.notOnCard.hours ?? 0, p.notOnCard.amount);
    if (p.rounding) addLine(totals.lines, 'Rounding', 0, p.rounding);
    totals.gross += p.gross; totals.erTax += p.erTax; totals.cost += p.cost;
  }
  totals.lines.sort((a, b) => (a.name === 'Rounding' ? 1 : b.name === 'Rounding' ? -1 : byOrder(a, b)));
  totals.lines = hundredths(totals.lines);
  totals.hours = r2(out.reduce((t, p) => t + p.hours, 0));
  return { people: out, totals };
}

/** A Base rate above this is a salary for the period, not an hourly rate. */
const SALARY_FLOOR = 250;

/**
 * Each pay type paid, against the time card's hours for the same pay type. Gas is left out of the
 * differences: it is paid on the hours worked, so it follows them.
 */
export function compareToCard(lines: PayTypeLine[], card: PayTypeLine[], salaried: boolean): PayCompare[] {
  const names = [...new Set([...lines.map((l) => l.name), ...card.map((c) => c.name)])];
  const h = (n: number) => `${r2(n).toFixed(2)} h`;
  return names.map((name) => {
    const l = lines.find((x) => x.name === name);
    const c = card.find((x) => x.name === name);
    const hours = l?.hours ?? 0, amount = l?.amount ?? 0, cardHours = c?.hours ?? 0;
    const row: PayCompare = { name, cardHours: r2(cardHours), hours: r2(hours), amount, differs: false, note: null, extra: 0 };
    if (name === 'Gas reimbursement') return row;
    if (!l && cardHours > 0.005) {
      row.differs = !salaried;
      row.note = salaried ? 'Punched, but paid by salary, not by the hour' : `${h(cardHours)} on the time card, not paid this payroll`;
    } else if (l && cardHours <= 0.005 && amount) {
      row.differs = true;
      row.extra = amount;
      row.note = name === 'On-call' ? `Not on the time card: ${h(hours)} of on-call from expense requests`
        : hours > 0.005 ? `Not on the time card: ${h(hours)} typed in at Payroll Entry`
        : name === 'Salary' ? 'Salary, not from the time card'
        : 'A flat amount, not from the time card';
      // A salary is never on a time card: it is expected, not a difference.
      if (name === 'Salary') { row.differs = false; row.extra = 0; }
    } else if (l && Math.abs(hours - cardHours) > 0.01) {
      row.differs = true;
      if (hours > cardHours && hours > 0) row.extra = amount - Math.round(amount * (cardHours / hours));
      row.note = `${h(hours)} paid, ${h(cardHours)} on the time card`;
    }
    return row;
  }).sort((a, b) => byOrder(a as any, b as any));
}

const hundredths = (list: PayTypeLine[]) => list.map((l) => ({ ...l, hours: r2(l.hours) }));

/* Gas is paid on the hours worked: its hours are the same hours again, so a person's hours leave them out. */
const workedHours = (lines: PayTypeLine[]) => lines.filter((l) => l.name !== 'Gas reimbursement').reduce((t, l) => t + l.hours, 0);

/** The line a gap is shown as. */
export function notOnCardName(n: NotOnCard): string {
  return n.kind === 'on_call' ? 'On-call (not on the time card)'
    : n.kind === 'at_rate' ? 'Hours not on the time card'
    : n.kind === 'held' ? 'On the time card, not paid this payroll'
    : 'Paid outside the time card';
}
