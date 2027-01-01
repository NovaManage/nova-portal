/**
 * What the receptionist may tell a caller about their own account (owner, Jan 1 2027: "It should give the caller info
 * if they're calling from the phone number associated to the tenant account"). The number is the one Telebroad says
 * is on the line, never one the caller says; it must be on exactly one current tenant's account in Rent Manager.
 * Pure: the phone service (the phone-caller edge function) runs a copy of this file, with its own fmtMoney. Tested in
 * scripts/test-phone-account.mts.
 *
 * Every sentence the receptionist needs is written here, with its amounts and dates worked out, so she repeats and
 * never adds up. What is not known is left out rather than guessed.
 */
import { fmtMoney } from '@/components/ui/format';

export type AccountRepair = { number: number; what: string; opened: string; status: string };
export type AccountData = {
  /** First names of everyone whose phone opens the account: the tenant and co-tenants. */
  names: string[]; street: string; unit: string; manager: string | null; has_email: boolean;
  /** Cents. `housing` is the open Section 8 charges, which the housing program pays and the tenant does not owe. */
  balance: number; housing: number; rent: number | null; lease_end: string | null;
  payments: Array<{ date: string; cents: number; how: string; ref?: string }>; charges: Array<{ date: string; cents: number; what: string }>;
  /** An open collections case: money is the manager's to talk about. */
  in_collections: boolean; repairs: AccountRepair[] | null;
  /** Thirteen months of the tenant's own charges and payments, newest first, and the first day it covers (owner, Jan 1 2027:
   *  asked about November, she had only the last three payments and said one of two as if it were all). */
  history?: HistoryLine[]; history_from?: string | null;
  /** What several apartments in the building reported in the last days and is still open, such as no heat. */
  building?: BuildingIssue[];
  /** Every charge that repeats each month, the deposits held, the lease terms on record (newest first) and the day they moved
   *  in: asked on the owner's test call, and all of it was in Rent Manager (Jan 1 2027: "Give her EVERYTHING"). */
  monthly?: Array<{ what: string; cents: number }>; deposits?: Array<{ what: string; cents: number }>;
  /** Leases on other apartments before this one. Rent Manager doesn't always say which apartment. */
  before?: Array<{ from: string; to: string; home: string | null }>;
  terms?: Array<{ from: string; to: string | null }>; moved_in?: string | null; with_nova_since?: string | null; due_day?: number | null;
  /** Repairs finished in the last 60 days, newest first. */
  repairs_done?: Array<{ number: number; what: string; opened: string; done: string }> | null;
  /** How the office can reach them, as little as tells them it is right: last digits, and the email's first letter and end. */
  reach?: { phones: string[]; email: string | null };
};
export type HistoryLine = { date: string; cents: number; what: string; kind: 'charge' | 'payment' | 'returned' | 'credit'; /** The money order, check or card confirmation number of the tenant's own payment. */ ref?: string };
export type BuildingIssue = { what: string; since: string; units: number };
export type AccountRow = { location_id: number; tenant_id: number; phones: string[]; text_phones: string[]; data: AccountData; read_at: string };

/** Ten digits, or '' when it is not a US number. */
export const tenDigits = (v: unknown) => { const d = String(v ?? '').replace(/\D/g, ''); return d.length === 10 ? d : d.length === 11 && d[0] === '1' ? d.slice(1) : ''; };
/** "m…@gmail.com": enough for its owner to know it, and not enough to write to. */
export const emailHint = (v: unknown) => { const m = /^([^@\s])[^@\s]*@([^@\s]+\.[^@\s]+)$/.exec(String(v ?? '').trim()); return m ? `starts with ${m[1].toLowerCase()}, at ${m[2].toLowerCase()}` : null; };
/** An amount without its sign: the words around it say which way it goes. */
export const dollars = (cents: number) => fmtMoney(Math.abs(cents) / 100);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "January 1", with the year when it isn't this one. */
export function spokenDay(iso: string, today: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}${y === Number(today.slice(0, 4)) ? '' : `, ${y}`}`;
}
/** A day with its year, always: a lease is asked about by year. */
const fullDay = (iso: string) => spokenDay(iso, '0000');
const clock = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)).replace(/\u202f/g, ' ');
const dayOfNY = (iso: string) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}`; };

/** Money older than this is not said: a payment made since would be missing. */
export const MONEY_STALE_MS = 3 * 3600_000;
/** Repairs change more slowly, and are said with when they were read. */
export const REPAIRS_STALE_MS = 24 * 3600_000;

/** What the tenant owes themselves, in words. Section 8 money is never called theirs. */
export function balanceWords(d: Pick<AccountData, 'balance' | 'housing'>): string {
  const own = d.balance - d.housing;
  const mine = own > 0 ? `They owe ${dollars(own)}.` : own < 0 ? `They have a credit of ${dollars(own)}.` : 'They owe nothing. The balance is $0.00.';
  return d.housing > 0 ? `${mine} That is their own part. Another ${dollars(d.housing)} is what the housing program still has to pay, and the tenant does not owe that.` : mine;
}

export type Known = { known: true; row: AccountRow };
export type Unknown = { known: false; why: 'no-number' | 'not-on-file' | 'more-than-one' };
/** The one account the number on the line is on. */
export function accountFor(number: string, rows: AccountRow[]): Known | Unknown {
  const n = tenDigits(number);
  if (!n) return { known: false, why: 'no-number' };
  const hits = rows.filter((r) => r.phones.includes(n));
  if (!hits.length) return { known: false, why: 'not-on-file' };
  return hits.length === 1 ? { known: true, row: hits[0] } : { known: false, why: 'more-than-one' };
}

const CANNOT = 'This number is not on one tenant account, so nothing about an account can be said on this call. Don’t tell the caller that, and don’t ask for another number. If they want something about their account, ask for the address and apartment: it can go to the email on file, or a message can go to their manager. If an earlier answer on this same call did know them, go by that one.';

/**
 * The receptionist asked without saying which phone is on the line (owner's test call, Jan 1 2027: the first lookup
 * knew him, a second one came with an empty number, and she took "not known" as the answer and asked for his address).
 * An empty number is a mistake of hers, not a caller we don't know: she is told to ask again. A phone that shows no
 * number is said as "none".
 */
export const numberMissing = (said: unknown): boolean => !tenDigits(said) && !/^(none|anonymous|private|withheld|restricted|unknown|unavailable|blocked)$/i.test(String(said ?? '').trim());
export const ASK_AGAIN = 'Nothing was looked up, because caller_number was empty. What you were already told about this caller on this call still holds: use it. If you still need this, ask again with the caller ID of this call, or with the word none if the call shows no number. Don’t tell the caller.';

/** The answer she gets, every line ready to say. */
export function answerFor(number: string, rows: AccountRow[], now: Date = new Date()): Record<string, unknown> {
  const a = accountFor(number, rows);
  if (!a.known) return { known: false, tell: CANNOT };
  const { data: d, read_at, text_phones } = a.row;
  const age = now.getTime() - Date.parse(read_at), today = dayOfNY(now.toISOString());
  const day = (x: string) => spokenDay(x, today), names = (d.names ?? []).filter(Boolean);
  const money: Record<string, unknown> = d.in_collections
    ? { balance: 'Their property manager has to go over the balance with them. Offer to connect them, or take a message when the office is closed. Don’t say why.' }
    : age > MONEY_STALE_MS || age < -60_000
      ? { balance: 'The balance can’t be seen right now. Offer to send the statement, or a message to their manager.' }
      : {
        balance: `${balanceWords(d)} As of ${clock(read_at)} today. A payment made since then may not show yet.`,
        newest_only: 'The charges and payments below are only the newest. For any month, or if they question an amount, use account_history before answering.',
        recent_charges: d.charges.length ? d.charges.map((c) => `${c.what}, ${dollars(c.cents)}, ${day(c.date)}`) : 'None in the last 35 days.',
        last_payments: d.payments.length ? d.payments.map((p) => `${dollars(p.cents)} on ${day(p.date)}${p.how ? `, ${p.how}` : ''}${p.ref ? `, ${p.ref}` : ''}`) : 'None in the last 60 days.',
      };
  const fresh = d.repairs && age < REPAIRS_STALE_MS ? d.repairs : null;
  return {
    known: true,
    // They say who they are; she never says the name first. A number can pass to somebody new, or be borrowed.
    first_ask: names.length ? `Before anything about the account, ask “Who am I speaking with?”, unless they already said. Go on only if it is ${names.join(' or ')}, a short form of it, or a name that sounds like it. Never say the name before they do. If it is anyone else, say nothing about the account, not even that the name doesn’t match, don’t say whose it is, and treat them like any other caller.` : 'Ask for their name and apartment before anything about the account, and go on only if the apartment is the one below.',
    street_address: d.street, unit: d.unit, property_manager: d.manager ?? 'Not shown',
    ...money,
    ...(d.monthly?.length && !d.in_collections ? { charged_every_month: d.monthly.map((m) => `${m.what}, ${dollars(m.cents)}`) } : {}),
    ...(d.due_day ? { rent_due: `On the ${d.due_day}${d.due_day === 1 ? 'st' : d.due_day === 2 ? 'nd' : d.due_day === 3 ? 'rd' : 'th'} of the month. Paid before the 10th, there is no late fee.` } : {}),
    ...(d.deposits?.length && !d.in_collections ? { deposit_held: `${d.deposits.map((x) => `${x.what}, ${dollars(x.cents)}`).join('; ')}. What comes back after moving out is the manager’s to say.` } : {}),
    ...(d.rent ? { monthly_rent: `${dollars(d.rent)}${d.housing > 0 ? ' is their own part' : ''}` } : {}),
    lease: d.lease_end ? (d.lease_end >= today ? `The lease on file runs to ${fullDay(d.lease_end)}.` : `The last lease on file ended ${fullDay(d.lease_end)}. Their manager handles renewals.`) : 'No lease end date is on file. Their manager can check.',
    ...(d.terms?.length ? { lease_started: ((t) => (t ? `The current term started ${fullDay(t.from)}.` : 'No term has started yet.'))(d.terms.find((t) => t.from <= today)),
      lease_terms: `${d.terms.length} term${d.terms.length === 1 ? '' : 's'} on file${d.terms.length > 1 ? `, so renewed ${d.terms.length === 2 ? 'once' : `${d.terms.length - 1} times`} that we can see` : ''}: ${d.terms.map((t) => `${fullDay(t.from)} to ${t.to ? fullDay(t.to) : 'no end date'}`).join('; ')}.${d.with_nova_since && d.with_nova_since < d.terms[d.terms.length - 1].from ? ' Earlier ones may not be on file.' : ''}` } : {}),
    // Two dates with no reason sounded like a mistake (owner's test call, Jan 1 2027): she had moved from one apartment to another.
    ...(d.moved_in ? { moved_in: d.before?.length ? `With Nova since ${fullDay(d.before[0].from)}. ${d.before.map((b) => `${b.home ? `Lived at ${b.home}` : 'Had an earlier lease (which apartment isn’t noted)'} from ${fullDay(b.from)} to ${fullDay(b.to)}.`).join(' ')} The lease for this apartment began ${fullDay(d.moved_in)}. Asked when they moved in, give both dates together with why there are two.` : `${fullDay(d.moved_in)}.` } : {}),
    open_repairs: fresh ? (fresh.length ? fresh.map((r) => `${r.what}, opened ${day(r.opened)}, work order ${r.number}: ${r.status}`) : 'None open.') : 'Can’t be seen right now. Offer a message to their manager.',
    ...(d.repairs_done?.length && fresh ? { finished_repairs: d.repairs_done.map((r) => `${r.what}, work order ${r.number}, opened ${day(r.opened)}, marked finished ${day(r.done)}`), if_not_fixed: 'If they say a finished one isn’t fixed, believe them: record it again and say it came back.' } : {}),
    ...(d.building?.length ? { building: d.building.map((b) => `${b.what}: ${b.units} other apartments in the building reported it too, since ${day(b.since)}, and it is with maintenance. Tell them if that is what they are calling about.`) } : {}),
    ...(d.reach ? { contact_on_file: `Phone${d.reach.phones.length === 1 ? '' : 's'} ending ${d.reach.phones.join(', ') || 'none'}; email ${d.reach.email ?? 'none'}. Only if they ask, and only this much. A change goes to their manager.` } : {}),
    can_text: text_phones.includes(tenDigits(number)), can_email: d.has_email,
    tell: 'Answer what they asked, in a sentence or two, and stop there so they can talk. Say amounts and dates exactly as written here. Never say there is a list, a record or a system.',
  };
}

/** One month of the account, or a line for each month, with the sums worked out. `month` is "2026-11", or empty. */
export function historyFor(number: string, rows: AccountRow[], month: unknown, now: Date = new Date()): Record<string, unknown> {
  const a = accountFor(number, rows);
  if (!a.known) return { known: false, tell: CANNOT };
  const d = a.row.data, today = dayOfNY(now.toISOString());
  if (d.in_collections) return { known: true, tell: 'Their property manager has to go over the account with them. Offer to connect them or take a message. Don’t say why.' };
  if (!d.history || !d.history_from) return { known: true, tell: 'Earlier months can’t be seen right now. Offer a message to their manager.' };
  const m = /^(20\d\d)-(0[1-9]|1[0-2])$/.exec(String(month ?? '').trim())?.[0] ?? '', from = d.history_from;
  const sum = (x: HistoryLine[], k: HistoryLine['kind']) => x.filter((l) => l.kind === k).reduce((s, l) => s + l.cents, 0);
  const name = (ym: string) => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
  const limits = `This covers ${fullDay(from)} to today. Anything before that is their manager’s to look up.`;
  const say = (l: HistoryLine) => `${l.what}, ${dollars(l.cents)}, ${spokenDay(l.date, today)}${l.ref ? `, ${l.ref}` : ''}`;
  const lines = (ym: string) => { const x = d.history!.filter((l) => l.date.startsWith(ym)).sort((p, q) => p.date.localeCompare(q.date)), of = (k: HistoryLine['kind']) => x.filter((l) => l.kind === k).map(say);
    return { month: name(ym), complete: ym > from.slice(0, 7), charges: of('charge'), charged: dollars(sum(x, 'charge')), payments: of('payment'), paid: dollars(sum(x, 'payment')),
      ...(of('credit').length ? { credits: of('credit'), credited: dollars(sum(x, 'credit')) } : {}), ...(of('returned').length ? { came_back_unpaid: of('returned') } : {}) }; };
  const ALL = 'These are all the tenant’s own. What a housing program or agency paid isn’t in here; if they ask about that, it goes to their manager. If they still see it differently, a message goes to their manager with what they say is missing.';
  if (m) {
    if (m < from.slice(0, 7) || m > today.slice(0, 7)) return { known: true, tell: `That month isn’t covered. ${limits}` };
    return { known: true, ...lines(m), tell: `Say how many charges or payments there were, then each one. Say a money order, check or confirmation number only if they ask for it. ${ALL}` };
  }
  const months = [...new Set(d.history.map((l) => l.date.slice(0, 7)))].sort().reverse();
  return { known: true, months: months.map(lines), limits, tell: `Answer only what they asked, for the months they named, and keep the rest for their next question: no need to look again. ${ALL}` };
}

/* ------------------------------------------------------------------ texts */

/** What can be texted. `generic` ones say nothing about an account, so they may go to any caller's own number. */
export const TEXT_KINDS = { statement: false, repairs: false, app_setup: false, payment_options: true, cashpay: true, office: true, apply: true, apartments: true } as const;
export type TextKind = keyof typeof TEXT_KINDS;

/**
 * Nova's own fees and facts for a text, in one place. Card fees are the owner's; CashPay's is Zego's.
 */
export const FEES = { credit: '3.09%', debit: '$7.12', cashpay: '$4.00' } as const;
const PHONE = '860-256-8000';
export function textFor(kind: TextKind, x: { account?: AccountData | null; code?: string | null; app?: { community: string; account: string; twaId: string } | null; readAt?: string | null; applyUrl?: string | null; applyFee?: string | null; homes?: string[] | null }): string | null {
  const site = x.code ? `${x.code}.twa.rentmanager.com` : null, d = x.account;
  const end = ` Questions? Call ${PHONE}.`;
  switch (kind) {
    case 'statement': {
      if (!d || d.in_collections) return null;
      const own = d.balance - d.housing;
      const bal = own > 0 ? `you owe ${dollars(own)}` : own < 0 ? `you have a credit of ${dollars(own)}` : 'your balance is $0.00';
      return `Nova Management: ${bal}${x.readAt ? ` as of ${clock(x.readAt)}` : ''}${d.housing > 0 ? ' (your own part)' : ''}.${site && own > 0 ? ` Pay at ${site}.` : ''}${end}`;
    }
    case 'repairs':
      if (!d?.repairs) return null;
      return `Nova Management: ${d.repairs.length ? `your open repairs: ${d.repairs.slice(0, 4).map((r) => `#${r.number} ${r.what} (${r.status})`).join('; ')}.` : 'you have no open repairs.'}${end}`;
    case 'app_setup':
      if (!x.app || !x.code) return null;
      return `Nova Management: to pay by app, get rmResident. Company code ${x.code}, community ${x.app.community}. Tap Sign Up: account ${x.app.account}, TWA ID ${x.app.twaId}, and the email we have on file.${end}`;
    case 'payment_options':
      if (!x.code) return null;
      return `Nova Management: ways to pay rent. App: rmResident, company code ${x.code}. Online: ${site}. Bank account free, credit card ${FEES.credit}, debit ${FEES.debit}. Check or money order: 36 Forest St, Hartford, Mon-Fri 9-5. Cash: CashPay, ${FEES.cashpay}.${end}`;
    case 'cashpay':
      return `Nova Management: CashPay. 1) Get your CashPay number from your property manager. 2) Find a store: paylease.com/cashpay/locations. 3) Say it is a bill payment to PayLease through CheckFreePay, not MoneyGram. No PIN. Fee ${FEES.cashpay}. Keep the receipt.${end}`;
    case 'apartments':
      return x.homes?.length ? `Nova Management: open apartments\n${x.homes.map((h, i) => `${i + 1}. ${h}`).join('\n')}${x.applyUrl ? `\nApply: ${x.applyUrl}${x.applyFee ? ` ${x.applyFee}` : ''}` : ''}\nTo see one, call ${PHONE}. Openings change daily.` : null;
    case 'apply':
      return x.applyUrl ? `Nova Management: apply for an apartment here: ${x.applyUrl}${x.applyFee ? ` ${x.applyFee}` : ''} Have recent pay stubs ready.${end}` : null;
    case 'office':
      return `Nova Management main office: 36 Forest Street, Hartford, CT 06105. Monday to Friday, 9 AM to 5 PM.${end}`;
  }
}

/* ------------------------------------------------------------------ live calls */

export type LiveCall = { number: string; started_at: string };
/** As long as a call to her can last, with room for the greeting. */
export const ON_LINE_MS = 20 * 60_000;
/**
 * The number on the line, or '' when it can't be sure. Telebroad's own call flow reports each caller's number as the
 * call comes in (`live`), and a call that has ended since is in `ended`. What the AI passes on is believed only when
 * that number really is on an open call, so a caller can't open somebody's account by saying their number.
 */
export function numberOnLine(said: unknown, live: LiveCall[], ended: Array<{ number: string; ended_at: string | null }>, now: Date = new Date()): string {
  const n = tenDigits(said);
  if (!n) return '';
  const last = live.filter((c) => tenDigits(c.number) === n).map((c) => Date.parse(c.started_at)).sort((a, b) => b - a)[0];
  if (!last || now.getTime() - last > ON_LINE_MS) return '';
  return ended.some((e) => tenDigits(e.number) === n && e.ended_at && Date.parse(e.ended_at) > last) ? '' : n;
}
