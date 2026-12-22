/**
 * The time-card review: what in a pulled period deserves a second look.
 *
 * These are the payroll-day checks, numbered as the run works through them (1–6), then
 * the standing ones kept alongside: a stale card rate, time off without a
 * request, gas, hours not going to payroll, Garden, and MyCTSavings.
 *
 * It only flags. A fix is made in Fingercheck and pulled again — the portal
 * never edits a punch. A flag can be marked reviewed with a note, keyed on
 * Fingercheck's own record id, so the review survives the next pull.
 *
 * Each check is one entry in RULES: a key, a title, what to fix, and a
 * function from the snapshot to the records it flags. A new rule is one more
 * entry.
 */

import { regularLines } from '@/lib/payroll-special-checks';
import { personName, teamLabel } from '@/lib/payroll-words';
import { dayWords } from '@/lib/dates';
import { fmtMoney } from '@/components/ui/format';

export type Flag = {
  /** What to do about this one, in Fingercheck — said on every line. Absent: the rule's fix. */
  todo?: string;
  /** Fingercheck's id for the record, or employee|day where the rule is about a day. */
  key: string;
  who: string;
  date: string | null;
  detail: string;
  /** Fingercheck's EmployeeID, for grouping by person. */
  emp?: string;
  /** The punch's time, 12-hour, when the flag is about one punch. */
  time?: string;
  /** The job (unit) code on the line. */
  job?: string;
  /** The same thing said without any money, for the reviewer. Absent: detail has none. */
  plain?: string;
  /** Not an exception yet: a shift still in progress. */
  quiet?: boolean;
};

export type TableRow = { key: string; cells: string[]; result: string; flagged: boolean };

export type Rule = {
  key: string;
  title: string;
  why: string;
  /** What to do about a flag, in Fingercheck — said in the reviewer's email. */
  fix: string;
  run: (s: Snapshot) => Flag[];
  /** Said on the page when the rule could not look at anything, and why. */
  note?: (s: Snapshot) => string | null;
  /** A rule shown as a table of every row, flagged or not. */
  table?: (s: Snapshot) => { columns: string[]; rows: TableRow[] };
  /** Whether it goes to the time-card reviewer. Rules about pay, rates and deductions are an admin's alone. */
  reviewer?: boolean;
  /**
   * The fields (lib/permissions/redact's names) a flag's `detail` reveals beyond its `plain`.
   * Someone missing one of them is shown the flag without them (stripExceptions).
   */
  reveals?: Array<'gross' | 'net' | 'rates' | 'gas' | 'erTax' | 'contractor' | 'commissions' | 'deductions' | 'gasEligible' | 'ctsPct'>;
  /** The same for the rule's table, by column. */
  tableReveals?: Record<number, Array<'gross' | 'net' | 'rates' | 'gas' | 'erTax' | 'contractor' | 'commissions' | 'deductions' | 'gasEligible' | 'ctsPct'>>;
};

export type CtSavingsEntry = { employee_id: string; status: 'enrolled' | 'opted_out' | 'not_eligible';
  contribution_pct: number | null; flat_amount: number | null; effective_date: string; entered_at: string };

export type Snapshot = { data: Record<string, any[]>; period_end: string;
  /** Job codes that belong to a dead property — Garden's units. */
  deadJobs?: Set<string>;
  /** Job codes on the codes-and-units list the bills use, lower-cased. */
  unitJobs?: Set<string>;
  /** Of those, the ones that are the property itself — a general job — and not a unit. */
  propertyJobs?: Set<string>;
  /** Of those, Nova's own office: not a unit it renovates, and not an owner's to pay for. */
  officeJobs?: Set<string>;
  /** The run's own code corrections: a punch's code → the code it is billed as. */
  aliases?: Map<string, string>;
  /** The per-person settings: always bill as this position. */
  billAs?: Map<string, string>;
  /** The per-person settings: may gas be paid ('yes' / 'no'; absent = not set). */
  gasEligible?: Map<string, string>;
  /** The working day and its grace, in minutes after midnight. */
  punchWindow?: { start: number; end: number; grace: number };
  /** The check this run pays. */
  checkDate?: string | null;
  /** The MyCTSavings deduction code and the roster's history. */
  ctsavings?: { code: string; roster: CtSavingsEntry[] };
  /** The Preview register's checks, when one is loaded: employee number and pay. */
  register?: { number: string; name: string; gross: number; erTax: number; deductions?: number }[];
  /** Today in New York. */
  today?: string;
  /** The New York day the data was pulled: a clock-in that day may have been still going at the pull. */
  pulledDay?: string;
  /** People left out of the early/late check. */
  offHoursExcluded?: Set<string>;
  /** This run's MyCTSavings export, participants matched to Fingercheck employees once confirmed. */
  ctsExport?: { uploaded: boolean; participants: { id: string; name: string; status: string;
    ratePct: number | null; employeeId: string | null }[] } };

/** Properties Nova no longer manages: their portal location, and Fingercheck department. */
export const DEAD_LOCATIONS = new Set(['GS']);
export const DEAD_DEPARTMENTS = new Set(['G']);   // Fingercheck's GARDEN

/** Fingercheck's position (cost center 2) codes the rules single out. */
const CONTRACTOR = 'contractor';
const SECURITY = new Set(['sec', 'security']);
/** The working day everyone's punches are held to: 8:00 AM to 5:00 PM. */
/** The working day and its grace, unless the run's dated settings say otherwise. */
export const PUNCH_WINDOW = { start: 8 * 60, end: 17 * 60, grace: 20 };
/** How far an edited punch may sit from the phone's original for the original to be set aside. */
export const EDITED_PUNCH_MINUTES = 30;
/** Overtime a person may work in a period before it is flagged. */
const OVERTIME_LIMIT_H = 5;

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const day = (s: unknown) => (s ? String(s).slice(0, 10) : '');
const clean = (s: unknown) => String(s ?? '').trim();
const low = (s: unknown) => clean(s).toLowerCase();
const hrs = (n: number) => `${n.toFixed(2)} h`;
/** A punch's time on a 12-hour clock: "2026-10-13T17:42:00" → "5:42 PM". */
const hhmm = (s: unknown) => {
  const m = /T(\d{2}):(\d{2})/.exec(clean(s));
  return m ? clock(+m[1] * 60 + +m[2]) : '';
};
const clock = (mins: number) => {
  const h = Math.floor(mins / 60) % 24, mm = mins % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const money = (n: number) => fmtMoney(n);
const usDay = (iso: string | null | undefined) => {
  const d = day(iso);
  return d ? `${d.slice(5, 7)}/${d.slice(8, 10)}` : '';
};
const WORKED = new Set(['RG1', 'RG2', 'OT1', 'OT2']);
const OVERTIME = new Set(['OT1', 'OT2']);
const TIME_OFF = new Set(['PTO', 'SK', 'HO']);
const isGas = (code: unknown) => low(code) === 'gas';
/** An earning code in words: no internal codes on the page. */
const EARNING: Record<string, string> = { RG1: 'Regular', RG2: 'Regular', OT1: 'Overtime', OT2: 'Overtime',
  PTO: 'Paid time off', SK: 'Sick', HO: 'Holiday', OC: 'On-call', GAS: 'Gas', SA: 'Salary' };
export const earning = (code: unknown) => EARNING[clean(code).toUpperCase()] ?? clean(code);

/* ----------------------------------------------------- shared lookups */

function lookups(s: Snapshot) {
  const employees = new Map<string, any>();
  for (const e of s.data.employees ?? []) employees.set(String(e.EmployeeID), e);
  const book = new Map<string, { start: string; rate: number }[]>();
  for (const r of [...(s.data.rates ?? []), ...(s.data.rates_by_start ?? [])]) {
    if (clean(r.RateCode).toLowerCase() !== 'base') continue;
    const list = book.get(String(r.EmployeeID)) ?? [];
    if (!list.some((x) => x.start === day(r.StartDate) && x.rate === num(r.Rate))) {
      list.push({ start: day(r.StartDate), rate: num(r.Rate) });
    }
    book.set(String(r.EmployeeID), list);
  }
  for (const l of book.values()) l.sort((a, b) => b.start.localeCompare(a.start));
  const rateOn = (id: unknown, d: string) =>
    book.get(String(id))?.find((x) => x.start <= d)?.rate ?? null;
  const nameOf = (id: unknown, fallback?: unknown) =>
    personName(employees.get(String(id))?.LastFirst ?? fallback ?? `employee ${id}`);
  const home = (id: unknown) => clean(employees.get(String(id))?.CostCenter1);
  const position = (id: unknown) => clean(employees.get(String(id))?.CostCenter2);
  const taxType = (id: unknown, fallback?: unknown) =>
    clean(employees.get(String(id))?.EETaxType ?? fallback);
  const deptDesc = new Map<string, string>((s.data.cost_centers_1 ?? []).map((c: any) => [clean(c.Code), clean(c.Description)]));
  /** A department in words: "SBM janitor (Nolan G)", "Nova South". */
  const team = (code: unknown) => teamLabel(clean(code), deptDesc.get(clean(code)));
  return { employees, rateOn, nameOf, home, position, taxType, team };
}

/** "Mon, Oct 26" (the year when not this year). The sentence is read by people; the item's key is its punch time. */
const weekday = (d: unknown) => {
  const x = day(d);
  return x ? dayWords(x, { weekday: true, year: false }) : '';
};

const paid = (s: Snapshot) => s.data.paid_hours ?? [];
const isContractor = (p: any) => low(p.cc2Code) === CONTRACTOR;
const is1099 = (taxType: unknown) => clean(taxType).toUpperCase().startsWith('NEC');

/** Each person's raw punches, oldest first; two on the same minute always in the same order. */
function punchesByEmployee(s: Snapshot) {
  const by = new Map<string, any[]>();
  const card = cardPunches(s);
  for (const p of s.data.raw_punches ?? []) {
    by.set(String(p.EmployeeID), [...(by.get(String(p.EmployeeID)) ?? []), p]);
  }
  // On a shared minute: in, then out, then the one with a job on it, then by how it was entered.
  // The order is settled by the data, so it does not move between pulls, and it is the order the
  // rules were judged in before it was settled — an in-punch of its own is still an open shift,
  // never closed by a punch that shares the minute of the next clock-in.
  const ord = (p: any) => [String(p.ActualTime ?? p.Date), isIn(p) ? '0' : '1',
    clean(p.JobPunch) ? '0' : '1', clean(p.EntryType), clean(p.JobPunch)].join('|');
  for (const [id, list] of by) {
    list.sort((a, b) => ord(a).localeCompare(ord(b)));
    /* The same minute in the same direction is one punch recorded twice — a manual entry
       beside the one the phone sent — not a second clock-out. Keeping both would leave the
       day one punch short of pairing for ever, so the fuller record is the one that counts. */
    const seen = new Set<string>();
    const kept = list.filter((p) => {
      const k = `${clean(p.ActualTime)}|${isIn(p) ? 'in' : 'out'}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    /* A punch edited on the time card leaves the phone's original in the raw data: Marcus's
       5:03 PM clock-out on 11/11, changed to 5:02, comes back as both. Two punches in a row the
       same way on one day, close together, where the time card uses one and not the other, are
       one punch: the one the card pays is kept. Anything further apart is left to be flagged. */
    for (let i = 0; i + 1 < kept.length; i++) {
      const [a, b] = [kept[i], kept[i + 1]];
      if (isIn(a) !== isIn(b) || day(a.Date ?? a.ActualTime) !== day(b.Date ?? b.ActualTime)) continue;
      const gap = Math.abs(Date.parse(clean(b.ActualTime)) - Date.parse(clean(a.ActualTime))) / 60000;
      const [ca, cb] = [card.has(onCard(id, a)), card.has(onCard(id, b))];
      if (ca === cb || !(gap <= EDITED_PUNCH_MINUTES)) continue;
      kept.splice(ca ? i + 1 : i, 1);
      i--;
    }
    by.set(id, kept);
  }
  return by;
}

/** Each punch the time card pays — the ends of its paid-hours rows — by person, minute and way. */
const onCard = (id: string, p: any) => `${id}|${clean(p.ActualTime)}|${isIn(p) ? 'in' : 'out'}`;
function cardPunches(s: Snapshot) {
  const card = new Set<string>();
  for (const r of paid(s)) {
    const id = String(r.EmployeeID);
    if (clean(r.ActualTimeIn)) card.add(`${id}|${clean(r.ActualTimeIn)}|in`);
    if (clean(r.ActualTimeOut)) card.add(`${id}|${clean(r.ActualTimeOut)}|out`);
  }
  return card;
}

/**
 * A clock-in and a clock-out can sit on one minute — a double tap, or a job change at noon.
 * They are two punches, kept apart, but a punch is filed under its minute, so they share a
 * key and are checked as one. The detail says the other one is there, so neither is hidden.
 */
function sameMinute(list: any[], p: any) {
  const other = list.find((o) => o !== p && clean(o.ActualTime) === clean(p.ActualTime));
  return other ? ` — there is also a clock-${isIn(other) ? 'in' : 'out'} on this minute, so check the time card` : '';
}
const isIn = (p: any) => String(p.PunchType) === '0';

/** Minutes into the day of a wall-clock time, with no timezone in it. */
const minuteOfDay = (iso: string) => {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  return m ? +m[1] * 60 + +m[2] : null;
};

/* ------------------------------------------------------------- gas */

/** One row per person paid gas this period, or marked eligible for it. */
function gasTable(s: Snapshot) {
  const { nameOf, taxType } = lookups(s);
  const by = new Map<string, { amount: number; hours: number; days: Set<string>; tax: string; who: string }>();
  for (const p of paid(s)) {
    if (!isGas(p.EarningCode)) continue;
    const id = String(p.EmployeeID);
    const cur = by.get(id) ?? { amount: 0, hours: 0, days: new Set<string>(),
      tax: taxType(id, p.EETaxType), who: nameOf(id, p.LastFirst) };
    cur.amount += num(p.Amount) || num(p.Hours) * num(p.Rate);
    cur.hours += num(p.Hours);
    cur.days.add(day(p.DateWorked));
    by.set(id, cur);
  }
  for (const [id, v] of s.gasEligible ?? []) {
    if (v === 'yes' && !by.has(id)) {
      by.set(id, { amount: 0, hours: 0, days: new Set(), tax: taxType(id), who: nameOf(id) });
    }
  }
  const rows: TableRow[] = [...by.entries()].map(([id, v]) => {
    const setting = s.gasEligible?.get(id) ?? null;
    const ten99 = is1099(v.tax);
    const eligible = ten99 ? 'No (1099)' : setting === 'yes' ? 'Yes' : setting === 'no' ? 'No' : 'Not set';
    const got = v.amount > 0.004 || v.hours > 0;
    let result = 'OK';
    let flagged = false;
    if (got && setting === 'no') { result = 'Gas paid to an employee marked not eligible'; flagged = true; }
    /* Gas on a 1099 is a mistake for everyone it has not been agreed for, so it takes an
       eligibility of Yes set against that person by name. Rufus Pell is the one. */
    else if (ten99 && got && setting !== 'yes') {
      result = '1099 with gas: a 1099 gets gas only where it is agreed for them by name'; flagged = true;
    }
    else if (ten99 && got) result = 'Gas on a 1099, agreed for them by name';
    // Not set is a setup item (Step 1), never an exception: only an admin can act on it.
    else if (got && setting == null) { result = 'Eligibility not set yet (Step 1)'; }
    else if (!got && setting === 'yes') result = 'Eligible, no gas this period';
    return { key: `gas:${id}|${s.period_end}`, flagged, result,
      cells: [v.who, ten99 ? '1099' : (v.tax || 'W2'), eligible,
        `${hrs(v.hours)} / ${money(v.amount)}`, String(v.days.size)] };
  }).sort((a, b) => Number(b.flagged) - Number(a.flagged) || a.cells[0].localeCompare(b.cells[0]));
  return { columns: ['Employee', 'Tax type', 'Gas eligible', 'Gas hours / amount', 'Days with gas'], rows };
}

/* ------------------------------------------------------- MyCTSavings */

/** What a person's MyCTSavings status was on a day: their latest entry by then. */
function statusOn(roster: CtSavingsEntry[], id: string, on: string) {
  return roster.filter((r) => String(r.employee_id) === id && day(r.effective_date) <= on)
    .sort((a, b) => day(b.effective_date).localeCompare(day(a.effective_date))
      || String(b.entered_at).localeCompare(String(a.entered_at)))[0] ?? null;
}

/**
 * Which deduction codes are the retirement plan.
 *
 * The configured code is matched, and so is any code that reads as a 401(k) or a Roth:
 * the plan's code in Fingercheck changes — it became a Roth 401(k) in November 2026 —
 * and an older payroll is still read back under the code it ran with. Nothing else
 * comes close: the garnishments and child support (CS_FS, CT CS60) and the
 * reimbursements (RE18) are their own codes and are never a contribution.
 */
const RETIREMENT = /^(401|roth)/i;
/** Whether a deduction code is the retirement plan's: the configured code(s), or any 401(k) or Roth code. */
export function isRetirementCode(code: string, configured: string | null | undefined): boolean {
  const set = new Set(String(configured || '401KP').split(/[,;\s]+/).filter(Boolean).map((c) => c.toUpperCase()));
  return set.has(String(code).toUpperCase()) || RETIREMENT.test(String(code));
}
const retirementCodes = (s: Snapshot) => new Set(clean(s.ctsavings?.code || '401KP')
  .split(/[,;\s]+/).filter(Boolean).map((c) => c.toUpperCase()));

/**
 * Each person's retirement deduction and gross on the check that counts: this
 * payroll's own checks once they exist (Preview or Actual), else the last
 * processed check, as the early warning.
 */
function deductions(s: Snapshot) {
  const configured = retirementCodes(s);
  const label = [...configured].join(' / ') || '401KP';
  const isRetirement = (c: string) => configured.has(c.toUpperCase()) || RETIREMENT.test(c);
  const own = (s.data.check_details ?? []).length > 0;
  /* The early warning reads the last regular check. A commission (special) payroll's check is
     newer but carries no 401(k), so it is left out (lib/payroll-special-checks; owner, Nov 2026). */
  const lines = own ? s.data.check_details ?? [] : regularLines(s.data.last_check_details, s.data.prior_checks);
  const by = new Map<string, { ded: number; gross: number; checkDate: string; who: string; codes: Set<string> }>();
  for (const d of lines) {
    const id = String(d.EmployeeID);
    const cur = by.get(id) ?? { ded: 0, gross: 0, checkDate: day(d.CheckDate), who: personName(d.LastFirst),
      codes: new Set<string>() };
    if (d.RecordType === 'D' && isRetirement(clean(d.Code))) {
      cur.ded += num(d.Amount);
      cur.codes.add(clean(d.Code).toUpperCase());
    }
    // The base Fingercheck takes the rate of is the check's full gross — gas included —
    // less a 1099 payment, which is not wages.
    if (d.RecordType === 'E' && clean(d.Code) !== '1099') cur.gross += num(d.Amount);
    by.set(id, cur);
  }
  const lastDate = [...by.values()].map((v) => v.checkDate).filter(Boolean).sort().pop() ?? '';
  /* Where the check header is to hand, its GrossAmount is the gross, to the cent. */
  const headers = own ? s.data.checks ?? [] : (s.data.prior_checks ?? []).filter((c: any) => day(c.CheckDate) === lastDate);
  const headerGross = new Map<string, number>();
  for (const h of headers) {
    if (h.GrossAmount == null) continue;
    headerGross.set(String(h.EmployeeID), (headerGross.get(String(h.EmployeeID)) ?? 0) + num(h.GrossAmount));
  }
  for (const [id, v] of by) {
    const g = headerGross.get(id);
    if (g != null && g > 0) {
      // A 1099 payment on the same check is not wages.
      const ten99 = lines.filter((d: any) => String(d.EmployeeID) === id && d.RecordType === 'E' && clean(d.Code) === '1099')
        .reduce((t: number, d: any) => t + num(d.Amount), 0);
      v.gross = Math.round((g - ten99) * 100) / 100;
    }
  }
  return { label, own, by, lastDate };
}

const NOT_ACTIVE = new Set(['Opted Out', 'Ineligible', 'Terminated']);
const ROSTER_STATUS: Record<string, string> = { enrolled: 'Active', opted_out: 'Opted Out', not_eligible: 'Ineligible' };

/**
 * Each employee's MyCTSavings status and rate: from this run's export once it
 * is uploaded (participants an admin has matched), else from the roster as kept.
 */
function ctsPeople(s: Snapshot) {
  const out = new Map<string, { status: string; ratePct: number | null }>();
  if (s.ctsExport?.uploaded) {
    for (const p of s.ctsExport.participants) {
      if (p.employeeId) out.set(p.employeeId, { status: p.status, ratePct: p.ratePct });
    }
    return out;
  }
  const roster = s.ctsavings?.roster ?? [];
  const on = day(s.checkDate) || s.period_end;
  for (const id of new Set(roster.map((r) => String(r.employee_id)))) {
    const st = statusOn(roster, id, on);
    if (st) out.set(id, { status: ROSTER_STATUS[st.status] ?? st.status,
      ratePct: st.contribution_pct != null ? Number(st.contribution_pct) : null });
  }
  return out;
}

/**
 * The register's Deductions column by EmployeeID, when a register is loaded and there are
 * no checks yet.
 *
 * It is one total of every kind together — a child-support order, a garnishment and a
 * reimbursement all land in it — so it can only ever say that there was *nothing* to
 * deduct. A figure in it is no evidence of a contribution, and reading it as one flagged
 * people for deductions that were never the retirement plan.
 */
function registerDeductions(s: Snapshot) {
  if (!s.register?.length || (s.data.check_details ?? []).length) return null;
  const byNumber = new Map((s.data.employees ?? []).map((e: any) => [clean(e.EmployeeNumber), String(e.EmployeeID)]));
  const out = new Map<string, number>();
  for (const r of s.register) {
    const id = byNumber.get(clean(r.number));
    if (id && r.deductions != null) out.set(id, (out.get(id) ?? 0) + num(r.deductions));
  }
  return out;
}

function ctsNote(s: Snapshot) {
  if (!s.ctsExport?.uploaded && !s.ctsavings?.roster.length) {
    return 'No MyCTSavings export for this run yet: upload it at Step 4 (Payroll Entry).';
  }
  const { own, lastDate, label } = deductions(s);
  const src = s.ctsExport?.uploaded ? 'this run’s MyCTSavings export' : 'the MyCTSavings roster (no export uploaded for this run)';
  if (!own && registerDeductions(s)) {
    return `From ${src}. The Preview register gives one deductions total of every kind together, so it `
      + `can only show who had nothing deducted; who was deducted is read from ${label} once processed.`;
  }
  if (!own && !lastDate) return 'No check to look at yet: neither this payroll’s checks nor a last check were pulled.';
  return own ? `From ${src}, against this payroll’s own checks.`
    : `From ${src}; early warning from the last check (${usDay(lastDate)}): this payroll has no checks yet.`;
}

/* ---------------------------------------------------------------- rules */

export const RULES: Rule[] = [
  {
    key: 'iojm',
    title: '1. IOJM: In/Out Job Mismatch',
    why: 'A contractor punched in on one job and out on another. Each in-punch is paired with the '
      + 'next out-punch; the two jobs must be the same.',
    fix: 'Correct the job on the in- or out-punch so both are on the unit worked.',
    run: (s) => {
      const { nameOf, position } = lookups(s);
      const out: Flag[] = [];
      for (const [id, list] of punchesByEmployee(s)) {
        for (let i = 0; i < list.length; i++) {
          const a = list[i];
          if (!isIn(a)) continue;
          const b = list[i + 1];
          if (!b || isIn(b)) continue;          // no out to pair with: missing punch's business
          const contractor = [a.CostCenter2, b.CostCenter2, position(id)].some((c) => low(c) === CONTRACTOR);
          if (!contractor) continue;
          if (low(a.JobPunch) === low(b.JobPunch)) continue;
          out.push({ key: `${id}|${clean(a.ActualTime)}`, who: nameOf(id, a.LastFirst), emp: id,
            date: day(a.Date ?? a.ActualTime), time: hhmm(a.ActualTime), job: clean(a.JobPunch) || undefined,
            detail: `Clocked in ${weekday(a.Date ?? a.ActualTime)} at ${hhmm(a.ActualTime)} on job ${clean(a.JobPunch) || '(none)'}, `
              + `and out at ${hhmm(b.ActualTime)} on job ${clean(b.JobPunch) || '(none)'}`,
            todo: 'Put both punches on the unit that was worked, in Fingercheck.' });
        }
      }
      return out;
    },
  },
  {
    key: 'missing_punch',
    title: '2. Missing punch',
    why: 'An in-punch with no out-punch after it, or an out-punch with no in before it. It is judged '
      + 'against the time of the pull: a clock-in on the day the data was pulled may still have been going, '
      + 'so it counts only once a pull made after that day still has no clock-out.',
    fix: 'Add the missing punch on the time card.',
    run: (s) => {
      const { nameOf } = lookups(s);
      const out: Flag[] = [];
      const base = (id: string, p: any) => ({ key: `${id}|${clean(p.ActualTime)}`, who: nameOf(id, p.LastFirst), emp: id,
        date: day(p.Date ?? p.ActualTime), time: hhmm(p.ActualTime), job: clean(p.JobPunch) || undefined });
      const when = (p: any) => `${weekday(p.Date ?? p.ActualTime)} at ${hhmm(p.ActualTime)}`;
      const addOut = 'Add the clock-out in Fingercheck.';
      for (const [id, list] of punchesByEmployee(s)) {
        let open: any = null;
        for (const p of list) {
          if (isIn(p)) {
            if (open) out.push({ ...base(id, open), todo: addOut,
              detail: `Clocked in ${when(open)} and never clocked out before the next clock-in${sameMinute(list, open)}` });
            open = p;
          } else {
            // A stray punch is often the reason nothing pairs, so the detail says when one shares its minute.
            if (!open) out.push({ ...base(id, p), todo: 'Add the clock-in in Fingercheck.',
              detail: `Clocked out ${when(p)} with no clock-in before it${sameMinute(list, p)}` });
            open = null;
          }
        }
        if (open) {
          const d = day(open.Date ?? open.ActualTime);
          // Judged at the pull: a clock-in on the day of the pull (or later) may have been still going then.
          const at = s.pulledDay ?? s.today;
          const going = Boolean(at) && d >= at!;
          const waiting = going && Boolean(s.today) && s.today! > at!;
          out.push({ ...base(id, open), quiet: going || undefined, todo: going ? undefined : addOut,
            detail: !going ? `Clocked in ${when(open)} and never clocked out${sameMinute(list, open)}`
              : waiting ? `In ${when(open)}; waiting for the next pull`
              : `In at ${hhmm(open.ActualTime)}, still on the clock` });
        }
      }
      return out;
    },
  },
  {
    key: 'off_hours',
    title: '3. Punch early or late',
    why: 'A punch more than the grace outside the working day — with the settings as they stand, an '
      + 'in- or out-punch before 7:40 AM or after 5:20 PM. Anything within the grace is not listed. '
      + 'Contractors are included; Security is left out. The day and the grace are on Setup → Rates & rules.',
    fix: 'Check the punch time: correct it if it is wrong, or confirm the early or late hours were approved.',
    run: (s) => {
      const { nameOf, position } = lookups(s);
      const w = s.punchWindow ?? PUNCH_WINDOW;
      const out: Flag[] = [];
      for (const [id, list] of punchesByEmployee(s)) {
        if (s.offHoursExcluded?.has(id)) continue;
        for (const p of list) {
          if ([p.CostCenter2, position(id)].some((c) => SECURITY.has(low(c)))) continue;
          const m = minuteOfDay(clean(p.ActualTime));
          if (m === null || (m >= w.start - w.grace && m <= w.end + w.grace)) continue;
          out.push({ key: `${id}|${clean(p.ActualTime)}`, who: nameOf(id, p.LastFirst), emp: id,
            date: day(p.Date ?? p.ActualTime), time: hhmm(p.ActualTime), job: clean(p.JobPunch) || undefined,
            detail: `Clocked ${isIn(p) ? 'in' : 'out'} ${weekday(p.Date ?? p.ActualTime)} at ${hhmm(p.ActualTime)}, `
              + (m < w.start ? `${w.start - m} min before the ${clock(w.start)} start` : `${m - w.end} min after the ${clock(w.end)} end`)
              + sameMinute(list, p),
            todo: 'If the time is wrong, correct it in Fingercheck. If the early or late hours were agreed, mark it Not an error and say who agreed.' });
        }
      }
      return out;
    },
  },
  {
    key: 'department_changed',
    title: '4. Default department / position mismatch',
    why: 'A paid line whose department (cost center 1) or position (cost center 2) is not the '
      + 'person’s default — or that has neither on it and no default to fall back on.',
    fix: 'Put the line on the person’s default department and position, or confirm the change was meant.',
    run: (s) => {
      const { home, position, team } = lookups(s);
      const out: Flag[] = [];
      for (const p of paid(s)) {
        const cc1 = clean(p.cc1Code), cc2 = clean(p.cc2Code);
        const h1 = home(p.EmployeeID), h2 = position(p.EmployeeID);
        const deptOff = Boolean(cc1 && h1 && cc1 !== h1);
        const noDept = !cc1 && !h1;
        const posOff = Boolean(cc2 && h2 && cc2 !== h2);
        if (!deptOff && !noDept && !posOff) continue;
        // The run already bills this person as a fixed position; the cause in Fingercheck stays visible.
        const billAs = s.billAs?.get(String(p.EmployeeID));
        const billed = billAs && cc2 && low(cc2) !== low(billAs) && !isContractor(p)
          ? ` — Billed as ${billAs} (setting)` : '';
        const h = Math.round(num(p.Hours) * 100) / 100;
        const what = `${h} h of ${earning(p.EarningCode).toLowerCase()}`;
        const span = p.ActualTimeIn && p.ActualTimeOut && hhmm(p.ActualTimeIn) !== hhmm(p.ActualTimeOut)
          ? `${hhmm(p.ActualTimeIn)}–${hhmm(p.ActualTimeOut)}` : undefined;
        const parts: string[] = [];
        if (noDept) parts.push('has no department, and there is no usual one to fall back on');
        if (deptOff) parts.push(`is on ${team(cc1)} instead of the usual ${team(h1)}`);
        if (posOff) parts.push(`is booked as ${cc2} instead of the usual ${h2}`);
        const plain = `${what}${span ? ` (${span})` : ''} ${parts.join(', and ')}`;
        const todo = deptOff
          ? `Move it to ${team(h1)} in Fingercheck, or mark it Not an error if it was meant.`
          : posOff ? `Set the position to ${h2} in Fingercheck, or mark it Not an error if it was meant.`
          : 'Put the line on a department in Fingercheck.';
        out.push({ key: `ph:${p.TimeClockPaidHourID}`, who: personName(p.LastFirst), emp: String(p.EmployeeID),
          date: day(p.DateWorked), time: span, job: clean(p.JobPunch) || undefined, todo,
          plain: plain.charAt(0).toUpperCase() + plain.slice(1),
          // The admin line keeps the codes, small, for finding it in Fingercheck.
          detail: `${plain.charAt(0).toUpperCase() + plain.slice(1)} [${[deptOff ? `${cc1}, usually ${h1}` : '', posOff ? `${cc2}, usually ${h2}` : ''].filter(Boolean).join('; ')}]${billed}` });
      }
      return out;
    },
  },
  {
    key: 'overtime_over_5',
    title: '5. Over 5 hours of overtime',
    why: `More than ${OVERTIME_LIMIT_H} hours of OT1 and OT2 together for one person in the period.`,
    fix: 'Confirm the overtime was approved; correct the time card if it was not worked.',
    run: (s) => {
      const { nameOf } = lookups(s);
      const by = new Map<string, { h: number; who: string; days: Set<string> }>();
      for (const p of paid(s)) {
        if (!OVERTIME.has(clean(p.EarningCode))) continue;
        const k = String(p.EmployeeID);
        const cur = by.get(k) ?? { h: 0, who: nameOf(p.EmployeeID, p.LastFirst), days: new Set<string>() };
        cur.h += num(p.Hours);
        cur.days.add(day(p.DateWorked));
        by.set(k, cur);
      }
      return [...by.entries()].filter(([, v]) => v.h > OVERTIME_LIMIT_H + 1e-9)
        .sort((a, b) => b[1].h - a[1].h)
        .map(([id, v]) => ({ key: `${id}|${s.period_end}`, who: v.who, date: null, emp: id,
          detail: `${hrs(v.h)} of overtime over ${v.days.size} day${v.days.size === 1 ? '' : 's'}` }));
    },
  },
  {
    key: 'no_job',
    title: '6. Contractor on a general property job, not a unit',
    why: 'A contractor’s hours must be on a unit that the codes-and-units list (the one the bills '
      + 'use) knows. Flags a line with no job, a property-level job, Nova’s own office, and any job that '
      + 'does not map to a unit.',
    fix: 'Move the hours to the job code of the unit that was worked, or read the punch and say '
      + 'what the work on the building was.',
    run: (s) => {
      const jobs = new Map<string, string>((s.data.jobs ?? []).map((j: any) => [low(j.Code), clean(j.Description)]));
      const units = s.unitJobs;
      return paid(s).filter((p) => isContractor(p) && WORKED.has(clean(p.EarningCode)))
        .flatMap((p) => {
          const code = clean(p.JobPunch);
          const readAs = clean(s.aliases?.get(code) ?? code);
          let detail: string | null = null;
          let plain: string | null = null;
          if (!code) detail = 'No job on the punch';
          /* Nova's own office is a unit on the list, at an owner's property, so nothing flagged it
             and that owner was billed (owner, Dec 22 2026). */
          else if (s.officeJobs?.has(low(code)) || s.officeJobs?.has(low(readAs))) {
            plain = `Job ${code} is Nova’s own office, not a unit — say what the work was, or move the hours `
              + 'to the unit that was worked';
            detail = `${plain}. It is on no owner’s bill until that is decided on the run`;
          }
          /* Fingercheck keeps a general job for each property, and those codes are on the
             codes-and-units list. They are not a unit: the work was on the building, so
             somebody has to read the punch and say what it was. The reviewer is asked for
             that and nothing else — where it is billed is not hers. */
          else if (s.propertyJobs?.has(low(readAs))) {
            const desc = jobs.get(low(readAs)) ?? clean(p.JobDescriptionPunch);
            const where = `Job ${readAs}${desc ? ` (${desc})` : ''}`;
            plain = `${where} is the whole property, not a unit — say what was done there, or move `
              + 'the hours to the unit that was worked';
            detail = `${plain}. It bills to the property, not unit turn`;
          } else if (units && !units.has(low(readAs))) {
            const desc = jobs.get(low(code)) ?? clean(p.JobDescriptionPunch);
            detail = jobs.size && !jobs.has(low(code))
              ? `Job ${code} is not on Fingercheck’s job list`
              : `Job ${code}${desc ? ` (${desc})` : ''} is not a unit on the codes-and-units list`;
          } else if (!units && jobs.size && !jobs.has(low(code))) {
            detail = `Job ${code} is not on Fingercheck’s job list`;
          }
          return detail ? [{ key: `ph:${p.TimeClockPaidHourID}`, who: personName(p.LastFirst), emp: String(p.EmployeeID),
            date: day(p.DateWorked), job: code || undefined, detail: `${detail} (${hrs(num(p.Hours))})`,
            ...(plain ? { plain: `${plain} (${hrs(num(p.Hours))})` } : {}) }] : [];
        });
    },
  },
  {
    key: 'stale_rate',
    reveals: ['rates'],
    title: 'Stale time-card rate',
    why: 'The time card’s rate is not the Base rate in effect that day. The run bills the '
      + 'Base rate; the card is what is out of date. Overtime cards carry the multiplied rate. '
      + 'Salaried people are left out: their Base is a sum for the period, not an hourly rate.',
    fix: 'Update the time card’s rate to the Base rate in effect that day.',
    reviewer: false,
    run: (s) => {
      const { rateOn, employees } = lookups(s);
      const salaried = (id: unknown) =>
        clean(employees.get(String(id))?.PayType).toLowerCase().startsWith('sal');
      const out: Flag[] = [];
      for (const p of paid(s)) {
        const code = clean(p.EarningCode);
        if (!WORKED.has(code) && !TIME_OFF.has(code)) continue;
        // A salaried line carries no hourly rate to be stale; nor does a $0 card.
        if (salaried(p.EmployeeID) || num(p.Rate) === 0) continue;
        const eff = rateOn(p.EmployeeID, day(p.DateWorked));
        if (eff === null) continue;
        const expected = eff * (OVERTIME.has(code) ? 1.5 : 1);
        if (Math.abs(num(p.Rate) - expected) > 0.005) {
          out.push({ key: `ph:${p.TimeClockPaidHourID}`, who: personName(p.LastFirst), emp: String(p.EmployeeID),
            date: day(p.DateWorked),
            detail: `${earning(code)}: card ${money(num(p.Rate))}, Base in effect `
              + `${money(eff)}${OVERTIME.has(code) ? ` (× 1.5 = ${money(expected)})` : ''}` });
        }
      }
      return out;
    },
  },
  {
    key: 'time_off_request',
    title: 'Time off without an approved request',
    /* Holiday is not asked for: it is standard pay on the company's holidays, so it has no request to
       match and is not flagged (owner, Dec 7 2026). */
    why: 'PTO or sick hours with no approved request that day — and approved requests '
      + 'with no hours behind them. Holiday pay is standard and needs no request.',
    fix: 'Enter and approve the request, or take the hours off the time card.',
    run: (s) => {
      const { nameOf } = lookups(s);
      const approved = (s.data.absences ?? [])
        .filter((a) => clean(a.AbsenceRequestStatus).toLowerCase() === 'approved');
      const reqKey = (id: unknown, d: string, code: string) => `${id}|${d}|${code}`;
      const requests = new Set(approved.map((a) => reqKey(a.EmployeeID, day(a.Date), clean(a.Code))));
      const hoursKeys = new Set<string>();
      const out: Flag[] = [];
      for (const p of paid(s)) {
        const code = clean(p.EarningCode);
        if (!TIME_OFF.has(code) || code === 'HO') continue;
        const k = reqKey(p.EmployeeID, day(p.DateWorked), code);
        hoursKeys.add(k);
        if (!requests.has(k)) out.push({ key: `ph:${p.TimeClockPaidHourID}`, who: personName(p.LastFirst), emp: String(p.EmployeeID),
          date: day(p.DateWorked), detail: `${earning(code)} ${hrs(num(p.Hours))} with no approved request` });
      }
      for (const a of approved) {
        if (clean(a.Code) === 'HO') continue;
        const k = reqKey(a.EmployeeID, day(a.Date), clean(a.Code));
        if (!hoursKeys.has(k)) out.push({ key: `abs:${k}`, who: nameOf(a.EmployeeID, a.LastFirst), emp: String(a.EmployeeID),
          date: day(a.Date), detail: `Approved ${earning(a.Code)} request with no hours paid` });
      }
      return out;
    },
  },
  {
    key: 'gas',
    // Its plain words say how the person is marked for gas, so they reveal gas eligibility too.
    reveals: ['gas', 'gasEligible'], tableReveals: { 2: ['gasEligible'], 3: ['gas'] },
    title: 'Gas',
    why: 'One row per person paid gas this period, or marked eligible for it. Anyone paid gas has '
      + 'to be marked eligible on Payroll setup → Employees, and a 1099 needs that mark more than '
      + 'anyone: gas on a 1099 is a mistake unless it was agreed for that person by name.',
    fix: 'Remove the gas lines for this person, or mark them eligible in the portal.',
    table: gasTable,
    run: (s) => gasTable(s).rows.filter((r) => r.flagged)
      .map((r) => ({ key: r.key, who: r.cells[0], date: null, emp: r.key.slice(4).split('|')[0],
        detail: `${r.result} (${r.cells[3]}, ${r.cells[4]} day${r.cells[4] === '1' ? '' : 's'})`,
        plain: r.result.startsWith('1099') ? 'Got gas, which is not agreed for them'
          : r.result.includes('not eligible') ? 'Got gas, but is marked not to get gas'
          : 'Got gas; whether they should is not set yet' })),
  },
  {
    key: 'not_to_payroll',
    title: 'Hours not going to payroll',
    why: 'Lines Fingercheck marks as not transferring to payroll — they are left out of the run.',
    fix: 'Confirm these hours should stay out of payroll; if not, let them transfer.',
    run: (s) => paid(s).filter((p) => p.DoNotTransferHoursToPayroll === true)
      .map((p) => ({ key: `ph:${p.TimeClockPaidHourID}`, who: personName(p.LastFirst), emp: String(p.EmployeeID),
        date: day(p.DateWorked), job: clean(p.JobPunch) || undefined, detail: `${earning(p.EarningCode)} ${hrs(num(p.Hours))}` })),
  },
  {
    key: 'terminated_paid',
    title: 'Terminated in Fingercheck but still working',
    why: 'Someone with a termination date and no rehire date on or after it, who has punched or been '
      + 'paid since. A rehire is Fingercheck’s own: the record stays, the status goes back to A-Active '
      + 'and the return is dated — and then the old termination date is history and says nothing here. '
      + 'Without it the date still stands, and a standing termination date is what tells MyCTSavings they left.',
    fix: 'Rehire them on the same record in Fingercheck — Position and Rates → Status & History → '
      + 'A-Active with a rehire date — rather than clearing the termination date or adding them again as a new employee.',
    reviewer: false,
    run: (s) => {
      const { nameOf } = lookups(s);
      const out: Flag[] = [];
      // A termination can be years before the pay: the year is always said ("Dec 1, 2025").
      const us = (d: string) => dayWords(d, { year: true });
      for (const e of s.data.employees ?? []) {
        const term = day(e.TerminationDate);
        if (!term) continue;
        // Rehired on the same record: the termination date is history, and Fingercheck knows it.
        const back = day(e.RehireDate);
        if (back && back >= term) continue;
        const id = String(e.EmployeeID);
        const mine = (rows: any[] | undefined, f: string) => (rows ?? []).filter((r) => String(r.EmployeeID) === id)
          .map((r) => day(r[f])).filter((d) => d > term).sort().pop() ?? '';
        const paidOn = [mine(s.data.check_details, 'CheckDate'), mine(s.data.last_check_details, 'CheckDate'),
          mine(s.data.prior_checks, 'CheckDate'), mine(s.data.checks, 'CheckDate')].sort().pop() ?? '';
        const workedOn = [mine(s.data.paid_hours, 'DateWorked'), mine(s.data.raw_punches, 'Date')].sort().pop() ?? '';
        if (!paidOn && !workedOn) continue;
        out.push({ key: `term:${id}|${term}`, who: nameOf(id), emp: id, date: null,
          detail: `Fingercheck shows a termination date of ${us(term)} and no rehire date, but they were `
            + `${paidOn ? `paid on ${us(paidOn)}` : `working on ${us(workedOn)}`}.` });
      }
      return out;
    },
  },
  {
    key: 'dead_property',
    reveals: ['gross'],
    title: 'Dead property – shouldn’t be paid here',
    why: 'Hours or pay in Fingercheck department G (GARDEN), or on a Garden job. Nova no longer '
      + 'manages Garden, so nothing for it should be paid through this payroll.',
    fix: 'Take the hours off Garden: move them to the property worked, or remove them.',
    run: (s) => {
      const dead = s.deadJobs ?? new Set<string>();
      const isDead = (dept: unknown, job: unknown) =>
        DEAD_DEPARTMENTS.has(clean(dept).toUpperCase()) || (clean(job) !== '' && dead.has(clean(job)));
      const out: Flag[] = paid(s).filter((p) => isDead(p.cc1Code, p.JobPunch))
        .map((p) => ({ key: `ph:${p.TimeClockPaidHourID}`, who: personName(p.LastFirst), emp: String(p.EmployeeID),
          date: day(p.DateWorked), job: clean(p.JobPunch) || undefined,
          detail: `${earning(p.EarningCode)} ${hrs(num(p.Hours))}`
            + `${clean(p.cc1Code) ? ` in ${clean(p.cc1Code)}` : ''}`
            + `${clean(p.JobPunch) ? ` at ${clean(p.JobPunch)}` : ''}` }));
      // Pay on the checks too, once there are checks: a line can be paid without hours.
      for (const d of s.data.check_details ?? []) {
        if (d.RecordType !== 'E' || !isDead(d.CC1Code, d.JobCode)) continue;
        out.push({ key: `cd:${d.CheckHeaderID}:${d.SourceRecordID}`, who: personName(d.LastFirst), emp: String(d.EmployeeID),
          date: day(d.ChargeDate ?? d.CheckDate),
          plain: `Paid on Garden${clean(d.JobCode) ? ` at ${clean(d.JobCode)}` : ''}`,
          detail: `Paid ${clean(d.Code)} $${num(d.Amount).toFixed(2)}`
            + `${clean(d.CC1Code) ? ` in ${clean(d.CC1Code)}` : ''}`
            + `${clean(d.JobCode) ? ` at ${clean(d.JobCode)}` : ''}` });
      }
      return out;
    },
  },
  {
    key: 'register_split',
    reveals: ['gross'],
    title: 'Register pay split by hours',
    why: 'On the Preview register, someone whose hours this period sit in more than one '
      + 'department: their register gross and employer tax are split between them by hours.',
    fix: 'Check the department on each time-card line; if the split is wrong, correct the lines.',
    reviewer: false,
    run: (s) => {
      if (!s.register?.length) return [];
      const byNumber = new Map((s.data.employees ?? []).map((e: any) => [clean(e.EmployeeNumber), String(e.EmployeeID)]));
      const hours = new Map<string, Map<string, number>>();
      for (const p of paid(s)) {
        if (p.DoNotTransferHoursToPayroll === true || !clean(p.cc1Code)) continue;
        const m = hours.get(String(p.EmployeeID)) ?? new Map<string, number>();
        m.set(clean(p.cc1Code), (m.get(clean(p.cc1Code)) ?? 0) + num(p.Hours));
        hours.set(String(p.EmployeeID), m);
      }
      const out: Flag[] = [];
      for (const r of s.register) {
        const id = byNumber.get(clean(r.number));
        const parts = [...(hours.get(id ?? '') ?? new Map()).entries()].filter(([, h]) => h > 0);
        if (parts.length < 2) continue;
        const total = parts.reduce((t, [, h]) => t + h, 0);
        out.push({ key: `reg:${r.number}|${s.period_end}`, who: r.name, date: null,
          detail: `${money(r.gross)} gross split ` + parts.map(([d, h]) =>
            `${d} ${hrs(h)} (${money(Math.round(r.gross * h / total * 100) / 100)})`).join(', ') });
      }
      return out;
    },
  },
  {
    key: 'cts_opted_out',
    reveals: ['deductions'],
    title: 'MyCTSavings: not active but deducted',
    why: 'Someone Opted Out, Ineligible or Terminated in MyCTSavings with a retirement deduction on '
      + 'the payroll’s own checks — or, before it is processed, on the last check, as the early '
      + 'warning. Only the retirement deduction counts: a garnishment or a child-support order is '
      + 'nobody’s contribution and is never flagged here.',
    fix: 'Remove the MyCTSavings deduction from the employee in Fingercheck before processing.',
    reviewer: false,
    note: ctsNote,
    run: (s) => {
      const people = ctsPeople(s);
      if (!people.size) return [];
      const { label, own, by } = deductions(s);
      const { nameOf } = lookups(s);
      const out: Flag[] = [];
      for (const [id, st] of people) {
        if (!NOT_ACTIVE.has(st.status)) continue;
        const v = by.get(id);
        if (!v || v.ded <= 0.004) continue;
        const code = [...v.codes].join(' + ') || label;
        out.push({ key: `cts:${id}|${s.period_end}`, who: nameOf(id, v.who), date: null, emp: id,
          detail: own
            ? `${code} ${money(v.ded)} on this check; ${st.status} in MyCTSavings`
            : `Was deducted ${code} ${money(v.ded)} on the last check (${usDay(v.checkDate)}); ${st.status} in `
              + `MyCTSavings, so remove it in Fingercheck before processing` });
      }
      return out;
    },
  },
  {
    key: 'cts_not_deducted',
    // The wording says their MyCTSavings rate ("at 6%"): the contribution % is a field of its own.
    reveals: ['deductions', 'ctsPct'],
    title: 'MyCTSavings: active but not deducted',
    why: 'Someone Active in MyCTSavings with no retirement deduction on this payroll’s checks (or, '
      + 'before processing, on the last check; at Preview, no deductions at all on the register — '
      + 'which is the one thing its single total can prove).',
    fix: 'Add the MyCTSavings deduction to the employee in Fingercheck.',
    reviewer: false,
    note: ctsNote,
    run: (s) => {
      const people = ctsPeople(s);
      if (!people.size) return [];
      const { label, own, by } = deductions(s);
      const { nameOf } = lookups(s);
      const reg = registerDeductions(s);
      const out: Flag[] = [];
      for (const [id, st] of people) {
        if (st.status !== 'Active') continue;
        const v = by.get(id);
        if (!own && reg) {
          const d = reg.get(id);
          if (d != null && Math.abs(d) <= 0.004) out.push({ key: `cts:${id}|${s.period_end}`, who: nameOf(id), date: null, emp: id,
            detail: `Active in MyCTSavings${st.ratePct != null ? ` at ${st.ratePct}%` : ''}; no deductions at all on the register`,
            plain: 'Active in MyCTSavings; no deductions at all on the register' });
          continue;
        }
        if (!v || !(v.gross > 0)) continue;     // not paid on that check
        if (v.ded > 0.004) continue;
        out.push({ key: `cts:${id}|${s.period_end}`, who: nameOf(id, v.who), date: null, emp: id,
          detail: `Active in MyCTSavings${st.ratePct != null ? ` at ${st.ratePct}%` : ''}; no ${label} on `
            + `${own ? 'this check' : `the last check (${usDay(v.checkDate)})`}`,
          plain: `Active in MyCTSavings; no ${label} on ${own ? 'this check' : `the last check (${usDay(v.checkDate)})`}` });
      }
      return out;
    },
  },
  {
    key: 'cts_wrong_amount',
    // "6% of $1,000.00 is $60.00": the election, the gross and the deduction.
    reveals: ['deductions', 'gross', 'ctsPct'],
    title: 'MyCTSavings: wrong rate',
    why: 'The retirement deduction is not the person’s election (Savings Rate Election) of gross, '
      + 'within a cent. Gross is the check’s pay lines, without gas or a 1099 payment.',
    fix: 'Correct the MyCTSavings deduction rate in Fingercheck.',
    reviewer: false,
    note: ctsNote,
    run: (s) => {
      const people = ctsPeople(s);
      if (!people.size) return [];
      const { label, own, by } = deductions(s);
      const { nameOf } = lookups(s);
      const out: Flag[] = [];
      for (const [id, st] of people) {
        const v = by.get(id);
        if (!['Active', 'Pending'].includes(st.status) || !v || v.ded <= 0.004 || st.ratePct == null) continue;
        const expected = Math.round(v.gross * st.ratePct) / 100;
        if (Math.abs(v.ded - expected) <= 0.01) continue;
        out.push({ key: `cts:${id}|${s.period_end}`, who: nameOf(id, v.who), date: null, emp: id,
          detail: `${[...v.codes].join(' + ') || label} ${money(v.ded)} on `
            + `${own ? 'this check' : `the last check (${usDay(v.checkDate)})`}; `
            + `${st.ratePct}% of ${money(v.gross)} is ${money(expected)}`,
          plain: `${[...v.codes].join(' + ') || label} on ${own ? 'this check' : `the last check (${usDay(v.checkDate)})`} `
            + 'is not their MyCTSavings election of gross' });
      }
      return out;
    },
  },
  {
    key: 'cts_refunds',
    reveals: ['deductions'],
    title: 'MyCTSavings: refunds',
    why: 'A negative retirement deduction for someone no longer in the plan: a refund of earlier '
      + 'contributions. Information only, not an exception.',
    fix: 'Nothing to fix: a refund of earlier MyCTSavings contributions.',
    reviewer: false,
    run: (s) => {
      const people = ctsPeople(s);
      if (!people.size) return [];
      /* Read from the retirement code itself and not from the register's deductions total:
         that total is every kind together, and a reimbursement makes it negative for people
         who were never in the plan. */
      const { label, own, by } = deductions(s);
      const { nameOf } = lookups(s);
      const out: Flag[] = [];
      for (const [id, v] of by) {
        const st = people.get(id);
        if (v.ded >= -0.004 || !st || !NOT_ACTIVE.has(st.status)) continue;
        out.push({ key: `ctsr:${id}|${s.period_end}`, who: nameOf(id, v.who), date: null, emp: id, quiet: true,
          detail: `Refund of ${money(-v.ded)} (${[...v.codes].join(' + ') || label}) on `
            + `${own ? 'this check' : `the last check (${usDay(v.checkDate)})`}; ${st.status} in MyCTSavings` });
      }
      return out;
    },
  },
];

/**
 * The first flag on each key. A key is the record the flag is about, and the review of it is
 * filed under that key — so the same key twice is one record said twice, and showing it twice
 * would also ask the database to settle one row twice.
 */
function oneEach(fs: Flag[]) {
  const seen = new Set<string>();
  const out: Flag[] = [];
  for (const f of fs) if (!seen.has(f.key)) { seen.add(f.key); out.push(f); }
  return out;
}

export function runExceptions(s: Snapshot) {
  return RULES.map((r) => {
    const all = oneEach(r.run(s));
    return { key: r.key, title: r.title, why: r.why, fix: r.fix, reviewer: r.reviewer !== false,
      reveals: r.reveals ?? [], tableReveals: r.tableReveals ?? null,
      note: r.note?.(s) ?? null, table: r.table?.(s) ?? null,
      flags: all.filter((f) => !f.quiet), quiet: all.filter((f) => f.quiet) };
  });
}
