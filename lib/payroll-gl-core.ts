/**
 * Fingercheck's general ledger, read against Rent Manager — and rebuilt when Fingercheck
 * will not hand it over.
 *
 * What the office imports into Nova South after every payroll is one journal per check
 * (Reference: the check number, Comment: the check's own period, a line per account on the
 * Nova property) and one "ACH" journal for what left the bank in bulk: the direct deposits,
 * the tax service, and any child support Fingercheck pays itself. Which account each part
 * lands on is Fingercheck's General Ledger setup, which its API does not show. So it is
 * learned, line by line, from a ledger that is already in Rent Manager, and a code or a
 * department that was not in it is flagged, never given an account by guesswork.
 *
 * Pure: no database, no network. The tests import it.
 */

export type GlCheck = {
  headerId: number;
  /** Fingercheck's CheckNumber (or VoucherNumber), which the ledger uses as the Reference. */
  number: string | null;
  name: string;
  cc1: string;
  cc2: string;
  periodBegin: string;
  periodEnd: string;
  gross: number;
  net: number;
  /** The part of the net paid by direct deposit; null when Fingercheck did not say. */
  dd: number | null;
  eeTax: number;
  erTax: number;
  /** Deduction code → amount on this check (a refund such as RE18 is negative). */
  deductions: Record<string, number>;
  /** Tax code → amount withheld or owed on this check, employee and employer alike. */
  taxCodes?: Record<string, number>;
};

/**
 * `account` null: nothing learned says where this goes. Such a line is a gap, not a guess.
 * `role` places an ACH line where Fingercheck's file puts it: garnishments paid in the ACH at
 * the top, the deposits and the tax service at the bottom.
 */
export type GlLine = { account: number | null; amount: number; comment?: string;
  role?: 'garnish-bank' | 'garnish' | 'dd-bank' | 'dd' | 'tax-bank' | 'tax' };

export type GlJournal = {
  id?: number;
  reference: string;
  comment: string;
  date: string;
  lines: GlLine[];
  createdAt?: string | null;
  createdBy?: number | null;
};

export type GlMap = {
  /** Department (Fingercheck cost center 2) → its wage account. */
  wage: Record<string, number>;
  /** Wage account → the employer-tax account that goes with it. */
  erTax: Record<string, number>;
  eeTax: number | null;
  netDd: number | null;
  netLive: number | null;
  bank: number | null;
  /** `code|wageAccount`, and `code` alone where every department agreed → an account, or "wage" (back on the wage account). */
  ded: Record<string, number | 'wage'>;
  /** Deductions Fingercheck pays out itself: in the ACH, or by a check of their own (with the account that check credits). */
  paidBy: Record<string, { by: 'ach' | 'check'; credit?: number }>;
  /** Employee taxes withheld but not paid through Fingercheck's tax service (NY SDI and PFL go to the carrier). */
  notInService: string[];
  /** A tax code withheld onto an account of its own rather than the withholding account (NY SDI and PFL, once mapped). */
  taxAcct: Record<string, number>;
  /** The check date of the ledger this was learned from. */
  from: string | null;
};

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
const total = (xs: number[]) => r2(xs.reduce((t, x) => t + x, 0));

export const usDate = (iso: string) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${m}/${d}/${y}`;
};
export const periodComment = (begin: string, end: string) => `${usDate(begin)} - ${usDate(end)}`;
const PERIOD = /^\d{2}\/\d{2}\/\d{4} - \d{2}\/\d{2}\/\d{4}$/;

/** "Vance, Lyle rex" → "Lyle Rex Vance", the way the ledger writes it. */
export function displayName(lastFirst: string) {
  const [last, first] = String(lastFirst).split(',').map((s) => s.trim());
  const cap = (s: string) => s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
  return [first, last].filter(Boolean).map(cap).join(' ');
}

const fold = (s: string) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** A journal the payroll import made: a check number or ACH, labelled with a pay period. */
export const isPayrollJournal = (j: GlJournal) =>
  (/^\d+$/.test(j.reference.trim()) || /^ach$/i.test(j.reference.trim())) && PERIOD.test(j.comment.trim());
const isAch = (j: GlJournal) => /^ach$/i.test(j.reference.trim());

/** Every subset of `items` (up to 14) whose amounts add to `target`, smallest first; the first found. */
function subsetFor<T>(items: T[], amount: (t: T) => number, target: number): T[] | null {
  const n = Math.min(items.length, 14);
  let best: T[] | null = null;
  for (let mask = 1; mask < 1 << n; mask++) {
    let s = 0;
    const pick: T[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) { s += amount(items[i]); pick.push(items[i]); }
    if (same(s, target) && (!best || pick.length < best.length)) best = pick;
  }
  return best;
}

/**
 * Which journal carries which check: by its number first, then — for a ledger read before
 * the portal kept check numbers — by the name on the line and the gross.
 */
export function matchJournals(checks: GlCheck[], journals: GlJournal[]) {
  const pay = journals.filter((j) => isPayrollJournal(j) && !isAch(j));
  const byCheck = new Map<number, GlJournal>();
  const used = new Set<GlJournal>();
  const twice: { check: GlCheck; journals: GlJournal[] }[] = [];
  for (const c of checks) {
    if (!c.number) continue;
    const hits = pay.filter((j) => j.reference.trim() === c.number);
    if (hits.length) { byCheck.set(c.headerId, hits[0]); hits.forEach((h) => used.add(h)); }
    if (hits.length > 1) twice.push({ check: c, journals: hits });
  }
  for (const c of checks) {
    if (byCheck.has(c.headerId)) continue;
    const last = fold(c.name.split(',')[0]).trim();
    const hit = pay.find((j) => !used.has(j) && j.lines.some((l) => same(l.amount, c.gross) && l.amount > 0)
      && j.lines.some((l) => last && fold(l.comment ?? '').includes(last)));
    if (hit) { byCheck.set(c.headerId, hit); used.add(hit); }
  }
  const ach = journals.filter((j) => isPayrollJournal(j) && isAch(j));
  const extra = pay.filter((j) => !used.has(j));
  return { byCheck, ach, extra, twice };
}

/* ------------------------------------------------------------------ learning */

/**
 * Fingercheck's General Ledger setup, read back from a ledger already in Rent Manager:
 * each check's journal against the check, and the ACH against the totals.
 */
export function learnGlMap(checks: GlCheck[], journals: GlJournal[], date: string | null = null) {
  const map: GlMap = { wage: {}, erTax: {}, eeTax: null, netDd: null, netLive: null, bank: null, ded: {}, paidBy: {}, notInService: [], taxAcct: {}, from: date };
  const unexplained: string[] = [];
  const { byCheck, ach, extra } = matchJournals(checks, journals);
  const perCode = new Map<string, Set<string>>();
  const setDed = (code: string, wage: number, acct: number) => {
    const v = acct === wage ? 'wage' : acct;
    map.ded[`${code}|${wage}`] = v;
    perCode.set(code, (perCode.get(code) ?? new Set()).add(String(v)));
  };

  for (const c of checks) {
    const j = byCheck.get(c.headerId);
    if (!j) continue;
    const left = [...j.lines];
    const take = (ok: (l: GlLine) => boolean) => {
      const i = left.findIndex(ok);
      return i < 0 ? null : left.splice(i, 1)[0];
    };
    const w = c.gross ? take((l) => l.amount > 0 && same(l.amount, c.gross)) : null;
    if (w?.account != null) map.wage[c.cc2] = w.account;
    const dd = c.dd ?? c.net;
    const live = r2(c.net - dd);
    if (dd > 0) { const l = take((x) => same(x.amount, -dd)); if (l?.account != null) map.netDd = l.account; }
    if (live > 0) { const l = take((x) => same(x.amount, -live)); if (l?.account != null) map.netLive = l.account; }
    if (c.eeTax > 0) {
      const l = take((x) => same(x.amount, -c.eeTax));
      if (l?.account != null) map.eeTax = l.account;
      else {
        /* The withholding split over two accounts: the codes on their own account add to one
           line, and the rest of the employee tax is the other. */
        const taxes = Object.entries(c.taxCodes ?? {}).filter(([, a]) => a > 0);
        for (const x of [...left].filter((y) => y.amount < 0)) {
          const pick = subsetFor(taxes, ([, a]) => a, -x.amount);
          if (!pick || pick.length > 3 || x.account == null) continue;
          const rest = left.find((y) => y !== x && same(y.amount, -r2(c.eeTax + x.amount)));
          if (!rest || rest.account == null) continue;
          for (const [code] of pick) map.taxAcct[code] = x.account;
          map.eeTax = rest.account;
          left.splice(left.indexOf(x), 1);
          left.splice(left.indexOf(rest), 1);
          break;
        }
      }
    }
    const codes = Object.entries(c.deductions).filter(([, a]) => !same(a, 0));
    for (const l of [...left]) {
      const pick = subsetFor(codes, ([, a]) => a, -l.amount);
      if (!pick || l.account == null || w?.account == null) continue;
      for (const [code] of pick) { setDed(code, w.account, l.account); codes.splice(codes.findIndex(([k]) => k === code), 1); }
      left.splice(left.indexOf(l), 1);
    }
    for (const l of left) unexplained.push(`Check ${j.reference} (${displayName(c.name)}): ${l.amount} on account ${l.account}`);
  }

  /* A garnishment Fingercheck pays by a check of its own: one debit back on the wage
     account, one credit, for exactly one person's deduction. */
  const wageOf = (c: GlCheck) => map.wage[c.cc2] ?? null;
  for (const j of extra) {
    const debit = j.lines.filter((l) => l.amount > 0);
    const credit = j.lines.filter((l) => l.amount < 0);
    if (debit.length !== 1 || credit.length !== 1) continue;
    for (const c of checks) {
      const hit = Object.entries(c.deductions).find(([, a]) => same(a, debit[0].amount));
      if (hit && wageOf(c) === debit[0].account) {
        map.paidBy[hit[0]] = { by: 'check', credit: credit[0].account ?? undefined };
        break;
      }
    }
  }

  /* The ACH: the bank on one side, and on the other the deposits, the taxes by account,
     and the child support Fingercheck sends itself, back on each wage account. */
  for (const j of ach) {
    const left = j.lines.filter((l) => l.amount > 0);
    const credits = j.lines.filter((l) => l.amount < 0);
    if (credits.length) map.bank = credits.reduce((a, b) => (b.amount < a.amount ? b : a)).account;
    const take = (ok: (l: GlLine) => boolean) => {
      const i = left.findIndex(ok);
      return i < 0 ? null : left.splice(i, 1)[0];
    };
    const ddTotal = total(checks.map((c) => c.dd ?? c.net));
    const d = take((l) => same(l.amount, ddTotal));
    if (d?.account != null) map.netDd = map.netDd ?? d.account;
    /* The withholding the tax service pays is the line on the withholding account. What the
       checks withheld beyond it is a tax the service does not pay: which codes, by their sum. */
    const eeAll = total(checks.map((c) => c.eeTax));
    const ee = take((l) => (map.eeTax != null ? l.account === map.eeTax : same(l.amount, eeAll)));
    if (ee?.account != null) map.eeTax = map.eeTax ?? ee.account;
    const short = ee ? r2(eeAll - ee.amount) : 0;
    if (short > 0.005) {
      const byCode = new Map<string, number>();
      for (const c of checks) for (const [code, a] of Object.entries(c.taxCodes ?? {})) byCode.set(code, r2((byCode.get(code) ?? 0) + a));
      const pick = subsetFor([...byCode.entries()].filter(([, a]) => a > 0), ([, a]) => a, short);
      if (pick) map.notInService = pick.map(([code]) => code).sort();
      else unexplained.push(`ACH: ${short} of employee tax withheld is not in the tax service, and no tax code adds to it`);
    }
    const byWage = new Map<number, number>();
    for (const c of checks) {
      const w = wageOf(c);
      if (w != null) byWage.set(w, r2((byWage.get(w) ?? 0) + c.erTax));
    }
    for (const [w, er] of byWage) {
      if (same(er, 0)) continue;
      const l = take((x) => same(x.amount, er));
      if (l?.account != null) map.erTax[String(w)] = l.account;
    }
    for (const l of [...left]) {
      const owed = checks.filter((c) => wageOf(c) === l.account).flatMap((c) => Object.entries(c.deductions)
        .filter(([code, a]) => a > 0 && map.ded[`${code}|${l.account}`] === 'wage' && map.paidBy[code]?.by !== 'check'));
      const pick = subsetFor(owed, ([, a]) => a, l.amount);
      if (!pick) { unexplained.push(`ACH: ${l.amount} on account ${l.account}`); continue; }
      for (const [code] of pick) map.paidBy[code] = { by: 'ach' };
      left.splice(left.indexOf(l), 1);
    }
  }

  /* A code booked the same way in every department is booked that way in one it was not seen in. */
  for (const [code, seen] of perCode) {
    if (seen.size === 1) {
      const v = [...seen][0];
      map.ded[code] = v === 'wage' ? 'wage' : Number(v);
    }
  }
  return { map, unexplained };
}

/** Merge learned maps, newest last: what the newer ledger says wins. */
export function mergeMaps(...maps: (GlMap | null | undefined)[]): GlMap {
  const out: GlMap = { wage: {}, erTax: {}, eeTax: null, netDd: null, netLive: null, bank: null, ded: {}, paidBy: {}, notInService: [], taxAcct: {}, from: null };
  for (const m of maps) {
    if (!m) continue;
    Object.assign(out.wage, m.wage); Object.assign(out.erTax, m.erTax);
    Object.assign(out.ded, m.ded); Object.assign(out.paidBy, m.paidBy);
    out.eeTax = m.eeTax ?? out.eeTax; out.netDd = m.netDd ?? out.netDd;
    out.netLive = m.netLive ?? out.netLive; out.bank = m.bank ?? out.bank; out.from = m.from ?? out.from;
    if (m.notInService?.length) out.notInService = m.notInService;
    Object.assign(out.taxAcct, m.taxAcct ?? {});
  }
  return out;
}

/* ------------------------------------------------------------------ rebuilding */

/**
 * The ledger for a check date, the way Fingercheck would write it, from the checks and the
 * learned setup. Anything the setup does not cover comes out with no account and is listed.
 */
export function rebuildGl(checks: GlCheck[], map: GlMap, date: string) {
  const gaps: string[] = [];
  const gap = (s: string) => { if (!gaps.includes(s)) gaps.push(s); };
  const journals: GlJournal[] = [];
  const agency: GlJournal[] = [];
  const achGarnish = new Map<number | null, number>();
  const sorted = [...checks].sort((a, b) => String(a.number ?? '').localeCompare(String(b.number ?? ''), undefined, { numeric: true }));
  for (const c of sorted) {
    const who = displayName(c.name);
    const w = map.wage[c.cc2] ?? null;
    if (w == null) gap(`${who}: no wage account known for the ${c.cc2 || 'blank'} department`);
    const note = `Chk#${c.number ?? '?'} ${who}`;
    const lines: GlLine[] = [{ account: w, amount: r2(c.gross), comment: note }];
    const dd = c.dd ?? c.net;
    const live = r2(c.net - dd);
    if (dd > 0) {
      if (map.netDd == null) gap('No account known for direct-deposit net pay');
      lines.push({ account: map.netDd, amount: -r2(dd), comment: note });
    }
    if (live > 0) {
      if (map.netLive == null) gap('No account known for net pay on a paper check');
      lines.push({ account: map.netLive, amount: -live, comment: note });
    }
    const byAcct = new Map<number | null, number>();
    for (const [code, a] of Object.entries(c.deductions)) {
      if (same(a, 0)) continue;
      const v = (w != null ? map.ded[`${code}|${w}`] : undefined) ?? map.ded[code];
      if (v === undefined) gap(`${code}: no account known${w != null ? ` for the ${c.cc2} department` : ''}`);
      const acct = v === 'wage' ? w : v ?? null;
      byAcct.set(acct, r2((byAcct.get(acct) ?? 0) + a));
      const paid = map.paidBy[code];
      if (paid?.by === 'ach') achGarnish.set(acct, r2((achGarnish.get(acct) ?? 0) + a));
      if (paid?.by === 'check') {
        agency.push({ reference: '(check)', date, comment: periodComment(c.periodBegin, c.periodEnd),
          lines: [{ account: paid.credit ?? map.bank, amount: -r2(a), comment: `${code} for ${who}` },
            { account: acct, amount: r2(a), comment: `${code} for ${who}` }] });
      }
    }
    for (const [acct, a] of byAcct) lines.push({ account: acct, amount: -a, comment: note });
    if (c.eeTax > 0) {
      if (map.eeTax == null) gap('No account known for employee tax withheld');
      /* Codes withheld onto an account of their own come off the withholding line. */
      const own = new Map<number, number>();
      for (const [code, acct] of Object.entries(map.taxAcct)) {
        const a = c.taxCodes?.[code] ?? 0;
        if (a > 0) own.set(acct, r2((own.get(acct) ?? 0) + a));
      }
      const apart = total([...own.values()]);
      lines.push({ account: map.eeTax, amount: -r2(c.eeTax - apart), comment: note });
      for (const [acct, a] of own) lines.push({ account: acct, amount: -a, comment: note });
    }
    journals.push({ reference: c.number ?? `FC ${c.headerId}`, date, comment: periodComment(c.periodBegin, c.periodEnd), lines });
  }

  /* The ACH, in the order Fingercheck writes it. */
  const first = sorted[0];
  const ach: GlLine[] = [];
  const garnish = total([...achGarnish.values()]);
  if (garnish > 0) {
    for (const [acct, a] of achGarnish) {
      ach.push({ account: map.bank, amount: -a, comment: 'Payroll Child Support', role: 'garnish-bank' },
        { account: acct, amount: a, comment: '', role: 'garnish' });
    }
  }
  const ddTotal = total(checks.map((c) => c.dd ?? c.net));
  ach.push({ account: map.bank, amount: -ddTotal, comment: 'Payroll Direct Deposit', role: 'dd-bank' },
    { account: map.netDd, amount: ddTotal, comment: 'Payroll Direct Deposit', role: 'dd' });
  /* Withholding the tax service does not pay stays on the withholding account. */
  const kept = total(checks.flatMap((c) => map.notInService.map((code) => c.taxCodes?.[code] ?? 0)));
  const ee = r2(total(checks.map((c) => c.eeTax)) - kept);
  const erBy = new Map<number | null, number>();
  for (const c of checks) {
    const w = map.wage[c.cc2] ?? null;
    const acct = w != null ? map.erTax[String(w)] ?? null : null;
    if (c.erTax > 0 && acct == null) gap(`No employer-tax account known for the ${c.cc2} department`);
    erBy.set(acct, r2((erBy.get(acct) ?? 0) + c.erTax));
  }
  const taxes = r2(ee + total([...erBy.values()]));
  ach.push({ account: map.bank, amount: -taxes, comment: 'Payroll FingerCheck Tax Service', role: 'tax-bank' },
    { account: map.eeTax, amount: ee, comment: 'Payroll FingerCheck Tax Service', role: 'tax' });
  for (const [acct, a] of erBy) if (!same(a, 0)) ach.push({ account: acct, amount: a, comment: 'Payroll FingerCheck Tax Service', role: 'tax' });
  if (map.bank == null) gap('No bank account known for the ACH');
  const achJournal: GlJournal = { reference: 'ACH', date, comment: first ? periodComment(first.periodBegin, first.periodEnd) : '', lines: ach };
  return { journals: [achJournal, ...journals, ...agency], gaps };
}

/* ------------------------------------------------------------------ tying */

export type GlTie = {
  imported: boolean;
  ok: boolean;
  checks: { headerId: number; number: string | null; name: string; gross: number; journalId: number | null; ok: boolean; why: string | null }[];
  ach: { journalId: number | null; ok: boolean; why: string | null; note: string | null; deposits: number; taxes: number };
  /** Payroll journals that day that are not one of these checks: a garnishment's own check, or another period's. */
  extra: { journalId: number | null; reference: string; comment: string; amount: number; why: string }[];
  twice: { number: string | null; name: string; journalIds: (number | null)[] }[];
  importedAt: string | null;
  importedBy: number | null;
  /** Account by account, the rebuilt ledger against what is in Rent Manager. */
  accounts: { account: number | null; expected: number; actual: number; diff: number }[];
};

const balanced = (j: GlJournal) => same(total(j.lines.map((l) => l.amount)), 0);

/**
 * Is this check date's ledger in Rent Manager? Each check has its journal, which carries
 * the gross and the net and balances; the ACH carries the deposits and the tax service.
 */
export function tieGl(checks: GlCheck[], journals: GlJournal[], expected: GlJournal[] | null = null): GlTie {
  const { byCheck, ach, extra, twice } = matchJournals(checks, journals);
  const rows = checks.map((c) => {
    const j = byCheck.get(c.headerId) ?? null;
    const dd = c.dd ?? c.net;
    const live = r2(c.net - dd);
    const why = !j ? 'not in Rent Manager'
      : !j.lines.some((l) => l.amount > 0 && same(l.amount, c.gross)) ? `gross ${c.gross} is not on the journal`
      : !(j.lines.some((l) => same(l.amount, -c.net))
        || ((dd <= 0 || j.lines.some((l) => same(l.amount, -dd))) && (live <= 0 || j.lines.some((l) => same(l.amount, -live)))))
        ? `net ${c.net} is not on the journal`
      : !balanced(j) ? 'the journal does not balance'
      : null;
    return { headerId: c.headerId, number: c.number, name: displayName(c.name), gross: c.gross, journalId: j?.id ?? null, ok: !why, why };
  });
  const deposits = total(checks.map((c) => c.dd ?? c.net));
  const taxes = total(checks.map((c) => r2(c.eeTax + c.erTax)));
  const a = ach[0] ?? null;
  /* The tax service is not held to the checks' taxes to the cent: Fingercheck's ACH has
     carried less than they add to on both ledgers read (some tax is not paid through it),
     so a difference is said, not counted against the import. */
  const achWhy = !a ? 'no ACH journal'
    : !a.lines.some((l) => same(l.amount, deposits)) ? `the direct deposits (${deposits}) are not on it`
    : !balanced(a) ? 'it does not balance'
    : ach.length > 1 ? 'there is more than one'
    : null;
  const service = a && taxes > 0 && !a.lines.some((l) => same(l.amount, -taxes))
    ? a.lines.filter((l) => l.amount < 0 && !same(l.amount, -deposits)).reduce((m, l) => Math.min(m, l.amount), 0) : null;
  const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const achNote = service ? `the tax service on it is ${usd(-service)}; the checks’ taxes add to ${usd(taxes)}, `
    + `${usd(Math.abs(r2(taxes + service)))} ${taxes + service > 0 ? 'more' : 'less'}` : null;
  const deductions = checks.flatMap((c) => Object.entries(c.deductions).map(([code, amt]) => ({ code, amt, who: displayName(c.name) })));
  const runPeriod = checks[0] ? periodComment(checks[0].periodBegin, checks[0].periodEnd) : '';
  const extraRows = extra.map((j) => {
    const amount = total(j.lines.filter((l) => l.amount > 0).map((l) => l.amount));
    const g = deductions.find((d) => same(d.amt, amount) && !/^401K/i.test(d.code));
    const why = g ? `pays ${g.who}’s ${g.code} deduction`
      : j.comment.trim() !== runPeriod ? `a check for ${j.comment.trim()}, not one of this payroll’s`
      : 'not one of this payroll’s checks';
    return { journalId: j.id ?? null, reference: j.reference, comment: j.comment, amount, why };
  });
  const payroll = journals.filter(isPayrollJournal);
  const imported = payroll.length > 0;
  const created = payroll.map((j) => j.createdAt).filter(Boolean).sort() as string[];

  let accounts: GlTie['accounts'] = [];
  if (expected && imported) {
    const sums = (js: GlJournal[]) => {
      const m = new Map<number | null, number>();
      for (const j of js) for (const l of j.lines) m.set(l.account, r2((m.get(l.account) ?? 0) + l.amount));
      return m;
    };
    /* Only what belongs to this payroll: its checks, its ACH and the garnishment checks. */
    const mine = [...byCheck.values(), ...ach, ...extra.filter((j) => extraRows.find((x) => x.journalId === j.id)?.why.startsWith('pays'))];
    const e = sums(expected), x = sums(mine);
    accounts = [...new Set([...e.keys(), ...x.keys()])].map((account) => ({ account,
      expected: e.get(account) ?? 0, actual: x.get(account) ?? 0, diff: r2((x.get(account) ?? 0) - (e.get(account) ?? 0)) }))
      .sort((p, q) => Number(p.account ?? 1e9) - Number(q.account ?? 1e9));
  }
  return {
    imported,
    ok: imported && rows.every((r) => r.ok) && !achWhy && !twice.length,
    checks: rows,
    ach: { journalId: a?.id ?? null, ok: !achWhy, why: achWhy, note: achNote, deposits, taxes },
    extra: extraRows,
    twice: twice.map((t) => ({ number: t.check.number, name: displayName(t.check.name), journalIds: t.journals.map((j) => j.id ?? null) })),
    importedAt: created[0] ?? null,
    importedBy: payroll.find((j) => j.createdAt === created[0])?.createdBy ?? null,
    accounts,
  };
}

/**
 * 401(k) withheld that the ledger put back on a wage account instead of the 401(k)
 * liability: it understates both. Read from the ledger's own booking of each code.
 */
export function retirementOnWages(checks: GlCheck[], own: GlMap) {
  const byWage = new Map<number, { amount: number; people: string[] }>();
  for (const c of checks) {
    const w = own.wage[c.cc2];
    if (w == null) continue;
    for (const [code, a] of Object.entries(c.deductions)) {
      if (!/^401K/i.test(code) || a <= 0) continue;
      if ((own.ded[`${code}|${w}`] ?? own.ded[code]) !== 'wage') continue;
      const cur = byWage.get(w) ?? { amount: 0, people: [] };
      cur.amount = r2(cur.amount + a);
      cur.people.push(`${displayName(c.name)} ${a.toFixed(2)}`);
      byWage.set(w, cur);
    }
  }
  return [...byWage.entries()].map(([account, v]) => ({ account, ...v }));
}

/* ------------------------------------------------------------------ the file */

/**
 * Fingercheck's general-ledger file for Rent Manager (its "RM2 - Rent Manager" ledger), laid
 * out as the 11/10/2026 file is — which is the layout Rent Manager's import takes:
 *
 *   "GL Acct Number","Property Name","Prop Short Name","Unit Name","Date","Debit Amount",
 *   "Credit Amount","Reference","Journal Memo","Detail Memo" and five empty columns.
 *
 * Every account by its number except the bank, which goes by its name against the bank's own
 * property name; amounts quoted, with thousands commas; a blank row after each check. The
 * ACH's garnishment lines come first and its deposits and tax service last, the bank lines
 * memoed "Direct Deposit" and "FingerCheck Tax Service". Rent Manager makes one journal for
 * each Reference, which is why the ACH can be split across the file.
 */
export type GlLayout = { bankLabel: string | null; bankProperty: string; property: string; short: string };

export const GL_HEADER = ['GL Acct Number', 'Property Name', 'Prop Short Name', 'Unit Name', 'Date', 'Debit Amount',
  'Credit Amount', 'Reference', 'Journal Memo', 'Detail Memo'];
const BLANK = ',,,,,,,,,,,,,,';
const amt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function glCsv(journals: GlJournal[], accounts: Map<number, { number: string; name: string }>, layout: GlLayout,
  bank: number | null) {
  const cell = (s: unknown) => (s === '' || s == null ? '' : `"${String(s).replace(/"/g, '""')}"`);
  const out: string[] = [GL_HEADER.map(cell).join(',') + ',,,,,'];
  const row = (account: number | null, amount: number, date: string, ref: string, memo: string, detail: string) => {
    const isBank = account != null && account === bank;
    const a = account != null ? accounts.get(account) : null;
    const label = isBank ? (layout.bankLabel ?? a?.name ?? `#${account}`) : a?.number ?? (account != null ? `#${account}` : 'UNKNOWN');
    out.push([label, isBank ? layout.bankProperty : layout.property, layout.short, '', usDate(date),
      amount > 0 ? amt(amount) : '', amount < 0 ? amt(-amount) : '', ref, memo, detail].map(cell).join(',') + ',,,,,');
  };
  const isAchJ = (j: GlJournal) => /^ach$/i.test(j.reference.trim());
  const ach = journals.filter(isAchJ);
  const garnishChecks = journals.filter((j) => j.reference === '(check)');
  const rest = journals.filter((j) => !isAchJ(j) && j.reference !== '(check)');
  for (const j of ach) for (const l of j.lines.filter((x) => x.role === 'garnish-bank' || x.role === 'garnish')) {
    row(l.account, l.amount, j.date, j.reference, l.role === 'garnish-bank' ? j.comment : '', '');
  }
  for (const j of garnishChecks) {
    for (const l of [...j.lines].sort((a, b) => Number(b.account === bank) - Number(a.account === bank))) {
      row(l.account, l.amount, j.date, j.reference, l.account === bank ? j.comment : '', l.comment ?? '');
    }
  }
  if (ach.length || garnishChecks.length) out.push(BLANK);
  for (const j of rest) {
    for (const l of [...j.lines].sort((a, b) => Number(b.account === bank) - Number(a.account === bank))) {
      row(l.account, l.amount, j.date, j.reference, j.comment, l.comment ?? '');
    }
    out.push(BLANK);
  }
  if (rest.length && ach.length) out.pop();
  for (const j of ach) {
    for (const l of j.lines) {
      if (l.role === 'dd-bank' || l.role === 'dd') row(l.account, l.amount, j.date, j.reference, 'Direct Deposit', '');
      else if (l.role === 'tax-bank') row(l.account, l.amount, j.date, j.reference, 'FingerCheck Tax Service', '');
      else if (l.role === 'tax') row(l.account, l.amount, j.date, j.reference, j.comment, '');
      else if (!l.role) row(l.account, l.amount, j.date, j.reference, j.comment, l.comment ?? '');
    }
  }
  return out.join('\r\n') + '\r\n';
}

/** A CSV text as rows of cells: quoted cells may hold commas, and "" is a quote. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export type GlFileRow = { account: string; property: string; short: string; unit: string; date: string;
  amount: number; reference: string; memo: string; detail: string };

/** Fingercheck's file, read: a row per line, debits positive and credits negative. */
export function parseGlFile(text: string): GlFileRow[] {
  const rows = parseCsv(text).filter((r) => r.some((c) => c.trim()));
  const head = (rows[0] ?? []).map((c) => c.trim().toLowerCase());
  const at = (name: string) => head.indexOf(name.toLowerCase());
  const col = Object.fromEntries(GL_HEADER.map((h) => [h, at(h)]));
  if (col['GL Acct Number'] < 0 || col['Debit Amount'] < 0) throw new Error('This is not a general-ledger file: no "GL Acct Number" or "Debit Amount" column');
  const num = (s: string | undefined) => Number(String(s ?? '').replace(/[,$\s]/g, '')) || 0;
  const iso = (s: string) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim()); return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : s; };
  return rows.slice(1).map((r) => ({
    account: (r[col['GL Acct Number']] ?? '').trim(), property: (r[col['Property Name']] ?? '').trim(),
    short: (r[col['Prop Short Name']] ?? '').trim(), unit: (r[col['Unit Name']] ?? '').trim(),
    date: iso(r[col['Date']] ?? ''), amount: r2(num(r[col['Debit Amount']]) - num(r[col['Credit Amount']])),
    reference: (r[col['Reference']] ?? '').trim(), memo: (r[col['Journal Memo']] ?? '').trim(), detail: (r[col['Detail Memo']] ?? '').trim(),
  }));
}

/** The layout a Fingercheck file uses: how it writes the bank, and the property's names. */
export function layoutOf(rows: GlFileRow[]): GlLayout | null {
  const bankRow = rows.find((r) => r.account && !/^\d+$/.test(r.account));
  const other = rows.find((r) => /^\d+$/.test(r.account));
  if (!other) return null;
  return { bankLabel: bankRow?.account ?? null, bankProperty: bankRow?.property ?? other.property,
    property: other.property, short: other.short };
}

/**
 * Account by account, a file against what Rent Manager holds. `resolve` turns the file's
 * account (a number, or the bank's name) into Rent Manager's account id.
 */
export function fileAgainstJournals(rows: GlFileRow[], journals: GlJournal[], resolve: (label: string) => number | null) {
  const f = new Map<number | null, number>();
  const unknown = new Set<string>();
  for (const r of rows) {
    const id = resolve(r.account);
    if (id == null) unknown.add(r.account);
    f.set(id, r2((f.get(id) ?? 0) + r.amount));
  }
  const x = new Map<number | null, number>();
  for (const j of journals.filter(isPayrollJournal)) for (const l of j.lines) x.set(l.account, r2((x.get(l.account) ?? 0) + l.amount));
  const diffs = [...new Set([...f.keys(), ...x.keys()])].map((account) => ({ account, file: f.get(account) ?? 0,
    rm: x.get(account) ?? 0, diff: r2((x.get(account) ?? 0) - (f.get(account) ?? 0)) })).filter((d) => Math.abs(d.diff) >= 0.01);
  return { lines: rows.length, references: new Set(rows.map((r) => r.reference)).size, unknown: [...unknown], diffs, ok: !diffs.length && !unknown.size };
}
