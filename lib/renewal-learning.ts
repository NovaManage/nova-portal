/**
 * What Nova's renewals show about how it chooses and what it accepts (owner, Dec 2 2026: "something
 * that learns from all renewals about how we approve, what we approve, what we're looking for, what our
 * standards are and if anything needs changing or added or edited").
 *
 * Two uses, both from what people record in the portal:
 *   - on each quote's review, what was answered before on the same point ("accepted 3 of 4 times, last:
 *     the carrier won't go higher"), so the office sees its own past decisions where it makes the next;
 *   - on Setup › Our standards, the facts across every renewal (how often the cheapest or the current
 *     broker was chosen, which standards, sub-limits and exclusions are accepted short of what we ask)
 *     and the changes to our standards they point to. The rules here find the clear ones; Claude reads the
 *     same facts and the reasons people gave, and adds what the rules can't see (lib/renewal-learning-run.ts).
 *     Nothing changes our standards until a person applies it.
 *
 * Pure, tested without a database (npm run test:renewal). No premium in dollars goes into the facts given
 * to Claude: price moves are percentages (AI prompts never carry a policy's own premium).
 */

import { pastKey, type PastAnswers, type ReviewOutcome } from '@/lib/renewal-review';
import { fmtMoney } from '@/components/ui/format';

export type AnswerRow = { quote_id: string; point_key: string; outcome: ReviewOutcome; note: string | null; answered_at: string | null };

/** The answers given before, by the key a point is counted under, leaving out the quotes named (this renewal's). */
export function pastAnswers(rows: AnswerRow[], leaveOut: Set<string> = new Set()): Record<string, PastAnswers> {
  const out: Record<string, PastAnswers & { lastAt: string }> = {};
  for (const r of rows) {
    if (leaveOut.has(r.quote_id) || r.outcome === 'open') continue;
    const k = pastKey(r.point_key);
    const p = out[k] ?? (out[k] = { confirmed: 0, corrected: 0, accepted: 0, lastNote: null, lastAt: '' });
    p[r.outcome] += 1;
    const at = r.answered_at ?? '';
    if (r.note && at >= p.lastAt) { p.lastNote = r.note; p.lastAt = at; }
  }
  return Object.fromEntries(Object.entries(out).map(([k, { lastAt: _, ...p }]) => [k, p]));
}

/* ---------------------------------------------------------------- the facts across renewals */

export type LearnQuote = {
  id: string; is_incumbent: boolean; status: string; price: number | null; carrier_changed: boolean;
  standards: { id: string; status: string | null }[];
  sublimits: { id: string; amount: number | null }[];
  exclusions: string[];
  additional_insured: boolean | null; coverage: string | null;
  answers: { point_key: string; outcome: ReviewOutcome; note: string | null }[];
  bind_problems: { item: string; note: string | null }[];
};
export type LearnCycle = {
  id: string; policy_type: string | null;
  /** The kind of policy renewed, so a standard is counted only on quotes for the kinds it applies to. */
  policy_type_id?: string | null; closed: boolean; abandoned: boolean;
  expiring_premium: number | null; chosen_id: string | null; decision_note: string | null;
  quotes: LearnQuote[];
};
/** Each with the kinds of policy it applies to (none: every kind), as on the renewal page (lib/renewal appliesTo). */
export type Ours = {
  standards: { id: string; name: string; severity: string; requirement?: string | null; policy_type_ids?: string[] | null }[];
  sublimits: { id: string; name: string; minimum_amount: number | null; policy_type_ids?: string[] | null }[];
  exclusions: { id: string; name: string; stance: string; policy_type_ids?: string[] | null }[];
};

export type Suggestion = {
  id: string;
  kind: 'standard' | 'sublimit' | 'exclusion' | 'process';
  action: 'add' | 'change' | 'remove' | 'note';
  target_id: string | null;
  name: string;
  /** What it would become: { severity } for a standard, { minimum_amount } for a sub-limit, { stance } for an
      exclusion; a new one also carries { requirement } or its name. */
  proposed: Record<string, any> | null;
  why: string;
  evidence: string;
  source: 'rules' | 'claude';
  status?: 'open' | 'applied' | 'dismissed';
};

export type Facts = {
  renewals: number; decided: number; quotes: number;
  cheapestChosen: number; incumbentKept: number; carrierChanged: number;
  /** Premium change of each decided renewal against what it cost, in percent (no dollars). */
  changes: number[];
  /** Counted here, not left to Claude (it once counted 8 falls in 7): how many fell, rose or stayed, and the median. */
  changeCounts: { fell: number; rose: number; same: number; median: number | null };
  reasons: string[];
  standards: { id: string; name: string; severity: string; notShown: number; notMet: number; chosenNotMet: number; acceptedNotes: string[] }[];
  sublimits: { id: string; name: string; minimum: number | null; below: number; chosenBelow: number; chosenAmounts: number[]; notStated: number }[];
  exclusions: { id: string; name: string; stance: string; seen: number; onChosen: number; acceptedNotes: string[] }[];
  answers: { key: string; confirmed: number; corrected: number; accepted: number; notes: string[] }[];
  bindProblems: { item: string; count: number; notes: string[] }[];
};

const pct = (a: number, b: number) => Math.round(((a - b) / b) * 1000) / 10;

export function learnFacts(cycles: LearnCycle[], ours: Ours): Facts {
  const decided = cycles.filter((c) => c.chosen_id && !c.abandoned);
  const chosenOf = (c: LearnCycle) => c.quotes.find((q) => q.id === c.chosen_id) ?? null;
  const priced = (c: LearnCycle) => c.quotes.filter((q) => ['received', 'revised'].includes(q.status) && q.price != null);
  const all = cycles.flatMap((c) => c.quotes.filter((q) => ['received', 'revised'].includes(q.status)));
  const chosen = decided.map(chosenOf).filter(Boolean) as LearnQuote[];
  /* A property-only standard is not "not shown" on a liability quote (owner's reviewers, Dec 2 2026): each item
     is counted only on quotes for the kinds of policy it applies to. */
  const typeOf = new Map<string, string | null>(cycles.flatMap((c) => c.quotes.map((q) => [q.id, c.policy_type_id ?? null] as [string, string | null])));
  const fits = (item: { policy_type_ids?: string[] | null }) => (q: LearnQuote) => {
    const ids = item.policy_type_ids ?? [];
    const t = typeOf.get(q.id) ?? null;
    return !ids.length || (t != null && ids.includes(t));
  };
  const acceptedNote = (q: LearnQuote, key: string) =>
    q.answers.filter((a) => a.point_key === key && a.outcome === 'accepted' && a.note).map((a) => a.note as string);

  const f: Facts = {
    renewals: cycles.length, decided: decided.length, quotes: all.length,
    cheapestChosen: decided.filter((c) => {
      const ch = chosenOf(c); const ps = priced(c);
      return ch?.price != null && ps.length > 1 && ps.every((q) => (q.price as number) >= (ch.price as number));
    }).length,
    incumbentKept: decided.filter((c) => chosenOf(c)?.is_incumbent).length,
    carrierChanged: decided.filter((c) => chosenOf(c)?.carrier_changed).length,
    changes: decided.map((c) => { const ch = chosenOf(c); return ch?.price != null && c.expiring_premium ? pct(ch.price, c.expiring_premium) : null; })
      .filter((x): x is number => x != null),
    changeCounts: { fell: 0, rose: 0, same: 0, median: null },
    reasons: decided.map((c) => c.decision_note).filter((x): x is string => !!x && !!x.trim()),
    standards: ours.standards.map((s) => { const on = all.filter(fits(s)); const ch = chosen.filter(fits(s)); return {
      id: s.id, name: s.name, severity: s.severity,
      notShown: on.filter((q) => (q.standards.find((x) => x.id === s.id)?.status ?? null) == null).length,
      notMet: on.filter((q) => q.standards.find((x) => x.id === s.id)?.status === 'not_met').length,
      chosenNotMet: ch.filter((q) => q.standards.find((x) => x.id === s.id)?.status === 'not_met').length,
      acceptedNotes: on.flatMap((q) => acceptedNote(q, `std:${s.id}`)),
    }; }),
    sublimits: ours.sublimits.map((s) => {
      const all2 = all.filter(fits(s)); const chosen2 = chosen.filter(fits(s));
      const min = s.minimum_amount;
      const amt = (q: LearnQuote) => q.sublimits.find((x) => x.id === s.id)?.amount ?? null;
      const below = (q: LearnQuote) => min != null && amt(q) != null && (amt(q) as number) < min;
      return {
        id: s.id, name: s.name, minimum: min,
        below: all2.filter(below).length,
        chosenBelow: chosen2.filter(below).length,
        chosenAmounts: chosen2.filter(below).map((q) => amt(q) as number),
        notStated: all2.filter((q) => amt(q) == null).length,
      };
    }),
    exclusions: ours.exclusions.map((e) => ({
      id: e.id, name: e.name, stance: e.stance,
      seen: all.filter(fits(e)).filter((q) => q.exclusions.includes(e.id)).length,
      onChosen: chosen.filter(fits(e)).filter((q) => q.exclusions.includes(e.id)).length,
      acceptedNotes: all.filter(fits(e)).flatMap((q) => acceptedNote(q, `excl:${e.id}`)),
    })),
    answers: [],
    bindProblems: [],
  };

  const sorted = [...f.changes].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  f.changeCounts = { fell: f.changes.filter((x) => x < 0).length, rose: f.changes.filter((x) => x > 0).length,
    same: f.changes.filter((x) => x === 0).length,
    median: !sorted.length ? null : sorted.length % 2 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10 };

  const byKey = new Map<string, { confirmed: number; corrected: number; accepted: number; notes: string[] }>();
  for (const q of all) for (const a of q.answers) {
    if (a.outcome === 'open') continue;
    const k = pastKey(a.point_key);
    const v = byKey.get(k) ?? { confirmed: 0, corrected: 0, accepted: 0, notes: [] };
    v[a.outcome] += 1; if (a.note) v.notes.push(a.note);
    byKey.set(k, v);
  }
  f.answers = [...byKey.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => (b.accepted + b.corrected) - (a.accepted + a.corrected));

  const probs = new Map<string, { count: number; notes: string[] }>();
  for (const q of chosen) for (const p of q.bind_problems) {
    const v = probs.get(p.item) ?? { count: 0, notes: [] };
    v.count += 1; if (p.note) v.notes.push(p.note);
    probs.set(p.item, v);
  }
  f.bindProblems = [...probs.entries()].map(([item, v]) => ({ item, ...v })).sort((a, b) => b.count - a.count);
  return f;
}

const usd = (n: number) => fmtMoney(n, { whole: true });
const times = (n: number) => `${n} time${n === 1 ? '' : 's'}`;

/**
 * The changes the facts plainly point to. Kept to what is clear: a requirement we keep choosing quotes
 * short of is either set too high or not being held to, and either way someone should decide which.
 * Twice is the least that is a pattern rather than one hard year.
 */
export function ruleSuggestions(f: Facts): Suggestion[] {
  const out: Suggestion[] = [];
  for (const s of f.standards) {
    if (s.severity === 'must' && s.chosenNotMet >= 2) {
      out.push({ id: `rule:std:${s.id}`, kind: 'standard', action: 'change', target_id: s.id, name: s.name,
        proposed: { severity: 'want' }, source: 'rules',
        why: `It is a must, but we chose quotes that did not meet it ${times(s.chosenNotMet)}. Either it is not a must, or those choices should not have been made.`,
        evidence: s.acceptedNotes.length ? `Reasons given: ${s.acceptedNotes.slice(0, 3).map((n) => `“${n}”`).join('; ')}` : 'No reason was recorded.' });
    } else if (s.notShown >= 3 && s.notShown >= f.quotes / 2) {
      out.push({ id: `rule:stdask:${s.id}`, kind: 'process', action: 'note', target_id: s.id, name: s.name, proposed: null, source: 'rules',
        why: `Quotes rarely show it: ${s.notShown} of ${f.quotes} did not. Ask for it in the first request to the brokers, not after the quote arrives.`,
        evidence: `${s.notShown} quotes did not say.` });
    }
  }
  for (const s of f.sublimits) {
    if (s.minimum != null && s.chosenBelow >= 2) {
      const lowest = Math.min(...s.chosenAmounts);
      out.push({ id: `rule:sub:${s.id}`, kind: 'sublimit', action: 'change', target_id: s.id, name: s.name,
        proposed: { minimum_amount: lowest }, source: 'rules',
        why: `We ask for ${usd(s.minimum)}, but chose quotes below it ${times(s.chosenBelow)} (as low as ${usd(lowest)}). The minimum we actually hold to is lower than the one written down.`,
        evidence: `Chosen at ${s.chosenAmounts.map(usd).join(', ')}.` });
    }
  }
  for (const e of f.exclusions) {
    if (e.stance === 'never' && e.onChosen >= 1) {
      out.push({ id: `rule:excl:${e.id}`, kind: 'exclusion', action: 'change', target_id: e.id, name: e.name,
        proposed: { stance: 'prefer_not' }, source: 'rules',
        why: `We say we never accept it, but chose a quote with it ${times(e.onChosen)}.`,
        evidence: e.acceptedNotes.length ? `Reasons given: ${e.acceptedNotes.slice(0, 3).map((n) => `“${n}”`).join('; ')}` : 'No reason was recorded.' });
    }
  }
  for (const b of f.bindProblems) {
    if (b.count >= 2) {
      out.push({ id: `rule:bind:${b.item.toLowerCase()}`, kind: 'process', action: 'note', target_id: null, name: b.item, proposed: null, source: 'rules',
        why: `The binder differed from the quote on this ${times(b.count)}. Ask the broker to confirm it in the bind instruction.`,
        evidence: b.notes.length ? b.notes.slice(0, 3).map((n) => `“${n}”`).join('; ') : 'Accepted without a note.' });
    }
  }
  return out;
}

/** Claude's suggestions next to the rules': a rule's suggestion on the same item wins, being the plainer evidence. */
export function mergeSuggestions(rules: Suggestion[], claude: Suggestion[]): Suggestion[] {
  const seen = new Set(rules.map((s) => `${s.kind}:${s.target_id ?? s.name.toLowerCase()}`));
  /* A note on how we work is the same note when it names the same thing the rule's does ("Ask brokers to state
     Ordinance or law Coverage A" and the rule's "Ordinance or law — Coverage A"): seen on a real model's run. */
  const plain = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const ruleNotes = rules.filter((s) => s.kind === 'process').map((s) => plain(s.name)).filter((n) => n.length >= 6);
  const sameNote = (s: Suggestion) => s.kind === 'process' && ruleNotes.some((n) => plain(s.name).includes(n));
  return [...rules, ...claude.filter((s) => !seen.has(`${s.kind}:${s.target_id ?? s.name.toLowerCase()}`) && !sameNote(s))]
    .map((s) => ({ ...s, status: s.status ?? 'open' }));
}
