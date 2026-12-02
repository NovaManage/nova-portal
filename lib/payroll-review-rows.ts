/**
 * What the reviewer confirms every run, for every employee paid: gas Yes/No,
 * position and department on the time card against the defaults, and — SBM
 * only — which properties the punches were on, with hours. No money: no gas
 * amounts, no rates, no pay. Built from the pull alone.
 */

export type ReviewRow = {
  emp: string; name: string; number: string;
  gas: 'yes' | 'no' | '1099';
  positions: { now: string[]; usual: string };
  departments: { now: string[]; usual: string };
  /** SBM properties worked, with hours, largest first; `outside` when not one of their department's. */
  properties: { name: string; hours: number; outside?: boolean }[];
  /** The SBM properties their department covers (usual department, and any on the time card). */
  deptProperties: { dept: string; properties: string[] }[];
  /** What is not the default, in words. */
  differs: string[];
};

import { personName, teamLabel } from '@/lib/payroll-words';

const clean = (s: unknown) => String(s ?? '').trim();
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = (n: number) => Math.round(n * 100) / 100;
/** "NOVA SOUTH" → "Nova South"; anything already in mixed case is left alone. */
export const title = (s: unknown) => {
  const t = clean(s);
  return t && t === t.toUpperCase() && /[A-Z]{3}/.test(t)
    ? t.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : t;
};

export function buildReviewRows(data: Record<string, any[]>, opts: {
  /** Job code (lower-case) → the property short name it belongs to. */
  unitProperty: Map<string, string>;
  /** Property short names in SBM. */
  sbm: Set<string>;
  /** Department code → the SBM properties it covers (maintenance, janitor, security, additional maintenance). */
  deptProperties?: Map<string, string[]>;
  /** Employee ids whose gas is agreed, so a 1099 among them is not read back as a mistake. */
  gasAgreed?: Set<string>;
}): ReviewRow[] {
  const employees = new Map<string, any>((data.employees ?? []).map((e: any) => [String(e.EmployeeID), e]));
  const deptDesc = new Map<string, string>((data.cost_centers_1 ?? []).map((c: any) => [clean(c.Code), clean(c.Description)]));
  const posName = new Map<string, string>((data.cost_centers_2 ?? []).map((c: any) => [clean(c.Code), title(c.Description) || clean(c.Code)]));
  // Never a raw code for the reviewer: "SBM janitor (Sonia Arden)", "Nova Mgmt".
  const dept = (c: string) => c ? teamLabel(c, deptDesc.get(c)) : '';
  const pos = (c: string) => c ? (posName.get(c) ?? c) : '';

  const by = new Map<string, { name: string; gas: boolean; pos: Set<string>; dep: Set<string>; props: Map<string, number> }>();
  for (const p of data.paid_hours ?? []) {
    if (p.DoNotTransferHoursToPayroll === true) continue;
    const id = String(p.EmployeeID);
    const cur = by.get(id) ?? { name: personName(employees.get(id)?.LastFirst ?? p.LastFirst), gas: false,
      pos: new Set<string>(), dep: new Set<string>(), props: new Map<string, number>() };
    if (clean(p.EarningCode).toLowerCase() === 'gas') {
      if (num(p.Hours) > 0 || num(p.Amount) > 0) cur.gas = true;
    } else {
      if (clean(p.cc2Code)) cur.pos.add(clean(p.cc2Code));
      if (clean(p.cc1Code)) cur.dep.add(clean(p.cc1Code));
      const prop = opts.unitProperty.get(clean(p.JobPunch).toLowerCase());
      if (prop && opts.sbm.has(prop) && num(p.Hours) > 0) cur.props.set(prop, (cur.props.get(prop) ?? 0) + num(p.Hours));
    }
    by.set(id, cur);
  }

  return [...by.entries()].map(([id, v]) => {
    const e = employees.get(id);
    const ten99 = clean(e?.EETaxType).toUpperCase().startsWith('NEC');
    const usualPos = clean(e?.CostCenter2), usualDep = clean(e?.CostCenter1);
    const posNow = [...v.pos], depNow = [...v.dep];
    const differs: string[] = [];
    const posOff = posNow.filter((c) => c !== usualPos);
    const depOff = depNow.filter((c) => c !== usualDep);
    if (posOff.length) differs.push(`position ${posOff.map(pos).join(', ')} (usually ${pos(usualPos) || 'none'})`);
    if (depOff.length) differs.push(`department ${depOff.map(dept).join(', ')} (usually ${dept(usualDep) || 'none'})`);
    // Gas on a 1099 is agreed for one person by name; for anyone else it is worth asking about.
    if (ten99 && v.gas && !opts.gasAgreed?.has(id)) differs.push('gas for a 1099 employee');
    const deptCodes = [...new Set([usualDep, ...depNow].filter(Boolean))];
    // "SBM janitor (Sonia Arden)": the team in words, never its code.
    const deptProperties = deptCodes.map((c) => ({ dept: dept(c),
      properties: [...(opts.deptProperties?.get(c) ?? [])].sort() }))
      .filter((d) => d.properties.length);
    const covered = new Set(deptProperties.flatMap((d) => d.properties));
    return {
      emp: id, name: v.name, number: clean(e?.EmployeeNumber),
      gas: ten99 ? '1099' : v.gas ? 'yes' : 'no',
      positions: { now: posNow.map(pos), usual: pos(usualPos) },
      departments: { now: depNow.map(dept), usual: dept(usualDep) },
      properties: [...v.props.entries()].map(([name, h]) => ({ name, hours: r2(h),
        outside: deptProperties.length > 0 && !covered.has(name) ? true : undefined })).sort((a, b) => b.hours - a.hours),
      deptProperties,
      differs,
    } as ReviewRow;
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** What a row showed when it was answered: if it changes, the answer is asked for again. */
export const seenOf = (r: ReviewRow) => ({ gas: r.gas, positions: r.positions, departments: r.departments,
  properties: r.properties.map((p) => `${p.name}:${p.hours}`) });

/* The answer is stored in a jsonb column, and jsonb hands its keys back shortest first
   rather than in the order they were written. Compared as text, a row therefore never
   matched the copy kept when it was answered: every Correct read back as a row that had
   changed since, and the review could not be finished. Compare the values, with the keys
   put in one order first. */
const ordered = (v: any): any =>
  Array.isArray(v) ? v.map(ordered)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordered(v[k])]))
  : v;
export const sameSeen = (a: any, b: any) =>
  JSON.stringify(ordered(a ?? null)) === JSON.stringify(ordered(b ?? null));
