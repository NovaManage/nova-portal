/**
 * MyCTSavings against Fingercheck, every run: who is matched to whom, and one
 * line per mismatch saying exactly what to do in MyCTSavings.
 *
 * Matching: the export's External Payroll ID is the Fingercheck employee
 * number, leading zeros kept, and matches exactly. Only where it is blank does
 * a name match count — and only once an admin has confirmed it (remembered by
 * Participant ID). Nothing is guessed; anything unmatched is shown.
 *
 * Who must be in MyCTSavings: every active W2 employee who works in
 * Connecticut. Work state comes from Fingercheck (lib/work-state). The
 * per-person "required / not required" set in the portal beats it. 1099s
 * never are.
 */

import { proposeMatch, fullName, type Participant } from '@/lib/ctsavings-export';
import { dayWords } from '@/lib/dates';

export type Employee = { id: string; number: string; name: string; tax: string; hireDate: string | null;
  terminationDate: string | null; position: string;
  /** The latest day they punched or were paid, from the pull. A termination date before it does not count. */
  lastActivity?: string | null };

/** A termination date counts only if they have not punched or been paid since. */
export const terminated = (e: Employee) =>
  Boolean(e.terminationDate && !(e.lastActivity && e.lastActivity > e.terminationDate));

export type Match = { participant: Participant; employeeId: string | null; how: 'payroll_id' | 'confirmed' | null;
  proposal: { id: string; name: string } | null };

export type CrossLine = {
  key: string; kind: 'add' | 'terminate' | 'terminate_absent' | 'reactivate' | 'confirm' | 'unknown_state' | 'ny' | 'id_name' | 'not_in_fc';
  who: string; action: string; detail: string;
  /** Only "Add" lines hold Step 4. */
  blocks: boolean;
  /**
   * The fields the detail says beyond what everyone with the step sees: a line whose reason is the
   * person's work state says that state, which is read from the SUI code on their checks ('sui').
   * `plain` is the same detail without it, for anyone without the field.
   */
  reveals?: Array<'sui'>; plain?: string;
  /** Information only: the office decides; nothing to tick. */
  info: boolean;
};

const words = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
const lastOf = (lastFirst: string) => words(lastFirst.split(',')[0]).filter((w) => !['jr', 'sr'].includes(w)).join(' ');

/** Participant → Fingercheck employee: by External Payroll ID; else a confirmed name match; else a proposal. */
export function matchParticipants(ps: Participant[], employees: Employee[], confirmed: Map<string, string>): Match[] {
  const byNumber = new Map(employees.map((e) => [e.number, e]));
  const forNames = employees.map((e) => ({ id: e.id, number: e.number, lastFirst: e.name }));
  return ps.map((p) => {
    if (p.externalId) {
      const e = byNumber.get(p.externalId);
      return { participant: p, employeeId: e?.id ?? null, how: e ? 'payroll_id' as const : null, proposal: null };
    }
    const c = confirmed.get(p.id);
    if (c && employees.some((e) => e.id === c)) return { participant: p, employeeId: c, how: 'confirmed' as const, proposal: null };
    const prop = proposeMatch(p, forNames);
    return { participant: p, employeeId: null, how: null, proposal: prop ? { id: prop.id, name: prop.lastFirst } : null };
  });
}

/** The reason said without the work state, for anyone who may not see it (it is the SUI code's). */
export const STATE_PLAIN_REQUIRED = 'required: set from their work state';
export const STATE_PLAIN_NOT_REQUIRED = 'set from their work state';

/** Is this employee required to be in MyCTSavings, and why. */
export function requirement(e: Employee, state: string | null, override: 'required' | 'not_required' | null) {
  if (String(e.tax).toUpperCase().startsWith('NEC')) return { required: false, why: '1099: never required' };
  if (override === 'required') return { required: true, why: 'set to required in the portal' };
  if (override === 'not_required') return { required: false, why: 'set to not required in the portal' };
  // The state is the SUI code's: `fromState` says the reason names it (redact: the sui field).
  if (state === 'CT') return { required: true, why: 'works in Connecticut', fromState: true };
  if (state) return { required: false, why: `works in ${state}`, fromState: true };
  return { required: null as boolean | null, why: 'work state unknown: no check in the last six months' };
}

export function crossCheck(opts: {
  matches: Match[]; employees: Employee[];
  workState: Map<string, string>;
  overrides: Map<string, 'required' | 'not_required'>;
  /** Paid on this run (or the latest checks). */
  paid: Set<string>;
  /** New hires: hired on or after this date (the period start, or the last upload, whichever is earlier). */
  newSince: string;
}): CrossLine[] {
  const { matches, employees, workState, overrides, paid, newSince } = opts;
  const out: CrossLine[] = [];
  // Someone a blank-ID participant is proposed as is in MyCTSavings, just not confirmed: the to-do is to confirm, not to add.
  const proposedIds = new Set(matches.filter((m) => !m.employeeId && m.proposal).map((m) => m.proposal!.id));
  const byId = new Map(employees.map((e) => [e.id, e]));

  for (const e of employees) {
    const req = requirement(e, workState.get(e.id) ?? null, overrides.get(e.id) ?? null);
    const m = matches.find((x) => x.employeeId === e.id);
    // A termination date with pay or punches after it is a leftover: no MyCTSavings change is
    // suggested for it (an exception says to clear it in Fingercheck instead).
    if (terminated(e)) {
      if (m && m.participant.status !== 'Terminated') {
        out.push({ key: `term:${e.id}`, kind: 'terminate', who: e.name, blocks: false, info: false,
          action: 'Mark as Terminated in MyCTSavings',
          detail: `Fingercheck terminated ${dayWords(e.terminationDate, { year: true })}; MyCTSavings has them ${m.participant.status}.` });
      }
      continue;
    }
    if (!m && proposedIds.has(e.id)) {
      // covered by the participant's "Confirm the match" line below
    } else if (!m && req.required === true && !String(e.tax).toUpperCase().startsWith('NEC')) {
      const isNew = Boolean(e.hireDate && e.hireDate.slice(0, 10) >= newSince);
      out.push({ key: `add:${e.id}`, kind: 'add', who: e.name, blocks: true, info: false,
        action: 'Add to MyCTSavings',
        detail: `External Payroll ID ${e.number}; hired ${dayWords(e.hireDate, { year: true })}${isNew ? ' (new hire)' : ''}; ${req.why}.`,
        ...(('fromState' in req && req.fromState) ? { reveals: ['sui'] as Array<'sui'>,
          plain: `External Payroll ID ${e.number}; hired ${dayWords(e.hireDate, { year: true })}${isNew ? ' (new hire)' : ''}; ${STATE_PLAIN_REQUIRED}.` } : {}) });
    } else if (!m && req.required === null && !String(e.tax).toUpperCase().startsWith('NEC')) {
      out.push({ key: `state:${e.id}`, kind: 'unknown_state', who: e.name, blocks: false, info: false,
        action: 'Set MyCTSavings required or not required',
        detail: `${req.why} (position ${e.position || 'none'}). Set it on Payroll setup → Employees.` });
    }
    if (m && m.participant.status === 'Terminated' && paid.has(e.id)) {
      out.push({ key: `react:${e.id}`, kind: 'reactivate', who: e.name, blocks: false, info: false,
        action: 'Rehired? Re-activate in MyCTSavings',
        detail: 'Terminated in MyCTSavings, but active and paid in Fingercheck.' });
    }
    if (m && req.required === false && !String(e.tax).toUpperCase().startsWith('NEC')) {
      out.push({ key: `ny:${e.id}`, kind: 'ny', who: e.name, blocks: false, info: true,
        action: 'For information: the office decides',
        detail: `In MyCTSavings (${m.participant.status}), but not required: ${req.why}.`,
        ...(('fromState' in req && req.fromState) ? { reveals: ['sui'] as Array<'sui'>,
          plain: `In MyCTSavings (${m.participant.status}), but not required: ${STATE_PLAIN_NOT_REQUIRED}.` } : {}) });
    }
    if (m?.how === 'payroll_id' && lastOf(e.name) !== words(m.participant.last).filter((w) => !['jr', 'sr'].includes(w)).join(' ')) {
      out.push({ key: `idname:${e.id}`, kind: 'id_name', who: e.name, blocks: false, info: true,
        action: 'For information: same External Payroll ID, different names',
        detail: `MyCTSavings has “${fullName(m.participant)}” on ${e.number}.` });
    }
  }

  for (const m of matches) {
    if (m.employeeId && byId.has(m.employeeId)) continue;
    const p = m.participant;
    if (m.proposal) {
      out.push({ key: `confirm:${p.id}`, kind: 'confirm', who: fullName(p), blocks: false, info: false,
        action: 'Confirm the match (or add the External Payroll ID in MyCTSavings)',
        detail: `No External Payroll ID; by name this is ${m.proposal.name}. Confirm it on Payroll setup → MyCTSavings.` });
    } else if (p.status !== 'Terminated') {
      out.push({ key: `absent:${p.id}`, kind: 'terminate_absent', who: fullName(p), blocks: false, info: false,
        action: 'Mark as Terminated in MyCTSavings',
        detail: `In MyCTSavings as ${p.status}, but not an active Fingercheck employee${p.externalId ? ` (External Payroll ID ${p.externalId} is not on Fingercheck’s active list)` : ''}.` });
    } else {
      out.push({ key: `gone:${p.id}`, kind: 'not_in_fc', who: fullName(p), blocks: false, info: true,
        action: 'In MyCTSavings, not in Fingercheck', detail: 'Already Terminated in MyCTSavings: nothing to do.' });
    }
  }
  const order: CrossLine['kind'][] = ['add', 'unknown_state', 'confirm', 'terminate', 'terminate_absent', 'reactivate', 'id_name', 'ny', 'not_in_fc'];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.who.localeCompare(b.who));
}

/** The to-dos as one list, for the notice email. */
export function crossCheckText(lines: CrossLine[]) {
  const todo = lines.filter((l) => !l.info);
  const info = lines.filter((l) => l.info);
  return [
    todo.length ? `To do in MyCTSavings (${todo.length}):` : 'Nothing to do in MyCTSavings.',
    ...todo.map((l) => `• ${l.who} — ${l.action}. ${l.detail}`),
    ...(info.length ? ['', `For information (${info.length}):`, ...info.map((l) => `• ${l.who} — ${l.detail}`)] : []),
  ].join('\n');
}
