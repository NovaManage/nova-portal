/**
 * One person's time card, laid out the way Fingercheck's own Time Card page lays it out (owner,
 * Nov 2026): a column per day of the pay period, and down the side In / Out, Work, Break, Meal and
 * Total time, Scheduled time, Punch errors, Total hours and the earnings, then the hours by
 * department, job position and job, absences, deductions and notes; the period's totals below.
 *
 * The time-card reviewer reads it here instead of opening Fingercheck. Fingercheck has no address
 * that opens one person's card (its support, Nov 23 2026), so this is built from the same records
 * its API gives: every punch (raw time-card data), the paid hours, the absence requests and the
 * schedule.
 *
 * Hours only, everywhere: no rate, amount or pay figure is ever read into it, so it carries nothing
 * the reviewer may not see (she sees no money). Pure, so scripts/test-timecard.mts can hold it.
 */

import { earning } from '@/lib/payroll-exceptions';

/** Fingercheck's punch types (its API's PunchType). */
export const PUNCH_TYPE: Record<number, string> = {
  0: 'In', 1: 'Out', 2: 'Start break', 3: 'End break', 4: 'Transfer', 5: 'Start meal', 6: 'End meal', 7: 'Auto',
};

export type TcPunch = {
  /** Fingercheck's id for the punch (what editing one names); null when the source does not carry it. */
  id: string | null;
  date: string;               // the day it counts on, YYYY-MM-DD
  time: string;               // the time used: rounded when Fingercheck rounded it, YYYY-MM-DDTHH:MM:SS
  actual: string;             // when it was punched
  type: string;               // In, Out, Start break...
  department: string | null;  // its code, as on the punch
  position: string | null;
  job: string | null;
  jobName: string | null;
  task: string | null;
  note: string | null;
  source: string | null;      // how it came in ("MobilePunch 166 Collins St, ...", "Mobile", "Web")
  edited: boolean;
  photo: string | null;
};

export type TcPair = { in: TcPunch | null; out: TcPunch | null; hours: number | null };

export type TcPaid = { code: string; name: string; hours: number; department: string | null; position: string | null;
  job: string | null; note: string | null; absence: boolean };

export type TcAbsence = { code: string; name: string; hours: number; status: string | null };

export type TcDay = {
  date: string;
  pairs: TcPair[];
  breaks: { start: TcPunch; end: TcPunch | null }[];
  meals: { start: TcPunch; end: TcPunch | null }[];
  work: number; brk: number; meal: number; total: number;
  scheduled: number | null;
  schedule: { start: string; end: string }[];
  paid: TcPaid[];
  totalHours: number;
  byEarning: Record<string, number>;
  byDepartment: Record<string, number>;
  byPosition: Record<string, number>;
  byJob: Record<string, number>;
  absences: TcAbsence[];
  /** Hours Fingercheck took off the time worked (an automatic meal or break): total time less the hours worked. */
  deduction: number;
  notes: string[];
};

export type TimeCard = {
  employee: { id: string; number: string; name: string };
  start: string; end: string;
  days: TcDay[];
  totals: {
    worked: number; brk: number; meal: number; deduction: number; scheduled: number; total: number;
    working: number; absence: number; paid: number;
    byEarning: { code: string; name: string; hours: number }[];
  };
  /** Names for the codes the rows use. */
  names: { departments: Record<string, string>; positions: Record<string, string>; jobs: Record<string, string> };
  /** Fingercheck read just now, or the run's latest pull. */
  source: 'live' | 'pull';
  readAt: string | null;
  /** What could not be read live and came from the pull instead (or not at all). */
  gaps: string[];
  /** Why the punches are the pull's when the portal is connected to Fingercheck: what it answered. */
  liveProblem: string | null;
};

/* ------------------------------------------------------------------ helpers */

const s = (v: unknown) => (v == null ? '' : String(v).trim());
const orNull = (v: unknown) => s(v) || null;
const dayOf = (v: unknown) => s(v).slice(0, 10);
/** A local Fingercheck time ("2026-11-20T17:22:00") as minutes since the epoch, without any time zone. */
const mins = (v: string) => Date.parse(`${v.slice(0, 19)}Z`) / 60000;
const hoursBetween = (a: string, b: string) => Math.max(0, mins(b) - mins(a)) / 60;
const r2 = (n: number) => Math.round(n * 100) / 100;
const add = (m: Record<string, number>, k: string, h: number) => { if (k && h) m[k] = r2((m[k] ?? 0) + h); };

/** Every day from start to end, as YYYY-MM-DD. */
export function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${start}T12:00:00Z`); t <= Date.parse(`${end}T12:00:00Z`); t += 86400000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** Fingercheck's earning codes as its own time card names them ("Regular 1"), else the portal's words. */
export function earningName(code: unknown): string {
  const c = s(code).toUpperCase();
  const numbered: Record<string, string> = { RG1: 'Regular 1', RG2: 'Regular 2', OT1: 'Overtime 1', OT2: 'Overtime 2' };
  return numbered[c] ?? earning(c);
}

/** One raw punch record (GetAllTimeCardRawData…) as the card holds it. */
export function toPunch(p: any): TcPunch | null {
  const actual = s(p?.ActualTime);
  const time = s(p?.RoundedTime) || actual;
  if (!time) return null;
  const date = dayOf(p?.Date) || time.slice(0, 10);
  const id = orNull(p?.TimeClockHistoryGuid) ?? orNull(p?.PunchID);
  return {
    id, date, time, actual: actual || time,
    type: PUNCH_TYPE[Number(p?.PunchType)] ?? 'In',
    department: orNull(p?.CostCenter1PunchCode) ?? orNull(p?.CostCenter1),
    position: orNull(p?.CostCenter2PunchCode) ?? orNull(p?.CostCenter2),
    job: orNull(p?.JobPunch), jobName: orNull(p?.JobDescriptionPunch), task: orNull(p?.TaskPunch),
    note: orNull(p?.Note),
    source: orNull(p?.EntryDetails) ?? orNull(p?.EntryType),
    edited: p?.IsPunchEdit === true || p?.IsPunchEdit === 1,
    photo: orNull(p?.PunchPhoto)?.replace(/^0{8}-0{4}-0{4}-0{4}-0{12}$/, '') || null,
  };
}

/* Fingercheck's punch type by name as its time-card rows give it ("In", "Auto", "StartBreak"), to its number. */
const TYPE_BY_NAME = new Map(Object.entries(PUNCH_TYPE).map(([k, v]) => [v.replace(/\s+/g, '').toLowerCase(), Number(k)]));
const typeNo = (name: unknown, fallback: number) => TYPE_BY_NAME.get(s(name).replace(/\s+/g, '').toLowerCase()) ?? fallback;

/**
 * The punches on Fingercheck's own Time Card, from its time-card rows (GetAllTimeCards…): each row is an in
 * and an out with their ids, times, types, notes and where they came from. A punch added by hand shows here
 * at once; the raw clock data may not carry it (owner's test, Nov 23 2026: two punches added in the portal
 * were in Fingercheck but not in the raw data read straight after). Made into raw-data records, so the card
 * builds the same way from either.
 */
export function punchesFromTimeCards(rows: any[]): any[] {
  const out: any[] = [];
  for (const r of rows ?? []) {
    const side = (time: unknown, actual: unknown, id: unknown, type: unknown, fallback: number, note: unknown, details: unknown,
      edited: unknown, photo: unknown, job: unknown) => {
      if (!s(time) && !s(actual)) return;
      out.push({
        EmployeeID: r.EmployeeID, EmployeeNumber: r.EmployeeNumber, Date: r.DateWorked,
        ActualTime: s(actual) || s(time), RoundedTime: s(time) || s(actual), PunchType: typeNo(type, fallback),
        CostCenter1PunchCode: r.cc1Code ?? r.CostCenter1, CostCenter2PunchCode: r.cc2Code ?? r.CostCenter2,
        JobPunch: s(job) || r.JobPunch, JobDescriptionPunch: r.JobDescriptionPunch, TaskPunch: r.TaskPunch,
        Note: note, EntryDetails: details, IsPunchEdit: edited === true || Number(edited) === 1, PunchPhoto: photo,
        TimeClockHistoryGuid: id,
      });
    };
    side(r.TimeIn, r.ActualTimeIn, r.InPunchID, r.InPunhType, 0, r.InNote, r.InDetails, r.IsInPunchEdit, r.InPunchPhoto, r.HistoryJobIn);
    side(r.TimeOut, r.ActualTimeOut, r.OutPunchID, r.OutPunhType, 1, r.OutNote, r.OutDetails, r.IsOutPunchEdit, r.OutPunchPhoto, r.HistoryJobOut);
  }
  return out;
}

/**
 * A day's punches, in time order, made into in/out pairs, breaks and meals. A Transfer ends one pair
 * and starts the next on its new job; Auto is an out when someone is clocked in, else an in. A punch
 * with no partner is a pair with one side missing (the missing-punch exception).
 */
export function pairDay(punches: TcPunch[]) {
  const ps = [...punches].sort((a, b) => a.time.localeCompare(b.time));
  const pairs: TcPair[] = [];
  const breaks: TcDay['breaks'] = [];
  const meals: TcDay['meals'] = [];
  let open: TcPunch | null = null;
  let onBreak: TcPunch | null = null;
  let onMeal: TcPunch | null = null;
  const close = (out: TcPunch | null) => {
    pairs.push({ in: open, out, hours: open && out ? r2(hoursBetween(open.time, out.time)) : null });
    open = null;
  };
  for (const p of ps) {
    const t = p.type === 'Auto' ? (open ? 'Out' : 'In') : p.type;
    if (t === 'In') { if (open) close(null); open = p; }
    else if (t === 'Out') { if (open) close(p); else pairs.push({ in: null, out: p, hours: null }); }
    else if (t === 'Transfer') { if (open) close(p); open = p; }
    else if (t === 'Start break') { if (open) close(p); onBreak = p; }
    else if (t === 'End break') { breaks.push({ start: onBreak ?? p, end: onBreak ? p : null }); onBreak = null; open = p; }
    else if (t === 'Start meal') { if (open) close(p); onMeal = p; }
    else if (t === 'End meal') { meals.push({ start: onMeal ?? p, end: onMeal ? p : null }); onMeal = null; open = p; }
  }
  if (open) close(null);
  if (onBreak) breaks.push({ start: onBreak, end: null });
  if (onMeal) meals.push({ start: onMeal, end: null });
  const span = (xs: { start: TcPunch; end: TcPunch | null }[]) => r2(xs.reduce((a, x) => a + (x.end ? hoursBetween(x.start.time, x.end.time) : 0), 0));
  return { pairs, breaks, meals, work: r2(pairs.reduce((a, p) => a + (p.hours ?? 0), 0)), brk: span(breaks), meal: span(meals) };
}

/** A schedule record's start and end as local times; null when it has none. */
function scheduleTimes(x: any): { start: string; end: string } | null {
  const at = (date: unknown, time: unknown) => {
    const t = s(time), d = dayOf(date);
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(t)) return t.slice(0, 19);
    const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i.exec(t);
    if (!m || !d) return null;
    let h = Number(m[1]);
    if (m[3]) h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0);
    return `${d}T${String(h).padStart(2, '0')}:${m[2]}:00`;
  };
  const start = at(x?.StartDate, x?.StartTime);
  const end = at(x?.EndDate ?? x?.StartDate, x?.EndTime);
  return start && end && end > start ? { start, end } : null;
}

/* ------------------------------------------------------------------ the card */

export type TcInput = {
  employee: { id: string; number: string; name: string };
  start: string; end: string;
  raw: any[];          // raw time-card data (every punch)
  paid: any[];         // paid hours
  absences: any[];     // absence requests (flat: Date, Code, Description, Hours, Minutes, AbsenceRequestStatus)
  schedules: any[];    // the schedule (EmployeeNumber, StartDate, StartTime, EndDate, EndTime)
  names?: Partial<TimeCard['names']>;
  source: 'live' | 'pull'; readAt: string | null; gaps?: string[]; liveProblem?: string | null;
};

export function buildTimeCard(x: TcInput): TimeCard {
  const mine = (r: any) => s(r?.EmployeeNumber) === x.employee.number || s(r?.EmployeeID) === x.employee.id;
  const punches = (x.raw ?? []).filter(mine).map(toPunch).filter(Boolean) as TcPunch[];
  const paid = (x.paid ?? []).filter(mine);
  const absences = (x.absences ?? []).filter(mine);
  const schedules = (x.schedules ?? []).filter((r: any) => s(r?.EmployeeNumber) === x.employee.number);
  const absenceCodes = new Set(absences.map((a: any) => s(a?.Code).toUpperCase()).filter(Boolean));
  const TIME_OFF = new Set(['PTO', 'SK', 'HO', 'VAC', 'SICK', 'HOL']);

  const days: TcDay[] = daysBetween(x.start, x.end).map((date) => {
    const { pairs, breaks, meals, work, brk, meal } = pairDay(punches.filter((p) => p.date === date));
    const sched = schedules.filter((r: any) => dayOf(r?.StartDate) === date).map(scheduleTimes).filter(Boolean) as { start: string; end: string }[];
    const lines: TcPaid[] = paid.filter((p: any) => dayOf(p?.DateWorked) === date)
      .map((p: any) => {
        const code = s(p?.EarningCode).toUpperCase();
        const hours = r2(Number(p?.Hours ?? 0));
        return { code, name: earningName(code), hours, department: orNull(p?.cc1Code), position: orNull(p?.cc2Code),
          job: orNull(p?.JobPunch), note: orNull(p?.Notes),
          // Time off: an absence code, or a known time-off code with no punch behind it.
          absence: absenceCodes.has(code) || (TIME_OFF.has(code) && !p?.ActualTimeIn && !p?.ActualTimeOut) };
      })
      // Hours only: a line of money alone (gas, a bonus) has no hours to show.
      .filter((l) => l.hours !== 0);
    const byEarning: Record<string, number> = {}, byDepartment: Record<string, number> = {},
      byPosition: Record<string, number> = {}, byJob: Record<string, number> = {};
    for (const l of lines) {
      add(byEarning, l.code, l.hours);
      if (l.absence) continue;
      add(byDepartment, l.department ?? '', l.hours);
      add(byPosition, l.position ?? '', l.hours);
      add(byJob, l.job ?? '', l.hours);
    }
    const requested: TcAbsence[] = absences.filter((a: any) => dayOf(a?.Date) === date).map((a: any) => ({
      code: s(a?.Code).toUpperCase(), name: s(a?.Description) || earningName(a?.Code),
      hours: r2(Number(a?.Hours ?? 0) + Number(a?.Minutes ?? 0) / 60), status: orNull(a?.AbsenceRequestStatus),
    }));
    /* Time off paid with no request behind it (entered straight onto the card) is an absence on
       Fingercheck's card all the same. */
    const dayAbsences: TcAbsence[] = [...requested, ...lines.filter((l) => l.absence && !requested.some((a) => a.code === l.code))
      .map((l) => ({ code: l.code, name: l.name, hours: l.hours, status: null }))];
    const total = r2(work + brk + meal);
    const totalHours = r2(lines.reduce((a, l) => a + l.hours, 0));
    const workedHours = r2(lines.filter((l) => !l.absence).reduce((a, l) => a + l.hours, 0));
    const notes = [...new Set([...punches.filter((p) => p.date === date).map((p) => p.note), ...lines.map((l) => l.note)]
      .filter(Boolean) as string[])];
    return {
      date, pairs, breaks, meals, work, brk, meal, total,
      scheduled: sched.length ? r2(sched.reduce((a, r) => a + hoursBetween(r.start, r.end), 0)) : null,
      schedule: sched, paid: lines, totalHours, byEarning, byDepartment, byPosition, byJob, absences: dayAbsences,
      // Rounding can leave a hundredth either way; only a real deduction is shown.
      deduction: total && workedHours && total - workedHours > 0.05 ? r2(total - workedHours) : 0,
      notes,
    };
  });

  const sum = (f: (d: TcDay) => number) => r2(days.reduce((a, d) => a + f(d), 0));
  const earn: Record<string, number> = {};
  for (const d of days) for (const [k, h] of Object.entries(d.byEarning)) add(earn, k, h);
  const absence = sum((d) => d.paid.filter((l) => l.absence).reduce((a, l) => a + l.hours, 0));
  const paidTotal = sum((d) => d.totalHours);
  return {
    employee: x.employee, start: x.start, end: x.end, days,
    totals: {
      worked: sum((d) => d.work), brk: sum((d) => d.brk), meal: sum((d) => d.meal), deduction: sum((d) => d.deduction),
      scheduled: sum((d) => d.scheduled ?? 0), total: sum((d) => d.total),
      working: r2(paidTotal - absence), absence, paid: paidTotal,
      byEarning: Object.entries(earn).map(([code, hours]) => ({ code, name: earningName(code), hours }))
        .sort((a, b) => a.code.localeCompare(b.code)),
    },
    names: { departments: x.names?.departments ?? {}, positions: x.names?.positions ?? {}, jobs: x.names?.jobs ?? {} },
    source: x.source, readAt: x.readAt, gaps: x.gaps ?? [], liveProblem: x.liveProblem ?? null,
  };
}
