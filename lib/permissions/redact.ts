/**
 * Field-level hiding: what is taken out of a payload before it reaches someone who may
 * not see a field.
 *
 * Pure functions, no database and no server imports, so the browser can share the
 * names (HIDDEN, isHiddenText) and scripts/test-redact.mts can check every template.
 * Each takes the payload and the person's permissions (key → level) and returns a copy
 * with what they may not see set to null — never to 0, because zero is a value and a
 * hidden figure read as $0.00 would be a wrong figure, not a missing one. Text that
 * carries an amount has the amount replaced by HIDDEN, which the screen shows as a
 * muted "Hidden".
 *
 * What is NOT hidden, by the owner's decision (Nov 2026): owner bills and back-charges.
 * Bill lines — including the hours on a contractor's bill line and each manager's line on
 * a payroll bill — run totals, and what is posted to Rent Manager stay exactly as they
 * are for anyone who can see Pay runs. Nothing here changes a computation: the money is
 * worked out in full on the server, and only what is sent to the person is stripped.
 */

import { FIELDS } from '@/lib/permissions/catalog';
import { COLUMN_PART } from '@/lib/permissions/pages';
import { rank } from '@/lib/permissions/resolve';
import { TUB_FLAG_PLAIN } from '@/lib/appwork-tubs-core';

export type Perms = Record<string, string>;

/** Every field this file hides, by a short name. The keys are lib/permissions/catalog's. */
export const F = {
  gross: 'payroll.runs.data.gross_pay',
  net: 'payroll.runs.data.net_pay',
  rates: 'payroll.runs.data.pay_rates',
  gas: 'payroll.runs.data.gas_pay',
  erTax: 'payroll.runs.data.employer_tax',
  contractor: 'payroll.runs.data.contractor_pay',
  commissions: 'payroll.runs.data.commissions',
  deductions: 'payroll.runs.data.deductions',
  costByPerson: 'payroll.insights.data.cost_by_person',
  hourlyRate: 'payroll.people.payroll_employees.hourly_rate',
  gasEligible: 'payroll.people.payroll_employee_settings.gas_eligible',
  ctsPct: 'payroll.people.payroll_ctsavings_roster.contribution_pct',
  ctsFlat: 'payroll.people.payroll_ctsavings_roster.flat_amount',
  rateValue: 'payroll.setup.payroll_rates.value',
  wcRate: 'payroll.setup.payroll_wc_types.rate_per_100',
  sui: 'payroll.exceptions.payroll_employee_work_state.sui_code',
  transcript: 'collections.cases.collections_calls.transcript',
  recorded: 'collections.cases.collections_calls.recorded',
  tenantNumber: 'collections.cases.collections_calls.tenant_number',
  adjusterEmail: 'insurance.claims.claims.adjuster_email',
  adjusterPhone: 'insurance.claims.claims.adjuster_phone',
} as const;
export type FieldName = keyof typeof F;

/** The eight pay figures inside a run's snapshots. */
export const RUN_PAY: FieldName[] = ['gross', 'net', 'rates', 'gas', 'erTax', 'contractor', 'commissions', 'deductions'];

/** May they see (or change) this field? A key nobody holds is None: a typo never opens anything. */
export const can = (perms: Perms, f: FieldName, need: 'view' | 'edit' = 'view') =>
  rank(perms?.[F[f]] ?? 'none') >= rank(need);
const lacks = (perms: Perms, fs: FieldName[]) => fs.some((f) => !can(perms, f));

/** Every sensitive payroll field, columns and snapshot figures alike. */
export const PAYROLL_SENSITIVE = FIELDS.filter((f) => f.sensitive && f.key.startsWith('payroll.')).map((f) => f.key);

/**
 * Holds every pay figure there is. Only such a person reads the pay snapshots with their
 * own session; anyone else has them read for them, and stripped (lib/permissions/pay-reader).
 */
export const seesAllPay = (perms: Perms) => PAYROLL_SENSITIVE.every((k) => rank(perms?.[k] ?? 'none') >= 1);

/**
 * The tables the database lets a person read with their own session only if they hold the
 * fields named (scripts/sql/2026-11-16-permissions-field-tables.sql): anyone else has them
 * read for them on the server, after the area check, and stripped (lib/permissions/pay-reader
 * tableReader). `allPay` is every pay figure, as for the pay snapshots: a correction kept on
 * a run holds the very rates and pay it set.
 */
export const GATED_TABLES = {
  payroll_employees: { area: 'payroll.people', fields: [F.hourlyRate] },
  payroll_employee_work_state: { area: 'payroll.exceptions', fields: [F.sui] },
  payroll_run_adjustments: { area: 'payroll.runs', fields: 'allPay' },
  collections_calls: { area: 'collections.cases', fields: [F.transcript, F.recorded, F.tenantNumber] },
  claims: { area: 'insurance.claims', fields: [F.adjusterEmail, F.adjusterPhone] },
  /* The tables that hold what people type in payroll (scripts/sql/2026-11-16-permissions-typed-notes.sql):
     typed text is shown only to someone who sees all pay, so with one's own session only they read
     these. Anyone else who may see the area is served through the reader, and the notes are hidden
     (hideTyped) before anything reaches them. */
  payroll_run_guide: { area: 'payroll.runs', fields: 'allPay' },
  payroll_approvals: { area: 'payroll.runs', fields: 'allPay' },
  payroll_review_rows: { area: 'payroll.exceptions', fields: 'allPay' },
  appwork_tub_jobs: { area: 'payroll.tubs', fields: 'allPay' },
  appwork_tub_orders: { area: 'payroll.tubs', fields: 'allPay' },
  appwork_translations: { area: 'payroll.tubs', fields: 'allPay' },
  /* The setup tables that hold typed notes (scripts/sql/2026-11-16-permissions-setup-notes.sql):
     a rate's, a period's, a location's, a manager's, a unit's, a property's (and so
     v_payroll_properties, a security_invoker view over it), an invoice target's and a roster
     entry's note, and an employee's off-hours and MyCTSavings reasons. With one's own session only
     someone who sees all pay reads them; the rates, the roster and the settings keep their own
     field on top in the database, which all pay includes. Pay runs read most of them (the bills,
     the rail's open runs), so every read goes through the reader — a run's embedded
     payroll_periods(...) once included (the periods are dates only now; their notes are below). */
  payroll_rates: { area: 'payroll.setup', fields: 'allPay' },
  payroll_ctsavings_roster: { area: 'payroll.people', fields: 'allPay' },
  payroll_employee_settings: { area: 'payroll.people', fields: 'allPay' },
  payroll_units: { area: 'payroll.setup', fields: 'allPay' },
  payroll_locations: { area: 'payroll.setup', fields: 'allPay' },
  payroll_manager_assignments: { area: 'payroll.setup', fields: 'allPay' },
  payroll_invoice_targets: { area: 'payroll.setup', fields: 'allPay' },
  payroll_properties: { area: 'payroll.setup', fields: 'allPay' },
  /* A pay period's typed note, kept apart from its dates since Nov 2026
     (scripts/sql/2026-11-22-payroll-period-dates.sql): the dates are read by anyone who may see
     Payroll, the note only with all pay, like before. */
  payroll_period_notes: { area: 'payroll.runs', fields: 'allPay' },
  /* A workers' comp type's note, and the note kept when a location's first bill was checked in Rent
     Manager (scripts/sql/2026-11-16-permissions-last-notes.sql): all pay too. The wc rate keeps
     its own field on top in the database, which all pay includes. */
  payroll_wc_types: { area: 'payroll.setup', fields: 'allPay' },
  payroll_rm_location_checks: { area: 'payroll.setup', fields: 'allPay' },
} as const satisfies Record<string, { area: string; fields: readonly string[] | 'allPay' }>;
export type GatedTable = keyof typeof GATED_TABLES;

/**
 * A short, stable stamp of the levels a person holds for a set of keys, for a stored copy
 * to be shared only between people who would be shown exactly the same thing.
 */
export function levelsHash(perms: Perms, keys: string[]): string {
  const s = [...keys].sort().map((k) => `${k}=${perms?.[k] ?? 'none'}`).join(';');
  // cyrb53: two 32-bit halves, enough that two different sets of levels never meet in practice.
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}

/* ------------------------------------------------------------------ text */

/**
 * Put in text where an amount was taken out. The screen splits on it and shows a muted
 * "Hidden" (components/Hidden.tsx); anything that prints it plainly still says Hidden.
 */
export const HIDDEN = '⟦Hidden⟧';
/**
 * Put where a note a person typed was taken out whole (hideTyped). The screen shows a muted
 * "Note hidden" (components/Hidden.tsx); anything that prints it plainly still says so.
 */
export const NOTE_HIDDEN = '⟦Note hidden⟧';
/** The text as plain words, for a tooltip or a file: each marker said as Hidden or Note hidden. */
export const plainHidden = (s: unknown) => String(s ?? '').split(NOTE_HIDDEN).join('Note hidden').split(HIDDEN).join('Hidden');
/** Does this text hold anything taken out — an amount or a whole note? A form that gets it back keeps the stored text. */
export const isHiddenText = (s: unknown) => typeof s === 'string' && (s.includes(HIDDEN) || s.includes(NOTE_HIDDEN));
/**
 * The note to store when a form sends `sent` over `stored`. Someone who does not see all pay is
 * shown a typed note as "Note hidden", and their box starts empty; a note that comes back holding
 * the marker is the stored one, unseen: it is kept, never saved over with the marker.
 */
export const keptNote = (sent: string | null | undefined, stored: string | null | undefined): string | null =>
  (isHiddenText(sent) ? (stored ?? null) : (typeof sent === 'string' ? sent.trim() : '') || null);
/**
 * What a note box starts from: never the marker (fifth review — a box seeded with it sent it
 * back, and the stored note was kept under the wrong name). Over a hidden note it starts empty,
 * and the screen says "Note hidden" beside it.
 */
export const noteSeed = (stored: string | null | undefined): string => (isHiddenText(stored) ? '' : String(stored ?? ''));
/**
 * What a note box sends: what was typed; or, left empty over a hidden note, the marker, which the
 * action reads as "keep the stored note" (keptNote). Left empty over a note they could see, nothing.
 */
export const noteToSend = (typed: string | null | undefined, stored: string | null | undefined): string | null =>
  (String(typed ?? '').trim() ? String(typed) : isHiddenText(stored) ? NOTE_HIDDEN : null);
/**
 * Who a note is by after that write. A kept note keeps its author: the row's author is who
 * decides whether a reviewer sees it as her own (reviewerView), so a note kept under her name
 * would show her the office's words (fifth review).
 */
export const keptNoteBy = (sent: string | null | undefined, stored: string | null | undefined,
  storedBy: string | null | undefined, me: string | null): string | null =>
  (isHiddenText(sent) && stored != null && String(stored).trim() !== '' ? (storedBy ?? null) : me);
const HIDDEN_RE = HIDDEN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const MONEY = /-?\$\s?-?\d[\d,]*(?:\.\d+)?/g;
const PCT = /\b\d+(?:\.\d+)?\s?%/g;
/* An amount written without its dollar sign ("Fingercheck pays 812.40"): two places after the
   point, not part of a longer number, and not hours ("8.00 h") or a percentage. Only asked for
   where the text is known to say pay that way, since a bare decimal is not always money. */
const BARE = /(?<![\d.,$])-?\d[\d,]*\.\d{2}(?![\d.]|\s?(?:h\b|hrs?\b|hours?\b|%))/g;

type MaskOpts = { percent?: boolean; bare?: boolean };

/** The same text with every dollar amount (and, asked, every percentage or bare amount) taken out. */
export function maskMoney(text: string | null | undefined, opts: MaskOpts = {}): string {
  if (text == null) return text as any;
  let s = String(text).replace(MONEY, HIDDEN);
  if (opts.percent) s = s.replace(PCT, HIDDEN);
  if (opts.bare) s = s.replace(BARE, HIDDEN);
  return s;
}

/** Text that may hold an amount of one of these kinds: masked unless they see them all. */
export const textFor = (perms: Perms, fs: FieldName[], text: string, opts: MaskOpts = {}) =>
  lacks(perms, fs) ? maskMoney(text, opts) : text;

/*
 * Free text, default-deny (second leak review, Nov 2026). Sentences built from pay data kept
 * leaking one person's pay through lines nobody had tagged: a tie-out's note ("Fingercheck
 * pays 812.40"), a ledger check ("gross 812.4 is not on the journal"), the run's history
 * ("Fixed: Jane Doe 401KP $45.00"). Tagging line by line missed them, so for anyone who does
 * not hold every pay figure every such sentence goes through maskPayText, which takes out
 * every amount it can recognise — with or without a dollar sign, percentages, and numbers
 * that follow a pay word — and keeps hours, dates, counts and codes like A1 or 401KP.
 */
/* A number written as an amount: not inside a word or a longer number, not hours ("8.00 h",
   "45.5 contractor hours") and not a percentage, which is masked on its own. */
const NOT_AFTER = String.raw`(?!\.?\d)(?!\w)(?![/-]\d)(?!\s?(?:[A-Za-z]+\s)?(?:h|hrs?|hours?)\b)(?!\s?(?:days?|weeks?|jobs?|tubs?|units?|times|checks?|lines?|people|employees?|punch(?:es)?|flags?|items?|orders?)\b)(?!\s?%)`;
/* "\d(?:[\d,]*\d)?": a list's comma after an amount ("pays $350, bills $500") is not part of it. */
const AMOUNT = String.raw`-?\$?\s?-?\d(?:[\d,]*\d)?(?:\.\d+)?`;
const MONEY_ANY = /-?\$\s?-?\d(?:[\d,]*\d)?(?:\.\d+)?/g;
const BARE_ANY = new RegExp(String.raw`(?<![\w.,$])-?\d(?:[\d,]*\d)?\.\d+${NOT_AFTER}`, 'g');
/* Words a person's pay follows, and the little words that may sit between ("the rate for this
   is 300", "401KP: 45"). On a bill or total line, gross and net name the bill's own totals. */
const FILLER = String.raw`(?:\s*[:=]\s*|\s+(?:of|is|was|at|to|for|this|that|from|on|by|the|his|her|their|a|an|in|it|be|now|set|says?)\b)*\s*`;
const payWordRe = (words: string) => new RegExp(String.raw`(\b(?:${words})\b${FILLER})(${AMOUNT})${NOT_AFTER}`, 'gi');
const PAY_WORDS = payWordRe(String.raw`gross|net|pays?|paid|rates?|base|card|wages?|salary|401K\w*|deduct\w*|commissions?|tax(?:es)?|gas|bonus(?:es)?|owed?|owes|costs?|cash|USD`);
/* Typed text says pay in more ways than the sentences the portal builds (third leak review,
   Nov 2026): "25 an hour", "2,400 this week", "rate is $25 not 22". Only for text that is not a
   bill line, where every amount goes anyway. */
const RATE_SAID = new RegExp(String.raw`(?<![\w.,$])\d(?:[\d,]*\d)?(?:\.\d+)?(?=\s*(?:/\s*(?:hr|hour|h|day|wk|week)\b|an hour|a day|a week|per (?:hour|day|week)|dollars?|bucks)\b)`, 'gi');
/* "300$", as a Spanish keyboard often has it (lib/appwork-tubs-core amountsIn reads it as money too). */
const DOLLAR_AFTER = /(?<![\w.,$])-?\d(?:[\d,]*\d)?(?:\.\d+)?\s?\$/g;
const GROUPED = new RegExp(String.raw`(?<![\w.,$])-?\d{1,3}(?:,\d{3})+(?:\.\d+)?${NOT_AFTER}`, 'g');
/* An amount set against a hidden one ("⟦Hidden⟧ not 22", "⟦Hidden⟧ or 30") is the same kind of figure. */
const AGAINST = new RegExp(String.raw`(${HIDDEN_RE}\s*(?:,|/|→|->|\bnot\b|\bor\b|\binstead of\b|\bvs\.?|\bthan\b|\bto\b|\band\b)\s*)(${AMOUNT})${NOT_AFTER}`, 'gi');
const PAY_WORDS_ON_BILLS = payWordRe(String.raw`pays?|paid|rates?|base|card|wages?|salary|401K\w*|deduct\w*`);

/**
 * The same text with every amount taken out, whoever is asking. `bill`: the text is a bill or
 * total line (what owners are billed is not hidden, owner Nov 2026) — dollar amounts and
 * percentages stay, and only what follows a pay word, or an amount written without its
 * dollar sign, goes.
 */
export function maskPay(text: string | null | undefined, opts: { bill?: boolean } = {}): string {
  if (text == null) return text as any;
  let s = String(text);
  if (!opts.bill) s = s.replace(MONEY_ANY, HIDDEN).replace(PCT, HIDDEN).replace(DOLLAR_AFTER, HIDDEN).replace(RATE_SAID, HIDDEN).replace(GROUPED, HIDDEN);
  s = s.replace(opts.bill ? PAY_WORDS_ON_BILLS : PAY_WORDS, (_m, lead) => `${lead}${HIDDEN}`);
  s = s.replace(BARE_ANY, HIDDEN);
  if (!opts.bill) for (let i = 0; i < 5 && AGAINST.test(s); i++) { AGAINST.lastIndex = 0; s = s.replace(AGAINST, (_m, lead) => `${lead}${HIDDEN}`); }
  return s;
}

/**
 * Free text that can come from pay data, for one person: as it is for someone who holds every
 * pay figure; otherwise the curated money-free wording when there is one (`plain`), else the
 * text with every amount taken out (maskPay).
 */
export function maskPayText(text: string | null | undefined, perms: Perms,
  opts: { plain?: string | null; bill?: boolean } = {}): string {
  if (text == null || seesAllPay(perms)) return text as any;
  if (typeof opts.plain === 'string') return opts.plain;
  return maskPay(text, { bill: opts.bill });
}

/*
 * What a person typed in payroll (owner, Nov 2026, fourth leak review). A typed note can say pay
 * any way at all ("give him 350", "52k", "twenty-five an hour"), so taking the amounts out of it
 * was never airtight. Anyone who does not hold every pay figure is not shown typed text at all:
 * every note, reason, question and answer a person typed goes through hideTyped and is shown as
 * "Note hidden". Text the portal builds itself keeps maskPayText. A form that gets the marker
 * back keeps the stored note (isHiddenText) rather than save the marker over it.
 */
export function hideTyped(text: string | null | undefined, perms: Perms): string | null {
  if (text == null) return text as any;
  if (seesAllPay(perms)) return text;
  return String(text).trim() ? NOTE_HIDDEN : null;
}

/**
 * The office's note when it reopens a reviewer's "not an error", as stored (owner, Dec 1 2026). It is
 * written to the reviewer, who sees no pay, so it is the one typed note shown to them that someone
 * else wrote. Amounts said with a dollar sign or a percent are taken out here; a bare number is not
 * (hideTyped's reason), so the drawer asks the office not to write pay. Empty, or the "Note hidden"
 * marker sent back, is no note.
 */
export function reopenNoteToStore(note: string | null | undefined): string | null {
  const t = typeof note === 'string' ? note.trim() : '';
  if (!t || isHiddenText(t)) return null;
  return maskPay(t);
}

/** Text with each of these typed fragments (quoted in a line the portal built) taken out whole. */
export function hideTypedIn(text: string, fragments: (string | null | undefined)[], perms: Perms): string {
  if (typeof text !== 'string' || seesAllPay(perms)) return text;
  let s = text;
  // Longest first, so a fragment inside another is not taken out on its own first.
  for (const f of [...new Set(fragments.filter((x): x is string => typeof x === 'string' && x.trim() !== ''))]
    .sort((a, b) => b.length - a.length)) s = s.split(f).join(NOTE_HIDDEN);
  return s;
}

/**
 * A part of a sentence the portal built that says a field — "at 12.5 a unit" says the head
 * maintenance rate — carried beside the sentence with the same part said without it, so the
 * sentence is cut down by what it is, not by guessing at its words (ninth review). `field` is a
 * field name, or 'allPay' for a typed note used as a name (a location's note as its short name).
 */
export type Swap = { field: FieldName | 'allPay'; text: string; without: string };
const swapLacks = (sw: Swap, perms: Perms) => (sw.field === 'allPay' ? !seesAllPay(perms) : !can(perms, sw.field));
/** The text with each swap this person may not see said without it. */
export function applySwaps(text: string, swaps: Swap[] | null | undefined, perms: Perms): string {
  if (typeof text !== 'string' || !Array.isArray(swaps)) return text;
  let out = text;
  // Longest first, so a part inside another is not cut on its own first.
  for (const sw of [...swaps].sort((a, b) => b.text.length - a.text.length)) {
    if (sw?.text && swapLacks(sw, perms)) out = out.split(sw.text).join(sw.without);
  }
  return out;
}
/** A name from a list (a card's locations) swapped whole, for someone who may not be told it. */
const swapName = (name: unknown, swaps: Swap[] | null | undefined, perms: Perms) =>
  (typeof name === 'string' && Array.isArray(swaps) ? (swaps.find((sw) => sw.text === name && swapLacks(sw, perms))?.without ?? name) : name);

/*
 * The run's history quotes what people typed, in lines written by the actions (lib/*-actions
 * logEvent). Each such line, by its own wording: the quoted part is the person's, the rest the
 * portal's. Older entries carry the same wording, so they are hidden the same way.
 */
const TYPED_IN_HISTORY: RegExp[] = [
  /^(Skipped(?: at Payroll Entry)?: [\s\S]*? — )([\s\S]+)()$/,                             // tickItem
  /* approvalReceived. Entries written before Dec 2 2026 name the approver by first name ("<Name>
     approved: “…”"), so a one-word name matches as well as the role: those notes stay hidden too. */
  /^((?:[Tt]he approver|[A-Z][a-z]+) approved: “)([\s\S]*)(”)$/,
  /^(.*? (?:approved the payroll|sent a question back) from his link: “)([\s\S]*)(”)$/,          // answerApproval
  /^(Passed “[^”]*” without its check: )([\s\S]+)()$/,                                         // overrideStep
  /^(Marked Bill #\S+ paid: )([\s\S]+)()$/,                                                   // markBillPaid
  /^(MyCTSavings set to (?:required|not required) for [^:]*: )([\s\S]+)()$/,                    // setCtsRequired
  /^(Left [\s\S]*? out of the early\/late punch check from [\d-]+: )([\s\S]+)()$/,             // off-hours
  /^((?:Left out|Marked paid outside the portal): tub [\s\S]*?\(order \d+\)\. )([\s\S]+)()$/,   // leaveOutTub
  /^(Marked paid outside the portal, already billed by hand: [\s\S]*?\(order \d+\)\. )([\s\S]+)()$/, // billedByHandPaid
];
/* The time-card review's marks and answers: " — “note”", and a bulk action's " (reason: …)". */
const QUOTED_NOTE = /( — “)([\s\S]*?)(”)(?=(?: \(reason: [\s\S]*\))?$)/;
const BULK_REASON = /( \(reason: )([\s\S]*)(\))$/;

/**
 * A history entry that holds something a person typed, said whole in fixed words for someone who
 * does not see all pay (eleventh review): nothing is cut out of the line, so a note that runs past
 * where the line was cut off, or holds the very quote marks the wording is read by, cannot leave a
 * piece behind. Each entry is recognised by how it starts — the portal's own words — and replaced.
 * Null when the line holds nothing typed.
 */
const HISTORY_FIXED: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^Skipped at Payroll Entry: /, () => `Skipped a Payroll Entry to-do (${NOTE_HIDDEN})`],
  [/^Skipped: /, () => `Skipped a to-do (${NOTE_HIDDEN})`],
  // Older entries name the approver by first name; both are said in the same fixed words.
  [/^(?:[Tt]he approver|[A-Z][a-z]+) approved: /, () => `The approver approved the payroll (${NOTE_HIDDEN})`],
  [/^.*? approved the payroll from his link: /, () => `The approver approved the payroll from his link (${NOTE_HIDDEN})`],
  [/^.*? sent a question back from his link: /, () => `The approver sent a question back from his link (${NOTE_HIDDEN})`],
  [/^Passed “/, () => `Passed a step without its check (${NOTE_HIDDEN})`],
  [/^Marked Bill #(\S+) paid: /, (m) => `Marked Bill #${m[1]} paid (${NOTE_HIDDEN})`],
  [/^MyCTSavings set to (required|not required) for /, (m) => `MyCTSavings set to ${m[1]} for someone (${NOTE_HIDDEN})`],
  [/^Left [\s\S]*? out of the early\/late punch check from /, () => `Left someone out of the early/late punch check (${NOTE_HIDDEN})`],
  [/^Left out: tub /, () => `Left a tub out of this run (${NOTE_HIDDEN})`],
  [/^Marked paid outside the portal, already billed by hand: /, () => `Marked tubs paid outside the portal, already billed by hand (${NOTE_HIDDEN})`],
  [/^Marked paid outside the portal: tub /, () => `Marked a tub paid outside the portal (${NOTE_HIDDEN})`],
  [/^(Fixed|Not an error|Unmarked): [\s\S]*? — “/, (m) => `${m[1] === 'Fixed' ? 'Marked fixed' : m[1] === 'Unmarked' ? 'Took a mark off' : 'Marked not an error'} (${NOTE_HIDDEN})`],
  [/^(?:Bulk action: )?(Correct|Needs change|Unanswered): [\s\S]*?(?: — “| \(reason: )/, (m) => `Answered a confirmation row: ${m[1]} (${NOTE_HIDDEN})`],
];
export function historyFixed(text: string, typed?: unknown): string | null {
  if (typeof text !== 'string') return null;
  for (const [re, say] of HISTORY_FIXED) {
    const m = re.exec(text);
    if (m) return say(m);
  }
  // An entry an action named typed words in, of a wording not listed: said by nothing but that.
  return Array.isArray(typed) && typed.some((t) => typeof t === 'string' && t.trim()) ? `An entry with a note (${NOTE_HIDDEN})` : null;
}

/** The longest note, reason or question a person may type in payroll (a history line is cut at 2,000). */
export const NOTE_MAX = 1000;
/** Null when every one is short enough; otherwise the plain sentence to refuse with. */
export const noteTooLong = (...texts: (string | null | undefined)[]): string | null =>
  (texts.some((t) => typeof t === 'string' && t.trim().length > NOTE_MAX)
    ? `That note is too long: keep it under ${NOTE_MAX.toLocaleString('en-US')} characters.` : null);

/** A history line with what a person typed in it taken out whole, for someone who does not see all pay. */
export function hideTypedInHistory(text: string, perms: Perms): string {
  if (typeof text !== 'string' || seesAllPay(perms)) return text;
  for (const re of TYPED_IN_HISTORY) {
    const m = re.exec(text);
    if (m) return `${m[1]}${NOTE_HIDDEN}${m[3]}`;
  }
  let s = text;
  if (/^(?:Fixed|Not an error|Unmarked|(?:Bulk action: )?(?:Correct|Needs change|Unanswered)): /.test(s)) {
    s = s.replace(BULK_REASON, `$1${NOTE_HIDDEN}$3`).replace(QUOTED_NOTE, `$1${NOTE_HIDDEN}$3`);
  }
  return s;
}

/* ----------------------------------------------------------- run results */

/** A contractor line: hours and the billed total stay; what the person was paid goes. */
export function redactLine(l: any, perms: Perms) {
  if (!l) return l;
  const out = { ...l };
  if (!can(perms, 'rates')) { out.rate = null; out.cardRate = null; if ('effectiveRate' in out) out.effectiveRate = null; }
  if (!can(perms, 'contractor')) { out.regularPay = null; out.overtimePay = null; out.load = null; }
  if (!can(perms, 'gas')) out.gas = null;
  if (out.problem) out.problem = textFor(perms, ['contractor', 'gas', 'rates'], out.problem);
  // A line's problem says codes and hours; any amount in it is taken out for whoever lacks a pay figure.
  if (out.problem) out.problem = maskPayText(out.problem, perms, { bill: true });
  return out;
}

/**
 * Which columns of each step of the working (lib/payroll-trace) carry what. A column
 * hidden here comes back with its values null and `hidden: true`, which the Working
 * tab and the audit workbook show as Hidden.
 */
const TRACE: Record<string, { cols?: Record<string, FieldName[]>; total?: FieldName[];
  note?: FieldName[]; what?: FieldName[]; formula?: FieldName[] }> = {
  rates: { cols: { value: ['rateValue'] } },
  rate: { cols: { rate: ['rates'], seen: ['rates'], why: ['rates'] }, what: ['rates'] },
  gas: { cols: { gas: ['gas'] }, total: ['gas'] },
  lines: { cols: { regularPay: ['contractor'], overtimePay: ['contractor'], gas: ['gas'], load: ['contractor'] } },
  managers: { cols: { wage: ['gross'], tax: ['erTax'] }, note: ['gross'] },
  review: { cols: { paid: ['commissions'] } },
  // "units × $12.5": the head maintenance rate is a setup rate value (eighth review).
  head: { formula: ['rateValue'] },
  // "Queried when paid over $950": what a commission may be paid before it is queried.
  types: { cols: { verify: ['commissions'] } },
};

export function redactTrace(steps: any[] | null | undefined, perms: Perms) {
  return (steps ?? []).map((s0) => {
    /* Default-deny: a formula says how a figure is worked out, and for anyone without every pay
       figure any amount in it is taken out, tagged or not. */
    const s = !seesAllPay(perms) && typeof s0?.formula === 'string' ? { ...s0, formula: maskPayText(s0.formula, perms) } : s0;
    const rule = TRACE[s.key];
    if (!rule) return s;
    const hide = new Set(Object.entries(rule.cols ?? {}).filter(([, fs]) => lacks(perms, fs)).map(([k]) => k));
    const out: any = { ...s,
      columns: (s.columns ?? []).map((c: any) => (hide.has(c.key) ? { ...c, hidden: true } : c)),
      rows: (s.rows ?? []).map((r: any) => {
        if (!hide.size) return r;
        const x = { ...r };
        for (const k of hide) if (k in x) x[k] = null;
        if (x.problem) x.problem = maskMoney(x.problem);
        // A commission's query says what was paid ("Verify A1 - Lease paid $950.00").
        if (x.verify) x.verify = maskMoney(x.verify);
        return x;
      }) };
    if (rule.total && s.total && lacks(perms, rule.total)) out.total = { ...s.total, value: null, hidden: true };
    if (rule.note && s.note && lacks(perms, rule.note)) out.note = maskMoney(s.note);
    if (rule.what && s.what && lacks(perms, rule.what)) out.what = maskMoney(s.what);
    if (rule.formula && s.formula && lacks(perms, rule.formula)) out.formula = maskMoney(s.formula, { bare: true });
    return out;
  });
}

/**
 * The imported rows (the Source rows tab), by source. Each source lists the columns anyone
 * who may see the run may see (`show`), and the columns that carry a pay field (`cols`).
 * For someone who does not hold every pay figure, a column in neither list is taken out
 * too: a column added to a source later (Fingercheck's rows grew effectiveRate and
 * paidAmount, the rate and the check pay, without anyone adding them here) is hidden until
 * it is named. A hidden cell is null and named in the row's `__hidden`, so the screen can
 * say Hidden rather than leave it blank.
 */
type InputSpec = { show: string[]; cols: Record<string, FieldName[]>;
  /** Pay columns named in `__hidden` only when the row has them (the rest always are). */
  ifPresent?: string[] };
const KEYS = ['sourceRow', 'rowKey'];
const INPUTS: Record<string, InputSpec> = {
  contractor: {
    show: [...KEYS, 'employeeNumber', 'employee', 'date', 'hours', 'code', 'item', 'ten99'],
    cols: { rate: ['rates'], effectiveRate: ['rates'], amount: ['contractor'], paidAmount: ['contractor'] },
    ifPresent: ['effectiveRate', 'paidAmount'],
  },
  payroll_entry: {
    // The hours columns; the amounts are not read from this file.
    show: [...KEYS, 'employeeNumber', 'employee', 'checkDate', 'periodBegin', 'periodEnd',
      'rg1', 'rg2', 'ot1', 'ot2', 'pto', 'sick', 'holiday'],
    cols: { baseRate: ['rates'], gas: ['gas'], other: ['contractor'] },
  },
  // A department's totals are a bill's figures, not a person's.
  department: { show: [...KEYS, 'code', 'description', 'gross', 'erTax', 'total'], cols: {} },
  property_manager: {
    show: [...KEYS, 'department', 'name'],
    cols: { gross: ['gross'], erTax: ['erTax'], total: ['gross', 'erTax'], net: ['net'] },
  },
  commission: {
    show: [...KEYS, 'employeeNumber', 'employee', 'code1', 'department', 'status', 'jobCode', 'note'],
    cols: { amount: ['commissions'] },
  },
  commission_prior: { show: ['jobCode', 'code1', 'employee', 'startsOn', 'endsOn'], cols: { amount: ['commissions'] } },
  preview_register: {
    show: ['name', 'number', 'type', 'hours'],
    /* `lines`: the register PDF's line items (lib/register-lines), each person's gross line by line. */
    cols: { gross: ['gross'], erTax: ['erTax'], net: ['net'], deductions: ['deductions'], total: ['gross', 'erTax'], lines: ['gross'] },
  },
  // Rowan's tubs as the bills read them: the bill stays, his pay goes.
  tubs: {
    show: ['orderId', 'unitCode', 'rmUnit', 'shortName', 'location', 'scope', 'tile', 'count', 'bill', 'comment', 'problem'],
    cols: { pay: ['contractor'] },
  },
  // The unit paints, the same way.
  paint: {
    show: ['orderId', 'unitCode', 'rmUnit', 'shortName', 'location', 'type', 'coats', 'painter', 'painterId', 'bill', 'comment', 'problem'],
    cols: { pay: ['contractor'] },
  },
};
const specOf = (source: string): InputSpec => INPUTS[source] ?? { show: KEYS, cols: {} };
/** The fields each column of an imported source carries, for the server to check an edit. */
export const inputFields = (source: string): Record<string, FieldName[]> => specOf(source).cols;
/** A contractor's gas punch: its rate is gas money. */
export const isGasRow = (r: any) => String(r?.item ?? '').trim().toLowerCase() === 'gas';
const seesRunPay = (perms: Perms) => RUN_PAY.every((f) => can(perms, f));

/** The fields of one imported row this person may not see. */
export function hiddenInRow(source: string, row: any, perms: Perms): string[] {
  if (seesRunPay(perms)) return [];
  const spec = specOf(source);
  const r = row ?? {};
  const out = Object.entries(spec.cols)
    .filter(([k, fs]) => lacks(perms, fs) && (!spec.ifPresent?.includes(k) || k in r)).map(([k]) => k);
  // A gas punch carries the gas money in its rate.
  if (source === 'contractor' && isGasRow(r) && !can(perms, 'gas') && !out.includes('rate')) out.push('rate');
  // Anything on the row that is neither shown to all nor a named pay column.
  for (const k of Object.keys(r)) {
    // `__id` is the server's keyed id for the row (lib/permissions/row-id): it says nothing of it.
    if (k === '__hidden' || k === '__id' || spec.show.includes(k) || k in spec.cols || out.includes(k)) continue;
    out.push(k);
  }
  return out;
}

/** The fields of a source this person may not edit (they may still see some of them). */
export function lockedInSource(source: string, perms: Perms): string[] {
  const spec = specOf(source);
  return Object.entries(spec.cols).filter(([k, fs]) => !spec.ifPresent?.includes(k) && fs.some((f) => !can(perms, f, 'edit')))
    .map(([k]) => k);
}

/**
 * The pay fields leaving a row out of the run (or putting it back) changes: every pay column
 * of its source — a dropped contractor punch takes its rate and its pay with it — and, for a
 * contractor's gas punch, the gas money its rate carries. The same Edit a change to those
 * columns of the row needs.
 */
export const dropFields = (source: string, row: any): FieldName[] => {
  const fs = [...new Set(Object.values(specOf(source).cols).flat())];
  if (source === 'contractor' && (row == null || isGasRow(row)) && !fs.includes('gas')) fs.push('gas');
  return fs;
};

/**
 * What a Payroll Entry to-do made from a MyCTSavings flag reveals: the deductions, and whatever
 * else its rule's wording says (a wrong rate is said against the gross).
 */
export const entryPayOf = (rule: { reveals?: string[] | null } | null | undefined): string[] =>
  [...new Set(['deductions', ...((rule?.reveals ?? []) as string[]).filter((f) => f !== 'gasEligible')])];

/** The pay fields an uploaded file of this source sets, for the upload to check Edit on. */
export const fieldsSetBy = (source: string): FieldName[] =>
  [...new Set(Object.values(specOf(source).cols).flat())];

/**
 * Columns of an imported source that a person typed into the file — a commission row's note
 * ("paid $950 by check") — and so are hidden whole for anyone without every pay figure
 * (hideTyped). A correction is matched to its row by the server's own id, never by these words
 * (lib/permissions/row-id), so hiding them changes nothing it does.
 */
const TYPED_COLS: Record<string, string[]> = { commission: ['note'] };
const maskTypedCols = (source: string, row: any, perms: Perms) => {
  const cols = (TYPED_COLS[source] ?? []).filter((c) => typeof row?.[c] === 'string');
  if (!cols.length || seesAllPay(perms)) return row;
  const out = { ...row };
  for (const c of cols) out[c] = hideTyped(out[c], perms);
  return out;
};

export function redactRow(source: string, row: any, perms: Perms) {
  const hide = hiddenInRow(source, row, perms);
  const typed = maskTypedCols(source, row, perms);
  if (!hide.length || !row) return typed;
  const out = { ...typed, __hidden: hide };
  for (const k of hide) if (k in out) out[k] = null;
  return out;
}

export function redactInputs(inputs: any[] | null | undefined, perms: Perms) {
  return (inputs ?? []).map((i) => ({ ...i,
    rows: (i.rows ?? []).map((r: any) => redactRow(i.source, r, perms)),
    ...(Array.isArray(i.excluded) ? { excluded: redactExcluded(i.source, i.excluded, perms) } : {}),
    locked: lockedInSource(i.source, perms) }));
}

/**
 * The rows of a file the run did not read are shown as they were in the file, cell by cell —
 * a rate and an amount among them, with no column to say which is which. For anyone without
 * the source's pay fields, every number on them goes (hours too: the row was not read) and
 * the words lose their amounts.
 */
function redactExcluded(source: string, rows: any[], perms: Perms) {
  const fs = [...new Set(Object.values(specOf(source).cols).flat())];
  // A department's file is its totals, which anyone who may see the run sees.
  if (seesRunPay(perms) || !fs.length) return rows;
  return rows.map((e: any) => ({ ...e,
    cells: (e.cells ?? []).map((c: any) => (typeof c !== 'string' ? c
      : /^\s*-?\$?\s?-?[\d,]*\.?\d+\s*%?\s*$/.test(c) ? HIDDEN : maskPay(c))) }));
}

/**
 * A correction kept on the run carries the value it set and the value it replaced. Those
 * are the figures themselves, so a hidden field's are taken out of both.
 */
export function redactAdjustments(adjustments: any[] | null | undefined, perms: Perms, rowsOf?: (source: string, i: string) => any) {
  return (adjustments ?? []).map((a) => {
    // A note on a commission row is typed by a person ("k", or "paid $950 by check"): hidden whole.
    // So is the reason a Rent Manager flag on a commission line was overridden.
    if ((a.kind === 'note' || a.kind === 'override') && typeof a.value === 'string' && !seesAllPay(perms)) {
      const value = hideTyped(a.value, perms) ?? '';
      return value === a.value ? a : { ...a, value };
    }
    // What the work at Nova's office was, typed with the decision of who pays: the decision stays, the note goes.
    if (a.kind === 'office_unit' && a.value && !seesAllPay(perms)) {
      let d: any = null;
      try { d = JSON.parse(a.value); } catch { /* unreadable: nothing of it is passed on */ }
      return { ...a, value: JSON.stringify({ billAs: d?.billAs ?? null, note: NOTE_HIDDEN }) };
    }
    if (a.kind !== 'row_edit' || !a.value) return a;
    const [source, idx] = String(a.key).split('|');
    let parsed: any;
    try { parsed = JSON.parse(a.value); } catch { return a; }
    const hasWas = parsed && typeof parsed === 'object' && parsed.set;
    const set = { ...(hasWas ? parsed.set : parsed) };
    const was = hasWas && parsed.was ? { ...parsed.was } : undefined;
    // The row as it reads with the correction on it: a column the correction adds is checked too.
    const hide = hiddenInRow(source, { ...(was ?? {}), ...set, ...(rowsOf?.(source, idx) ?? {}) }, perms);
    let changed = false;
    for (const k of hide) {
      if (k in set) { set[k] = null; changed = true; }
      if (was && k in was) { was[k] = null; changed = true; }
    }
    // A typed column (a commission row's note) is hidden the same way the row's is.
    if (!seesAllPay(perms)) {
      for (const c of TYPED_COLS[source] ?? []) {
        for (const o of [set, was]) {
          if (o && typeof o[c] === 'string') { const m = hideTyped(o[c], perms); if (m !== o[c]) { o[c] = m; changed = true; } }
        }
      }
    }
    if (!changed) return a;
    return { ...a, value: JSON.stringify(hasWas ? { set, ...(was ? { was } : {}) } : set), hidden: hide };
  });
}

/** One of the run's tie-outs. Totals stay; one person's pay in a check's figures or words goes. */
function redactCheck(c0: any, perms: Perms) {
  if (!c0) return c0;
  // The parts of the note that say a field are said without it first, and `swap` never leaves here.
  const { swap, ...c1 } = c0;
  const c: any = Array.isArray(swap) ? { ...c1, ...(typeof c1.note === 'string' ? { note: applySwaps(c1.note, swap, perms) } : {}),
    ...(typeof c1.label === 'string' ? { label: applySwaps(c1.label, swap, perms) } : {}) } : c0;
  // Each contractor's register gross against their punches: the sums are run totals.
  if (/register gross against punch pay/.test(c.label ?? '') && !can(perms, 'contractor')) {
    return { ...c, note: maskMoney(c.note) };
  }
  /* On-call marked at the register against the checks: each person's on-call, and its totals, are
     their pay. Whether it ties stays, said without any amount. */
  if (/^On-call marked at the register/.test(c.label ?? '') && !can(perms, 'contractor')) {
    return { ...c, note: maskMoney(c.note), expected: null, billed: null, difference: null };
  }
  /* A person paid by the job against the jobs included (lib/payroll-work-tie): the tub man's and
     each painter's (the painters' were left to the general rule below, which kept their pay, when
     the paints came in on Dec 8 2026). Both sides and the difference are one person's pay, and the
     note says it without a dollar sign ("Fingercheck pays 812.40"). Whether it ties stays, said
     without the amount. */
  if (isTubCheck(c) && !can(perms, 'contractor')) {
    const note = String(c.note ?? '')
      .replace(/;\s*Fingercheck pays -?[\d,]+(?:\.\d+)?(?:, the included ones -?[\d,]+(?:\.\d+)?)?\./, '; Fingercheck pays a different amount.')
      .replace(/^Fingercheck pays -?[\d,]+(?:\.\d+)? and/, 'Fingercheck pays them and');
    return { ...c, expected: null, billed: null, difference: null, note: maskMoney(note, { bare: true }) };
  }
  if (isTubCheck(c)) return c;
  /* Every other check is bills against what they were worked out from: its figures stay, and
     its words keep the bills' dollar amounts but lose anything said as someone's pay. */
  if (seesAllPay(perms) || (c.note == null && c.label == null)) return c;
  const note = maskPayText(c.note, perms, { bill: true });
  const label = maskPayText(c.label, perms, { bill: true });
  return note === c.note && label === c.label ? c : { ...c, note, label };
}
/** The check of one person's Fingercheck pay against their jobs (the tubs, or a painter's unit paints), by its label. */
export const isTubCheck = (c: any) => /: Fingercheck pay against the (?:tubs|unit paints) included$/.test(String(c?.label ?? ''));

/* The note the engine puts on a row nobody typed on that is never billed (payroll-engine commissionReview). */
const NO_BILL_NOTE = 'Paid by check from 1491; never back-billed';
const reviewNote = (r0: any, perms: Perms) => {
  // An override's reason on the line (lib/payroll-load, from Rent Manager's check) is typed too.
  const r = r0 && typeof r0.override === 'string' ? { ...r0, override: hideTyped(r0.override, perms) } : r0;
  return r && typeof r.note === 'string' && r.note !== NO_BILL_NOTE ? { ...r, note: hideTyped(r.note, perms) } : r;
};

/**
 * The list of the commission agent paid by check (lib/payroll-commission-agent): what the agent is paid goes for
 * anyone without commission amounts, the reasons a person typed for anyone without every pay figure. What an
 * owner is back-charged is a bill's figure and stays.
 */
export function redactAgentView<T extends Record<string, any> | null>(view: T, perms: Perms): T {
  if (!view) return view;
  const sees = can(perms, 'commissions');
  const say = (t: string) => (sees ? t : maskMoney(t));
  const judged = view.judged && { ...view.judged,
    ...(sees ? {} : { payCents: null, leftCents: null }), wrong: view.judged.wrong.map(say),
    rows: view.judged.rows.map((r: any) => ({ ...r, raw: say(r.raw), ...(sees ? {} : { cents: null }),
      decision: r.decision && { ...r.decision, reason: hideTyped(r.decision.reason, perms) } })) };
  return { ...view, judged, who: view.who && { ...view.who, ...(sees ? {} : { amountCents: null }) },
    list: view.list && { ...view.list, other: view.list.other.map(say) } };
}

/** The result of computeRun (lib/payroll-load), bills and totals untouched. */
export function redactResult(result: any, perms: Perms) {
  if (!result) return result;
  const out: any = { ...result };
  if (Array.isArray(result.lines)) out.lines = result.lines.map((l: any) => redactLine(l, perms));
  if (Array.isArray(result.trace)) out.trace = redactTrace(result.trace, perms);
  if (result.rateNotes && !can(perms, 'rates')) {
    out.rateNotes = Object.fromEntries(Object.keys(result.rateNotes).map((k) => [k, maskMoney(result.rateNotes[k])]));
  }
  if (Array.isArray(result.review) && !can(perms, 'commissions')) {
    out.review = result.review.map((r: any) => ({ ...r, paid: null, verify: r.verify ? maskMoney(r.verify) : r.verify }));
  }
  /* The commission row's note as the engine copies it onto the review (lib/payroll-engine): what a
     person typed, hidden whole for anyone without every pay figure, whatever else they hold. */
  if (Array.isArray(out.review) && !seesAllPay(perms)) out.review = out.review.map((r: any) => reviewNote(r, perms));
  if (Array.isArray(result.checks)) out.checks = result.checks.map((c: any) => redactCheck(c, perms));
  // Each tub line's bill stays; what he is paid for it goes.
  if (Array.isArray(result.tubLines) && !can(perms, 'contractor')) {
    out.tubLines = result.tubLines.map((t: any) => ({ ...t, pay: null }));
  }
  // The painters' pay goes with contractor pay, as the tub man's does.
  if (Array.isArray(result.paintLines) && !can(perms, 'contractor')) {
    out.paintLines = result.paintLines.map((t: any) => ({ ...t, pay: null }));
  }
  if (Array.isArray(result.problems)) {
    /* One sentence carries one person's gas; every other problem is about codes, properties
       and bills, and keeps its figures. */
    out.problems = result.problems.map((p: string) => maskPayText(/ was paid \$[\d,.]+ gas /.test(p) ? textFor(perms, ['gas'], p) : p,
      perms, { bill: true }));
  }
  out.hiddenFields = RUN_PAY.filter((f) => !can(perms, f));
  return out;
}

/** The run's reference data: setup rates, workers' comp rates and everyone's hourly rate. */
export function redactRef(ref: any, perms: Perms) {
  if (!ref) return ref;
  const out: any = { ...ref };
  if (!can(perms, 'hourlyRate')) out.employeeRates = new Map();
  if (!can(perms, 'wcRate')) out.wcTypes = (ref.wcTypes ?? []).map((w: any) => ({ ...w, rate_per_100: null }));
  if (!can(perms, 'rateValue')) {
    out.rates = (ref.rates ?? []).map((r: any) => ({ ...r, value: null }));
    const blank = Object.fromEntries(Object.keys(ref.engineRates ?? {}).map((k) => [k, null]));
    out.engineRates = blank;
    out.rateOf = () => null;
    // The head maintenance rate is a setup rate value too (the engine works from the unredacted ref).
    out.wcDepartments = null; out.wcManagers = null; out.headMaintenancePerUnit = null;
  }
  /* The setup rows carried in the reference hold typed notes (a location's, a rate's, an invoice
     target's, a manager's): hidden whole for anyone without all pay, like everywhere else. */
  if (!seesAllPay(perms)) {
    for (const k of ['locations', 'rates', 'invoiceTargets', 'managerAssignments', 'wcTypes']) {
      if (Array.isArray(out[k])) out[k] = hideTypedRows(out[k], perms);
    }
  }
  return out;
}

/**
 * A run row as read with its period (lib/payroll-run-compute): the run's own note is typed by a
 * person, hidden whole for anyone without all pay (sixth review). The period is dates only now
 * (its note moved to payroll_period_notes), but a note still found on it is hidden the same way.
 */
export function redactRunRow<T extends Record<string, any> | null>(run: T, perms: Perms): T {
  if (!run || seesAllPay(perms)) return run;
  const r: any = { ...run };
  if (typeof r.note === 'string') r.note = hideTyped(r.note, perms);
  // Kept for a database where the period still carries its note (before 2026-11-22 is applied).
  if (r.payroll_periods && typeof r.payroll_periods === 'object') r.payroll_periods = hideTypedRows([r.payroll_periods], perms)[0];
  return r;
}

/** What Fingercheck's pull says, as the run keeps it. */
export function redactFc(fc: any, perms: Perms) {
  if (!fc) return fc;
  const person = (p: any) => ({ ...p, gross: can(perms, 'gross') ? p.gross : null, erTax: can(perms, 'erTax') ? p.erTax : null });
  const out: any = { ...fc, people: (fc.people ?? []).map(person) };
  if (fc.estimate) out.estimate = { ...fc.estimate, people: (fc.estimate.people ?? []).map(person) };
  if (fc.register && !can(perms, 'contractor')) {
    out.register = { ...fc.register,
      // The working is each punch's rate and pay: it goes with the figures.
      contractorDiffs: (fc.register.contractorDiffs ?? []).map((d: any) => ({ ...d, register: null, punches: null, difference: null,
        lines: [], explain: [], byType: [], onCall: d.onCall ? { ...d.onCall, cents: null } : null,
        accept: d.accept ? { ...d.accept, cents: null, reason: hideTyped(d.accept.reason, perms) } : null,
        ok: Math.abs(Number(d.difference ?? 0)) <= 0.05 })) };
  }
  if (Array.isArray(fc.onCallPaid) && !can(perms, 'contractor')) out.onCallPaid = [];
  if (Array.isArray(fc.checks)) out.checks = fc.checks.map((c: any) => redactCheck(c, perms));
  // The pay the "always bill as" setting moved: a handful of people's, often one person's.
  /* The managers' total with the move and without it differ by exactly the pay moved, so both
     go with it. */
  if (fc.remap && !can(perms, 'gross')) out.remap = { ...fc.remap, amount: null, pmWith: null, pmWithout: null };
  // What an estimate assumed is said person by person, with the rate it fell back on.
  if (Array.isArray(fc.assumptions)) out.assumptions = fc.assumptions.map((a: string) => textFor(perms, ['rates', 'gross'], a));
  return out;
}

/**
 * computeRunFull's output, for one person. Bills, invoices and totals are untouched.
 * The inputs keep their bySource for code on the server that works from them; only
 * `forView` and the figures above are what pages hand on.
 */
export function redactFull<T extends Record<string, any> | null>(full: T, perms: Perms): T {
  if (!full) return full;
  const f: any = full;
  const rowsOf = (source: string, i: string) => {
    const rows = (f.forView ?? []).find((x: any) => x.source === source)?.rows ?? [];
    return rows.find((r: any) => String(r?.rowKey) === i) ?? rows[Number(i)] ?? {};
  };
  return {
    ...f,
    run: redactRunRow(f.run, perms),
    ref: redactRef(f.ref, perms),
    result: redactResult(f.result, perms),
    estimateResult: redactResult(f.estimateResult, perms),
    forView: redactInputs(f.forView, perms),
    adjustments: redactAdjustments(f.adjustments, perms, rowsOf),
    bySource: Object.fromEntries(Object.entries(f.bySource ?? {}).map(([s, rows]) =>
      [s, ((rows as any[]) ?? []).map((r) => redactRow(s, r, perms))])),
    fc: redactFc(f.fc, perms),
  } as T;
}

/* ---------------------------------------------------------------- guide */

/**
 * The guided run (lib/payroll-guide). Lines that say one person's pay are tagged there
 * with `pay` — the fields they reveal — and their amounts are taken out here for anyone
 * missing one of them. Bills, totals and the posting are left as they are.
 */
export function redactGuide(guide: any, perms: Perms) {
  if (!guide) return guide;
  /* Default-deny: for anyone without every pay figure, a line nobody tagged is masked too —
     untagged lines are where pay kept slipping through (a tie-out's note, a ledger check).
     A line marked `bill` (or `total`) says a bill or a run total and keeps its dollar figures. */
  const deny = !seesAllPay(perms);
  const free = (t: any, bill = false) => (typeof t === 'string' ? maskPayText(t, perms, { bill }) : t);
  /* What a person typed — a to-do's skip note, an override's reason, the approver's question — is hidden
     whole for anyone without every pay figure (hideTyped, owner Nov 2026), whether or not the
     line around it is tagged. A line the portal built that quotes it names the words in `typed`
     (lib/payroll-guide): they are taken out first, and the rest of the line is masked as before.
     `typed` itself never leaves here. */
  const typed = (x: any) => (deny && x && typeof x.note === 'string' ? { ...x, note: hideTyped(x.note, perms) } : x);
  const quoted = (x: any) => {
    if (!x || typeof x !== 'object' || !('typed' in x)) return x;
    const { typed: words, ...rest } = x;
    if (!deny || !Array.isArray(words)) return rest;
    const hide = (t: any) => (typeof t === 'string' ? hideTypedIn(t, words, perms) : t);
    return { ...rest, ...(typeof rest.text === 'string' ? { text: hide(rest.text) } : {}),
      ...(typeof rest.detail === 'string' ? { detail: hide(rest.detail) } : {}),
      ...(typeof rest.more === 'string' ? { more: hide(rest.more) } : {}),
      ...(typeof rest.plain === 'string' ? { plain: hide(rest.plain) } : {}) };
  };
  // A line's parts that say a field (`swap`) are said without it first; `swap` never leaves here.
  const swapped = (x: any) => {
    if (!x || typeof x !== 'object' || !('swap' in x)) return x;
    const { swap, ...rest } = x;
    return { ...rest, ...(typeof rest.text === 'string' ? { text: applySwaps(rest.text, swap, perms) } : {}),
      ...(typeof rest.plain === 'string' ? { plain: applySwaps(rest.plain, swap, perms) } : {}),
      ...(typeof rest.detail === 'string' ? { detail: applySwaps(rest.detail, swap, perms) } : {}) };
  };
  const tagged = (x: any) => typed(taggedLine(quoted(swapped(x))));
  const taggedLine = (x: any) => {
    if (!x) return x;
    // The money-free wording is for those without the fields only; nobody else is sent it.
    const { plain, ...rest } = x;
    if (Array.isArray(x.pay) && lacks(perms, x.pay)) {
      // maskPay takes out percentages too, which a deduction's line says its rate in ("5%").
      return { ...rest, text: plain ?? maskPay(x.text), ...(x.why ? { why: x.why } : {}),
        ...(x.detail ? { detail: maskPay(x.detail) } : {}), ...(x.more ? { more: maskPay(x.more) } : {}) };
    }
    const out = plain === undefined ? x : rest;
    // Tagged and held: the person may see what it says. Untagged: masked unless it is a bill line.
    if (!deny || Array.isArray(x.pay)) return out;
    const bill = Boolean(x.bill || x.total);
    return { ...out, ...(typeof x.text === 'string' ? { text: free(x.text, bill) } : {}),
      ...(x.detail ? { detail: free(x.detail, bill) } : {}), ...(x.more ? { more: free(x.more, bill) } : {}) };
  };
  const noContractor = !can(perms, 'contractor');
  // The tubs' pay is the pay rates times the jobs, so it goes with either field.
  const noTubPay = noContractor || !can(perms, 'rateValue');
  /* What holds a step (lib/payroll-issues): a line like the to-dos, with the thing it concerns (`detail`)
     and the working behind it (`figures`). Someone without the fields a line names is given its plain
     words and never its figures; for anyone without every pay figure an untagged line is masked as a
     to-do is, figures included. */
  const issueLine = (i: any) => {
    if (!i || typeof i !== 'object') return i;
    const { plainDetail, figures, ...rest } = quoted(swapped(i));
    const lacking = Array.isArray(i.pay) && lacks(perms, i.pay);
    const { plain, ...base } = rest;
    if (lacking) {
      return { ...base, text: plain ?? maskPay(rest.text),
        ...(rest.detail != null ? { detail: plainDetail ?? maskPay(rest.detail) } : {}) };
    }
    const bill = Boolean(i.bill || i.total);
    const figs = Array.isArray(figures) ? figures : undefined;
    if (!deny || Array.isArray(i.pay)) return { ...base, ...(figs ? { figures: figs } : {}) };
    return { ...base, text: free(rest.text, bill), ...(rest.detail != null ? { detail: free(rest.detail, bill) } : {}),
      ...(figs ? { figures: figs.map((f: any) => free(f, bill)) } : {}) };
  };
  const steps = (guide.steps ?? []).map((s: any) => {
    const out: any = { ...s, did: (s.did ?? []).map(tagged), todo: (s.todo ?? []).map(tagged),
      ...(Array.isArray(s.issues) ? { issues: s.issues.map(issueLine) } : {}),
      ...(s.groups ? { groups: s.groups.map((g: any) => ({ ...g, items: (g.items ?? []).map(tagged) })) } : {}) };
    /* The gas to-dos at Payroll Entry say why the gas comes off ("1099 employees never get gas",
       "marked not to get gas"): that is the person's gas eligibility. Said neutrally to anyone
       who may not be told it, whatever the stored copy says. */
    if (!seesGasEligibility(perms) && s.key === 'entry') {
      const neutral = (i: any) => (String(i?.key ?? '').startsWith('gas:') ? { ...i, text: gasTodoNeutral(String(i.key).slice(4)) } : i);
      out.todo = out.todo.map(neutral);
      if (out.groups) out.groups = out.groups.map((g: any) => ({ ...g, items: g.items.map(neutral) }));
    }
    /* An override's reason is typed by the admin who passed the step; the step's status repeats
       it ("Done (overridden: …)"). Hidden whole; the rest of the status stays. */
    const reason = s.override?.reason;
    const reasonOut = deny && typeof reason === 'string' ? (hideTyped(reason, perms) ?? NOTE_HIDDEN) : reason;
    if (deny && s.override && typeof reason === 'string') out.override = { ...s.override, reason: reasonOut };
    /* Rowan's tubs: the step's own line says his pay ("…, $812.40 to pay and $1,200 to bill"),
       and why the tubs or the register step is not done says his pay on the register. */
    if ((s.key === 'tubs' ? noTubPay : noContractor) && (s.key === 'tubs' || s.key === 'register')) {
      if (typeof s.statusText === 'string') out.statusText = s.statusText.replace(/,?\s*-?\$[\d,]+(?:\.\d+)? to pay( and)?/, ',');
      if (s.gate?.reasons) out.gate = { ...s.gate, reasons: s.gate.reasons.map((r: string) => maskMoney(r, { bare: true })) };
      if (Array.isArray(out.issues)) out.issues = out.issues.map((i: any) => ({ ...i, text: maskMoney(i.text, { bare: true }),
        ...(i.detail != null ? { detail: maskMoney(i.detail, { bare: true }) } : {}),
        ...(Array.isArray(i.figures) ? { figures: i.figures.map((f: string) => maskMoney(f, { bare: true })) } : {}) }));
    }
    if (deny) {
      // A step's status is a count or a bill; why it is not done is said without any amount.
      if (typeof out.statusText === 'string') {
        let st = typeof reason === 'string' && reason ? out.statusText.split(reason).join(reasonOut) : out.statusText;
        // A stored copy, or a step whose override is not sent, still says the reason in its status.
        st = st.replace(/\(overridden: ([\s\S]*)\)$/, () => `(overridden: ${NOTE_HIDDEN})`);
        out.statusText = free(st, true);
      }
      if (out.gate?.reasons) out.gate = { ...out.gate, reasons: out.gate.reasons.map((r: string) => free(r)) };
      if (typeof out.changed === 'string') out.changed = free(out.changed, true);
    }
    const d = s.data;
    if (!d) return out;
    const data: any = { ...d };
    if (s.key === 'tubs' && d.totals && noTubPay) data.totals = { ...d.totals, pay: null };
    // A contractor's working on the register step is their rate and pay, punch by punch.
    if (s.key === 'register' && noContractor && Array.isArray(d.working)) data.working = [];
    // An accepted gap's reason was typed by a person: whole, or hidden whole (hideTyped).
    else if (s.key === 'register' && Array.isArray(d.working)) {
      data.working = d.working.map((w: any) => (w?.accept ? { ...w, accept: { ...w.accept, reason: hideTyped(w.accept.reason, perms) } } : w));
    }
    if (s.key === 'start') {
      if (Array.isArray(d.setup)) data.setup = redactSetupChecks(d.setup, perms);
      // A setup problem says the setup check's own detail, as this person may be told it (gas eligibility).
      if (Array.isArray(out.issues) && Array.isArray(data.setup)) {
        out.issues = out.issues.map((i: any) => {
          const k = String(i?.key ?? '');
          const m = k.startsWith('setup:') ? data.setup.find((x: any) => `setup:${x.key}` === k) : null;
          return m ? { ...i, detail: m.detail } : i;
        });
      }
      if (Array.isArray(d.gasPeople) && !seesGasEligibility(perms)) {
        data.gasPeople = [];
        const gas = redactSetupChecks(d.setup ?? [], perms).find((x: any) => x.key === 'gas');
        if (gas) out.todo = out.todo.map((t: any) => (t.key === 'gas' ? { ...t, text: `${gas.title}: ${gas.detail}` } : t));
      }
    }
    if (s.key === 'start' && Array.isArray(data.gasPeople) && !can(perms, 'gas')) {
      data.gasPeople = data.gasPeople.map((p: any) => ({ ...p, amount: p.amount == null ? p.amount : null,
        ...(p.detail ? { detail: maskMoney(p.detail) } : {}) }));
    }
    /* A cross-check line whose reason is the work state says the SUI code's state ("works in
       Connecticut"): said in its plain words to anyone without the field (seventh review). */
    const noSui = !can(perms, 'sui');
    const stateFree = (l: any) => (noSui && Array.isArray(l?.reveals) && l.reveals.includes('sui') && typeof l.plain === 'string'
      ? { ...l, detail: l.plain } : l);
    if (s.key === 'entry' && noSui) {
      data.ctsAdds = (d.ctsAdds ?? []).map(stateFree);
      data.ctsInfo = (d.ctsInfo ?? []).map(stateFree);
    }
    if (s.key === 'entry' && lacks(perms, ['deductions'])) {
      const line = (l: any) => ({ ...l, detail: maskMoney(l.detail, { percent: true }), ...(l.ratePct !== undefined ? { ratePct: null } : {}) });
      data.ctsAdds = (data.ctsAdds ?? d.ctsAdds ?? []).map(line);
      data.ctsInfo = (data.ctsInfo ?? d.ctsInfo ?? []).map(line);
      if (d.ctsConfirm) data.ctsConfirm = d.ctsConfirm.map((p: any) => ({ ...p, ...(p.ratePct !== undefined ? { ratePct: null } : {}) }));
    }
    if (s.key === 'figures' && Array.isArray(d.highlights)) data.highlights = d.highlights.map(tagged);
    // A bill ticked paid by hand keeps the note typed with it.
    if (deny && s.key === 'pay' && Array.isArray(d.bills)) {
      data.bills = d.bills.map((b: any) => (b?.manual && typeof b.manual.note === 'string'
        ? { ...b, manual: { ...b.manual, note: hideTyped(b.manual.note, perms) } } : b));
    }
    // The approval email to copy (payroll-packet packetEmail): said only to someone who sees all pay.
    if (deny && s.key === 'tovi' && typeof d.email === 'string') { data.email = null; data.emailHidden = true; }
    // The approver's question back, as he typed it on his link.
    if (deny && d.link && typeof d.link.note === 'string') data.link = { ...d.link, note: hideTyped(d.link.note, perms) };
    // The close-out summary repeats the approver's note and every override's reason.
    if (deny && d.summary) {
      data.summary = { ...d.summary,
        ...(d.summary.tovi ? { tovi: typed(d.summary.tovi) } : {}),
        ...(Array.isArray(d.summary.overrides) ? { overrides: d.summary.overrides.map((o: any) =>
          (o && typeof o.reason === 'string' ? { ...o, reason: hideTyped(o.reason, perms) } : o)) } : {}) };
    }
    /* The tie-out names a location by its note where the note is a short name ("Carriage-Regency"):
       a typed note, so for anyone without all pay it is said by the location's label. */
    if (s.key === 'process' && d.tieOut && 'swap' in d.tieOut) {
      const { swap, ...t } = d.tieOut;
      data.tieOut = { ...t, explain: (t.explain ?? []).map((x: string) => applySwaps(x, swap, perms)),
        noEffect: (t.noEffect ?? []).map((x: string) => applySwaps(x, swap, perms)) };
    }
    if (s.key === 'process' && d.tieOut && (deny || lacks(perms, ['gross', 'erTax']))) {
      // The bills against the bills stay; each person's pay behind a difference goes.
      const t = data.tieOut ?? d.tieOut;
      data.tieOut = { ...t, explain: (t.explain ?? []).map((x: string) => maskPay(x)),
        noEffect: (t.noEffect ?? []).map((x: string) => maskPay(x)) };
    }
    /* A tie-out that fails, repeated on the steps that hand the figures on: Rowan's tubs
       check's gap is his pay against his jobs. */
    if (Array.isArray(d.tieFail) && (noTubPay || deny)) {
      data.tieFail = d.tieFail.map((t: any) => (isTubCheck(t) && noTubPay ? { ...t, gap: null }
        : { ...t, label: free(t.label, true), gap: free(t.gap, true) }));
    }
    if (s.key === 'gl') {
      /* "gross 812.4 is not on the journal": the check's own gross or net, said without a dollar
         sign. Said in fixed words for anyone without both. */
      const noGrossNet = lacks(perms, ['gross', 'net']);
      if (noGrossNet || deny) {
        data.bad = (d.bad ?? []).map((b: any) => ({ ...b,
          ...(noGrossNet ? { gross: null, ...(b.net !== undefined ? { net: null } : {}) } : {}),
          ...(b.why ? { why: noGrossNet ? glWhyPlain(b.why) : free(b.why) } : {}) }));
      }
      if (!can(perms, 'gross')) {
        data.otherPeriod = (d.otherPeriod ?? []).map((o: any) => ({ ...o, gross: null }));
        data.extra = (d.extra ?? []).map((x: any) => ({ ...x, amount: null, ...(x.why ? { why: maskPay(x.why) } : {}) }));
        data.twice = (d.twice ?? []).map((x: any) => ({ ...x, amount: x.amount === undefined ? x.amount : null }));
      } else if (deny) {
        data.extra = (d.extra ?? []).map((x: any) => (x.why ? { ...x, why: free(x.why) } : x));
      }
      if (!can(perms, 'deductions')) {
        // "Jane Doe 45.00": each person's 401(k) is cut to the name.
        data.retirement = (d.retirement ?? []).map((x: any) => ({ ...x, amount: null,
          ...(Array.isArray(x.people) ? { people: x.people.map(nameOnly) } : {}) }));
        if (d.notInService) data.notInService = { ...d.notInService, amount: null,
          ...(Array.isArray(d.notInService.people) ? { people: d.notInService.people.map(nameOnly) } : {}) };
      }
      /* The direct deposits are everyone's net pay added up, and the tax service holds the
         employer's tax (owner, Nov 2026). Each account's rebuilt and posted figures are one kind
         of pay each, often one person's: whether it differs, and which account, stay. */
      if (d.ach && (!can(perms, 'net') || !can(perms, 'erTax'))) {
        data.ach = { ...d.ach, ...(!can(perms, 'net') && d.ach.deposits !== undefined ? { deposits: null } : {}),
          ...(!can(perms, 'erTax') && d.ach.taxes !== undefined ? { taxes: null } : {}) };
      }
      if (deny) {
        if (Array.isArray(d.diffs)) data.diffs = d.diffs.map((a: any) => ({ ...a, expected: null, actual: null, diff: null, hidden: true }));
        if (d.fileCheck && Array.isArray(d.fileCheck.diffs)) {
          data.fileCheck = { ...d.fileCheck, diffs: d.fileCheck.diffs.map((x: any) => ({ ...x,
            ...(x.file !== undefined ? { file: null } : {}), ...(x.rm !== undefined ? { rm: null } : {}),
            ...(x.diff !== undefined ? { diff: null } : {}), hidden: true })) };
        }
      }
      if (deny) {
        const ach = data.ach ?? d.ach;
        if (ach) data.ach = { ...ach, ...(ach.why ? { why: free(ach.why, true) } : {}), ...(ach.note ? { note: free(ach.note, true) } : {}) };
        if (Array.isArray(d.gaps)) data.gaps = d.gaps.map((g: any) => free(g));
        if (typeof d.fcError === 'string') data.fcError = free(d.fcError);
      }
    }
    out.data = data;
    return out;
  });
  /* The run's log: including a tub records what it pays ("…, pays $350, bills $500"); a mark
     on the time-card review recorded the flag's words ("Fixed: Jane Doe 401KP $45.00"). New
     entries are written without amounts; older ones are masked here for anyone without every
     pay figure. A tub's entry is a bill line: what it bills stays. */
  const history = Array.isArray(guide.history)
    ? guide.history.map((h0: any) => {
      // What was typed into an entry is named beside it by the action that wrote it; it never leaves here.
      const { typed: words, ...h } = h0 && typeof h0 === 'object' ? h0 : ({} as any);
      if (!h0 || typeof h.text !== 'string') return h0 && typeof h0 === 'object' ? h : h0;
      if (!(noTubPay || deny)) return h;
      const tub = h.step === 'tubs';
      let text = h.text;
      if (tub && noTubPay) {
        text = text.replace(/pays -?\$[\d,]+(?:\.\d+)?,\s*/g, '')
          // The flags it looked past, as older entries recorded them: what his note says and the rate.
          .replace(/His note says (?:[^;.]|\.\d)*; the rate for (?:[^.]|\.\d)*\./g, TUB_FLAG_PLAIN.amount_off)
          .replace(/His notes give different amounts: (?:[^.]|\.\d)*\./g, TUB_FLAG_PLAIN.amounts)
          .replace(/(the rate for [^.;]*? is )-?\$[\d,]+(?:\.\d+)?/g, `$1${HIDDEN}`);
      }
      // What a person typed into the line (a skip note, an override's reason, the approver's note) goes whole.
      /* By what was typed where the entry names it; by the entry's wording for older entries. */
      /* An entry holding typed words is said whole in fixed words; nothing is cut out of it. The
         older cut-out stays only as a last net for an entry of a wording not listed. */
      if (deny) text = historyFixed(text, words) ?? hideTypedInHistory(text, perms);
      if (deny && !(tub && !noTubPay)) text = free(text, tub);
      return text === h.text ? h : { ...h, text };
    })
    : guide.history;
  // What the portal failed to do on its own for the run, said with the step problems' rules.
  const background = Array.isArray(guide.background) ? guide.background.map(issueLine) : guide.background;
  return { ...guide, steps, ...(guide.history !== undefined ? { history } : {}),
    ...(background !== undefined ? { background } : {}), hiddenFields: RUN_PAY.filter((f) => !can(perms, f)) };
}

/**
 * An email the portal builds that a page shows or hands back for copying (the approver's approval email,
 * the reviewer's email as a preview): its text is said only to someone who sees every pay figure.
 * Anyone else is told it in a fixed line. Emails actually sent go to the addresses set up for them.
 */
export const APPROVAL_EMAIL_HIDDEN = 'The approval email holds the figures; open it as someone who sees pay.';
export const emailTextFor = (text: string | null | undefined, perms: Perms): string | null =>
  text == null ? null : seesAllPay(perms) ? text : APPROVAL_EMAIL_HIDDEN;

/** A gas to-do at Payroll Entry, said without why (1099, or marked not to get gas). */
export const gasTodoNeutral = (name: string) => `Check the gas for ${name}: see the time-card flag.`;

/**
 * The Payroll Entry to-do for one flagged row of the gas table (lib/payroll-exceptions gasTable).
 * The row comes stripped for someone who may not be told who is marked to get gas: its result is
 * Hidden, so whether it is a 1099 or a "No" cannot be told from it — and either would say the
 * eligibility. Said neutrally then, without why.
 */
export function gasEntryTodo(row: { result: string; cells: string[] }): string {
  const name = String(row.cells?.[0] ?? '');
  if (isHiddenText(row.result) || isHiddenText(row.cells?.[2])) return gasTodoNeutral(name);
  return /1099/.test(row.result)
    ? `Remove the gas for ${name} (${row.cells[3]}): 1099 employees never get gas.`
    : `Remove the gas for ${name} (${row.cells[3]}): marked not to get gas.`;
}

/**
 * The guide for someone who may see Pay runs but not the time-card review
 * (payroll.exceptions): the review step keeps where it stands and loses what the review says,
 * and the Payroll Entry to-dos taken from its flags go, said as a count.
 */
export function guideWithoutReview(guide: any) {
  if (!guide) return guide;
  const FROM_REVIEW = /^(gas|pm|cts_opted_out|cts_not_deducted|cts_wrong_amount):/;
  const steps = (guide.steps ?? []).map((s: any) => {
    if (s.key === 'review') {
      const word = String(s.statusText ?? '').match(/^(Done|Up to date|Needs you|Waiting on the reviewer|Portal working|Not started|Skipped)/)?.[1];
      return { ...s, did: [], todo: [], cta: null, data: {}, groups: undefined,
        details: [], gate: { ...s.gate, reasons: s.gate?.ok ? [] : ['The time-card review is not done'] }, issues: [],
        statusText: `${word ?? 'Not done'}: the time-card review is not shared with you` };
    }
    if (!s.groups) return s;
    return { ...s, groups: s.groups.map((g: any) => {
      const gone = (g.items ?? []).filter((i: any) => FROM_REVIEW.test(String(i?.key ?? '')));
      if (!gone.length) return g;
      const left = gone.filter((i: any) => !i.done).length;
      return { ...g, items: [...g.items.filter((i: any) => !FROM_REVIEW.test(String(i?.key ?? ''))),
        { key: 'from_review', tick: false, text: `${gone.length} to-do${gone.length === 1 ? '' : 's'} here come${gone.length === 1 ? 's' : ''} from the `
          + `time-card review, which is not shared with you${left ? ` (${left} not done)` : ''}.` }] };
    }) };
  });
  // The run's log of the review (who marked what, the reviewer's sends) is the review too.
  const history = Array.isArray(guide.history) ? guide.history.filter((h: any) => h?.step !== 'review') : guide.history;
  return { ...guide, steps: closeTodosFor(steps, 'review'), ...(guide.history !== undefined ? { history } : {}) };
}

/**
 * The guide for someone who may see Pay runs but not the Tubs step (payroll.tubs): the guide reads
 * the tub orders and decisions with a reader checked only for Pay runs, so what it says of them is
 * taken out here. The tubs step keeps only where it stands; its lines, data and history go.
 */
export function guideWithoutTubs(guide: any) {
  if (!guide) return guide;
  const steps = (guide.steps ?? []).map((s: any) => {
    if (s.key !== 'tubs') return s;
    const word = String(s.statusText ?? '').match(/^(Done|Up to date|Needs you|Skipped|Not started)/)?.[1];
    return { ...s, did: [], todo: [], cta: null, data: null, groups: undefined, details: [],
      override: s.override ? { ...s.override, reason: NOTE_HIDDEN } : s.override,
      gate: { ...s.gate, reasons: s.gate?.ok ? [] : ['The tubs and unit paints are not decided yet'] }, issues: [],
      statusText: `${word ?? 'Not done'}: the tubs and unit paints are not shared with you` };
  });
  const history = Array.isArray(guide.history) ? guide.history.filter((h: any) => h?.step !== 'tubs') : guide.history;
  return { ...guide, steps: closeTodosFor(steps, 'tubs'), ...(guide.history !== undefined ? { history } : {}) };
}

/**
 * The guide's steps by the part of Pay runs that shows them (owner, Nov 2026; lib/permissions/pages):
 * a step whose part is None keeps only where it stands, like Tubs without Tubs, so a part set to
 * None is hidden in the data, not only on screen. Pay figures inside any step go by Pay and rates as
 * before (redactGuide); the time-card review and Tubs keep their own cut-downs.
 */
export const STEP_PART: Readonly<Record<string, string>> = {
  start: 'payroll.runs.hours', fingercheck: 'payroll.runs.hours', entry: 'payroll.runs.hours', weekly_time_card: 'payroll.runs.hours',
  register: 'payroll.runs.pay', ctsavings: 'payroll.runs.pay', cts_confirm: 'payroll.runs.pay', cts_submit: 'payroll.runs.pay',
  figures: 'payroll.runs.billing', pay: 'payroll.runs.billing',
  tovi: 'payroll.runs.approvals', tovi_question: 'payroll.runs.approvals', process: 'payroll.runs.approvals',
  post: 'payroll.runs.approvals', gl: 'payroll.runs.approvals', close: 'payroll.runs.approvals',
};

export function guideWithoutParts(guide: any, perms: Perms) {
  if (!guide) return guide;
  const hidden = new Set(Object.entries(STEP_PART).filter(([, part]) => rank(perms[part] ?? 'none') < 1).map(([k]) => k));
  if (!hidden.size) return guide;
  const steps = (guide.steps ?? []).map((s: any) => {
    if (!hidden.has(s.key)) return s;
    const word = String(s.statusText ?? '').match(/^(Done|Up to date|Needs you|Skipped|Not started)/)?.[1];
    return { ...s, did: [], todo: [], cta: null, data: null, groups: undefined, details: [],
      override: s.override ? { ...s.override, reason: NOTE_HIDDEN } : s.override,
      gate: { ...s.gate, reasons: s.gate?.ok ? [] : ['Not done yet'] }, issues: [],
      statusText: `${word ?? 'Not done'}: this step is not shared with you` };
  });
  const history = Array.isArray(guide.history) ? guide.history.filter((h: any) => !hidden.has(h?.step)) : guide.history;
  return { ...guide, steps, ...(guide.history !== undefined ? { history } : {}) };
}

/**
 * The Close step lists each step still in the way as "n. Title: its status" (lib/payroll-guide),
 * built before the step was cut down — so it repeated what the review or the tubs said. Its to-do
 * for that step is said again from the cut-down status, and an override kept in its summary loses
 * its reason the way the step's own did.
 */
function closeTodosFor(steps: any[], key: 'review' | 'tubs') {
  const cut = steps.find((s: any) => s?.key === key);
  if (!cut) return steps;
  return steps.map((s: any) => {
    if (s?.key !== 'close') return s;
    const todo = Array.isArray(s.todo) ? s.todo.map((t: any) => (t?.key !== key ? t
      : { ...t, text: `${cut.n != null ? `${cut.n}. ` : ''}${cut.title ?? ''}: ${cut.statusText}` })) : s.todo;
    const summary = s.data?.summary;
    const overrides = key === 'tubs' && Array.isArray(summary?.overrides)
      ? summary.overrides.map((o: any) => (o?.step !== cut.title ? o : { ...o, reason: NOTE_HIDDEN })) : summary?.overrides;
    // Its problem for that step says the cut-down status too (lib/payroll-issues).
    const issues = Array.isArray(s.issues) ? s.issues.map((i: any) => (i?.key !== `close:${key}` ? i
      : { ...i, detail: String(cut.statusText ?? '') })) : s.issues;
    return { ...s, todo, ...(issues ? { issues } : {}), ...(summary ? { data: { ...s.data, summary: { ...summary, overrides } } } : {}) };
  });
}

/** A ledger check that does not tie, said without the check's gross or net. */
function glWhyPlain(why: string) {
  if (/^gross\b/i.test(why)) return 'its gross pay is not on the journal';
  if (/^net\b/i.test(why)) return 'its net pay is not on the journal';
  return maskPay(why);
}

/**
 * The parts that never leave the server, taken off a payload wherever they sit: what a line names
 * as typed (`typed`), the parts that say a field (`swap`), a tub flag's quoted words (`quoted`),
 * and the time-card review's note-names (`placeNames`). Applied at every stored-copy write and
 * page hand-off, after the redaction that uses them.
 */
export const SERVER_ONLY = ['typed', 'swap', 'quoted', 'placeNames'] as const;
export function stripServerOnly<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => stripServerOnly(x)) as any;
  if (!v || typeof v !== 'object' || v instanceof Date || v instanceof Map || v instanceof Set) return v;
  const out: any = {};
  for (const [k, x] of Object.entries(v as any)) if (!(SERVER_ONLY as readonly string[]).includes(k)) out[k] = stripServerOnly(x);
  return out;
}

/** A tub flag without the server-only parts (what it quotes, and its plain words). */
const withoutQuoted = (f: any) => {
  if (!f || typeof f !== 'object' || (!('quoted' in f) && !('plain' in f))) return f;
  const { quoted, plain, ...rest } = f;
  return rest;
};
function stripQuoted<T extends Record<string, any>>(view: T): T {
  const v: any = view;
  const jobs = (js: any[]) => (js ?? []).map((j: any) => (Array.isArray(j?.flags) ? { ...j, flags: j.flags.map(withoutQuoted) } : j));
  return { ...v, ...(Array.isArray(v.cards) ? { cards: v.cards.map((c: any) => ({ ...c, jobs: jobs(c.jobs) })) } : {}),
    ...(Array.isArray(v.done) ? { done: jobs(v.done) } : {}) } as T;
}

/** "Jane Doe 45.00" → "Jane Doe": a name with its amount cut off. */
const nameOnly = (p: any) => (typeof p === 'string' ? p.replace(/\s+-?\$?\d[\d,]*(?:\.\d+)?\s*$/, '').trim() || maskPay(p) : p);

/* ---------------------------------------------------------------- tubs */

/**
 * Rowan's tubs (lib/appwork-tubs loadTubs), for one person. What each job bills the owner
 * stays — bills are not sensitive. What he is paid for it, the pay rates behind it (setup
 * rates, payroll_rates.value) and the total of his pay go for anyone without contractor pay
 * or setup rate values; `hidden.pay` tells the screen to say Hidden.
 */
export function redactTubs<T extends Record<string, any> | null>(view: T, perms: Perms): T {
  if (!view) return view;
  // What a flag quotes and its plain words never leave the server, whoever looks.
  if (seesAllPay(perms)) return stripQuoted(view);
  const v: any = view;
  /* What people typed — his notes on the order (what he says he is owed) as he wrote them and as
     translated, AppWork's AI notes on them, the request, the words the portal read the amount and
     the scope from, and why a job was left out or paid elsewhere — is hidden whole for anyone
     without every pay figure (hideTyped, owner Nov 2026). */
  const said = (n: any) => (n ? { ...n, text: hideTyped(n.text, perms),
    ...(typeof n.english === 'string' ? { english: hideTyped(n.english, perms) } : {}) } : n);
  /* The flags, for anyone without every pay figure: what his notes say he is owed against the rate
     is said in fixed words (his notes are typed, the rate is a rate value), and a tub billed by hand
     in Rent Manager is said without that charge's words — typed in another system, and they can
     name his pay ("…paid Rowan $300"). What the owner was billed stays. */
  /* The words typed in Rent Manager are named beside the flag (`quoted`, lib/appwork-tubs-core) and
     taken out whole by what they are — a comment holding a ” or a “ cannot slip past (tenth review). */
  const flagsTyped = (fl: any[], j?: any) => fl.map((f0: any) => {
    const f = withoutQuoted(f0);
    const plain = tubFlagPlain(f);
    if (plain) return { ...f, text: plain };
    // AppWork's unit as typed there: said by the portal's code for it where one is known.
    if (f0?.key === 'unit' && typeof f0.plain === 'string') {
      return { ...f, text: j?.unit?.code ? `${f0.plain.replace(/\.$/, '')} (the portal’s nearest code is ${j.unit.code}).` : f0.plain };
    }
    if (Array.isArray(f0?.quoted) && typeof f.text === 'string') return { ...f, text: hideTypedIn(f.text, f0.quoted, perms) };
    return f;
  });
  const typedJob = (j: any) => ({ ...j,
    ...(Array.isArray(j.flags) ? { flags: flagsTyped(j.flags, j) } : {}),
    ...(Array.isArray(j.notes) ? { notes: j.notes.map(said) } : {}),
    ...(Array.isArray(j.ai) ? { ai: j.ai.map(said) } : {}),
    ...(typeof j.description === 'string' ? { description: hideTyped(j.description, perms) ?? '' } : {}),
    ...(typeof j.descriptionEnglish === 'string' ? { descriptionEnglish: hideTyped(j.descriptionEnglish, perms) } : {}),
    // "Left out of the 11/01 run: <why>": the portal's words stay, the reason typed with it goes.
    ...(typeof j.statusText === 'string' ? { statusText: maskPayText(hideTypedIn(j.statusText, [j.decision?.note], perms), perms) } : {}),
    // The amount read from his notes is what he says he is owed: his pay, as he wrote it.
    ...(j.parsed ? { parsed: { ...j.parsed,
      ...(!can(perms, 'contractor') ? { amount: null, amounts: null } : {}),
      ...(typeof j.parsed.amountFrom === 'string' ? { amountFrom: hideTyped(j.parsed.amountFrom, perms) } : {}),
      ...(typeof j.parsed.scopeFrom === 'string' ? { scopeFrom: hideTyped(j.parsed.scopeFrom, perms) } : {}) } } : {}),
    ...(j.decision && typeof j.decision.note === 'string' ? { decision: { ...j.decision, note: hideTyped(j.decision.note, perms) } } : {}) });
  if (can(perms, 'contractor') && can(perms, 'rateValue')) {
    return { ...v, cards: (v.cards ?? []).map((c: any) => ({ ...c, jobs: (c.jobs ?? []).map(typedJob) })),
      done: (v.done ?? []).map(typedJob) } as T;
  }
  const job = (j: any) => typedJob({ ...j, price: { ...j.price, pay: null } });
  return { ...v, hidden: { pay: true },
    rates: v.rates ? { ...v.rates, pay: Object.fromEntries(Object.keys(v.rates.pay ?? {}).map((k) => [k, null])) } : v.rates,
    totals: v.totals ? { ...v.totals, pay: null } : v.totals,
    cards: (v.cards ?? []).map((c: any) => ({ ...c, jobs: (c.jobs ?? []).map(job) })),
    done: (v.done ?? []).map(job) } as T;
}

/**
 * A tub flag's words without his pay, for the flags that say it: "His note says $350; the rate
 * for this is $300" (the rate is his pay) and "His notes give different amounts: $350, $400"
 * (what he wrote he is owed). Null for a flag that says no amount.
 */
export function tubFlagPlain(f: { key?: string; text?: string } | null | undefined): string | null {
  return (f?.key && TUB_FLAG_PLAIN[f.key]) || null;
}

/** The tubs step's own words (tubStep), without his pay where the view hides it. */
export function redactTubStep<T extends { text: string }>(step: T, perms: Perms): T {
  if (can(perms, 'contractor') && can(perms, 'rateValue')) return step;
  return { ...step, text: step.text.replace(/,?\s*-?\$[\d,]+(?:\.\d+)? to pay( and)?/, ',') };
}

/* ------------------------------------------------------ gas eligibility */

/**
 * Whether someone is told who is marked to get gas (payroll_employee_settings.gas_eligible).
 * Strictly the field — except for whoever answers the time-card confirmations: the reviewer
 * is asked to confirm each person's gas Yes/No, so she sees it as she always has (her
 * template has no Employees area, so the field itself could never be granted to her).
 */
export const seesGasEligibility = (perms: Perms) =>
  can(perms, 'gasEligible') || rank(perms?.['payroll.answer_exceptions'] ?? 'none') >= rank('allow')
  // The time-card reviewer (the switch, owner Nov 2026) answers the confirmations, which ask exactly this.
  || rank(perms?.time_card_reviewer ?? 'none') >= rank('allow');

/** The setup checklist (lib/payroll-setup-checks): who has no gas eligibility set is that field. */
export function redactSetupChecks<T extends { key: string; title?: string; detail: string; people?: any[] }>(items: T[], perms: Perms): T[] {
  if (seesGasEligibility(perms)) return items;
  return (items ?? []).map((i) => (i.key !== 'gas' || !i.people?.length ? i : {
    ...i, people: [],
    detail: `${i.people.length} paid gas need their gas eligibility set on Payroll setup → Employees, by someone who can see it.`,
  }));
}

/** Said of a gas flag to someone who may not be told who is marked to get gas. */
export const GAS_PLAIN = 'Got gas this period: Payroll setup says whether they should';

/* ----------------------------------------------------------- exceptions */

/**
 * The time-card review, for one person. Each rule says which fields its wording reveals
 * (`reveals`, set in lib/payroll-exceptions): a flag of such a rule is said without them —
 * the rule's own money-free words where it has them, the amounts taken out where not.
 * A table column is hidden the same way (`tableReveals`).
 */
export function stripExceptions(x: any, perms: Perms, opts: { reviewerPage?: boolean; viewerId?: string | null } = {}) {
  if (!x) return x;
  /* The reviewer's own page (reviewerView) keeps gas Yes/No exactly as it always has: it is
     what she is asked to confirm. Anywhere else, the gas eligibility field decides. */
  const elig = opts.reviewerPage || seesGasEligibility(perms);
  const fieldsOf = (fs: FieldName[] | undefined) => (fs ?? []).filter((f) => !(elig && f === 'gasEligible'));
  /* Default-deny: for anyone without every pay figure, a flag of a rule that names no field is
     said without amounts too. A note on a flag or a confirmation row is typed by a person: hidden
     whole (hideTyped, owner Nov 2026), except one the viewer wrote themselves (`viewerId` against
     the stored row's `noteBy`). The reviewer's own page keeps them here and reviewerView applies
     the same rule for whoever opens it. */
  const deny = !seesAllPay(perms);
  const typedNote = (o: any) => (opts.reviewerPage || (opts.viewerId && o?.noteBy === opts.viewerId)
    ? o.note : hideTyped(o.note, perms));
  /* The office's note on a reopened answer (owner, Dec 1 2026) is written to the reviewer and stored
     without amounts, so the reviewer's page keeps it; anyone else without all pay is held to the typed-note rule. */
  const officeNote = (f: any) => (typeof f.officeNote !== 'string' || opts.reviewerPage
    || (opts.viewerId && f.officeNoteBy === opts.viewerId) ? {} : { officeNote: hideTyped(f.officeNote, perms) });
  const noted = (f: any) => (!deny ? f
    : { ...f, ...(typeof f.note === 'string' ? { note: typedNote(f) } : {}), ...officeNote(f) });
  /* A flag's to-do is said with its detail, and is held to the same fields (fifth review: "Remove
     $40 gas" reached Back-charges). Without the field it says no amount — a gas to-do in fixed
     words — and for anyone without all pay an untagged one is masked like any built sentence. */
  const todoFor = (f: any, fs: FieldName[], lacking: boolean) => {
    if (typeof f.todo !== 'string') return {};
    if (lacking) {
      if (fs.includes('gas') && !can(perms, 'gas') && maskPay(f.todo) !== f.todo) return { todo: String(f.who ?? '').trim() ? gasTodoNeutral(String(f.who)) : 'Check the gas: see the time-card flag.' };
      return { todo: maskPay(f.todo) };
    }
    return deny && !fs.length ? { todo: maskPayText(f.todo, perms) } : {};
  };
  const flag = (r: any) => (f: any) => {
    const fs = fieldsOf(r.reveals);
    if (!fs.length || !lacks(perms, fs)) {
      if (!deny) return f;
      // Tagged and held: the person may see what it says. A rule that names nothing: masked.
      const g = { ...noted(f), ...todoFor(f, fs, false) };
      return fs.length || typeof g.detail !== 'string' ? g : { ...g, detail: maskPayText(g.detail, perms),
        ...(typeof g.plain === 'string' ? { plain: maskPayText(g.plain, perms) } : {}) };
    }
    // The gas rule's own plain words say how the person is marked; without the field they are not said.
    const plain = !elig && fs.includes('gasEligible') && !can(perms, 'gasEligible') ? GAS_PLAIN : f.plain;
    // `plain` itself goes too when it is replaced: it travels with the flag to the screen and the emails.
    return { ...noted(f), ...todoFor(f, fs, true), detail: plain ?? maskPay(f.detail), ...(plain !== f.plain ? { plain } : {}) };
  };
  const rules = (x.rules ?? []).map((r: any) => {
    const out: any = { ...r, flags: (r.flags ?? []).map(flag(r)), quiet: (r.quiet ?? []).map(flag(r)) };
    if (r.table && r.tableReveals) {
      const hide = Object.entries(r.tableReveals as Record<string, FieldName[]>).filter(([, fs]) => {
        const left = fieldsOf(fs);
        return left.length > 0 && lacks(perms, left);
      }).map(([i]) => Number(i));
      // A gas row's result says how the person is marked ("…marked not eligible").
      const hideResult = !elig && Object.values(r.tableReveals as Record<string, FieldName[]>).some((fs) => fs.includes('gasEligible'));
      if (hide.length || hideResult) {
        out.table = { ...r.table, hidden: hide,
          rows: (r.table.rows ?? []).map((row: any) => ({ ...row,
            ...(hideResult ? { result: HIDDEN } : {}),
            cells: row.cells.map((c: string, i: number) => (hide.includes(i) ? HIDDEN : c)) })) };
      }
    }
    /* A table's other cells and its results, for anyone without every pay figure: no dollar
       amount or percentage (a cell's bare number is hours or a count, and stays). */
    const tableReveals = (r.tableReveals ?? {}) as Record<string, FieldName[]>;
    if (deny && out.table?.rows) {
      out.table = { ...out.table, rows: out.table.rows.map((row: any) => ({ ...row,
        ...(typeof row.result === 'string' && row.result !== HIDDEN ? { result: maskPayText(row.result, perms) } : {}),
        cells: (row.cells ?? []).map((c: any, i: number) => (typeof c !== 'string' || c === HIDDEN
          || (tableReveals[i] && !lacks(perms, fieldsOf(tableReveals[i]))) ? c : maskMoney(c, { percent: true }))) })) };
    }
    return out;
  });
  const byKey = new Map(rules.map((r: any) => [r.key, r]));
  /* A location named by its note (a typed short name, lib/payroll-exceptions-load `placeNames`)
     is said by its label for anyone without all pay — the reviewer's page included. */
  const { placeNames, ...xs } = x;
  const placed = Array.isArray(placeNames) && placeNames.length && !seesAllPay(perms) ? {
    ...(xs.cards ? { cards: Object.fromEntries(Object.entries(xs.cards).map(([id, c]: any) => [id,
      c && Array.isArray(c.locations) ? { ...c, locations: c.locations.map((l: any) => swapName(l, placeNames, perms)) } : c])) } : {}),
    ...(xs.jobPlaces ? { jobPlaces: Object.fromEntries(Object.entries(xs.jobPlaces).map(([k, v]: any) => [k,
      v && typeof v.location === 'string' ? { ...v, location: swapName(v.location, placeNames, perms) } : v])) } : {}),
  } : {};
  return { ...xs, ...placed, rules,
    information: (x.information ?? []).map((i: any) => {
      const r: any = byKey.get(i.key);
      return r ? { ...i, items: (i.items ?? []).map(flag(r)) } : i;
    }),
    ...(Array.isArray(x.confirmRows) && (!elig || deny) ? { confirmRows: (!elig ? hideConfirmGas(x.confirmRows) : x.confirmRows)
      .map((row: any) => (!deny ? row : { ...row,
        ...(typeof row.note === 'string' ? { note: typedNote(row) } : {}),
        // The office's note on what it changed is typed too, and held the same way.
        ...(typeof row.fixNote === 'string' ? { fixNote: typedNote({ note: row.fixNote, noteBy: row.fixNoteBy }) } : {}) })) } : {}),
    // Who is left out of the early/late check, and why: the reason is typed on Payroll setup.
    ...(Array.isArray(x.excluded) && deny ? { excluded: x.excluded.map((e: any) =>
      (e && typeof e.reason === 'string' ? { ...e, reason: hideTyped(e.reason, perms) } : e)) } : {}),
    stillOnClock: x.stillOnClock };
}

/**
 * Whether someone is shown every note typed on the time-card review, whoever wrote it: only with
 * every pay figure. Anyone else — the reviewer included — sees only their own (reviewerView).
 */
export const seesReviewNotes = (perms: Perms) => seesAllPay(perms);

/** A run's rules with the gas flags' plain words made eligibility-free, for someone who may not see it. */
export const gasPlainFor = (rules: any[], perms: Perms) => (seesGasEligibility(perms) ? rules
  : (rules ?? []).map((r: any) => (r.key !== 'gas' ? r : { ...r, flags: (r.flags ?? []).map((f: any) => ({ ...f, plain: GAS_PLAIN })) })));

/** The confirmations' gas Yes/No, and the "gas for a 1099" difference, taken out. */
const hideConfirmGas = (rows: any[]) => rows.map((r: any) => ({ ...r, gas: null, gasSetting: null,
  differs: (r.differs ?? []).filter((d: string) => !/^gas\b/i.test(d)) }));

/**
 * The reviewer's view (reviewerView), when someone other than the reviewer looks at it — an
 * office user viewing as the reviewer, or one opening her page — and may not see gas eligibility.
 */
export function reviewerViewFor<T extends { rules: any[]; confirmRows: any[] }>(v: T, perms: Perms): T {
  // The notes were settled by reviewerView for this viewer (their own only, without all pay).
  const withNotes = v;
  if (seesGasEligibility(perms)) return withNotes;
  return { ...withNotes,
    rules: withNotes.rules.map((r: any) => (r.key !== 'gas' ? r : { ...r, flags: r.flags.map((f: any) => ({ ...f, detail: GAS_PLAIN })) })),
    confirmRows: hideConfirmGas(withNotes.confirmRows) };
}

/* -------------------------------------------------------- rows and columns */

/** The columns of a table this person may not see, from the catalog's own column map. */
export function hiddenColumns(table: string, perms: Perms): string[] {
  return FIELDS.filter((f) => f.column?.table === table && rank(perms?.[f.key] ?? 'none') < 1).map((f) => f.column!.column);
}

/**
 * A person's levels as one page part shows another part's tables (owner's rule 2: a page shows what
 * it needs, whatever the other page's permission says). Every older field of those tables takes the
 * part's level, except pay, which stays behind Pay and rates wherever it is read.
 */
export function seenThrough(perms: Perms, tables: readonly string[], part: string): Perms {
  const lvl = perms?.[part] ?? 'none';
  const out: Perms = { ...perms };
  for (const f of FIELDS) {
    if (!f.column || !tables.includes(f.column.table)) continue;
    if (f.sensitive && f.key.startsWith('payroll.')) continue;
    // A column that is a part of its own (a claim's amounts, the adjuster's contact) keeps that part's
    // level: Claims on this policy never shows what Claims › Amounts hides (security review H2).
    if (COLUMN_PART.has(`${f.column.table}.${f.column.column}`)) continue;
    out[f.key] = lvl;
  }
  return out;
}

/** Rows of a table with every column the person may not see set to null. */
export function stripColumns<T extends Record<string, any>>(rows: T[] | null | undefined, table: string, perms: Perms,
  extra: Record<string, string> = {}): T[] {
  const hide = hiddenColumns(table, perms);
  /* A column read under another name — the transcript is kept in transcript_text — goes with it. */
  const names = hide.flatMap((c) => [c, ...Object.entries(extra).filter(([, v]) => v === c).map(([k]) => k)]);
  if (!names.length) return (rows ?? []) as T[];
  return (rows ?? []).map((r) => {
    const out: any = { ...r };
    for (const k of names) if (k in out) out[k] = null;
    out.__hidden = names;
    return out;
  });
}

/**
 * Rows whose typed text columns (a note, a reason) are hidden whole for anyone without every pay
 * figure (hideTyped, owner Nov 2026). A column named in `cols` that is not a string is left as it
 * is. `__masked` names the columns that changed, for a form to keep the stored text rather than
 * save the marker back.
 */
export function hideTypedRows<T extends Record<string, any>>(rows: T[] | null | undefined, perms: Perms,
  cols: string[] = ['note']): T[] {
  if (seesAllPay(perms)) return (rows ?? []) as T[];
  return (rows ?? []).map((r) => {
    if (!r) return r;
    let out: any = r;
    const masked: string[] = [];
    for (const c of cols) {
      if (typeof r[c] !== 'string') continue;
      const m = hideTyped(r[c], perms);
      if (m === r[c]) continue;
      if (out === r) out = { ...r };
      out[c] = m; masked.push(c);
    }
    if (masked.length) out.__masked = masked;
    return out;
  });
}

/* ----------------------------------------------------------- change log */

/**
 * The change log's payroll rows show a column's value before and after, rates included. The
 * database lets someone read them with their own session only if they hold every pay figure
 * and the three rate columns (scripts/sql/2026-11-16-permissions-text-tables.sql); anyone
 * else has them read for them on the server and stripped by redactChangeRow.
 */
export const CHANGE_LOG_PAY = [...new Set([...PAYROLL_SENSITIVE, F.hourlyRate, F.rateValue, F.wcRate])];
export const seesChangeLogPay = (perms: Perms) => CHANGE_LOG_PAY.every((k) => rank(perms?.[k] ?? 'none') >= 1);

/**
 * The columns of the payroll tables a person types into: every note and reason, and the guided
 * run's state (which holds the to-do notes, override reasons and the approver's note). Read by name, so a
 * note column added later is hidden too.
 */
export const isTypedColumn = (table: string, column: string) =>
  /(^|_)(note|notes|reason|comment|comments|question|request)$/.test(column)
  || (table === 'payroll_run_guide' && column === 'state');

/**
 * One row of v_change_log, for one person. A payroll table's column the person may not see
 * (the catalog's column map: an hourly rate, a setup rate, a workers' comp rate, a MyCTSavings
 * rate, gas eligibility, a SUI code; and a run correction's value, which is the rates and pay
 * it set) is Hidden both before and after; a whole row written on an insert or delete has
 * those keys taken out; and every value left is said without amounts.
 */
export function redactChangeRow<T extends { table_name?: string; detail?: any[] | null }>(row: T, perms: Perms): T {
  if (!row || !String(row.table_name ?? '').startsWith('payroll_') || seesChangeLogPay(perms)) return row;
  const table = String(row.table_name);
  const hide = new Set(hiddenColumns(table, perms));
  // A correction holds the rates and pay it set, like the snapshots: every pay figure.
  if (table === 'payroll_run_adjustments' && !seesAllPay(perms)) hide.add('value');
  /* A column a person types into (a note, a reason) is hidden whole, before and after, for anyone
     without every pay figure (hideTyped, owner Nov 2026). */
  const typed = (k: string) => !seesAllPay(perms) && isTypedColumn(table, k);
  const value = (v: any) => {
    if (v == null) return v;
    let s = String(v);
    try {
      const o = JSON.parse(s);
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        for (const k of Object.keys(o)) {
          if (hide.has(k)) o[k] = HIDDEN;
          else if (typed(k) && o[k] != null && String(o[k]).trim() !== '') o[k] = NOTE_HIDDEN;
        }
        s = JSON.stringify(o);
      }
    } catch { /* not a whole row */ }
    return maskPay(s);
  };
  return { ...row, detail: (row.detail ?? []).map((d: any) => (d?.field && hide.has(d.field)
    ? { ...d, old: d.old == null ? d.old : HIDDEN, new: d.new == null ? d.new : HIDDEN }
    : d?.field && typed(d.field)
      ? { ...d, old: d.old == null ? d.old : hideTyped(String(d.old), perms), new: d.new == null ? d.new : hideTyped(String(d.new), perms) }
      : { ...d, old: value(d.old), new: value(d.new) })) };
}

/** The change log's tables that hold a claim, and so the adjuster's email and phone. */
export const CLAIM_LOG_TABLES = ['claims', 'claim_communications'];
const CLAIM_LOG_FIELDS: Record<string, FieldName> = { adjuster_email: 'adjusterEmail', adjuster_phone: 'adjusterPhone' };
/** A claim's amounts (Claims › Amounts). */
export const CLAIM_AMOUNT_COLUMNS = ['reserve_amount', 'paid_amount', 'deductible'];

/**
 * One claims row of v_change_log, for someone who may see Claims: the adjuster's email and phone
 * are fields of their own, so each one they may not see is Hidden before and after, and inside a
 * whole row written on an insert or delete. Anything else is as it was.
 */
export function redactClaimChangeRow<T extends { table_name?: string; detail?: any[] | null }>(row: T, perms: Perms): T {
  if (!row || !CLAIM_LOG_TABLES.includes(String(row.table_name ?? ''))) return row;
  const hide = new Set(Object.entries(CLAIM_LOG_FIELDS).filter(([, f]) => !can(perms, f)).map(([c]) => c));
  // Reserve, paid and deductible are Claims › Amounts (security review H2: the log showed them to anyone).
  if ((perms?.['insurance.claims.amounts'] ?? 'none') === 'none') for (const c of CLAIM_AMOUNT_COLUMNS) hide.add(c);
  if (!hide.size) return row;
  const value = (v: any) => {
    if (v == null) return v;
    try {
      const o = JSON.parse(String(v));
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        for (const k of Object.keys(o)) if (hide.has(k) && o[k] != null) o[k] = HIDDEN;
        return JSON.stringify(o);
      }
    } catch { /* not a whole row */ }
    return v;
  };
  return { ...row, detail: (row.detail ?? []).map((d: any) => (d?.field && hide.has(d.field)
    ? { ...d, old: d.old == null ? d.old : HIDDEN, new: d.new == null ? d.new : HIDDEN }
    : { ...d, old: value(d.old), new: value(d.new) })) };
}

/**
 * Each person's work state (payroll_employee_work_state). The state is read from the SUI code on
 * their latest check — CT or NY — so it says the code: it goes with sui_code (owner, Nov 2026).
 */
export const stripWorkStates = <T extends Record<string, any>>(rows: T[] | null | undefined, perms: Perms): T[] =>
  stripColumns(rows, 'payroll_employee_work_state', perms, { state: 'sui_code' });

/* ---------------------------------------------------------- collections */

/**
 * Calls with a tenant (collections_calls). The transcript is kept in transcript_text — the
 * `transcript` column is only its status (pending, no access), which stays, as do
 * Telebroad's summary and the review of the call, which are the collections work itself.
 */
export function stripCalls<T extends Record<string, any>>(calls: T[] | null | undefined, perms: Perms): T[] {
  const hide: string[] = [];
  if (!can(perms, 'transcript')) hide.push('transcript_text');
  if (!can(perms, 'recorded')) hide.push('recorded');
  if (!can(perms, 'tenantNumber')) hide.push('tenant_number');
  if (!hide.length) return (calls ?? []) as T[];
  return (calls ?? []).map((c) => {
    const out: any = { ...c, __hidden: hide };
    for (const k of hide) if (k in out) out[k] = null;
    return out;
  });
}

/* --------------------------------------------------------------- claims */

/** A claim (or a row of v_claims): the adjuster's email and phone are fields of their own. */
export function stripClaim<T extends Record<string, any> | null>(claim: T, perms: Perms): T {
  if (!claim) return claim;
  /* Every claim column a part of Claims set to None hides (owner, Nov 2026): Amounts (reserve, paid,
     deductible), Adjuster contact, the details. The older field keys are worked out from the parts. */
  const hide = hiddenColumns('claims', perms);
  if (!hide.length) return claim;
  const out: any = { ...claim, __hidden: hide };
  for (const k of hide) if (k in out) out[k] = null;
  return out;
}

/**
 * The policy a claim is against, read with the claim. Through the service client nothing checks
 * Policies, so its terms, type and carrier go only to someone who may see Policies; anyone else is
 * told its number alone (`hidden: true`).
 */
export function stripClaimPolicy<T extends Record<string, any> | null>(claim: T, perms: Perms): T {
  if (!claim || !(claim as any).policies || rank(perms?.['insurance.policies'] ?? 'none') >= rank('view')) return claim;
  const p = (claim as any).policies;
  return { ...claim, policies: { policy_number: p.policy_number ?? null, hidden: true } } as T;
}

/* ------------------------------------------------------------- insights */

/**
 * The run slices the Insights page works its views from (lib/payroll-insights). Without
 * Cost by person, no line names a person: contractor lines are added together by unit and
 * the managers by department, before anything reaches the browser.
 */
export function redactInsightSlices(slices: any[], perms: Perms) {
  const person = can(perms, 'costByPerson');
  const numKeys = ['hours', 'regular', 'overtime', 'regularPay', 'overtimePay', 'gas', 'load', 'total'];
  return slices.map((s) => {
    let lines = (s.result?.lines ?? []).map((l: any) => redactLine(l, perms));
    if (!person) {
      const by = new Map<string, any>();
      for (const l of lines) {
        /* A line's problem names the person ("Javier Moran has no rate"), so a group keyed on it
           is one person's cost. Only whether there is one is kept (the views leave such lines out). */
        const k = [l.code, l.rmUnit, l.shortName, l.location, l.problem ? 'problem' : ''].join('|');
        const cur = by.get(k) ?? { ...l, employee: null, ...(l.problem ? { problem: INSIGHT_PROBLEM } : {}) };
        if (by.has(k)) for (const n of numKeys) cur[n] = cur[n] == null || l[n] == null ? null : cur[n] + l[n];
        by.set(k, cur);
      }
      lines = [...by.values()];
    }
    const pm = s.inputs?.property_manager ?? [];
    // Each manager's row by the same allow-list as the Source rows: total and net are pay too.
    let managers = pm.map((m: any) => redactRow('property_manager', m, perms));
    if (!person) {
      const by = new Map<string, any>();
      for (const m of pm) {
        const d = String(m.department ?? '').trim();
        const cur = by.get(d) ?? { name: null, department: m.department, total: 0, gross: null, erTax: null };
        cur.total += Number(m.total ?? 0);
        by.set(d, cur);
      }
      managers = [...by.values()];
    }
    return { ...s,
      result: { ...s.result, lines,
        review: (s.result?.review ?? []).map((r: any) => reviewNote({ ...r, paid: can(perms, 'commissions') ? r.paid : null }, perms)),
        managerSlices: person ? (s.result?.managerSlices ?? []).map((r: any) => ({ ...r,
          wage: can(perms, 'gross') ? r.wage : null, tax: can(perms, 'erTax') ? r.tax : null })) : [] },
      /* What the managers cost in the run, all together: a run total, kept for the views that
         add it up even when no manager's own figure is sent. */
      inputs: { ...s.inputs, property_manager: managers,
        property_manager_total: Math.round(pm.reduce((t: number, m: any) => t + Number(m.total ?? 0), 0) * 100) / 100 } };
  });
}

/** Said of a group of Insights lines with a problem, to someone not shown whose cost is whose. */
export const INSIGHT_PROBLEM = 'One or more of these lines has a problem; it is left out of the views until the run is fixed.';

/** What the Insights views leave out or show as Hidden for this person. */
export function insightHides(perms: Perms) {
  return {
    person: !can(perms, 'costByPerson'),
    contractor: !can(perms, 'contractor'),
    gas: !can(perms, 'gas'),
    commissions: !can(perms, 'commissions'),
    gross: !can(perms, 'gross'),
    erTax: !can(perms, 'erTax'),
  };
}
