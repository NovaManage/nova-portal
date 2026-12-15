/**
 * One vocabulary of what a state means, everywhere in the portal (portal consistency sweep B6,
 * Dec 15 2026; docs/portal-consistency-plan.md). Each module keeps its own words ("Served",
 * "Waiting for the approver", "Read") but says which of these meanings each one is, so the same
 * meaning always has the same colour, on every page and on Home.
 *
 *   open         nothing has happened yet; nobody is late           neutral
 *   in_progress  someone is working it                              info
 *   waiting      waiting on someone outside, or on a date           gold
 *   needs_you    the next move is ours                              warn
 *   blocked      can't go on until something is fixed               stop
 *   done         finished as hoped                                  ok
 *   cancelled    stopped on purpose; nothing more will happen       neutral
 *   failed       tried and did not work                             stop
 *
 * One spelling in shared text: "cancelled" (never "canceled"). Pure; drawn as a Badge with
 * `<Badge tone={stateTone(meaning)}>` or `<StateBadge>`-style code in a module.
 */
import type { Tone } from '@/components/ui/core';

export const MEANINGS = ['open', 'in_progress', 'waiting', 'needs_you', 'blocked', 'done', 'cancelled', 'failed'] as const;
export type Meaning = (typeof MEANINGS)[number];

export const MEANING: Record<Meaning, { label: string; tone: Tone; what: string }> = {
  open: { label: 'Open', tone: 'neutral', what: 'Nothing has happened yet, and nothing is late.' },
  in_progress: { label: 'In progress', tone: 'info', what: 'Someone is working it.' },
  waiting: { label: 'Waiting', tone: 'gold', what: 'Waiting on someone outside, or on a date.' },
  needs_you: { label: 'Needs you', tone: 'warn', what: 'The next move is ours.' },
  blocked: { label: 'Blocked', tone: 'stop', what: 'It can’t go on until something is fixed.' },
  done: { label: 'Done', tone: 'ok', what: 'Finished as hoped.' },
  cancelled: { label: 'Cancelled', tone: 'neutral', what: 'Stopped on purpose; nothing more will happen.' },
  failed: { label: 'Failed', tone: 'stop', what: 'Tried, and it did not work.' },
};

export const stateTone = (m: Meaning): Tone => MEANING[m].tone;

/** A module's own state: its key, the meaning it is, and the words it shows (the meaning's when left out). */
export type StateMap<K extends string> = Record<K, { meaning: Meaning; label?: string }>;

/**
 * A module's key to its meaning, label and tone. An unknown key is said as it is, as Open, so a new
 * state in the data never hides a row; a test in the module should cover every key it has.
 */
export function stateOf<K extends string>(map: StateMap<K>, key: string | null | undefined): { meaning: Meaning; label: string; tone: Tone } {
  const hit = key != null ? (map as Record<string, { meaning: Meaning; label?: string } | undefined>)[key] : undefined;
  if (!hit) {
    const words = String(key ?? '').replace(/_/g, ' ').trim();
    return { meaning: 'open', label: words ? words[0].toUpperCase() + words.slice(1) : MEANING.open.label, tone: MEANING.open.tone };
  }
  return { meaning: hit.meaning, label: hit.label ?? MEANING[hit.meaning].label, tone: MEANING[hit.meaning].tone };
}

/** "canceled" (American, from another system or older text) written the portal's one way. */
export const oneSpelling = (s: string): string => s.replace(/\bcancel(ed|ing)\b/gi, (w, end: string) =>
  (w[0] === 'C' ? 'C' : 'c') + 'ancel' + (end.toLowerCase() === 'ed' ? 'led' : 'ling'));
