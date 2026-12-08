/**
 * What stops a pay run's step, said one way everywhere (owner, Dec 8 2026: "go through the payroll errors
 * and issues process and redesign the whole thing making sure that every error and alert shows properly,
 * explains what the issue is, and tells you how to resolve it … a simple error and fix").
 *
 * Every step that is not done carries `issues`: one per thing that holds it, each with
 * - `text`: one plain line, what is wrong;
 * - `detail`: the one thing it concerns (which check, person, property, bill), with a figure only when
 *   the figure is the point ("Out by $11.73");
 * - `fix`: the one thing to do and the exact place it is done. An `href` that starts with `#` is on the
 *   step itself: `#run-action` is the step's own button, `#detail` opens the step's details, any other
 *   `#id` is a part of the step's card;
 * - `skip: 'item'` when the line can be ticked off with a note saying why;
 * - `figures`: the working behind it, folded under "Show the figures".
 *
 * Nothing here decides what counts as a problem: the guide's own gates do, unchanged. This only says
 * them. The lines carry the same tags as the guide's to-dos (`pay`, `plain`, `bill`, `typed`, `swap`), so
 * lib/permissions/redact hides the same things in them (redactGuide).
 */

export type IssueTone = 'stop' | 'warn' | 'wait';
export type RunIssue = {
  key: string;
  tone: IssueTone;
  text: string;
  detail?: string;
  fix: { label: string; href: string } | null;
  skip?: 'item';
  figures?: string[];
  /* Redaction tags, as on the guide's lines (lib/payroll-guide GuideStep). `plain` is `text` without
     the fields in `pay`; `plainDetail` is `detail` without them. */
  pay?: string[]; plain?: string; plainDetail?: string; bill?: boolean; total?: boolean;
  typed?: (string | null | undefined)[]; swap?: any[];
};

export const ACTION = '#run-action';
export const DETAIL = '#detail';

const money = (n: number) => `$${Math.abs(Number(n)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Where a line on the run that "still needs a decision" (the run's `problems`, worked out in
 * lib/payroll-load) is put right: the setup section its own words name, otherwise the figures
 * behind the run, where every row is laid out.
 */
export function problemFix(text: string, base: string): { label: string; href: string } {
  const t = String(text);
  if (/Payroll setup → Rates|rate is in force/i.test(t)) return { label: 'Set the rate', href: '/payroll/setup#rates' };
  if (/Calendar|whole work weeks/i.test(t)) return { label: 'Fix the period', href: '/payroll/setup#calendar' };
  if (/Setup, Managers|not assigned to any property/i.test(t)) return { label: 'Assign the manager', href: '/payroll/setup#managers' };
  if (/Setup, Invoices|invoice target|The invoice .* (cover|account number)/i.test(t)) return { label: 'Fix the invoice', href: '/payroll/setup#billing' };
  if (/department of any property|is on no property that is being billed|covered by properties/i.test(t)) return { label: 'Fix the property’s department', href: '/payroll/setup#properties' };
  if (/no property to bill it to|gas/i.test(t)) return { label: 'Check the gas', href: `${base}?step=review` };
  if (/tub|unit paint|no matched unit|no rate/i.test(t)) return { label: 'Open the tub jobs', href: `${base}/tubs` };
  return { label: 'See the row', href: `${base}?details=import&step=post` };
}

/**
 * The run's tie-out checks that fail, said as problems on a step: the check by name, how far out,
 * and where the gap is found. `line` is the step's own to-do line for the check (lib/payroll-guide),
 * whose tags say who may read its figures.
 */
export function checkIssue(c: any, line: any, i: number): RunIssue {
  const gap = c.unit === 'hours' ? `${Math.abs(Number(c.difference ?? 0)).toFixed(2)} hours` : money(Number(c.difference ?? 0));
  const tags: Partial<RunIssue> = {};
  for (const k of ['pay', 'bill', 'swap'] as const) if (line?.[k] !== undefined) (tags as any)[k] = line[k];
  const label = String(c.label ?? 'A check');
  return {
    key: `tie:${i}`, tone: 'stop',
    text: `${label}: doesn’t match`,
    detail: `Out by ${gap}${c.note ? `: ${c.note}` : ''}`,
    ...(line?.plain ? { plainDetail: 'It has to match to the penny before the figures go further.' } : {}),
    fix: line?.href ? { label: /details=bills/.test(String(line.href)) ? 'Find the gap'
      : /working|step=register/.test(String(line.href)) ? 'Open the working' : 'Find who is out', href: String(line.href) }
      : { label: 'Find who is out', href: '#who-to-check' },
    ...tags,
  };
}

/**
 * A step not done that has no problem of its own said: each of its gate's reasons as a problem,
 * with the step's one action as the fix. Kept for anything a step does not name itself yet, so no
 * reason is ever left without the way to deal with it.
 */
export function fallbackIssues(step: { key: string; status: string; gate: { ok: boolean; reasons: string[] };
  cta?: { label: string; href: string } | null }): RunIssue[] {
  if (step.gate.ok || ['done', 'skipped'].includes(step.status)) return [];
  const own = step.cta && !String(step.cta.href).endsWith(`?step=${step.key}`) ? step.cta : { label: 'Do it here', href: ACTION };
  return step.gate.reasons.filter(Boolean).map((r, n) => ({ key: `gate:${n}`, tone: 'stop' as const, text: r, fix: own }));
}

/** Every problem a step says has a fix or is a wait, and a line of its own: the shape the page relies on. */
export function wellFormed(issues: RunIssue[]): string[] {
  const out: string[] = [];
  const keys = new Set<string>();
  for (const i of issues) {
    if (!i.text || /\n/.test(i.text)) out.push(`${i.key}: one line saying what is wrong`);
    if (i.tone !== 'wait' && !i.fix) out.push(`${i.key}: no fix`);
    if (i.fix && (!i.fix.label || !i.fix.href)) out.push(`${i.key}: a fix needs its words and where it goes`);
    if (keys.has(i.key)) out.push(`${i.key}: said twice`);
    keys.add(i.key);
  }
  return out;
}

export { plural as issuePlural };
