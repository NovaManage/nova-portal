import { fmtMoney } from '@/components/ui/format';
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

// A size: the words around it say which way, so no brackets.
const money = (n: number) => fmtMoney(Math.abs(Number(n)));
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
  if (/^(?:unit )?paint\b|unit paint|paint bill/i.test(t)) return { label: 'Open the unit paints', href: `${base}/paint` };
  if (/tub|no matched unit|no rate/i.test(t)) return { label: 'Open the tub jobs', href: `${base}/tubs` };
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
 * Step 8 ("Process, then the portal confirms"), said as its problems. Pure, so every branch is tested
 * (scripts/test-payroll-issues). In Dec 2026 the step stayed not done with a failing check and register
 * differences waiting to be acknowledged at the same time, and the page showed neither: both are said.
 */
export function processIssues(x: {
  done: boolean; mode: string; approvalOk: boolean; processedAt: string | null; polling: boolean;
  checks: any[]; diffBills: { label: string; diff: number }[]; tieAcked: boolean; base: string;
  n: { tovi: number }; when: (iso: string) => string; checkTags: (c: any) => Record<string, unknown>;
  /** Where a check's gap is found, when not on the Bills tab (a contractor's or on-call check: their working). */
  hrefOf?: (c: any) => string | null;
}): RunIssue[] {
  if (x.done) return [];
  if (x.mode !== 'actual') {
    if (!x.approvalOk && !x.processedAt) return [{ key: 'process:locked', tone: 'wait', text: 'Waiting for the approver’s approval',
      detail: `The payroll is processed once it is approved (Step ${x.n.tovi}).`, fix: { label: `Go to Step ${x.n.tovi}`, href: `${x.base}?step=tovi` } }];
    if (x.polling) return [{ key: 'process:polling', tone: 'wait', text: 'The portal is looking for the processed checks',
      detail: `Every 2 minutes since ${x.when(x.processedAt!)}, for an hour. Nothing to do.`, fix: null }];
    if (x.processedAt) return [{ key: 'process:nochecks', tone: 'stop', text: 'No processed checks an hour after it was marked processed',
      detail: 'Fingercheck still shows the payroll as not processed. Check that Complete Payroll went through, then press “I’ve processed it” again.',
      fix: { label: 'Open Fingercheck', href: 'https://app.fingercheck.com' } }];
    return [{ key: 'process:todo', tone: 'stop', text: 'The payroll is not processed in Fingercheck yet',
      detail: 'Click Complete Payroll in Fingercheck, then press “I’ve processed it” here.', fix: { label: 'I’ve processed it', href: ACTION } }];
  }
  const failing = x.checks.filter((c) => c.ok === false);
  const moved = x.diffBills.filter((b) => Math.abs(b.diff) > 0.005);
  return [
    ...failing.map((c, i) => checkIssue(c, { ...x.checkTags(c), href: x.hrefOf?.(c) ?? `${x.base}?details=bills&step=process#checks` }, i)),
    ...(moved.length && !x.tieAcked ? [{ key: 'process:diffs', tone: 'stop' as const, bill: true,
      text: `The checks differ from the register on ${plural(moved.length, 'bill')}`,
      detail: `${moved.map((b) => `${b.label} ${b.diff > 0 ? 'up' : 'down'} ${money(b.diff)}`).join('; ')}. `
        + 'Read why, then press “I’ve looked at the differences”.',
      fix: { label: 'See why they differ', href: DETAIL } }] : []),
  ];
}

/* ------------------------------------------------------------ less noise (owner, Dec 8 2026: "simplify the
   pages that show errors to reduce page noise and not to confuse the user") */

/** Tags that say who may read a line's figures, joined: a line built from several says the strictest. */
function joinTags(xs: RunIssue[]): Partial<RunIssue> {
  const pay = [...new Set(xs.flatMap((x) => x.pay ?? []))];
  return { ...(pay.length ? { pay } : {}), ...(xs.every((x) => x.bill) ? { bill: true } : {}),
    ...(xs.some((x) => x.swap) ? { swap: xs.flatMap((x) => x.swap ?? []) } : {}) };
}

/**
 * The failing checks on a step that only hands the figures on (Steps 7 to 9): one line naming each, the way to
 * the checks, not the same list again on every step. Step 6, where they are put right, keeps one line each.
 */
export function groupChecks(issues: RunIssue[], href: string): RunIssue[] {
  const ties = issues.filter((i) => i.key.startsWith('tie:'));
  if (ties.length < 2) return issues;
  const names = ties.map((t) => t.text.replace(/: doesn’t match$/, ''));
  const one: RunIssue = { key: 'ties', tone: 'stop', text: `${ties.length} checks don’t match`,
    detail: `${names.join('; ')}. Each has to match to the penny.`,
    figures: ties.map((t) => `${t.text.replace(/: doesn’t match$/, '')}: ${t.detail ?? ''}`),
    ...joinTags(ties), fix: { label: 'Find the gaps', href } };
  if (one.pay) one.plainDetail = one.detail;
  const at = issues.indexOf(ties[0]);
  return [...issues.slice(0, at).filter((i) => !ties.includes(i)), one, ...issues.slice(at).filter((i) => !ties.includes(i))];
}

/** Lines of one kind with the same fix said once, with how many, the first named and the rest under Show the figures. */
export function groupSame(issues: RunIssue[], prefix: string, text: (n: number) => string): RunIssue[] {
  const same = issues.filter((i) => i.key.startsWith(prefix));
  if (same.length < 2) return issues;
  const fixes = new Set(same.map((i) => i.fix?.href));
  const one: RunIssue = { key: prefix.replace(/:$/, ''), tone: same.some((i) => i.tone === 'stop') ? 'stop' : same[0].tone,
    text: text(same.length), detail: `${same[0].detail ?? same[0].text} — and ${same.length - 1} more.`,
    figures: same.map((i) => i.detail ?? i.text), ...joinTags(same),
    fix: fixes.size === 1 ? same[0].fix : { label: 'See each one', href: same[0].fix?.href ?? ACTION } };
  const at = issues.indexOf(same[0]);
  return [...issues.slice(0, at).filter((i) => !same.includes(i)), one, ...issues.slice(at).filter((i) => !same.includes(i))];
}

/**
 * A step locked behind an earlier one says only what it waits for: the problems it would inherit are said on
 * the step where they are put right.
 */
export function onlyWaitsWhenLocked<T extends { status: string; issues?: RunIssue[] }>(s: T): T {
  if (s.status !== 'not_started') return s;
  const waits = (s.issues ?? []).filter((i) => i.tone === 'wait');
  return waits.length ? { ...s, issues: waits } : s;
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
