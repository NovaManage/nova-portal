import { fmtDate } from '@/components/ui/format';
import { addDays, type Finding } from '@/lib/payroll-commission-rm';
/**
 * The commission agent who is not on payroll. They send a list of the move-ins they are owed for, and Nova
 * pays them by check, one line a move-in (owner, Dec 29 2026). This is the check of that list, as the
 * office does it by hand once the payroll is processed:
 *
 *  - every unit on the list was a move-in on this payroll, so it is real and its owner was charged;
 *  - one that was not is usually a move-in just before the cutoff whose request came late: the owner is
 *    back-charged first, then the agent is paid;
 *  - and, read from Rent Manager's own checks and bills to the agent, none was paid for this tenancy before.
 *
 * Pure: the list is read in lib/payroll-commission-agent-read.ts, Rent Manager in
 * lib/payroll-commission-agent-rm.ts. The portal never writes the check. A person does, in Rent Manager,
 * and it is read back here line by line.
 */

/** Who is paid this way, in payroll_settings: a vendor in ONE Rent Manager location, and what one move-in pays. */
export const AGENT_SETTING = 'commission_agent';
export type AgentSetting = { locationId: number; locationName: string; vendorId: number; vendorName: string; amountCents: number };

export function readAgentSetting(v: string | null | undefined): AgentSetting | null {
  try {
    const s = JSON.parse(String(v ?? ''));
    return Number.isInteger(s?.locationId) && Number.isInteger(s?.vendorId) && Number.isInteger(s?.amountCents) && s.amountCents > 0
      ? { locationId: s.locationId, locationName: String(s.locationName ?? ''), vendorId: s.vendorId,
        vendorName: String(s.vendorName ?? ''), amountCents: s.amountCents } : null;
  } catch { return null; }
}

/* ----------------------------------------------------------- reading the list */

export type AgentLine = { raw: string; code: string };
export type AgentList = { lines: AgentLine[]; /** Lines with no unit on them, headings among them: shown, never dropped in silence. */
  other: string[]; /** The totals the list itself states, in cents. */ totals: number[] };

/** "50-N415", "25-Rear", "73-C05", "9V-107": a building, a dash, a unit. */
const CODE = /^\d{1,4}[a-z]?-[a-z0-9]{1,6}$/i;
const plain = (s: string) => s.replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\u00a0/g, ' ');
export const codeKey = (s: string) => plain(String(s ?? '')).trim().toLowerCase();

/** Every unit code in a piece of text, in order. `known` lets a listed code of another shape be seen too. */
export function codesIn(text: string, known: { has: (k: string) => boolean } = new Set<string>()): string[] {
  // "50 - N415" is one code; "1 - 50-N415" is a numbered line, so a part with its own dash is left alone.
  const s = plain(text).replace(/\b(\d{1,4}[a-z]?)\s+-\s*([a-z]?\d{1,4}|[a-z]\d*)\b(?!-)/gi, '$1-$2');
  const words = s.split(/[\s,;:()|/•·]+/).map((w) => w.replace(/^[^a-z0-9$]+|[^a-z0-9]+$/gi, '')).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (known.has(w.toLowerCase()) || CODE.test(w)) { out.push(w); continue; }
    // "50 N415", the dash left out: only when the listing has exactly that unit.
    const joined = words[i + 1] ? `${w}-${words[i + 1]}` : '';
    if (joined && known.has(joined.toLowerCase())) { out.push(joined); i++; }
  }
  return out;
}

export function parseAgentList(text: string, known: { has: (k: string) => boolean } = new Set<string>()): AgentList {
  const out: AgentList = { lines: [], other: [], totals: [] };
  for (const l of String(text ?? '').split(/\r?\n/)) {
    const raw = plain(l).replace(/\s+/g, ' ').trim();
    if (!raw) continue;
    if (/\btotal\b/i.test(raw)) {
      const m = raw.match(/\$?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*$/);
      if (m) out.totals.push(Math.round(Number(m[1].replace(/,/g, '')) * 100)); else out.other.push(raw);
      continue;
    }
    const codes = codesIn(raw, known);
    if (codes.length) for (const code of codes) out.lines.push({ raw, code });
    else out.other.push(raw);
  }
  return out;
}

/** Whether the list's own totals agree with its lines: a total a section, one for all, or both. Null when it states none. */
export function listTotalsAgree(list: Pick<AgentList, 'lines' | 'totals'>, amountCents: number): boolean | null {
  if (!list.totals.length) return null;
  const sum = list.totals.reduce((t, x) => t + x, 0);
  const want = list.lines.length * amountCents;
  // Section totals and one for all add up to twice the list. One total alone that is twice the lines means half were not read.
  const all = Math.max(...list.totals);
  return sum === want || (all === want && list.totals.length > 1 && sum === want * 2);
}

/** One letter or digit apart (added, missing or wrong): a slip of the pen, "200-209" for "100-209". */
export function oneApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y;
}

/* ------------------------------------------------- what Rent Manager paid the agent */

/** One line of a check or an unpaid bill to the agent, on Commission Expense (5003) in their own location. */
export type AgentPayment = { kind: 'check' | 'bill'; id: number; number: string; date: string; cents: number; comment: string };

/** Lines from Rent Manager's checks and bills. A voided check paid nothing. A bill counts only while it is not
 *  paid in full: once it is, Rent Manager puts its lines on the check, and it would count twice. */
export function agentPayments(checks: any[], bills: any[], glId: number): AgentPayment[] {
  const day = (s: unknown) => String(s ?? '').slice(0, 10);
  const lines = (kind: 'check' | 'bill', d: any, details: any[]): AgentPayment[] => (details ?? [])
    .filter((x) => Number(x.GLAccountID) === glId)
    .map((x) => ({ kind, id: Number(d.ID), number: String(d.Reference ?? '').trim() || String(d.ID), date: day(d.TransactionDate),
      cents: Math.round(Number(x.Amount ?? 0) * 100), comment: String(x.Comment ?? '').trim() }));
  return [
    ...checks.filter((c) => !c.IsReversed).flatMap((c) => lines('check', c, c.CheckDetails)),
    ...bills.filter((b) => Math.round(Number(b.AmountAllocated ?? 0) * 100) < Math.round(Number(b.Amount ?? 0) * 100))
      .flatMap((b) => lines('bill', b, b.BillDetails)),
  ];
}
const docWords = (p: Pick<AgentPayment, 'kind' | 'number' | 'date'>) =>
  (p.kind === 'check' ? `check ${p.number} of ${fmtDate(p.date)}` : `a bill of ${fmtDate(p.date)} not paid yet`);

/* ---------------------------------------------------------- judging the list */

export type AgentStatus = 'ok' | 'repeat' | 'unknown' | 'unchecked' | 'paid' | 'not_charged' | 'transfer' | 'late' | 'no_move_in' | 'not_read';
export type AgentDecision = { pay: boolean; reason: string | null; at?: string; by?: string | null };
export type AgentUnit = { code: string; rmUnit: string | null; shortName: string | null };
export type BackCharge = { location: string; property: string; unit: string; rent: number | null; charge: number | null };

export type AgentRow = {
  i: number; raw: string; code: string; property: string | null; tenant: string | null; moveIn: string | null;
  status: AgentStatus; words: string; /** Units one letter or digit away, for a code the listing does not have. */ suggest: string[];
  /** Goes on the check. */ pay: boolean; /** Waits for a person. */ needs: boolean;
  cents: number; decision: AgentDecision | null; backCharge: BackCharge | null;
  /** The check it went on, once Rent Manager shows it. */ paidOn: { kind: 'check' | 'bill'; number: string; date: string } | null;
};
export type AgentView = {
  rows: AgentRow[]; payCents: number; leftCents: number; needs: number;
  /** What the check in Rent Manager has that it should not, in words. */ wrong: string[];
  /** Every unit to pay is on a live check, nothing else is, and nobody is waited for. */ done: boolean;
};

/** A payment this long before the move-in is still for it: a lease is signed, and the agent paid, a little early. */
const EARLY_DAYS = 45;
/** The check is cut within weeks of the period; anything later belongs to another run. */
const CUT_WITHIN_DAYS = 75;

export function judgeAgentList(p: {
  lines: AgentLine[]; units: Map<string, AgentUnit>; review: any[]; period: { startsOn: string; endsOn: string };
  /** By unit code; null until Rent Manager was read for this list. */ findings: Record<string, Finding> | null;
  payments: AgentPayment[]; decisions: Record<string, AgentDecision>; amountCents: number;
  /** The share of the rent a move-in charges the owner. */ moveInShare: number;
}): AgentView {
  const { startsOn, endsOn } = p.period;
  const unitOf = (code: string) => p.units.get(codeKey(code)) ?? null;
  // The code in the comment says the unit. Its UnitID does not: checks typed by hand carry the wrong one.
  const paidCodes = p.payments.map((x) => ({ ...x, codes: codesIn(x.comment, p.units).map(codeKey) }));
  // The agent's own rows, if they are ever in the file, charge nobody, so they prove nothing here.
  const inRun = (code: string) => p.review.filter((r) => !r.noBill && codeKey(r.code) === codeKey(code));
  const seen = new Set<string>();

  const rows = p.lines.map((l, i): AgentRow => {
    const unit = unitOf(l.code);
    const key = codeKey(unit?.code ?? l.code);
    const f = p.findings?.[key] ?? null;
    const row: AgentRow = { i, raw: l.raw, code: unit?.code ?? l.code, property: unit?.shortName ?? null,
      tenant: f?.tenant?.name ?? null, moveIn: f?.tenant?.moveIn ?? null, status: 'ok', words: '', suggest: [], pay: false, needs: false,
      cents: p.amountCents, decision: null, backCharge: null, paidOn: null };
    const say = (status: AgentStatus, words: string, needs: boolean, pay = false) => Object.assign(row, { status, words, needs, pay });

    if (seen.has(key)) { say('repeat', 'On the list twice; paid once.', false); return row; }
    seen.add(key);
    row.decision = p.decisions[key] ?? null;

    const mine = paidCodes.filter((x) => x.codes.includes(key));
    const now = mine.filter((x) => x.date > endsOn && x.date <= addDays(endsOn, CUT_WITHIN_DAYS));
    const on = now.find((x) => x.kind === 'check') ?? now[0];
    if (on) row.paidOn = { kind: on.kind, number: on.number, date: on.date };

    if (!unit) {
      row.suggest = [...p.units.values()].map((u) => u.code).filter((c) => oneApart(codeKey(c), key))
        // A unit that moved in on this payroll is the likelier slip.
        .sort((a, b) => Number(inRun(b).some((r) => r.typeCode === 'MI')) - Number(inRun(a).some((r) => r.typeCode === 'MI')) || a.localeCompare(b))
        .slice(0, 4);
      say('unknown', `No unit ${l.code} on the listing.`, true);
    } else if (!p.findings) {
      say('unchecked', 'Not checked in Rent Manager yet.', false);
    } else {
      const since = row.moveIn ? addDays(row.moveIn, -EARLY_DAYS) : addDays(startsOn, -400);
      const before = mine.filter((x) => x.date <= endsOn && x.date >= since).sort((a, b) => b.date.localeCompare(a.date))[0];
      const lines = inRun(unit.code);
      const mi = lines.find((r) => r.typeCode === 'MI');
      const billed = [...(f?.backBilled ?? [])].reverse().find((b) => b.sameType) ?? null;
      const kinds = new Set((f?.flags ?? []).map((x) => x.kind));
      const movedIn = Boolean(row.moveIn && f?.place && !kinds.has('no_move_in') && !kinds.has('vacant'));

      if (before) {
        say('paid', `Already paid for ${row.tenant ?? 'this unit'}: ${docWords(before)}.`, false);
      } else if (mi && ((mi.charge ?? 0) > 0 || billed)) {
        say('ok', (mi.charge ?? 0) > 0 ? 'A move-in on this payroll, charged to the owner.'
          : `A move-in on this payroll. The owner was charged on ${fmtDate(billed!.date)}.`, false, true);
      } else if (mi) {
        say('not_charged', 'A move-in on this payroll, but the owner was charged nothing for it.', true);
      } else if (lines.some((r) => r.typeCode === 'T')) {
        say('transfer', 'A transfer on this payroll, not a move-in.', true);
      } else if (billed) {
        say('ok', `Not on this payroll, but the owner was charged on ${fmtDate(billed.date)}.`, false, true);
      } else if (!f || !f.place) {
        say('not_read', `Not on this payroll. ${f?.flags[0]?.text ?? 'Rent Manager was not read for it.'}`, true);
      } else if (movedIn && f.transfer) {
        say('transfer', `Not on this payroll, and it looks like a transfer. ${f.transfer.reason}`, true);
      } else if (movedIn) {
        const rent = f.rent?.amount ?? null;
        row.backCharge = { location: f.place.locationName, property: unit.shortName ?? '', unit: f.place.unit, rent,
          charge: rent == null ? null : Math.round(Math.round(rent * 100) * p.moveInShare) / 100 };
        say('late', 'A real move-in, but not on this payroll, so its owner has not been charged. Back-charge the owner first.', true);
      } else {
        say('no_move_in', `Not on this payroll, and ${row.moveIn ? `the last move-in was ${fmtDate(row.moveIn)}` : 'Rent Manager has no move-in for it'}.`, true);
      }
    }
    if (row.decision && row.status !== 'unchecked') { row.pay = row.decision.pay; row.needs = false; }
    return row;
  });

  /* The check, read back: each unit to pay on one live check at the set amount, and nothing else on it. */
  const wrong: string[] = [];
  const paying = new Set(rows.filter((r) => r.pay).map((r) => codeKey(r.code)));
  const after = paidCodes.filter((x) => x.kind === 'check' && x.date > endsOn && x.date <= addDays(endsOn, CUT_WITHIN_DAYS));
  const ours = new Set(after.filter((x) => x.codes.some((c) => paying.has(c))).map((x) => x.id));
  for (const r of rows.filter((x) => x.pay)) {
    const on = after.filter((x) => x.codes.includes(codeKey(r.code)));
    if (on.length > 1) wrong.push(`${r.code} is paid ${on.length} times: ${on.map(docWords).join(' and ')}.`);
    if (on.some((x) => x.cents !== r.cents)) wrong.push(`${r.code} is on ${docWords(on.find((x) => x.cents !== r.cents)!)} for a different amount.`);
  }
  for (const x of after.filter((y) => ours.has(y.id) && !y.codes.some((c) => paying.has(c)))) {
    wrong.push(`${docWords(x).replace(/^c/, 'C')} also pays ${x.comment || 'a line with no unit'}, which is not one to pay here.`);
  }
  const cents = (rs: AgentRow[]) => rs.reduce((t, r) => t + r.cents, 0);
  const pay = rows.filter((r) => r.pay);
  const left = pay.filter((r) => r.paidOn?.kind !== 'check');
  const needs = rows.filter((r) => r.needs).length;
  return { rows, payCents: cents(pay), leftCents: cents(left), needs, wrong,
    done: rows.length > 0 && p.findings != null && !needs && !left.length && !wrong.length };
}

/** What each line of the check says, as the office writes it: the unit, then the tenant. */
export const checkLine = (r: Pick<AgentRow, 'code' | 'tenant'>) => (r.tenant ? `${r.code} ${r.tenant}` : r.code);
