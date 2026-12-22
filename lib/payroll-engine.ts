/**
 * The payroll calculation, as the workbook actually performs it.
 *
 * Everything here is a pure function of its inputs: the same run computed twice
 * gives the same answer, and a run computed months later with the rates that
 * were in force then still gives the answer it gave at the time. No dates are
 * read from the clock — the period supplies them.
 */

/* ------------------------------------------------------------------- types */

export type Rates = {
  employerTaxPct: number;      // 0.09
  managementFeePct: number;    // 0.15
  workersCompHourly: number;   // 1.00, contractors only
  otMultiplier: number;        // 1.5
  otThresholdHours: number;    // 40
  weekStartsOn: number;        // 0 = Sunday
};
/** The load a contractor hour carries: employer tax plus Nova's fee. */
export const combinedLoad = (r: Rates) => r.employerTaxPct + r.managementFeePct;

/**
 * A Fingercheck code and what it means.
 *
 * `rmUnit` is allowed to be empty: some codes are the property itself rather
 * than an apartment in it — general maintenance, a common area, a roof — and
 * that work is billed to the property with no unit against it.
 */
export type UnitRef = { code: string; rmUnit: string | null; shortName: string | null;
  /** Nova's own office: contractor hours here are never billed by themselves (see OfficeDecision). */
  office?: boolean };
/**
 * Who pays for a contractor's hours punched at Nova's own office, decided by a person with a note of
 * what the work was (owner, Dec 22 2026): the unit whose owner is billed, or null for Nova's own cost.
 */
export type OfficeDecision = { billAs: string | null; note: string };
export const officeKey = (l: { employee: string; date: string; code: string }) => `${l.employee}|${l.date}|${l.code}`;
/** A decision as the run keeps it (payroll_run_adjustments, kind `office_unit`). Null without its note. */
export function parseOfficeDecision(value: string | null | undefined): OfficeDecision | null {
  try {
    const v = JSON.parse(String(value ?? ''));
    const note = String(v?.note ?? '').trim();
    return note ? { billAs: String(v.billAs ?? '').trim() || null, note } : null;
  } catch { return null; }
}
export type PropertyRef = {
  shortName: string;
  payrollLocation: string | null;
  commissionLocation: string | null;
  units: number | null;
  maintenanceDept?: string | null;
  janitorDept?: string | null;
  securityDept?: string | null;
  addMaintenanceDept?: string | null;
};
export type LocationRef = { key: string; label: string; rmAccount: string | null };
export type Period = { startsOn: string; endsOn: string; processOn: string };

export type Punch = {
  employee: string;      // as Fingercheck writes it, "Last, First"
  date: string;          // yyyy-mm-dd
  code: string;          // the job code punched against
  item: string | null;   // "Gas" and the like
  hours: number;
  rate: number | null;   // the rate on the punch, used for Gas money
  /** The Base rate in effect on the day, when Fingercheck's API supplied it.
      It prices the line ahead of every other source, which is what lets a
      rise that lands mid-period price each day at its own rate. */
  effectiveRate?: number;
  /** Paid by 1099: no overtime premium is owed on the hour, so none is billed. */
  ten99?: boolean;
};

export type ContractorLine = {
  employee: string; date: string; code: string; readAs?: string | null;
  rmUnit: string | null; shortName: string | null; location: string | null;
  hours: number; split: number; effectiveHours: number;
  weekStart: string; weekHours: number;
  regular: number; overtime: number;
  /** Paid by 1099, so every hour here is straight time however long the week ran. */
  ten99: boolean;
  gas: number; regularPay: number; overtimePay: number; load: number; total: number;
  /** What the hour was billed at, and where that figure came from. */
  rate: number;
  rateSource: 'fingercheck' | 'entry' | 'time card' | 'list' | 'none';
  /** The straight-time rate the time card itself priced, when it differs. */
  cardRate: number | null;
  /** Punched at Nova's own office. */
  office?: boolean;
  /** Decided as work for Nova itself: paid, and billed to nobody. */
  novaCost?: boolean;
  problem: string | null;
};

export type BillLine = {
  group: string; kind: 'H' | 'D';
  accountName?: string; postDate?: string; billDate?: string;
  shortName?: string | null; gl?: string; unit?: string | null;
  amount: number; comment: string;
};
export type InvoiceLine = {
  account: string | null; date: string; chargeType: string;
  amount: number; comment: string; location: string | null;
};

/* --------------------------------------------------------------- utilities */

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** yyyy-mm-dd arithmetic that never touches a timezone. */
function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d) + days * 86400000;
  const x = new Date(t);
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}-${String(x.getUTCDate()).padStart(2, '0')}`;
}
function dayOfWeek(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();   // 0 = Sunday
}
/** The start of the overtime week a date falls in. */
export function weekStartOf(iso: string, weekStartsOn: number): string {
  const back = (dayOfWeek(iso) - weekStartsOn + 7) % 7;
  return addDays(iso, -back);
}

/**
 * Rounds a set of amounts to cents so that they still add up to the rounded
 * total. Without this every bill is a cent or two away from the figure it is
 * supposed to reconcile to, and Rent Manager rejects the import.
 *
 * The cents are handed to the lines with the largest discarded fraction first,
 * which is the standard largest-remainder rule and is what the workbook's
 * SORTN/FILTER pair was doing by hand.
 */
export function allocateCents(raw: number[]): number[] {
  const rounded = raw.map(r2);
  const target = r2(sum(raw));
  let diff = Math.round((target - sum(rounded)) * 100);
  if (diff === 0 || raw.length === 0) return rounded;

  const order = raw
    .map((v, i) => ({ i, frac: v * 100 - Math.floor(v * 100) }))
    .sort((a, b) => (diff > 0 ? b.frac - a.frac : a.frac - b.frac));

  const step = diff > 0 ? 0.01 : -0.01;
  let k = 0;
  while (diff !== 0 && order.length) {
    const idx = order[k % order.length].i;
    rounded[idx] = r2(rounded[idx] + step);
    diff -= diff > 0 ? 1 : -1;
    k += 1;
  }
  return rounded;
}

/* ------------------------------------------------- run 1: contractor labour */

export type ContractorInput = {
  punches: Punch[];
  rates: Rates;
  /** Fingercheck code -> unit and property. */
  units: Map<string, UnitRef>;
  properties: Map<string, PropertyRef>;
  /** Employee -> hourly rate. The kept list, a fallback of last resort. */
  employeeRates: Map<string, number>;
  /** The payroll entry: what Fingercheck will actually pay each contractor. */
  entries?: PayrollEntry[];
  /** Display name per employee, when Fingercheck writes "Last, First". */
  employeeNames: Map<string, string>;
  /** Manual per-line adjustments, keyed employee|date|code. */
  splits?: Map<string, number>;
  /* A code in the file that should be read as a different, known code — the
     fix for a punch entered against a code that does not exist. It is kept with
     the run, so the file and the audit still show what was actually typed. */
  codeAliases?: Map<string, string>;
  /** What was decided about hours at Nova's office, by officeKey. */
  officeDecisions?: Map<string, OfficeDecision>;
};

/** Names come with trailing spaces and odd casing; match on the shape of them. */
export const normName = (s: string) =>
  (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** One contractor's row in the Payroll Entry Earnings file. */
export type PayrollEntry = {
  employeeNumber: string;
  employee: string;
  baseRate: number;
  /** The hours Fingercheck will pay, by kind. */
  rg1: number; rg2: number; ot1: number; ot2: number;
  gas: number; pto: number; sick: number; holiday: number; other: number;
};

/**
 * What a contractor is actually paid an hour.
 *
 * Fingercheck prices the payroll from the Base Rate on the payroll entry, not
 * from the rate printed on the time card: a rise that takes effect mid-period
 * leaves the card showing the old figure while every hour is paid at the new
 * one. Billing from the card therefore under-bills, which is exactly what
 * happened to Javier Moran when $23 became $25 on 28 September.
 *
 * Matched on employee number, which both files carry and which does not change
 * when a name is spelt differently; the name is only a fallback.
 */
export function entryRates(entries: PayrollEntry[]) {
  const byNumber = new Map<string, PayrollEntry>();
  const byName = new Map<string, PayrollEntry>();
  for (const e of entries) {
    if (e.employeeNumber) byNumber.set(e.employeeNumber.trim(), e);
    if (e.employee) byName.set(normName(e.employee), e);
  }
  return {
    byNumber, byName,
    find(employee: string, employeeNumber?: string | null): PayrollEntry | null {
      const n = (employeeNumber ?? '').trim();
      return (n ? byNumber.get(n) : undefined) ?? byName.get(normName(employee)) ?? null;
    },
  };
}

/**
 * The straight-time rate the time card priced, kept for comparison only.
 *
 * Fingercheck writes the rate it paid on the punch, which on an overtime punch
 * is already multiplied — 37.50 where the rate is 25 — so the lowest figure on
 * the card is its straight-time rate. The run bills from the payroll entry
 * instead; this is what it is checked against.
 */
/** An on-call row in a punch file: never hours worked, never on the contractor back bill. */
export const isOnCallItem = (item: string | null | undefined) => /^(oc|on[- ]?call)$/i.test((item ?? '').trim());

export function ratesFromPunches(punches: Punch[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of punches) {
    if ((p.item ?? '').trim().toLowerCase() === 'gas' || isOnCallItem(p.item)) continue;
    if (!p.employee || !p.rate || p.rate <= 0) continue;
    const cur = out.get(p.employee);
    if (cur === undefined || p.rate < cur) out.set(p.employee, p.rate);
  }
  return out;
}

export function computeContractorLines(input: ContractorInput): ContractorLine[] {
  const { punches, rates, units, properties } = input;
  const cardRates = ratesFromPunches(punches);
  const entries = entryRates(input.entries ?? []);

  /* The number against each name in the punch file, so the entry file can be
     matched on it rather than on spelling. */
  const numberOf = new Map<string, string>();
  for (const p of punches) {
    if (p.employee && (p as any).employeeNumber) {
      numberOf.set(p.employee, String((p as any).employeeNumber));
    }
  }

  /* The rate every hour is billed at: the payroll entry first, the time card
     only when the entry has no row for them — which the run's checks hold the
     export over — and the kept list last of all. */
  const rateOf = new Map<string, { rate: number; source: ContractorLine['rateSource'] }>();
  for (const emp of new Set(punches.map((p) => p.employee).filter(Boolean))) {
    const hit = entries.find(emp, numberOf.get(emp));
    if (hit && hit.baseRate > 0) { rateOf.set(emp, { rate: hit.baseRate, source: 'entry' }); continue; }
    const card = cardRates.get(emp);
    if (card) { rateOf.set(emp, { rate: card, source: 'time card' }); continue; }
    const listed = input.employeeRates.get(emp);
    rateOf.set(emp, listed ? { rate: listed, source: 'list' } : { rate: 0, source: 'none' });
  }
  const splits = input.splits ?? new Map();
  const aliases = input.codeAliases ?? new Map<string, string>();

  const isGas = (p: Punch) => (p.item ?? '').trim().toLowerCase() === 'gas';
  /* On-call is never on the contractor back bill (owner, Nov 2026): Nova never pays it, the owner
     does, through the property's department. A row of it in a punch file is not hours worked. */
  const isOnCall = (p: Punch) => isOnCallItem(p.item);

  // Work punches collapse to one line per employee, date and code. The workbook
  // kept one line per punch and then summed the same total onto each of them,
  // which is why it needed a "Duplicate" column to cancel the copies out.
  const byKey = new Map<string, { employee: string; date: string; code: string; hours: number;
    effectiveRate?: number; ten99: boolean }>();
  for (const p of punches) {
    if (isGas(p) || isOnCall(p) || !p.employee || !p.code) continue;
    const eff = p.effectiveRate && p.effectiveRate > 0 ? p.effectiveRate : undefined;
    const key = `${p.employee}|${p.date}|${p.code}${eff ? `|${eff}` : ''}`;
    const cur = byKey.get(key);
    if (cur) cur.hours += p.hours ?? 0;
    else byKey.set(key, { employee: p.employee, date: p.date, code: p.code,
      hours: p.hours ?? 0, effectiveRate: eff, ten99: p.ten99 === true });
  }

  // Gas is paid as money against an employee and a day, with no job code of its
  // own, so it is shared over that day's work in proportion to hours.
  const gasByDay = new Map<string, number>();
  const hoursByDay = new Map<string, number>();
  for (const p of punches) {
    if (!p.employee) continue;
    const dk = `${p.employee}|${p.date}`;
    if (isGas(p)) {
      gasByDay.set(dk, (gasByDay.get(dk) ?? 0) + (p.rate ?? 0) * (p.hours ?? 0));
    }
  }
  for (const l of byKey.values()) {
    const dk = `${l.employee}|${l.date}`;
    hoursByDay.set(dk, (hoursByDay.get(dk) ?? 0) + l.hours);
  }
  /* Gas dated on a day the person has no hours — a flat amount filed under the check's
     own date, say — has no day's work to ride on. It was paid, so it is billed: shared
     over all of that person's hours in the run instead. It used to be left off the bill. */
  const looseGas = new Map<string, number>();
  for (const [dk, amount] of gasByDay) {
    if ((hoursByDay.get(dk) ?? 0) > 0) continue;
    const emp = dk.slice(0, dk.lastIndexOf('|'));
    looseGas.set(emp, (looseGas.get(emp) ?? 0) + amount);
  }
  const hoursByEmployee = new Map<string, number>();
  for (const l of byKey.values()) hoursByEmployee.set(l.employee, (hoursByEmployee.get(l.employee) ?? 0) + l.hours);

  // Overtime is a weekly total, apportioned back over the week's job codes in
  // proportion to hours — so no single owner carries the whole premium.
  const weekHours = new Map<string, number>();
  const prelim = [...byKey.values()].map((l) => {
    const split = splits.get(`${l.employee}|${l.date}|${l.code}`) ?? 1;
    const effectiveHours = split > 1 ? l.hours / split : l.hours;
    const weekStart = weekStartOf(l.date, rates.weekStartsOn);
    const wk = `${l.employee}|${weekStart}`;
    weekHours.set(wk, (weekHours.get(wk) ?? 0) + effectiveHours);
    return { ...l, split, effectiveHours, weekStart, wk };
  });

  const lines: ContractorLine[] = prelim.map((l) => {
    const wh = weekHours.get(l.wk) ?? 0;
    /* A 1099 contractor is owed no overtime and Fingercheck pays them none — their weeks
       run well past forty on straight time, with no overtime code on the card at all. The
       premium here is worked out from the week's hours rather than from those codes, so
       without this an owner was billed a premium that Nova never paid out. */
    const share = l.ten99 ? 1 : wh === 0 ? 0 : Math.min(1, rates.otThresholdHours / wh);
    const regular = l.effectiveHours * share;
    const overtime = l.effectiveHours * Math.max(0, 1 - share);

    const dk = `${l.employee}|${l.date}`;
    const dayHours = hoursByDay.get(dk) ?? 0;
    const empHours = hoursByEmployee.get(l.employee) ?? 0;
    const gas = (dayHours === 0 ? 0 : (gasByDay.get(dk) ?? 0) * (l.hours / dayHours))
      + (empHours === 0 ? 0 : (looseGas.get(l.employee) ?? 0) * (l.hours / empHours));

    const resolved: { rate: number; source: ContractorLine['rateSource'] } =
      (l as any).effectiveRate
        ? { rate: (l as any).effectiveRate, source: 'fingercheck' }
        : rateOf.get(l.employee) ?? { rate: 0, source: 'none' };
    const rate = resolved.rate;
    const card = cardRates.get(l.employee) ?? null;
    const regularPay = regular * rate;
    const overtimePay = overtime * rate * rates.otMultiplier;
    /* Nova's office is a unit at an owner's property, so its code used to bill that owner like an
       apartment (owner, Dec 22 2026). Hours there wait for a decision; the run-wide "read it as"
       does not answer for them, because it carries no note of what the work was. */
    const aliased = aliases.get(l.code) ?? l.code;
    const isOffice = (c: string) => Boolean(units.get(c.trim().toLowerCase())?.office);
    const office = isOffice(l.code) || isOffice(aliased);
    const decision = office ? input.officeDecisions?.get(officeKey(l)) : undefined;
    const novaCost = Boolean(decision && !decision.billAs);

    const load = novaCost ? 0 : (gas + regularPay + overtimePay) * combinedLoad(rates)
               + (regular + overtime) * rates.workersCompHourly;

    const readAs = office ? (decision?.billAs ?? l.code) : aliased;
    const unit = units.get(readAs.trim().toLowerCase());
    const shortName = novaCost ? null : unit?.shortName ?? null;
    const prop = shortName ? properties.get(shortName) : undefined;

    /* What stops a line is a code nobody can place, not a code with no unit
       against it: work on the building rather than in an apartment is billed
       to the property, with the account that says so. */
    let problem: string | null = null;
    if (!l.code) problem = `${l.employee} worked ${l.hours} hours on ${l.date} with no code `
      + `on the punch, so there is nothing to bill it to`;
    else if (!rate) problem = `No hourly rate for ${l.employee} — no punch in this run carries one`;
    else if (novaCost) problem = null;
    else if (office && (!decision || unit?.office)) problem = `${l.employee} punched ${r2(l.hours)} hours on ${l.date} at `
      + 'Nova’s own office, which is not billed to an owner. Say what the work was and who pays for it';
    else if (!unit) problem = `Code ${readAs} is not on the codes and units list`;
    else if (!shortName) problem = `Code ${readAs} has no property`;
    else if (!prop) problem = `Property ${shortName} is not on the properties list`;
    else if (!prop.payrollLocation) problem = `Property ${shortName} has no payroll location`;

    return {
      employee: l.employee, date: l.date, code: l.code,
      readAs: readAs === l.code ? null : readAs,
      rmUnit: novaCost ? null : unit?.rmUnit ?? null, shortName, location: prop?.payrollLocation ?? null,
      hours: l.hours, split: l.split, effectiveHours: l.effectiveHours,
      weekStart: l.weekStart, weekHours: wh, ten99: l.ten99,
      regular, overtime, gas, regularPay, overtimePay, load,
      rate, rateSource: resolved.source,
      // Only worth saying when the two disagree; otherwise it is noise.
      cardRate: card !== null && Math.abs(card - rate) > 0.0001 ? card : null,
      total: novaCost ? 0 : r2(gas + regularPay + overtimePay + load),
      ...(office ? { office, novaCost } : {}),
      problem,
    };
  });

  lines.sort((a, b) => a.employee.localeCompare(b.employee)
    || a.code.localeCompare(b.code) || a.date.localeCompare(b.date));
  return lines;
}

/**
 * Gas paid to someone with no hours anywhere in the run: there is no line to carry it,
 * so it cannot be billed and has to be said out loud.
 */
export function gasWithNoHours(punches: Punch[]): { employee: string; amount: number }[] {
  const isGas = (p: Punch) => (p.item ?? '').trim().toLowerCase() === 'gas';
  const gas = new Map<string, number>();
  const worked = new Set<string>();
  for (const p of punches) {
    if (!p.employee) continue;
    if (isGas(p)) gas.set(p.employee, (gas.get(p.employee) ?? 0) + (p.rate ?? 0) * (p.hours ?? 0));
    else if (p.code && (p.hours ?? 0) > 0 && !isOnCallItem(p.item)) worked.add(p.employee);
  }
  return [...gas.entries()].filter(([e, a]) => !worked.has(e) && Math.abs(a) > 0.004)
    .map(([employee, amount]) => ({ employee, amount: r2(amount) }));
}

/** One bill line per employee, property and code, inside each location's bill. */
export function contractorBills(
  lines: ContractorLine[], period: Period, groups: { key: string; location: string; label: string }[],
  displayName: (emp: string) => string,
  gl: { withUnit: string; withoutUnit: string } = { withUnit: '6057', withoutUnit: '5151' },
): { bills: BillLine[]; invoices: InvoiceLine[] } {
  const bills: BillLine[] = [];
  const invoices: InvoiceLine[] = [];

  for (const g of groups) {
    // A line with a problem is never billed; the run cannot export while one exists.
    const mine = lines.filter((l) => l.location === g.location && l.total !== 0 && !l.problem);
    const agg = new Map<string, { emp: string; prop: string | null; code: string; unit: string | null; amount: number; hours: number }>();
    for (const l of mine) {
      /* Office hours go on the bill under the unit they were decided to be for: the owner sees the
         unit worked, and days decided differently stay on lines of their own. */
      const code = l.office ? l.readAs ?? l.code : l.code;
      const k = `${l.employee}|${l.shortName}|${code}`;
      const cur = agg.get(k);
      if (cur) { cur.amount += l.total; cur.hours += l.hours; }
      else agg.set(k, { emp: l.employee, prop: l.shortName, code, unit: l.rmUnit, amount: l.total, hours: l.hours });
    }
    const rows = [...agg.values()].sort((a, b) => a.code.localeCompare(b.code));
    if (!rows.length) continue;

    const amounts = allocateCents(rows.map((r) => r.amount));
    const total = r2(sum(amounts));

    bills.push({ group: g.key, kind: 'H', accountName: 'Nova Realty Management',
      postDate: period.processOn, billDate: period.processOn, amount: total, comment: '' });

    rows.forEach((row, i) => {
      const who = displayName(row.emp);
      bills.push({
        group: g.key, kind: 'D', shortName: row.prop,
        gl: row.unit ? gl.withUnit : gl.withoutUnit, unit: row.unit,
        amount: amounts[i],
        comment: `${row.code}: ${who}: ${round4(row.hours)} Hours`,
      });
      invoices.push({
        account: null, date: period.processOn, chargeType: 'CNTRNG',
        amount: amounts[i], comment: `${row.code}: ${who}: ${round4(row.hours)}`,
        location: g.location,
      });
    });
  }
  return { bills, invoices };
}

/* ------------------------------------------------------------ tub bills */

export type TubBillInput = {
  orderId: number; unitCode: string; rmUnit: string | null; shortName: string | null;
  location: string | null; bill: number | null; comment: string; problem: string | null;
};

/**
 * Tubs, billed as the office has always billed them: one bill per location from Nova
 * Realty Management, a line per job against the unit at the back-billing rate, and a
 * "TUBS" charge in Nova South for each line. Flat amounts — the rate already is the
 * owner's price, so nothing is loaded on top.
 */
export function tubBills(
  lines: TubBillInput[], period: Period, groups: { key: string; location: string; label: string }[], gl: string,
): { bills: BillLine[]; invoices: InvoiceLine[] } {
  const bills: BillLine[] = [];
  const invoices: InvoiceLine[] = [];
  for (const g of groups) {
    const mine = lines.filter((l) => l.location === g.location && !l.problem && (l.bill ?? 0) > 0)
      .sort((a, b) => a.unitCode.localeCompare(b.unitCode) || a.orderId - b.orderId);
    if (!mine.length) continue;
    bills.push({ group: g.key, kind: 'H', accountName: 'Nova Realty Management',
      postDate: period.processOn, billDate: period.processOn, amount: r2(sum(mine.map((l) => l.bill!))), comment: '' });
    for (const l of mine) {
      bills.push({ group: g.key, kind: 'D', shortName: l.shortName, gl, unit: l.rmUnit, amount: r2(l.bill!), comment: l.comment });
      invoices.push({ account: null, date: period.processOn, chargeType: 'TUBS', amount: r2(l.bill!),
        comment: l.comment, location: g.location });
    }
  }
  return { bills, invoices };
}

/* ------------------------------------------------------------ paint bills */

export type PaintBillInput = TubBillInput;

/**
 * Unit paints (owner, Dec 8 2026), billed as the tubs are: one bill per location from Nova
 * Realty Management, a line per paint against the unit to 5203 Paint (Make Ready), and a
 * "PAINT" (Unit Turn Paint) charge in Nova South for each line. The amount is already the
 * owner's price (the painter's pay plus the up-charge), so nothing is loaded on top.
 */
export function paintBills(
  lines: PaintBillInput[], period: Period, groups: { key: string; location: string; label: string }[], gl: string,
): { bills: BillLine[]; invoices: InvoiceLine[] } {
  const bills: BillLine[] = [];
  const invoices: InvoiceLine[] = [];
  for (const g of groups) {
    const mine = lines.filter((l) => l.location === g.location && !l.problem && (l.bill ?? 0) > 0)
      .sort((a, b) => a.unitCode.localeCompare(b.unitCode) || a.orderId - b.orderId);
    if (!mine.length) continue;
    bills.push({ group: g.key, kind: 'H', accountName: 'Nova Realty Management',
      postDate: period.processOn, billDate: period.processOn, amount: r2(sum(mine.map((l) => l.bill!))), comment: '' });
    for (const l of mine) {
      bills.push({ group: g.key, kind: 'D', shortName: l.shortName, gl, unit: l.rmUnit, amount: r2(l.bill!), comment: l.comment });
      invoices.push({ account: null, date: period.processOn, chargeType: 'PAINT', amount: r2(l.bill!),
        comment: l.comment, location: g.location });
    }
  }
  return { bills, invoices };
}

const round4 = (n: number) => {
  const v = Math.round(n * 10000) / 10000;
  return Number.isInteger(v) ? String(v) : String(v);
};

/* --------------------------------------------- run 2: payroll and managers */

export type Department = {
  code: string; description: string | null;
  gross: number; erTax: number; total: number; wc: number;
};
export type ManagerPay = { name: string; gross: number; erTax: number; wc: number };
export type ManagerAssignment = { property: string; units: number; manager: string };
export type ManagerAllocation = ManagerAssignment & { wage: number; tax: number; comp: number };

/**
 * A manager's pay, split across the properties they look after in proportion to
 * units, to the exact cent.
 *
 * The cumulative form is what makes it exact: each property gets the difference
 * between the running total rounded at this row and at the row before, so the
 * rounding errors cancel rather than accumulate and the parts always add back
 * to the whole.
 */
export function allocateManagers(
  managers: ManagerPay[], assignments: ManagerAssignment[],
): ManagerAllocation[] {
  const unitsByManager = new Map<string, number>();
  for (const a of assignments) {
    unitsByManager.set(a.manager, (unitsByManager.get(a.manager) ?? 0) + a.units);
  }
  const pay = new Map(managers.map((m) => [m.name, m]));
  const cum = new Map<string, number>();

  return assignments.map((a) => {
    const tot = unitsByManager.get(a.manager) ?? 0;
    const p = pay.get(a.manager);
    const before = cum.get(a.manager) ?? 0;
    const after = before + a.units;
    cum.set(a.manager, after);
    const slice = (amount: number) =>
      tot === 0 || !p ? 0 : r2(amount * after / tot) - r2(amount * before / tot);
    return {
      ...a,
      wage: p ? slice(p.gross) : 0,
      tax: p ? slice(p.erTax) : 0,
      comp: p ? slice(p.wc) : 0,
    };
  });
}

export type PayrollGroupSpec = {
  key: string;
  label: string;          // "NS Department", "CRA Department", "SBM Department"
  location: string;       // payroll location the properties belong to
  departmentCode: string; // the base department whose cost spreads over the group
  useTradeDepartments?: boolean;   // SBM: each property also carries its trades
};

export type PayrollInput = {
  period: Period;
  groups: PayrollGroupSpec[];
  departments: Map<string, Department>;
  managers: ManagerPay[];
  assignments: ManagerAssignment[];
  properties: PropertyRef[];
  headMaintenancePerUnit: number;   // 1.00
  glWages: string; glTaxes: string; glWorkersComp: string;
  glSecurityWages: string;
};

type Draft = { shortName: string; gl: string; comment: string; raw: number };

export function computePayrollBills(input: PayrollInput): { bills: BillLine[]; drafts: Map<string, Draft[]> } {
  const { departments: dep, properties, period } = input;
  const alloc = allocateManagers(input.managers, input.assignments);
  const pmBy = (p: string, f: (a: ManagerAllocation) => number) =>
    alloc.filter((a) => a.property === p).reduce((s, a) => s + f(a), 0);

  // How many units each trade department covers, so its cost can be spread.
  const tradeUnits = new Map<string, number>();
  for (const p of properties) {
    for (const d of [p.maintenanceDept, p.janitorDept, p.securityDept, p.addMaintenanceDept]) {
      if (d) tradeUnits.set(d, (tradeUnits.get(d) ?? 0) + (p.units ?? 0));
    }
  }

  const bills: BillLine[] = [];
  const drafts = new Map<string, Draft[]>();

  for (const g of input.groups) {
    const mine = properties
      .filter((p) => p.payrollLocation === g.location && (p.units ?? 0) > 0)
      .sort((a, b) => a.shortName.localeCompare(b.shortName));
    if (!mine.length) continue;

    const divisor = mine.reduce((s, p) => s + (p.units ?? 0), 0);
    const base = dep.get(g.departmentCode);
    const rows: Draft[] = [];

    /** The share of a department figure this property carries. */
    const spread = (p: PropertyRef, pick: (d: Department) => number) => {
      const u = p.units ?? 0;
      let amount = base && divisor ? pick(base) / divisor * u : 0;
      if (g.useTradeDepartments) {
        for (const code of [p.maintenanceDept, p.janitorDept, p.addMaintenanceDept]) {
          if (!code) continue;
          const d = dep.get(code);
          const cover = tradeUnits.get(code) ?? 0;
          if (d && cover) amount += pick(d) / cover * u;
        }
      }
      return amount;
    };

    for (const p of mine) rows.push({ shortName: p.shortName, gl: input.glWages,
      comment: g.label, raw: spread(p, (d) => d.gross) });
    for (const p of mine) rows.push({ shortName: p.shortName, gl: input.glWages,
      comment: 'Property Manager', raw: pmBy(p.shortName, (a) => a.wage) });
    for (const p of mine) rows.push({ shortName: p.shortName, gl: input.glWages,
      comment: 'Head Maintenance', raw: (p.units ?? 0) * input.headMaintenancePerUnit });
    for (const p of mine) rows.push({ shortName: p.shortName, gl: input.glTaxes,
      comment: g.label, raw: spread(p, (d) => d.erTax) });
    for (const p of mine) rows.push({ shortName: p.shortName, gl: input.glTaxes,
      comment: 'Property Manager', raw: pmBy(p.shortName, (a) => a.tax) });
    for (const p of mine) rows.push({ shortName: p.shortName, gl: input.glWorkersComp,
      comment: 'Workers Comp', raw: spread(p, (d) => d.wc) + pmBy(p.shortName, (a) => a.comp) });

    // Security is its own department, its own account, and — unlike every other
    // line here — is spread from the department's TOTAL rather than its gross.
    for (const p of mine) {
      if (!p.securityDept) continue;
      const d = dep.get(p.securityDept);
      const cover = tradeUnits.get(p.securityDept) ?? 0;
      if (!d || !cover) continue;
      const u = p.units ?? 0;
      rows.push({ shortName: p.shortName, gl: input.glSecurityWages, comment: 'Security',
        raw: d.total / cover * u });
      rows.push({ shortName: p.shortName, gl: input.glWorkersComp, comment: 'Security Workers Comp',
        raw: d.wc / cover * u });
    }

    const live = rows.filter((r) => r.raw !== 0);
    const amounts = allocateCents(live.map((r) => r.raw));
    const total = r2(amounts.reduce((a, b) => a + b, 0));

    bills.push({ group: g.key, kind: 'H', accountName: 'Nova Realty Management',
      postDate: period.processOn, billDate: period.processOn, amount: total,
      comment: `Payroll ${usDate(period.startsOn)} - ${usDate(period.endsOn)}` });
    live.forEach((r, i) => bills.push({ group: g.key, kind: 'D', shortName: r.shortName,
      gl: r.gl, amount: amounts[i], comment: r.comment }));
    drafts.set(g.key, live);
  }
  return { bills, drafts };
}

export const usDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${m}/${d}/${y}`;
};

/* ----------------------------------------------------- run 3: commission */

export type CommissionType = {
  code: string; label: string;
  chargeMode: 'none' | 'fixed' | 'percent' | 'percent_above';
  fixedAmount: number | null; percentOfRent: number | null; percentFloor: number | null;
  needsRent: boolean; verifyPaidOver: number | null; bills: boolean;
};
export type CommissionRow = {
  employee: string; jobCode: string; code1: string; amount: number;
  sourceRow?: number;
};
export type CommissionReviewRow = {
  unit: string | null; code: string; type: string; typeCode: string;
  shortName: string | null; location: string | null;
  paid: number; rentAmount: number | null; note: string | null;
  charge: number | null; chargeProblem: string | null; verify: string | null;
  /* Set only when the job code itself does not lead to a billable unit — the one
     problem a "read it as this code" mapping can fix. A missing rent or a bad
     commission type is a chargeProblem without this, and is fixed on Review. */
  mappingProblem: string | null;
  who: string;
  /** The file's row numbers this line was built from (two agents on one unit and type are one line). */
  sourceRows: number[];
  /** Paid outside Fingercheck (by check from 1491) and never back-billed: Ivan Varga. */
  noBill: boolean;
};

/**
 * The same person however the name is written: "Ivan Varga", "Varga, Ivan",
 * "VARGA  IVAN". Whole words, every one of them — not a part of a name.
 */
export const personKey = (s: string) =>
  (s ?? '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');

/**
 * People whose commission is never charged back to an owner: an agent who is not on payroll, on
 * the commission schedule and paid by check from account 1491 out of Rent Manager, so nothing he is
 * paid is back-billed. The names are a server setting, PAYROLL_NEVER_BACK_BILLED (separated by ";"),
 * read when the review runs: they are real people's, and the code is public (Dec 2 2026).
 */
export const neverBackBilledNames = (): string[] => (process.env.PAYROLL_NEVER_BACK_BILLED ?? '')
  .split(';').map((s) => s.trim()).filter(Boolean);

/** A charge to an owner above this, on a type that is not a share of the rent, is worth a look. */
export const VERIFY_CHARGE_OVER = 50;

export function computeCommissionReview(
  rows: CommissionRow[],
  types: Map<string, CommissionType>,
  units: Map<string, UnitRef>,
  properties: Map<string, PropertyRef>,
  rentAmounts: Map<string, number | null>,     // keyed code|typeCode
  notes: Map<string, string>,                  // keyed code|typeCode  ("k" suppresses a flag)
  displayName: (e: string) => string,
  codeAliases: Map<string, string> = new Map(),
  neverBackBilled: string[] = neverBackBilledNames(),
): CommissionReviewRow[] {
  const noBill = new Set(neverBackBilled.map(personKey).filter(Boolean));
  const byKey = new Map<string, { code: string; typeCode: string; paid: number; who: string[]; noBill?: boolean; rows: number[] }>();
  for (const r of rows) {
    /* Someone never back-billed keeps a line of their own: merged into the unit's
       line, their pay would ride on another agent's charge to the owner. */
    const exempt = noBill.has(personKey(displayName(r.employee))) || noBill.has(personKey(r.employee));
    // A row missing its job code or its type is still money that was paid, so
    // it gets a line of its own rather than being merged into another unit's.
    const k = exempt ? `\u0000nobill|${r.jobCode}|${r.code1}|${personKey(r.employee)}`
      : r.jobCode && r.code1
      ? `${r.jobCode}|${r.code1}`
      : `\u0000row${r.sourceRow ?? byKey.size}`;
    const cur = byKey.get(k);
    const label = types.get(r.code1)?.label ?? r.code1;
    const who = `${displayName(r.employee)} - ${label} - $${r.amount}`;
    const at = r.sourceRow != null ? [r.sourceRow] : [];
    if (cur) { cur.paid += r.amount; cur.who.push(who); cur.rows.push(...at); }
    else byKey.set(k, { code: r.jobCode, typeCode: r.code1, paid: r.amount, who: [who], noBill: exempt, rows: at });
  }

  const out: CommissionReviewRow[] = [];
  for (const v of byKey.values()) {
    const t = types.get(v.typeCode);
    const readAs = codeAliases.get(v.code) ?? v.code;
    const unit = units.get(readAs.trim().toLowerCase());
    const shortName = unit?.shortName ?? null;
    const prop = shortName ? properties.get(shortName) : undefined;
    const rent = rentAmounts.get(`${v.code}|${v.typeCode}`) ?? null;
    const note = notes.get(`${v.code}|${v.typeCode}`) ?? null;

    /* Where the money goes, and whether it can go there at all. A row that
       would bill but has nowhere to bill to is a hard stop; a row that was
       never going to bill (an inspection, a nil charge) is worth saying out
       loud but can be waved through with a note of "k", as the workbook does. */
    let charge: number | null = null;
    let chargeProblem: string | null = null;
    let mappingProblem: string | null = null;
    if (!v.code) mappingProblem = 'No job code on the row, so there is no unit to charge';
    else if (!unit) mappingProblem = `Job code ${readAs} is not a unit on the listing`;
    else if (!shortName) mappingProblem = `Job code ${v.code} has no property`;
    else if (!prop) mappingProblem = `Property ${shortName} is not on the properties list`;
    else if (!prop.commissionLocation) mappingProblem = `Property ${shortName} has no commission location`;

    if (!v.typeCode) chargeProblem = 'No commission type on the row';
    else if (!t) chargeProblem = 'Check and fix commission type';
    else if (t.chargeMode === 'none') charge = 0;
    else if (t.chargeMode === 'fixed') charge = rent !== null ? rent : (t.fixedAmount ?? 0);
    else if (rent === null) chargeProblem = 'Rent not entered';
    else if (t.chargeMode === 'percent') charge = r2(rent * (t.percentOfRent ?? 0));
    else charge = rent > (t.percentFloor ?? 0) ? r2(rent * (t.percentOfRent ?? 0)) : rent;

    /* Never back-billed: paid, shown, and charged to nobody — whatever the type says,
       and with nothing left to fix on the row because nothing is going to an owner. */
    if (v.noBill) { charge = 0; chargeProblem = null; mappingProblem = null; }

    // Only a charge that was going to be billed makes the mapping a blocker.
    const wouldBill = charge !== null && charge > 0 && v.typeCode !== 'INS';
    if (mappingProblem) chargeProblem = chargeProblem ?? mappingProblem;

    let verify: string | null = chargeProblem;
    if (!verify && t?.verifyPaidOver !== null && t?.verifyPaidOver !== undefined
        && v.paid > t.verifyPaidOver) {
      verify = `Verify ${unit?.rmUnit ?? v.code} - ${t.label} paid $${v.paid.toFixed(2)}`;
    }
    /* A charge to the owner over $50 on a type that is a set amount, not a share of
       the rent, is flagged for a look. (A move-in or transfer is 45% of the rent and
       is over $50 by design, so it is not.) */
    if (!verify && wouldBill && t && t.chargeMode === 'fixed' && (charge ?? 0) > VERIFY_CHARGE_OVER) {
      verify = `Verify ${unit?.rmUnit ?? v.code} - ${t.label} charges the owner $${(charge ?? 0).toFixed(2)}`;
    }
    // "k" is the workbook's way of saying "looked at it, it is fine". It cannot
    // wave through a charge that would otherwise go unbilled.
    const hardStop = !!mappingProblem && wouldBill;
    if (note === 'k' && !hardStop) verify = null;

    out.push({
      unit: unit?.rmUnit ?? null, code: v.code, type: t?.label ?? v.typeCode, typeCode: v.typeCode,
      shortName, location: prop?.commissionLocation ?? null,
      paid: v.paid, rentAmount: rent,
      note: v.noBill ? (note ?? 'Paid by check from 1491; never back-billed') : note,
      charge, chargeProblem, verify, mappingProblem, who: v.who.join('\n'), sourceRows: v.rows,
      noBill: Boolean(v.noBill),
    });
  }
  out.sort((a, b) => (a.unit ?? '').localeCompare(b.unit ?? '') || a.type.localeCompare(b.type));
  return out;
}

export function commissionBills(
  review: CommissionReviewRow[], period: Period,
  groups: { key: string; location: string }[], gl: string,
): { bills: BillLine[]; invoices: InvoiceLine[] } {
  const bills: BillLine[] = [];
  const invoices: InvoiceLine[] = [];
  const billable = review.filter((r) => r.charge !== null && r.charge > 0 && r.typeCode !== 'INS');

  for (const g of groups) {
    const mine = billable.filter((r) => r.location === g.location)
      .sort((a, b) => (a.unit ?? '').localeCompare(b.unit ?? ''));
    if (!mine.length) continue;
    const total = r2(mine.reduce((s, r) => s + (r.charge ?? 0), 0));
    bills.push({ group: g.key, kind: 'H', accountName: 'Nova Realty Management',
      postDate: period.processOn, billDate: period.processOn, amount: total,
      comment: `Commission ${usDate(period.startsOn)} - ${usDate(period.endsOn)}` });
    for (const r of mine) {
      bills.push({ group: g.key, kind: 'D', shortName: r.shortName, gl, unit: r.unit,
        amount: r.charge ?? 0, comment: r.type });
    }
  }
  for (const r of billable) {
    invoices.push({ account: null, date: period.processOn, chargeType: 'Commi',
      amount: r.charge ?? 0, comment: `${r.type} ${r.unit ?? r.code}`, location: r.location });
  }
  return { bills, invoices };
}
