/**
 * A punch as the time card's form gives it, checked, and as Fingercheck's API takes it (its Clock Punch
 * Data Object: EmployeeNumber, PunchType, TimePunch, CostCenter1, CostCenter2, Job, Task, Note, PunchID).
 *
 * Pure, so scripts/test-timecard.mts holds every rule: a punch is on a day of the run's pay period, at a
 * real time, of one of Fingercheck's types, and its note is at most 1,000 characters. Nothing here talks
 * to Fingercheck; lib/fingercheck-write.ts sends what this builds.
 */

import { PUNCH_TYPE, type TcPunch } from '@/lib/payroll-timecard';

export type PunchInput = {
  date: string;              // YYYY-MM-DD, the day it counts on
  time: string;              // HH:MM, 24-hour, New York time as Fingercheck holds it
  type: string;              // In, Out, Start break, End break, Transfer, Start meal, End meal, Auto
  department?: string | null;
  position?: string | null;
  job?: string | null;
  task?: string | null;
  note?: string | null;
};

/** The types a person may choose, in Fingercheck's order. */
export const PUNCH_TYPES = Object.values(PUNCH_TYPE);
const TYPE_CODE = new Map(Object.entries(PUNCH_TYPE).map(([k, v]) => [v, Number(k)]));

const NOTE_MAX = 1000;
const trim = (v: unknown) => (v == null ? '' : String(v).trim());

/** Why this punch cannot be sent, in plain words; null when it can. */
export function punchProblem(x: PunchInput, period: { start: string; end: string }): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trim(x.date))) return 'Choose the day the punch is for.';
  if (x.date < period.start || x.date > period.end) return 'A punch can only be on a day of this pay period.';
  const m = /^(\d{1,2}):(\d{2})$/.exec(trim(x.time));
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return 'Give the punch time, for example 8:05 AM.';
  if (!TYPE_CODE.has(trim(x.type))) return 'Choose the punch type.';
  if (trim(x.note).length > NOTE_MAX) return `The note is too long: keep it to ${NOTE_MAX.toLocaleString('en-US')} characters.`;
  return null;
}

/** "08:05" from a Fingercheck local time ("2026-12-07T08:05:00"). */
export const hhmm = (v: string | null | undefined) => (/T(\d{2}:\d{2})/.exec(v ?? '')?.[1] ?? '');

/** The form's starting values for a punch already on the card. */
export function inputFromPunch(p: TcPunch): PunchInput {
  return { date: p.date, time: hhmm(p.time), type: p.type, department: p.department, position: p.position,
    job: p.job, task: p.task, note: p.note };
}

/** What Fingercheck's AddPunch / EditPunch / DeletePunch take. PunchID only for a punch already there. */
export function punchBody(employeeNumber: string, x: PunchInput, punchId?: string | null) {
  const [h, mm] = trim(x.time).split(':');
  const body: Record<string, unknown> = {
    EmployeeNumber: employeeNumber,
    PunchType: TYPE_CODE.get(trim(x.type)),
    TimePunch: `${trim(x.date)}T${h.padStart(2, '0')}:${mm}:00`,
    CostCenter1: trim(x.department) || null,
    CostCenter2: trim(x.position) || null,
    Job: trim(x.job) || null,
    Task: trim(x.task) || null,
    Note: trim(x.note) || null,
  };
  if (punchId) body.PunchID = punchId;
  return body;
}

/** The punch as it is kept in the log (payroll_punch_edits before / after): the same fields, by name. */
export function logged(x: PunchInput | null) {
  if (!x) return null;
  return { date: trim(x.date), time: trim(x.time), type: trim(x.type), department: trim(x.department) || null,
    position: trim(x.position) || null, job: trim(x.job) || null, task: trim(x.task) || null, note: trim(x.note) || null };
}

/**
 * Did Fingercheck take it? After the change the card is read again: an added or changed punch is there
 * on its day at its minute and type (and on its job when one was asked for); a deleted one is gone.
 */
export function changeSeen(kind: 'add' | 'edit' | 'delete', after: TcPunch[], x: PunchInput | null, punchId: string | null): boolean {
  if (kind === 'delete') return !after.some((p) => p.id && p.id === punchId);
  if (!x) return false;
  return after.some((p) => p.date === x.date && (hhmm(p.time) === trim(x.time).padStart(5, '0') || hhmm(p.actual) === trim(x.time).padStart(5, '0'))
    && p.type === trim(x.type) && (!trim(x.job) || p.job === trim(x.job)));
}
