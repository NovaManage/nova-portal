/**
 * The renewal, as six plain steps (owner, Nov 25 2026):
 *
 *   1. Ask the current broker      to shop it, and to send their best quote with the
 *                                  loss runs and their market list
 *   2. The current broker's quotes record each quote they send and compare it with the
 *                                  expiring policy; keep the loss runs on the policy;
 *                                  ask other brokers for competing quotes
 *   3. Other brokers' quotes       record them and compare everything with the expiring policy
 *   4. Chance to beat them         when another broker is cheaper, the current broker is
 *                                  asked to beat it
 *   5. Choose                      the best quote, with the reason kept
 *   6. Bind and finish             bind, check the binder against the quote, enter the
 *                                  new policy, file the issued policy
 *
 * Everything here is worked out from what is already recorded, so a renewal
 * half-way through picks up where it was. Nothing here writes; the page does.
 * The ticks underneath are the same rows as always (renewal_tasks).
 */

import { todayNY } from '@/lib/dates';
import { assess, milestones, type Settings, type Assessment } from '@/lib/renewal';
import { quoteCarriers } from '@/lib/renewal-package';
import { fmtMoney } from '@/components/ui/format';

/** 'now' is the one current step and only it; 'todo' can be worked but is not the step in hand. */
export type StepStatus = 'done' | 'now' | 'todo' | 'waiting' | 'later' | 'skipped';
export type StepKey = 'ask' | 'incumbent' | 'others' | 'match' | 'choose' | 'finish';
export const STEP_KEYS: StepKey[] = ['ask', 'incumbent', 'others', 'match', 'choose', 'finish'];

export type FlowStep = {
  key: StepKey;
  n: number;
  title: string;
  /** A few words for the step list. */
  short: string;
  status: StepStatus;
  /** One line: where it stands. */
  summary: string;
  /** Asked and waiting on someone else, whether or not it is the current step. */
  waiting?: boolean;
};

const RECEIVED = ['received', 'revised'];
const ANSWERED = ['received', 'revised', 'declined', 'no_market', 'withdrawn'];
const inHand = (q: any) => RECEIVED.includes(q?.status) && q?.premium != null;

/** One comparison per quote, so the embed comes back as an object — or an array of one. */
export const comparisonOf = (q: any) =>
  (Array.isArray(q?.renewal_comparisons) ? q.renewal_comparisons[0] : q?.renewal_comparisons)
    ?? null;

const money = (n: unknown) => fmtMoney(Number(n), { whole: true });

const days = (iso: string, today: string) =>
  Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);

export type FlowInput = {
  cycle: any;
  settings: Settings;
  policyHasDoc: boolean;
  successor: { id: string; policy_number: string; is_draft: boolean; hasDoc: boolean } | null;
  rated: { q: any; a: Assessment }[];
  /** Loss runs filed on the policy this term (policy_documents, kind loss_runs). */
  lossRunDocs?: number;
  /** A quote's price for this policy alone (a package less the other policy's premium today:
      lib/renewal-package comparablePremium). Defaults to the quote's premium. */
  priceOf?: (q: any) => number | null;
  today?: string;
  /** The renewal's emails to brokers (broker_emails), to know when the current broker was asked to beat a price. */
  emails?: any[];
};

/**
 * The current broker's quotes: the incumbent's own, and any other carrier they offered.
 * Taking one of them does not change broker.
 */
export function currentBrokerQuotes(quotes: any[]) {
  const inc = quotes.find((q) => q.is_incumbent) ?? null;
  if (!inc) return [];
  return quotes.filter((q) => q.is_incumbent || (!!inc.brokerage_id && q.brokerage_id === inc.brokerage_id));
}

export function buildFlow(f: FlowInput) {
  const today = f.today ?? todayNY();
  const c = f.cycle;
  const quotes: any[] = c.renewal_quotes ?? [];
  const events: any[] = c.renewal_events ?? [];
  const tasks: any[] = c.renewal_tasks ?? [];
  const task = (sort: number) => tasks.find((t) => t.sort === sort) ?? null;
  const ticked = (sort: number) => !!task(sort)?.done_at;

  const incumbent = quotes.find((q) => q.is_incumbent) ?? null;
  const mine = currentBrokerQuotes(quotes);
  const mineIds = new Set(mine.map((q) => q.id));
  const others = quotes.filter((q) => !mineIds.has(q.id));
  const received = quotes.filter(inHand);
  const waitingOn = quotes.filter((q) => !ANSWERED.includes(q.status));
  const chosen = quotes.find((q) => q.id === c.chosen_quote_id) ?? null;
  const best = f.rated.find((r) => r.a.verdict === 'better') ?? null;
  const closed = !!c.closed_at || ['policy_received', 'abandoned'].includes(c.stage);
  const bound = ['bound', 'binder_received', 'policy_received'].includes(c.stage);
  const binderIn = ['binder_received', 'policy_received'].includes(c.stage);
  const emailedAt = (qid: string | null) => events
    .filter((e) => e.kind === 'email_out' && (qid ? e.quote_id === qid : true))
    .map((e) => e.occurred_at).sort()[0] ?? null;

  const ready = {
    policyDoc: f.policyHasDoc,
    // In hand when filed on the policy, or ticked by hand (paper, or before this was kept).
    lossRuns: (f.lossRunDocs ?? 0) > 0 || ticked(55),
    lossRunsFiled: (f.lossRunDocs ?? 0) > 0,
    lossRunsTask: task(55)?.id ?? null,
  };
  /* 1 */ const askedAt = incumbent ? emailedAt(incumbent.id) ?? (ticked(40) ? task(40).done_at : null)
    : null;
  const asked = !!askedAt || (!!incumbent && ANSWERED.includes(incumbent.status));
  const incumbentQuoted = mine.some(inHand);
  const incumbentAnswered = !!incumbent && mine.length > 0 && mine.every((q) => ANSWERED.includes(q.status));
  // Which carriers the current broker went to, so new brokers do not go to the same ones.
  const marketList = ticked(60) || quotes.some((q) =>
    (q.quote_documents ?? []).some((d: any) => d.kind === 'market_list'));
  /* 2 Other brokers asked: two, or the decision not to shop it further. */
  const brokersSkipped = others.length < 2 && ticked(70);
  const othersAsked = others.length >= 2 || brokersSkipped;
  /* 3 Every other broker asked has answered. */
  const othersWaiting = others.filter((q) => !ANSWERED.includes(q.status));
  const othersIn = others.filter(inHand);
  const othersDone = brokersSkipped ? true : others.length > 0 && othersWaiting.length === 0 && othersAsked;
  /* 4 The current broker's best against the cheapest from anyone else, each by its price for this
       policy; a quote that can't be compared (a package whose other policy's premium is unknown) is left out. */
  const price = (q: any) => (f.priceOf ? f.priceOf(q) : q.premium == null ? null : Number(q.premium));
  const byPrice = (xs: any[]) => xs.filter((q) => price(q) != null).sort((a, b) => price(a)! - price(b)!);
  const mineBest = byPrice(mine.filter(inHand))[0] ?? null;
  const othersBest = byPrice(othersIn)[0] ?? null;
  const toBeat = othersBest && (!mineBest || price(othersBest)! < price(mineBest)!)
    ? othersBest : null;
  const matchOffered = ticked(100);
  /* Asked to beat it by email (owner, Dec 2 2026): the step then waits on their answer, a revised quote or
     their word that they can't, and the email is followed up until one comes. */
  const matchAskedAt = incumbent ? ((f.emails ?? []).filter((e) => e.kind === 'match_invitation' && mineIds.has(e.quote_id))
    .map((e) => String(e.sent_at ?? e.created_at)).sort().pop() ?? null) : null;

  const ok = (b: boolean): StepStatus => (b ? 'done' : 'now');
  const steps: FlowStep[] = [
    {
      key: 'ask', n: 1, title: 'Ask the current broker', short: 'Ask current broker',
      status: !incumbent ? 'now' : ok(asked),
      summary: !incumbent ? 'No broker recorded on the policy'
        : asked ? `Asked${askedAt ? '' : ' (outside the portal)'}` : 'Not asked yet',
    },
    {
      key: 'incumbent', n: 2, title: 'The current broker’s quotes', short: 'Their quotes',
      status: incumbentAnswered && ready.lossRuns && othersAsked ? 'done'
        : asked && !incumbentAnswered ? 'waiting' : incumbent ? 'now' : 'later',
      summary: [
        incumbentQuoted ? `${mine.filter(inHand).length} quote${mine.filter(inHand).length === 1 ? '' : 's'}, best ${money(mineBest!.premium)}`
          : incumbentAnswered ? 'Could not renew it' : asked ? 'Waiting for their quote' : 'Not asked yet',
        ready.lossRuns ? null : 'loss runs to collect',
        othersAsked ? null : 'other brokers to ask',
      ].filter(Boolean).join('; '),
    },
    {
      key: 'others', n: 3, title: 'Other brokers’ quotes', short: 'Other quotes',
      status: brokersSkipped ? 'skipped' : othersDone ? 'done' : others.length ? 'waiting' : 'later',
      summary: brokersSkipped ? 'Not shopped further'
        : !others.length ? 'Nobody else asked yet'
        : `${othersIn.length} in${othersWaiting.length ? `, waiting on ${othersWaiting.length}` : ''}`,
    },
    {
      key: 'match', n: 4, title: 'Give the current broker the chance to beat them', short: 'Chance to beat',
      status: matchOffered ? 'done'
        : toBeat && incumbent && matchAskedAt ? 'waiting'
        : toBeat && incumbent ? 'now'
        : othersDone && received.length ? 'skipped' : 'later',
      summary: matchOffered ? 'They have had the chance'
        : toBeat && matchAskedAt ? `Asked to beat ${money(toBeat.premium)}; waiting for their answer`
        : toBeat ? `${money(toBeat.premium)} from ${toBeat.brokerages?.name ?? 'another broker'} to beat`
        : othersDone && received.length ? 'The current broker is already the cheapest' : 'After the other quotes',
    },
    {
      key: 'choose', n: 5, title: 'Choose our best quote', short: 'Choose',
      status: chosen ? 'done' : received.length ? 'now' : 'later',
      summary: chosen ? `${chosen.brokerages?.name ?? 'Chosen'}` : received.length
        ? `${received.length} to compare` : 'Waiting for quotes',
    },
    {
      key: 'finish', n: 6, title: 'Bind and finish', short: 'Bind and finish',
      status: closed && c.stage !== 'abandoned' ? 'done' : chosen ? 'now' : 'later',
      summary: closed ? 'Closed' : bound ? 'Bound — paperwork to finish' : 'After choosing',
    },
  ];

  /* The step to be on is the first unfinished one after the furthest reached,
     so a renewal holding quotes is not sent back to step 1 over a missing tick. */
  const finished = (s: FlowStep) => s.status === 'done' || s.status === 'skipped';
  const furthest = steps.reduce((m, s, i) => (finished(s) ? i : m), -1);
  // A finished renewal opens on its last step, whatever was left unticked along the way.
  const current = closed ? steps[steps.length - 1]
    : steps.find((s, i) => i > furthest && !finished(s))
      ?? steps.find((s) => !finished(s)) ?? steps[steps.length - 1];

  /* Exactly one step is current. Each step's own rule says whether it can be worked ('now'), and on a
     fresh renewal that is true of several at once, which drew them all as the step in hand
     (visual sweep, Nov 2026). Only the current step keeps 'now' (a current step waiting on a broker
     included); the others that can be worked are 'todo'. A closed renewal has no step in hand. */
  for (const s of steps) {
    s.waiting = s.status === 'waiting';
    if (s.key === current.key && !closed && !finished(s)) s.status = 'now';
    else if (s.status === 'now') s.status = 'todo';
  }

  return {
    steps,
    currentKey: current.key,
    closed,
    abandoned: c.stage === 'abandoned',
    expiresIn: days(c.expiration_date, today),
    milestones: milestones(c.expiration_date, f.settings),
    ready, asked, askedAt, incumbent, mine, others, received, waitingOn, chosen, best,
    incumbentQuoted, incumbentAnswered, marketList, othersAsked, othersDone, toBeat, mineBest,
    marketListTask: task(60)?.id ?? null,
    matchOffered, matchAskedAt, matchTask: task(100)?.id ?? null,
    bound, binderIn, brokersSkipped,
    brokersSkipTask: task(70)?.id ?? null,
    askTask: task(40)?.id ?? null,
  };
}

/**
 * The reply to an email, when one is on record: the portal cannot read the office mailbox, so a
 * reply is known when someone records it ("Got a reply" on the email, an "Email received" note,
 * or the quote itself coming in after the email).
 */
export function replyTo(e: any, events: any[] = []): any | null {
  const at = String(e.sent_at ?? e.created_at ?? '');
  return events
    .filter((v) => v.quote_id && v.quote_id === e.quote_id
      && ['email_in', 'quote_received', 'quote_revised', 'declined'].includes(v.kind)
      && String(v.occurred_at ?? '') >= at)
    .sort((a, b) => String(a.occurred_at).localeCompare(String(b.occurred_at)))[0] ?? null;
}

/**
 * Working days since an email asking a broker for something, when that broker has still
 * not answered and nothing newer has gone to them; null when no follow-up is due.
 *
 * A request for a quote is answered by the quote. Three emails are asked of a broker whose quote is
 * already in (owner, Dec 2 2026), and each is answered by what it asked for: the questions on a quote
 * by an answer recorded on its review, a corrected binder by the binder checked again, the chance to
 * beat a cheaper quote by their revised quote or their word that they can't. Any reply recorded on the
 * email answers it too.
 */
export const ASKED_OF_A_QUOTE = ['quote_questions', 'bind_correction', 'match_invitation'];
export function followUpDue(e: any, q: any, all: any[], today = todayNY(), events: any[] = [], cycle: any = null): number | null {
  if (!q) return null;
  // Nothing is chased on a finished renewal (owner's reviewers, Dec 2 2026: they read "waiting" forever).
  if (cycle && (cycle.closed_at || cycle.stage === 'abandoned')) return null;
  const at = (x: any) => String(x.sent_at ?? x.created_at ?? '');
  if (ASKED_OF_A_QUOTE.includes(e.kind)) {
    // A quote out of the running is not chased: declined, or another one chosen.
    if (['declined', 'no_market', 'withdrawn'].includes(q.status)) return null;
    if (e.kind === 'quote_questions' && cycle?.chosen_quote_id && cycle.chosen_quote_id !== q.id) return null;
    // The chance to beat, settled by hand ("They can't beat it", or ticked).
    if (e.kind === 'match_invitation' && (cycle?.renewal_tasks ?? []).some((t: any) => t.sort === 100 && t.done_at)) return null;
    if (e.kind === 'quote_questions' && (q.quote_review_answers ?? [])
      .some((a: any) => a.outcome !== 'open' && String(a.answered_at ?? '') > at(e))) return null;
    if (e.kind === 'bind_correction' && [q.bind_checked_at, q.policy_checked_at]
      .some((t) => t && String(t) > at(e))) return null;
  } else {
    if (q.status !== 'requested') return null;
    if (!['shop_request', 'new_broker_request', 'reminder', 'other'].includes(e.kind)) return null;
  }
  if (all.some((x) => x.quote_id === e.quote_id && at(x) > at(e))) return null;
  if (replyTo(e, events)) return null;
  const d = new Date(`${at(e).slice(0, 10)}T00:00:00Z`);
  const to = new Date(`${today}T00:00:00Z`);
  let n = 0;
  while (d < to) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) n++;
  }
  return n >= 3 ? n : null;
}

/** How a step is drawn, on the renewal's step map and in the Renewals list alike. */
export function stepMark(s: FlowStep, currentKey: StepKey): 'done' | 'now' | 'attention' | 'todo' {
  if (s.status === 'done') return 'done';
  if (s.status === 'now' && s.key === currentKey) return 'now';
  if (s.waiting) return 'attention';
  return 'todo';
}

/** The rated quotes, best first. */
export function rateQuotes(quotes: any[], toInput: (q: any) => any,
  incumbentPremium: number | null, settings: Settings) {
  const rank = (v: string) => ['better', 'incumbent', 'like_for_like',
    'incomplete', 'worse', 'unacceptable'].indexOf(v);
  return quotes
    .map((q) => ({ q, a: assess(toInput(q), incumbentPremium, settings) }))
    .sort((x, y) => rank(x.a.verdict) - rank(y.a.verdict)
      || (x.q.premium ?? 1e12) - (y.q.premium ?? 1e12));
}

/** The quotes a side-by-side covers: everything received with a price, at most six. */
export const sideBySideQuotes = (quotes: any[]) => quotes
  .filter((q) => RECEIVED.includes(q.status) && q.premium != null)
  .sort((a, b) => Number(!!b.is_incumbent) - Number(!!a.is_incumbent)
    || Number(a.premium) - Number(b.premium))
  .slice(0, 6);

/**
 * What the side-by-side was made from, in a form the page can work out too, so it
 * knows when a quote, a price or a document has changed since and it is out of date.
 */
export const sideBySideSig = (quotes: any[]) => sideBySideQuotes(quotes)
  .map((q) => `${q.id}:${Number(q.premium)}:${(q.quote_documents ?? []).length}`)
  .sort().join('|');

/** A quote's name: the carrier, and the broker it came through — "Travelers via Safeside". */
export function quoteTitle(q: any) {
  const broker = q?.brokerages?.name ?? 'Unnamed broker';
  // A split can be with a different carrier for each policy (owner, Dec 10 2026): "Travelers and Hanover via Safeside".
  const carrier = quoteCarriers(q).join(' and ');
  return carrier ? `${carrier} via ${broker}` : broker;
}
