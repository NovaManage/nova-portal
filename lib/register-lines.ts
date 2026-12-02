/**
 * The line items of Fingercheck's Payroll Preview Register (the PDF downloaded at the Preview
 * step): each person's earnings line by line — pay type, hours, rate, amount — and the report's
 * own totals by pay code.
 *
 * Why (owner, Nov 24 2026): the approval page compared each person's gross with their time card
 * and guessed what the difference was. The register's lines say it exactly: On Call 42 h at
 * $36.75, a Salary of $2,000 for someone who also punches, a 1099 payment. The PDF also prints each
 * check's taxes, deductions and net, so it is the whole register on its own (`registerFromLines`)
 * and the .xls is no longer needed ("I don't want to have to upload so many reports"). Every
 * figure is held to the report's own totals: each person's lines to their Total Earning, each pay
 * code to its report total, everyone's tax, deductions and net to the report's, or it is refused.
 *
 * Read from the text's positions on the page (pdf.js through unpdf): the columns are found from
 * the header on each page (Earnings, Hours, Rate, Amount, then Employee Tax), so a page laid out
 * a little differently still reads. `linesFromPages` is pure, for scripts/test-approval-paytypes.mts.
 */

export type RegisterLine = { name: string; hours: number; rate: number; amount: number };
/** Cents, as the register prints them for a check (and, summed, for the whole report). */
export type CheckFigures = { eeTax: number | null; erTax: number | null; deductions: number | null;
  net: number | null; check: number | null; directDeposit: number | null };
export type RegisterPerson = CheckFigures & { number: string; name: string; lines: RegisterLine[];
  /** The register's own "Total Earning" for them: hours, and amount in cents. */
  totalHours: number; total: number };
export type RegisterLines = { people: RegisterPerson[]; reportTotals: { name: string; hours: number; amount: number }[];
  /** Cents: the report's Total Earnings, and its hours. */ reportTotal: number | null; reportHours: number | null;
  /** The report's own totals of tax, deductions and net pay. */ report: CheckFigures; problems: string[] };

const noFigures = (): CheckFigures => ({ eeTax: null, erTax: null, deductions: null, net: null, check: null, directDeposit: null });

/** A pay code as the Report Totals print it ("RG1", "SA") in the words the lines use ("Regular 1", "Salary"). */
export function codeName(code: string): string {
  const c = code.trim().toUpperCase();
  const m: Record<string, string> = { RG1: 'Regular 1', RG2: 'Regular 2', OT1: 'Overtime 1', OT2: 'Overtime 2', GAS: 'Gas reimbursement',
    'ON CALL': 'On-call', OC: 'On-call', SA: 'Salary', SK: 'Sick', PTO: 'Paid time off', HO: 'Holiday' };
  return m[c] ?? lineName(code);
}

export type PdfItem ={ x: number; y: number; str: string };

const num = (s: string) => { const n = Number(String(s).replace(/[$,\s]/g, '')); return Number.isFinite(n) ? n : NaN; };
const cents = (n: number) => Math.round(n * 100);
const isNum = (s: string) => /^-?[\d,]*\.?\d+$/.test(s.trim());

/** A pay type as the register prints it, cut short ("Gas Reimburseme") made whole. */
export function lineName(s: string): string {
  const t = s.trim().replace(/\s+/g, ' ');
  if (/^gas reimb/i.test(t)) return 'Gas reimbursement';
  if (/^on ?call$/i.test(t)) return 'On-call';
  if (/^paid time off$/i.test(t)) return 'Paid time off';
  return t;
}

/**
 * The register's pages as text items with their positions, made into people and their lines.
 * y runs up the page (pdf.js), so each page is read from the largest y down.
 */
export function linesFromPages(pages: PdfItem[][]): RegisterLines {
  const problems: string[] = [];
  const people: RegisterPerson[] = [];
  const reportTotals: RegisterLines['reportTotals'] = [];
  let reportTotal: number | null = null;
  let reportHours: number | null = null;
  const report = noFigures();
  let cur: RegisterPerson | null = null;
  let inTotals = false;

  for (const [pi, items] of pages.entries()) {
    const head = (word: string, after = -1) => items.filter((i) => i.str.trim() === word && i.x > after).sort((a, b) => b.y - a.y || a.x - b.x)[0];
    const earn = head('Earnings');
    if (!earn) continue;   // a page with no table (the last, blank one)
    const atY = (w: string) => items.filter((i) => i.str.trim() === w && Math.abs(i.y - earn.y) < 3).sort((a, b) => a.x - b.x);
    const hoursX = atY('Hours')[0]?.x, rateX = atY('Rate')[0]?.x;
    const amountX = atY('Amount').find((i) => i.x > (rateX ?? 0))?.x;
    const taxX = atY('Employee').find((i) => i.x > (amountX ?? 0))?.x;
    if ([hoursX, rateX, amountX, taxX].some((v) => v == null)) { problems.push(`Page ${pi + 1}: its column headings could not be read.`); continue; }
    const col = (x: number) => x < earn.x - 12 ? 'who' : x < hoursX! - 6 ? 'name' : x < rateX! - 6 ? 'hours' : x < amountX! - 6 ? 'rate' : x < taxX! - 12 ? 'amount' : 'rest';

    /* Rows: items within three points of each other's height, top to bottom (lines are eight apart;
       a total's label sits about 2.6 above its figures). */
    const body = items.filter((i) => i.str.trim() && i.y < earn.y - 12).sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: PdfItem[][] = [];
    for (const it of body) {
      const row = rows.find((r) => Math.abs(r[0].y - it.y) <= 3);
      if (row) row.push(it); else rows.push([it]);
    }
    for (const row of rows) {
      const cells: Record<string, string[]> = {};
      for (const it of row.sort((a, b) => a.x - b.x)) (cells[col(it.x)] ??= []).push(it.str.trim());
      let who = (cells.who ?? []).join(' ');
      let name = (cells.name ?? []).join(' ');
      /* "Total Earning" starts a little left of the Earnings column, in the employee one. */
      const tot = /(^|\s)(total earnings?)$/i.exec(who);
      if (tot && !name) { name = tot[2]; who = who.slice(0, tot.index).trim(); }
      /* "0063 - Avila, Joel paulo": a number, then the name. The period ("11/08/26 - 11/21/26") is not a person. */
      const m = /^(\d+)\s+-\s+([^\d].*)$/.exec(who);
      if (/^report totals\b/i.test(who)) { inTotals = true; cur = null; who = who.replace(/^report totals\s*/i, ''); }
      /* Under Report Totals the pay codes sit in the employee column ("RG1", "On Call"). */
      if (inTotals && !name && who) { name = who; who = ''; }
      if (m && !inTotals) {
        cur = { number: m[1], name: m[2].trim(), lines: [], totalHours: 0, total: 0, ...noFigures() };
        people.push(cur);
      }
      /* Right of the earnings: taxes and deductions line by line, which are not needed, then the
         labelled figures that are: "Total EE Tax", "Total ER Tax" and "Total Deductions" on the total
         row, "Net Pay:", "Check" and "Dir Deposit:" beside the first lines. Each is the next figure
         after its label. */
      const rest = cells.rest ?? [];
      const after = (re: RegExp) => {
        const at = rest.findIndex((t) => re.test(t));
        const v = at < 0 ? undefined : rest.slice(at + 1).find(isNum);
        return v == null ? null : cents(num(v));
      };
      const target: CheckFigures | null = inTotals ? report : cur;
      if (target) {
        const found: Partial<CheckFigures> = { eeTax: after(/^total ee tax$/i), erTax: after(/^total er tax$/i),
          deductions: after(/^total deductions$/i), net: after(/^net ?pay:?$/i), check: after(/^check:?$/i),
          directDeposit: after(/^dir(ect)? deposit:?$/i) };
        for (const [k, v] of Object.entries(found)) if (v != null) (target as any)[k] = v;
      }
      const hours = cells.hours?.find(isNum), rate = cells.rate?.find(isNum), amount = cells.amount?.find(isNum);
      if (!name) continue;
      if (/^total earnings?$/i.test(name)) {
        // "Total Earning" closes a person; "Total Earnings" under Report Totals is the whole register's.
        /* Report Totals print the amount a little left, where a rate would be: take the last figure. */
        if (inTotals) {
          const nums = [...(cells.hours ?? []), ...(cells.rate ?? []), ...(cells.amount ?? [])].filter(isNum);
          reportTotal = nums.length ? cents(num(nums[nums.length - 1])) : null;
          reportHours = nums.length > 1 ? num(nums[0]) : null;
        }
        else if (cur) { cur.totalHours = num(hours ?? '0'); cur.total = cents(num(amount ?? '0')); cur = null; }
        continue;
      }
      if (inTotals) {
        /* Report Totals print hours and amount with no rate: the amount can fall in the rate column. */
        const nums = [...(cells.hours ?? []), ...(cells.rate ?? []), ...(cells.amount ?? [])].filter(isNum);
        if (nums.length >= 2) reportTotals.push({ name: name.trim(), hours: num(nums[0]), amount: cents(num(nums[nums.length - 1])) });
        continue;
      }
      if (!cur) continue;
      if (hours == null || amount == null) { problems.push(`${cur.name}: the line "${name}" has no hours or amount.`); continue; }
      cur.lines.push({ name: lineName(name), hours: num(hours), rate: rate != null ? num(rate) : 0, amount: cents(num(amount)) });
    }
  }

  if (!people.length) problems.push('No employees were found in that PDF. It should be Fingercheck’s Payroll Preview Register.');
  for (const p of people) {
    const sum = p.lines.reduce((t, l) => t + l.amount, 0);
    if (sum !== p.total) problems.push(`${p.name}: the lines come to $${(sum / 100).toFixed(2)}, the register’s Total Earning is $${(p.total / 100).toFixed(2)}.`);
  }
  /* Each pay code's lines against the report's own total for it. */
  for (const t of reportTotals) {
    const name = codeName(t.name);
    const sum = people.reduce((a, p) => a + p.lines.filter((l) => l.name === name).reduce((b, l) => b + l.amount, 0), 0);
    if (sum !== t.amount) problems.push(`${name}: the lines come to $${(sum / 100).toFixed(2)}, the report’s total for ${t.name} is $${(t.amount / 100).toFixed(2)}.`);
  }
  if (people.length && reportTotal != null) {
    const all = people.reduce((t, p) => t + p.total, 0);
    if (all !== reportTotal) problems.push(`Everyone’s Total Earning comes to $${(all / 100).toFixed(2)}; the report’s Total Earnings is $${(reportTotal / 100).toFixed(2)}.`);
  }
  /* Each person's tax, deductions and net against the report's own totals of them. */
  const usd = (c: number) => `$${(c / 100).toFixed(2)}`;
  for (const [k, words] of [['eeTax', 'employee tax'], ['erTax', 'employer tax'], ['deductions', 'deductions'], ['net', 'net pay']] as const) {
    if (!people.length) break;
    const missing = people.filter((p) => p[k] == null);
    if (missing.length) { problems.push(`No ${words} was found for ${missing.slice(0, 3).map((p) => p.name).join(', ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''}.`); continue; }
    const sum = people.reduce((t, p) => t + (p[k] ?? 0), 0);
    if (report[k] == null) problems.push(`The report’s total ${words} could not be read.`);
    else if (sum !== report[k]) problems.push(`Everyone’s ${words} comes to ${usd(sum)}; the report’s total is ${usd(report[k]!)}.`);
  }
  return { people, reportTotals, reportTotal, reportHours, report, problems };
}

/**
 * The register as the run reads it (lib/preview-register RegisterRow and its totals), from the PDF
 * alone (owner, Nov 24 2026: "I don't want to have to upload so many reports"): one row per check
 * with gross, taxes, deductions and net, and each person's line items with it. Only once
 * `linesFromPages` found no problem, so every figure here has been tied to the report's own totals.
 */
export function registerFromLines(r: RegisterLines) {
  const d = (c: number | null) => (c ?? 0) / 100;
  const rows = r.people.map((p) => ({
    /* Hours worked and paid by the hour: the PDF's Total Earning hours count gas again (it is paid on the
       same hours), and the run holds register hours against punched hours (explainGap), which have no gas. */
    name: p.name, number: p.number, type: 'Standard',
    hours: Math.round(p.lines.filter((l) => l.name !== 'Gas reimbursement').reduce((t, l) => t + l.hours, 0) * 10000) / 10000,
    gross: d(p.total),
    deductions: d(p.deductions), eeTax: d(p.eeTax), erTax: d(p.erTax), directDeposit: d(p.directDeposit), net: d(p.net),
    lines: p.lines,
  }));
  const sum = (f: (p: RegisterPerson) => number | null) => r.people.reduce((t, p) => t + (f(p) ?? 0), 0) / 100;
  const totals = {
    checks: r.people.length, hours: r.reportHours ?? r.people.reduce((t, p) => t + p.totalHours, 0),
    gross: d(r.reportTotal), deductions: d(r.report.deductions), eeTax: d(r.report.eeTax), erTax: d(r.report.erTax),
    directDeposit: sum((p) => p.directDeposit), net: d(r.report.net),
  };
  return { rows, totals };
}

/** Reads the PDF's text with its positions, page by page, then the lines. Server only. */
export async function readRegisterLines(bytes: Uint8Array): Promise<RegisterLines> {
  const { getDocumentProxy } = await import('unpdf');
  // unpdf detaches the buffer it is given, so it gets its own copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const pages: PdfItem[][] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const tc = await (await pdf.getPage(i)).getTextContent();
    pages.push((tc.items as any[]).filter((it) => typeof it?.str === 'string')
      .map((it) => ({ x: it.transform[4], y: it.transform[5], str: it.str })));
  }
  return linesFromPages(pages);
}

/**
 * A newer .xls register loaded after the PDF: each person keeps their line items only while those
 * still add up to their gross on the new one to the cent. Returns the new rows and how many kept them.
 */
export function keepLines<R extends { number: string; gross: number }>(prior: any[], rows: R[]): { rows: (R & { lines?: RegisterLine[] })[]; count: number } {
  const key = (s: unknown) => String(s ?? '').trim().replace(/^0+(?=\d)/, '');
  const old = new Map(prior.filter((r) => Array.isArray(r?.lines) && r.lines.length).map((r) => [key(r.number), r.lines as RegisterLine[]]));
  let count = 0;
  const out = rows.map((r) => {
    const lines = old.get(key(r.number));
    if (!lines || lines.reduce((t, l) => t + l.amount, 0) !== cents(r.gross)) return r;
    count += 1;
    return { ...r, lines };
  });
  return { rows: out, count };
}
