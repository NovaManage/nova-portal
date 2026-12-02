/**
 * A short written position on a renewal.
 *
 * The portal already shows every fact: the quotes, the hurdle, the roadmap,
 * the emails. What it cannot do is say where the thing stands in a paragraph
 * someone can read on a Monday morning — which quote is in front, what is
 * holding it up, and what the next move is.
 *
 * The brief is written from facts the portal computes. Every figure, every
 * percentage and every date is worked out in code and handed over; the model
 * is asked for the words, not the arithmetic. It is also kept away from the
 * decision itself: it names what the decision turns on, and leaves the
 * decision to the office.
 */

import { ask, type AskResult, type Db } from '@/lib/ai';

export const BRIEF_VERSION = 3;

export type Brief = {
  /** Two or three sentences: where this renewal stands today. */
  position: string;
  /** What is holding it up, each in a line. */
  outstanding: string[];
  /** The next moves, in the order they would be made. */
  next_steps: string[];
  /** The choice in front of the office, and what it turns on. Not a verdict. */
  decision_point: string;
  /** What would be easy to miss. */
  watch_outs: string[];
};

const text = (description: string) => ({ type: 'string', description });
const list = (description: string) => ({
  type: 'array', description, items: { type: 'string' },
});

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['position', 'outstanding', 'next_steps', 'decision_point', 'watch_outs'],
  properties: {
    position: text('Two or three sentences on where this renewal stands. Plain, '
      + 'specific, no adjectives.'),
    outstanding: list('What is holding it up. Empty when nothing is.'),
    next_steps: list('The next moves in the order they would be made, each naming who '
      + 'it is with — the broker, the carrier, or the office.'),
    decision_point: text('The choice in front of the office and what it turns on. '
      + 'Where there is nothing to decide yet, say what has to arrive before there is.'),
    watch_outs: list('What would be easy to miss. Empty when there is nothing.'),
  },
};

const SYSTEM = `You write a short brief on one insurance renewal for the landlord's
own office, from facts the portal has already worked out.

Rules:

1. Use only the facts given. Never add a figure, a date or a term that is not in them.
   Where something is unknown, say it is unknown — that is usually the most useful
   line in the brief.
2. Do no arithmetic. Premium differences, percentages, hurdles and day counts are
   already computed; quote them as given.
3. Do not decide. You may say what the decision turns on and what would settle it.
   Never say to bind, to accept, to decline, or to move broker.
4. Write the way a careful office manager writes a note to a colleague: short
   sentences, no throat-clearing, no "it is important to note", no adjectives that
   add nothing. Name people and companies as the facts name them.
5. Where a renewal is bound and only paperwork is outstanding, say so plainly and
   keep the brief to what is still missing. A quiet renewal deserves two lines.
6. "[rest of note omitted]" marks where the portal shortened a long note to fit. It is
   not part of the facts: never mention it, and never report a sentence as cut off,
   unfinished or unknown because of it.
7. A quote's "documents attached" line is current. Notes can be older: where a note
   says a quote or document has not arrived but a document is attached, the document
   is there — never repeat the note's claim.
8. A quote marked as the current broker on another carrier does not change broker;
   never apply the switching hurdle to it.`;

export async function writeBrief(input: {
  facts: string;
  db?: Db;
  ref?: { table: string; id: string | null };
}): Promise<AskResult<Brief>> {
  const res = await ask<any>({
    purpose: 'renewal_brief',
    system: SYSTEM,
    content: [{ type: 'text', text: input.facts }],
    schema: SCHEMA,
    maxTokens: 2000,
    effort: 'low',
    db: input.db,
    ref: input.ref,
  });

  const r = res.data ?? {};
  return {
    ...res,
    data: {
      position: String(r.position ?? '').trim(),
      outstanding: (r.outstanding ?? []).filter(Boolean),
      next_steps: (r.next_steps ?? []).filter(Boolean),
      decision_point: String(r.decision_point ?? '').trim(),
      watch_outs: (r.watch_outs ?? []).filter(Boolean),
    },
  };
}
