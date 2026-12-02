/**
 * Everything on a quote that needs someone to look at it, exclusions first (owner, Nov 25 2026:
 * "it should look for everything and outline anything that needs reviewing, but exclusions are a
 * very important thing").
 *
 * Built from what is recorded on the quote (exclusions, sub-limits, standards, additional insured,
 * cover, price, dates, how it is offered) and from Claude's comparison with today's policy where
 * there is one (what reads worse, what to ask). Pure, so it is tested without a database
 * (npm run test:renewal). Each point says how much it matters: stop (does not meet what we
 * require), warn (to confirm or check before relying on the quote), info (worth knowing).
 */

export type ReviewArea = 'Exclusions' | 'Our standards' | 'Sub-limits' | 'Additional insured' | 'Cover'
  | 'How it is offered' | 'Price' | 'Terms' | 'From Claude’s comparison';
export type ReviewLevel = 'stop' | 'warn' | 'info';
/**
 * Each point has a key that stays the same while the fact behind it does (std:<id>, sub:<id>, excl:<id>,
 * excl:list, ai, cover, …), so the broker's answer to it is kept against it (quote_review_answers) and
 * the same point on another quote, or next year, can be told apart and counted (owner, Dec 2 2026:
 * "there's no way for us to record the answers and remove those flags").
 */
export type ReviewPoint = {
  key: string; area: ReviewArea; level: ReviewLevel; text: string;
  /** The answer recorded for it, when there is one and it was given to the point as it reads now. */
  answer?: ReviewAnswer | null;
  /** An answer given to an earlier version of the point (the quote changed since): shown, not counted. */
  stale?: ReviewAnswer | null;
  /** What was answered on the same point before, on other renewals' quotes, said in a line. */
  past?: string | null;
};
export type ReviewOutcome = 'confirmed' | 'corrected' | 'accepted' | 'open';
export type ReviewAnswer = { outcome: ReviewOutcome; note: string | null; at: string | null; value?: any;
  /** The point's words when it was answered (quote_review_answers.point_text). */
  text?: string | null };
/** How often the same point was answered each way before (lib/renewal-learning gathers it). */
export type PastAnswers = { confirmed: number; corrected: number; accepted: number; lastNote: string | null };

export const REVIEW_AREAS: ReviewArea[] = ['Exclusions', 'Our standards', 'Sub-limits', 'Additional insured', 'Cover',
  'How it is offered', 'Price', 'Terms', 'From Claude’s comparison'];

export type ReviewInput = {
  received: boolean;
  /** Exclusions recorded on the quote, with Nova's stance on each. */
  exclusions: { id?: string; name: string; stance: string }[];
  /** Nova's exclusion list for this kind of policy, to say which ones the quote is silent on. */
  novaExclusions: { id?: string; name: string; stance: string }[];
  /** Confirmed with the broker as the whole list (and the review gone through with them). */
  confirmed: boolean;
  standards: { id?: string; name: string; severity: string; status: string | null }[];
  sublimits: { id?: string; name: string; amount: number | null; minimum: number | null }[];
  additionalInsured: boolean | null;
  coverage: string | null;
  premium: number | null;
  taxesAndFees: number | null;
  /** What the policy costs today, comparable with this quote's premium (null when not seen). */
  expiringPremium: number | null;
  validUntil: string | null;
  today: string;
  /** How the quote is offered against how the policy is held today, said in a line; null when the same. */
  structureNote?: string | null;
  /** Claude's comparison with today's policy, when there is one. */
  comparison?: { differences?: { item: string; expiring?: string | null; offered?: string | null; direction?: string }[];
    questions?: string[] } | null;
  /** The broker's answers, by point key. */
  answers?: Record<string, ReviewAnswer>;
  /** What was agreed for the policy today (policy_coverage_terms), to see what this quote takes away. */
  expiring?: { exclusions: { id?: string; name: string }[]; sublimits: { id?: string; name: string; amount: number | null }[];
    additionalInsured: boolean | null } | null;
  /** How the same points were answered on earlier quotes, by key. */
  past?: Record<string, PastAnswers>;
};

/** The point's key for a named item: its id, or its name when it has none (a test, an old record). */
const idOf = (x: { id?: string; name: string }) => x.id ?? x.name.toLowerCase();

const usd = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function reviewPoints(r: ReviewInput): ReviewPoint[] {
  const out: ReviewPoint[] = [];
  const add = (key: string, area: ReviewArea, level: ReviewLevel, text: string) => out.push({ key, area, level, text });
  if (!r.received) return withAnswers(out, r);

  // Exclusions: what it excludes, whether that is the whole list, and ours it is silent on.
  for (const e of r.exclusions) {
    const k = `excl:${idOf(e)}`;
    if (e.stance === 'never') add(k, 'Exclusions', 'stop', `Excludes ${e.name.toLowerCase()} — we never accept this`);
    else if (e.stance === 'prefer_not') add(k, 'Exclusions', 'warn', `Excludes ${e.name.toLowerCase()} — we would rather not`);
    else add(k, 'Exclusions', 'info', `Excludes ${e.name.toLowerCase()}`);
  }
  // The whole list confirmed: kept on the quote, or answered here (either way the same).
  const listAnswer = r.answers?.['excl:list'];
  const confirmed = r.confirmed || (!!listAnswer && listAnswer.outcome !== 'open');
  // Shown while unconfirmed, and with its answer once answered here (an older confirmation has none).
  if (!confirmed || listAnswer) {
    // The same words answered or not: an answer holds only while the point reads as it did (withAnswers).
    add('excl:list', 'Exclusions', 'warn', r.exclusions.length ? 'Not yet confirmed with the broker that these are all the exclusions'
      : 'No exclusions stated — ask the broker to list them, or to confirm in writing there are none');
  }
  const has = new Set(r.exclusions.map((e) => e.name.toLowerCase()));
  for (const e of r.novaExclusions) {
    if (e.stance !== 'acceptable' && !has.has(e.name.toLowerCase()) && !confirmed) {
      add(`excl:silent:${idOf(e)}`, 'Exclusions', 'info', `Does not say whether ${e.name.toLowerCase()} is excluded`);
    }
  }

  for (const st of r.standards) {
    if (st.status === 'met') continue;
    if (st.status === 'not_met') add(`std:${idOf(st)}`, 'Our standards', st.severity === 'must' ? 'stop' : 'warn', `Does not meet: ${st.name}`);
    else add(`std:${idOf(st)}`, 'Our standards', 'warn', `${st.name}: not shown on the quote`);
  }

  for (const sl of r.sublimits) {
    if (sl.minimum == null) continue;
    if (sl.amount == null) add(`sub:${idOf(sl)}`, 'Sub-limits', 'warn', `${sl.name}: not stated (we ask for ${usd(sl.minimum)})`);
    else if (sl.amount < sl.minimum) add(`sub:${idOf(sl)}`, 'Sub-limits', 'warn', `${sl.name}: ${usd(sl.amount)}, below the ${usd(sl.minimum)} we ask for`);
  }

  /* What today's policy has that this quote takes away: an exclusion it did not have, or a sub-limit
     lower than agreed last time. Only where last year's terms were kept. */
  if (r.expiring) {
    const had = new Set(r.expiring.exclusions.map(idOf));
    for (const e of r.exclusions) {
      if (!had.has(idOf(e))) add(`was:excl:${idOf(e)}`, 'Cover', 'warn', `Excludes ${e.name.toLowerCase()}, which today’s policy does not`);
    }
    for (const was of r.expiring.sublimits) {
      if (was.amount == null) continue;
      const now = r.sublimits.find((x) => idOf(x) === idOf(was));
      if (now?.amount != null && now.amount < was.amount) {
        add(`was:sub:${idOf(was)}`, 'Cover', 'warn', `${was.name}: ${usd(now.amount)}, less than the ${usd(was.amount)} today`);
      }
    }
  }

  if (r.additionalInsured === false) add('ai', 'Additional insured', 'stop', 'Nova Realty Management is not named as additional insured');
  else if (r.additionalInsured == null) add('ai', 'Additional insured', 'warn', 'Nova Realty Management as additional insured is not confirmed');

  if (r.coverage === 'narrower') add('cover', 'Cover', 'stop', 'Narrower cover than we hold today');
  else if (r.coverage === 'unknown' || r.coverage == null) add('cover', 'Cover', 'info', 'Not yet compared line by line with today’s policy');

  if (r.structureNote) add('structure', 'How it is offered', 'warn', r.structureNote);

  if (r.premium != null && r.expiringPremium != null && r.expiringPremium > 0) {
    const d = r.premium - r.expiringPremium;
    if (Math.round(d * 100) > 0) add('price:more', 'Price', 'info', `${usd(d)} more than today (+${((d / r.expiringPremium) * 100).toFixed(1)}%)`);
  }
  if (r.premium != null && r.taxesAndFees == null) add('price:fees', 'Price', 'info', 'Taxes and fees are not shown separately');

  if (r.validUntil) {
    if (r.validUntil < r.today) add('terms:valid', 'Terms', 'warn', `The quote expired on ${r.validUntil} — ask the broker to extend it`);
    else {
      const days = Math.round((Date.parse(`${r.validUntil}T00:00:00Z`) - Date.parse(`${r.today}T00:00:00Z`)) / 86400000);
      if (days <= 7) add('terms:valid', 'Terms', 'info', `The quote is valid only until ${r.validUntil}`);
    }
  }

  for (const d of r.comparison?.differences ?? []) {
    if (d.direction !== 'worse') continue;
    add(`cmp:${d.item.toLowerCase()}`, 'From Claude’s comparison', 'warn', `${d.item}: today ${d.expiring || 'not known'}, offered ${d.offered || 'not stated'}`);
  }
  for (const q of r.comparison?.questions ?? []) add(`ask:${q.toLowerCase().slice(0, 80)}`, 'From Claude’s comparison', 'info', q);

  return withAnswers(out, r);
}

/** Puts each point's answer and what was answered before on it, and sorts them: exclusions first, worst first. */
function withAnswers(out: ReviewPoint[], r: ReviewInput): ReviewPoint[] {
  for (const p of out) {
    /* An answer is to the point as it read then (owner's reviewers, Dec 2 2026): "confirmed" when Nova as
       additional insured was unknown must not silence it once the quote says Nova is not named, nor an
       accepted $50,000 sub-limit a revised quote's $10,000. A changed point is to answer again. */
    const a = r.answers?.[p.key] ?? null;
    const current = !!a && (!a.text || a.text === p.text);
    p.answer = current ? a : null;
    p.stale = a && !current ? a : null;
    const was = r.past?.[pastKey(p.key)];
    p.past = was ? pastLine(was) : null;
  }
  const lv = (l: ReviewLevel) => ['stop', 'warn', 'info'].indexOf(l);
  return out.map((p, i) => ({ p, i }))
    .sort((a, b) => REVIEW_AREAS.indexOf(a.p.area) - REVIEW_AREAS.indexOf(b.p.area) || lv(a.p.level) - lv(b.p.level) || a.i - b.i)
    .map((x) => x.p);
}

/**
 * The points that need someone before the quote is relied on: not the ones only worth knowing, and not
 * the ones the broker has answered (confirmed, corrected or accepted with a reason). "Still open" stays.
 */
export const toReview = (points: ReviewPoint[]) =>
  points.filter((p) => p.level !== 'info' && (!p.answer || p.answer.outcome === 'open'
    // Something we never accept, or a must the quote does not meet, is settled only by accepting it with a
    // reason: the broker confirming it is so does not make it acceptable, and a correction that fixes it
    // changes the quote, so the point goes by itself.
    || (p.level === 'stop' && p.answer.outcome !== 'accepted')));

/** The answers that apply to the points as they read now, by key, for the quote's rating (lib/renewal.ts assess). */
export const answeredKeys = (points: ReviewPoint[]): Record<string, 'confirmed' | 'corrected' | 'accepted'> =>
  Object.fromEntries(points.filter((p) => p.answer && p.answer.outcome !== 'open').map((p) => [p.key, p.answer!.outcome as any]));

/** Every point that needs someone is settled: the quote is reviewed. */
export const reviewed = (points: ReviewPoint[]) => toReview(points).length === 0;

/**
 * The key a point is counted under across quotes: the same standard, sub-limit or exclusion is the same
 * point on any quote; a comparison's wording is not, so it counts by its area alone.
 */
export const pastKey = (key: string) => (key.startsWith('cmp:') ? 'cmp' : key.startsWith('ask:') ? 'ask' : key);

export function pastLine(p: PastAnswers): string | null {
  const n = p.confirmed + p.corrected + p.accepted;
  if (!n) return null;
  const parts = [p.accepted && `accepted ${p.accepted}`, p.corrected && `corrected by the broker ${p.corrected}`,
    p.confirmed && `confirmed fine ${p.confirmed}`].filter(Boolean);
  return `Before: ${parts.join(', ')} of ${n} time${n === 1 ? '' : 's'}${p.lastNote ? ` (last: “${p.lastNote}”)` : ''}`;
}

/** What an answer looks like in a line. */
export const OUTCOME_WORDS: Record<ReviewOutcome, string> = {
  confirmed: 'Confirmed fine', corrected: 'Corrected by the broker', accepted: 'Accepted as it is', open: 'Still open',
};
