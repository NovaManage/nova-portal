/**
 * The renewal rules, in one place.
 *
 * Nova does not change broker for a small saving — the relationship is worth
 * something — so a challenger has to clear a hurdle that scales with premium.
 * Everything here is pure so it can be reasoned about and tested without a
 * database.
 */

/** One rung of the switching hurdle. The last band has upTo null. */
export type HurdleBand = { upTo: number | null; pct: number };

export type Settings = {
  days_before_start: number;
  days_incumbent_due: number;
  days_others_due: number;
  business_days_only: boolean;
  hurdle_bands: HurdleBand[];
};

export const DEFAULTS: Settings = {
  days_before_start: 40,
  days_incumbent_due: 21,
  days_others_due: 7,
  business_days_only: true,
  hurdle_bands: [
    { upTo: 20000, pct: 10 },
    { upTo: 50000, pct: 8 },
    { upTo: null,  pct: 5 },
  ],
};

/* ------------------------------------------------------------------- dates */

const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;

/** Steps back to Friday when a date lands on a weekend. */
export function toBusinessDay(d: Date): Date {
  const out = new Date(d);
  while (isWeekend(out)) out.setUTCDate(out.getUTCDate() - 1);
  return out;
}

export function daysBefore(expiration: string, days: number, businessOnly = true): string {
  const d = new Date(`${expiration}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return (businessOnly ? toBusinessDay(d) : d).toISOString().slice(0, 10);
}

/** The three dates that drive the process for one policy. */
export function milestones(expiration: string, s: Settings) {
  return {
    start:        daysBefore(expiration, s.days_before_start, s.business_days_only),
    incumbentDue: daysBefore(expiration, s.days_incumbent_due, s.business_days_only),
    othersDue:    daysBefore(expiration, s.days_others_due, s.business_days_only),
  };
}

/* ----------------------------------------------------------------- hurdles */

/** Bands in order, with the open-ended one last whatever order they arrive in. */
export function orderedBands(s: Settings): HurdleBand[] {
  const bands = (s.hurdle_bands ?? DEFAULTS.hurdle_bands).filter(Boolean);
  const bounded = bands.filter((b) => b.upTo != null)
    .sort((a, b) => (a.upTo as number) - (b.upTo as number));
  const open = bands.filter((b) => b.upTo == null);
  return [...bounded, ...(open.length ? [open[open.length - 1]] : [])];
}

/** How much cheaper a challenger must be before Nova would move. */
export function hurdlePct(incumbentPremium: number, s: Settings): number {
  const bands = orderedBands(s);
  for (const b of bands) {
    if (b.upTo != null && incumbentPremium <= b.upTo) return b.pct;
  }
  const last = bands[bands.length - 1];
  return last?.pct ?? 0;
}

/** The band a premium falls in, described for a person. */
export function hurdleBand(incumbentPremium: number, s: Settings): string {
  const bands = orderedBands(s);
  let lower = 0;
  for (const b of bands) {
    if (b.upTo == null) return `above ${lower.toLocaleString()}`;
    if (incumbentPremium <= b.upTo) {
      return lower === 0
        ? `up to ${b.upTo.toLocaleString()}`
        : `${lower.toLocaleString()}–${b.upTo.toLocaleString()}`;
    }
    lower = b.upTo;
  }
  return `above ${lower.toLocaleString()}`;
}

/** Label for a band in a list, given the one before it. */
export function bandLabel(band: HurdleBand, previous: HurdleBand | undefined): string {
  const from = previous?.upTo ?? 0;
  if (band.upTo == null) return `Above ${from.toLocaleString()}`;
  return from === 0
    ? `Up to ${band.upTo.toLocaleString()}`
    : `${from.toLocaleString()} – ${band.upTo.toLocaleString()}`;
}

/* ---------------------------------------------------------------- verdicts */

export type Verdict =
  | 'unacceptable'   // fails a hard rule; price is irrelevant
  | 'worse'          // costs more, or narrower cover for no saving
  | 'like_for_like'  // cheaper, but not enough to justify moving
  | 'better'         // clears the hurdle on equivalent or broader cover
  | 'incumbent'      // this is what we hold today
  | 'incomplete';    // not enough recorded to judge

export type QuoteInput = {
  isIncumbent: boolean;
  /**
   * Offered by the current broker on another carrier. Taking it does not move
   * broker, so the switching hurdle — which exists to keep a broker relationship
   * — does not apply; a cheaper price on the same cover is simply better.
   */
  sameBroker?: boolean;
  status: string;
  premium: number | null;
  coverage: 'broader' | 'equivalent' | 'narrower' | 'unknown';
  additionalInsured: boolean | null;
  /** Exclusions present on this quote, with Nova's stance on each. */
  exclusions: { id?: string; name: string; stance: 'never' | 'prefer_not' | 'acceptable' }[];
  /** Sub-limits offered against the minimum Nova wants. */
  sublimits: { id?: string; name: string; amount: number | null; minimum: number | null }[];
  /** Nova's standards for this kind of policy, and whether the quote meets each. */
  standards?: { id?: string; name: string; severity: 'must' | 'want';
                status: 'met' | 'not_met' | 'not_stated' | null }[];
  /**
   * Whether a person has confirmed with the broker that the exclusions recorded are all of them.
   * Every quote is read for its exclusions; one that states none, or may leave some out, is not
   * relied on until the broker confirms (owner, Nov 25 2026). Left out, it is not judged.
   */
  exclusionsConfirmed?: boolean;
  /**
   * The broker's answers to the quote's review, by point key (lib/renewal-review answeredKeys: only those given
   * to the point as it reads now), not counting "still open" (owner, Dec 2 2026). A point to confirm that is
   * answered is no longer a warning; a hard rule we accept as it is, with a reason, stops ruling the quote out
   * and stays as a warning that says it was accepted. Nothing else lifts a hard rule.
   */
  answered?: Record<string, 'confirmed' | 'corrected' | 'accepted'>;
};

export type Assessment = {
  verdict: Verdict;
  savingAmount: number | null;
  savingPct: number | null;
  hurdlePct: number;
  clearsHurdle: boolean;
  blockers: string[];   // hard failures
  warnings: string[];   // worth knowing, not disqualifying
};

export function assess(
  quote: QuoteInput,
  incumbentPremium: number | null,
  s: Settings,
): Assessment {
  const blockers: string[] = [];
  const warnings: string[] = [];
  // The same keys as the review's points (lib/renewal-review): its id, or its name without one.
  const key = (kind: string, x: { id?: string; name: string }) => `${kind}:${x.id ?? x.name.toLowerCase()}`;
  const ans = (k: string) => quote.answered?.[k] ?? null;
  /** A hard rule broken: out, unless we accepted it with a reason; then a warning that says so. The broker
      confirming it is so, or a correction that leaves it so, does not make it acceptable. */
  const hard = (k: string, text: string) => {
    if (ans(k) === 'accepted') warnings.push(`${text} (accepted)`);
    else blockers.push(text);
  };
  /** Something to confirm: gone once the broker has answered it. */
  const soft = (k: string, text: string) => { if (!ans(k)) warnings.push(text); };

  // Hard rules first. A quote that breaks one of these is not cheap, it is out.
  for (const e of quote.exclusions) {
    if (e.stance === 'never') hard(key('excl', e), `Excludes ${e.name.toLowerCase()}`);
    else if (e.stance === 'prefer_not') soft(key('excl', e), `Excludes ${e.name.toLowerCase()}`);
  }
  if (quote.additionalInsured === false) {
    hard('ai', 'Nova Realty Management not named as additional insured');
  } else if (quote.additionalInsured === null) {
    soft('ai', 'Additional insured not confirmed');
  }
  if (quote.coverage === 'narrower') hard('cover', 'Narrower coverage than we hold');
  if (quote.coverage === 'unknown') soft('cover', 'Coverage not yet compared');

  for (const sl of quote.sublimits) {
    if (sl.minimum == null) continue;
    if (sl.amount == null) soft(key('sub', sl), `${sl.name} sub-limit not stated`);
    else if (sl.amount < sl.minimum) {
      soft(key('sub', sl), `${sl.name} sub-limit below what we ask`);
    }
  }

  for (const st of quote.standards ?? []) {
    if (st.status === 'met') continue;
    if (st.status === 'not_met') {
      if (st.severity === 'must') hard(key('std', st), `Does not meet: ${st.name}`);
      else soft(key('std', st), `Does not meet: ${st.name}`);
    } else {
      soft(key('std', st), `${st.name} not confirmed`);
    }
  }

  const quoted = quote.premium != null && ['received', 'revised'].includes(quote.status);
  if (quoted && quote.exclusionsConfirmed === false) {
    warnings.push(exclusionsWarning(quote.exclusions.length));
  }

  const pct = quote.sameBroker ? 0 : hurdlePct(incumbentPremium ?? quote.premium ?? 0, s);

  if (quote.isIncumbent) {
    return { verdict: 'incumbent', savingAmount: null, savingPct: null,
             hurdlePct: pct, clearsHurdle: false, blockers, warnings };
  }
  if (quote.premium == null || incumbentPremium == null
      || ['requested', 'declined', 'no_market', 'withdrawn'].includes(quote.status)) {
    return { verdict: 'incomplete', savingAmount: null, savingPct: null,
             hurdlePct: pct, clearsHurdle: false, blockers, warnings };
  }

  const savingAmount = incumbentPremium - quote.premium;
  const savingPct = (savingAmount / incumbentPremium) * 100;
  const clearsHurdle = savingPct >= pct;

  if (blockers.length) {
    return { verdict: 'unacceptable', savingAmount, savingPct, hurdlePct: pct,
             clearsHurdle, blockers, warnings };
  }
  if (savingAmount <= 0) {
    return { verdict: 'worse', savingAmount, savingPct, hurdlePct: pct,
             clearsHurdle: false, blockers, warnings };
  }
  return {
    verdict: clearsHurdle ? 'better' : 'like_for_like',
    savingAmount, savingPct, hurdlePct: pct, clearsHurdle, blockers, warnings,
  };
}

/** What a quote whose exclusions are not yet confirmed says, with none or some recorded. */
export function exclusionsWarning(recorded: number): string {
  return recorded === 0
    ? 'No exclusions stated — confirm with the broker'
    : 'Exclusions not confirmed with the broker as complete';
}

/**
 * The exclusions to ask a broker about: the ones the quote shows, to confirm there are no
 * others, and every one on Nova's list the quote says nothing about, to confirm it is not
 * excluded. Nova's list is the one for this kind of policy.
 */
export function exclusionQuestions(found: string[], novaList: { name: string; stance: string }[]): string[] {
  const has = new Set(found.map((x) => x.toLowerCase()));
  const silent = novaList.filter((e) => e.stance !== 'acceptable' && !has.has(e.name.toLowerCase()));
  const out: string[] = [];
  out.push(found.length
    ? `The quote shows these exclusions: ${found.join('; ')}. Please confirm these are all of them, with the form numbers.`
    : 'The quote does not state any exclusions. Please list every exclusion that will be on the policy, with the form numbers, or confirm in writing that there are none.');
  for (const e of silent) out.push(`Please confirm the policy does not exclude ${e.name.toLowerCase()}.`);
  return out;
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  better:       'Worth moving',
  like_for_like:'Cheaper, but not enough',
  worse:        'Costs more',
  unacceptable: 'Not acceptable',
  incumbent:    'Incumbent',
  incomplete:   'Not enough recorded',
};

export const VERDICT_CHIP: Record<Verdict, string> = {
  better: 'ok', like_for_like: 'warn', worse: 'stop',
  unacceptable: 'stop', incumbent: 'info', incomplete: 'mute',
};

export const STAGE_LABEL: Record<string, string> = {
  not_started:           'Not started',
  incumbent_shopping:    'Incumbent shopping',
  incumbent_quoted:      'Incumbent quoted',
  market_list_requested: 'Market list requested',
  others_shopping:       'Other brokers shopping',
  others_quoted:         'Other brokers quoted',
  incumbent_matching:    'Incumbent matching',
  decided:               'Decided',
  bound:                 'Bound',
  binder_received:       'Binder received',
  policy_received:       'Policy received',
  abandoned:             'Abandoned',
};

export const STAGE_ORDER = Object.keys(STAGE_LABEL);


/* --------------------------------------------------- coverage, derived */

export type CoverageInput = {
  exclusions: { id: string; stance: string }[];
  sublimits: { id: string; amount: number | null }[];
};

/**
 * Works out whether a quote is broader, equivalent or narrower than the
 * incumbent, by comparing what each carries rather than asking someone to
 * decide. Returns the reasoning, because a verdict without it is not worth
 * much when money turns on it.
 */
export function deriveCoverage(
  quote: CoverageInput,
  incumbent: CoverageInput | null,
): { verdict: 'broader' | 'equivalent' | 'narrower' | 'unknown'; reasons: string[] } {
  if (!incumbent) {
    return { verdict: 'unknown',
      reasons: ['Nothing recorded for the incumbent to compare against.'] };
  }

  const reasons: string[] = [];
  const theirs = new Set(quote.exclusions.map((e) => e.id));
  const ours = new Set(incumbent.exclusions.map((e) => e.id));

  const extra = [...theirs].filter((id) => !ours.has(id));
  const dropped = [...ours].filter((id) => !theirs.has(id));

  const worseSublimits: string[] = [];
  const betterSublimits: string[] = [];
  for (const sl of quote.sublimits) {
    const mine = incumbent.sublimits.find((x) => x.id === sl.id);
    if (!mine || mine.amount == null || sl.amount == null) continue;
    if (sl.amount < mine.amount) worseSublimits.push(sl.id);
    else if (sl.amount > mine.amount) betterSublimits.push(sl.id);
  }

  if (extra.length) reasons.push(`${extra.length} exclusion(s) we do not have today`);
  if (dropped.length) reasons.push(`${dropped.length} exclusion(s) removed`);
  if (worseSublimits.length) reasons.push(`${worseSublimits.length} sub-limit(s) lower`);
  if (betterSublimits.length) reasons.push(`${betterSublimits.length} sub-limit(s) higher`);

  const worse = extra.length > 0 || worseSublimits.length > 0;
  const better = dropped.length > 0 || betterSublimits.length > 0;

  if (worse) return { verdict: 'narrower', reasons };
  if (better) return { verdict: 'broader', reasons };
  return { verdict: 'equivalent', reasons: reasons.length ? reasons : ['Nothing differs.'] };
}


/* ------------------------------------------------- standards by policy type */

/**
 * Whether an exclusion, sub-limit or standard belongs on a kind of policy. Each
 * carries the policy types it applies to; one with none listed applies to all,
 * so nothing added before the split by type disappears from a quote.
 */
export function appliesTo(row: { policy_type_ids?: string[] | null },
  policyTypeId: string | null | undefined): boolean {
  const ids = row.policy_type_ids ?? [];
  return !ids.length || !policyTypeId || ids.includes(policyTypeId);
}

export const SEVERITY_LABEL: Record<string, string> = {
  must: 'Required', want: 'Preferred',
};

export const STANDARD_STATUS_LABEL: Record<string, string> = {
  met: 'Meets it', not_met: 'Does not', not_stated: 'Not stated',
};
