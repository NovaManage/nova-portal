/**
 * Every quote on a renewal, side by side with the policy that expires.
 *
 * Holding each quote up on its own produced a paragraph and a dozen questions
 * per quote, mostly the same ones, and left the office to merge them. This is
 * one reading of the whole renewal: a two-sentence headline, a short table of
 * what actually differs, and one list of questions for each broker — the list
 * that goes into the email.
 *
 * As everywhere else, the model does no arithmetic and makes no decision: the
 * portal works out the prices and the rules, the model reads the documents.
 */

import { ask, type AskResult } from '@/lib/ai';
import type { QuoteReading } from '@/lib/ai-quote';

export const SIDE_BY_SIDE_VERSION = 1;

export type SideBySide = {
  /** Two sentences at most: what is on the table and what the choice turns on. */
  headline: string;
  rows: {
    item: string;
    today: string;
    offers: { quote_id: string; value: string; direction: 'better' | 'worse' | 'same' | 'unclear' }[];
  }[];
  /** One list per broker, merged across that broker's quotes, most important first. */
  ask: { brokerage_id: string; questions: string[] }[];
  standards: { quote_id: string; standard_id: string; status: 'met' | 'not_met' | 'not_stated'; evidence: string }[];
};

const text = (description: string) => ({ type: 'string', description });
const obj = (props: Record<string, unknown>) => ({
  type: 'object', additionalProperties: false, required: Object.keys(props), properties: props,
});
const oneOf = (values: string[], description: string) =>
  values.length ? { type: 'string', enum: values, description } : text(description);

const SYSTEM = `You set the quotes received for one insurance renewal side by side with the
policy that expires, for the landlord's own office. The person reading it is not an
insurance specialist and has a few minutes: keep it short and plain.

Rules:

1. Only what you were given. Where a document does not say, write "not stated"; never
   assume a policy carries something because most do.
2. No arithmetic and no recommendation. Prices and the switching rule are worked out by
   the portal and shown elsewhere. Do not say which quote to take.
3. The table holds only what differs or matters: building and other limits, deductibles,
   valuation, ordinance or law, loss of rents / business income, water or sewer backup,
   liability limits, exclusions, endorsements carried over (the lender's loss payee among
   them), additional insured. Leave out a line that is the same everywhere. At most 10
   rows, most important first. Values are a few words: "$11.1M", "not stated", "$5k
   (today $10k)".
4. direction is each offer against today's policy, from the insured's side.
5. Questions: one list per broker, merged across all of that broker's quotes, with no
   duplicates, at most 8, most important first. Each is one plain sentence the broker
   can answer in writing; name the carrier when a question is about one quote only.
6. A quote's attached documents are newer than any note that says a document has not
   arrived. Trust the documents and the attachment list over such notes.
7. A standard is "met" only where the document shows it.`;

export async function compareSideBySide(input: {
  expiring: { recorded: string; reading: QuoteReading | null };
  quotes: { id: string; brokerage_id: string; label: string; recorded: string;
    reading: QuoteReading | null }[];
  brokers: { id: string; name: string }[];
  standards: { id: string; name: string; requirement: string | null; severity: string }[];
  ref?: { table: string; id: string | null };
}): Promise<AskResult<SideBySide>> {
  const slim = (r: QuoteReading | null) => r
    ? JSON.stringify({ ...r, summary: undefined, not_stated: undefined })
    : 'not read — only what the portal records';
  const quoteIds = input.quotes.map((q) => q.id);

  const schema = obj({
    headline: text('Two short sentences: what is on the table and what the choice turns on. '
      + 'No recommendation, no figures the portal already shows.'),
    rows: {
      type: 'array',
      items: obj({
        item: text('What is compared, in two or three words.'),
        today: text('What the expiring policy has, in a few words; "not stated" where unknown.'),
        offers: { type: 'array', items: obj({
          quote_id: oneOf(quoteIds, 'Which quote.'),
          value: text('What this quote has, in a few words; "not stated" where silent.'),
          direction: { type: 'string', enum: ['better', 'worse', 'same', 'unclear'], description: '' },
        }) },
      }),
    },
    ask: { type: 'array', items: obj({
      brokerage_id: oneOf(input.brokers.map((b) => b.id), 'The broker to ask.'),
      questions: { type: 'array', items: { type: 'string' } },
    }) },
    standards: { type: 'array', items: obj({
      quote_id: oneOf(quoteIds, ''),
      standard_id: oneOf(input.standards.map((s) => s.id), ''),
      status: { type: 'string', enum: ['met', 'not_met', 'not_stated'], description: '' },
      evidence: text('Where the quote shows it, or what is missing, in one short line.'),
    }) },
  });

  const res = await ask<any>({
    purpose: 'renewal_side_by_side',
    system: SYSTEM,
    content: [{ type: 'text', text: [
      'TODAY’S POLICY (expiring)',
      `Recorded: ${input.expiring.recorded}`,
      `Read from its document: ${slim(input.expiring.reading)}`,
      '',
      'THE QUOTES (id — label)',
      ...input.quotes.flatMap((q) => [
        `- ${q.id} — ${q.label}`, `  Recorded: ${q.recorded}`, `  Read from its document: ${slim(q.reading)}`]),
      '',
      'THE BROKERS (id — name)',
      ...input.brokers.map((b) => `- ${b.id} — ${b.name}`),
      '',
      'NOVA’S STANDARDS FOR THIS KIND OF POLICY (id — name — requirement — required or preferred)',
      ...(input.standards.length
        ? input.standards.map((s) => `- ${s.id} — ${s.name} — ${s.requirement ?? ''} — ${s.severity === 'must' ? 'required' : 'preferred'}`)
        : ['(none)']),
    ].join('\n') }],
    schema,
    maxTokens: 6000,
    effort: 'medium',
    ref: input.ref,
  });

  const r = res.data ?? {};
  const s = (v: unknown) => String(v ?? '').trim();
  return {
    ...res,
    data: {
      headline: s(r.headline),
      rows: (r.rows ?? []).slice(0, 10).map((x: any) => ({
        item: s(x.item), today: s(x.today),
        offers: (x.offers ?? []).filter((o: any) => quoteIds.includes(o.quote_id)).map((o: any) => ({
          quote_id: o.quote_id, value: s(o.value),
          direction: ['better', 'worse', 'same', 'unclear'].includes(o.direction) ? o.direction : 'unclear',
        })),
      })).filter((x: any) => x.item),
      ask: (r.ask ?? []).map((a: any) => ({
        brokerage_id: s(a.brokerage_id),
        questions: [...new Set((a.questions ?? []).map(s).filter(Boolean))].slice(0, 8) as string[],
      })).filter((a: any) => a.brokerage_id && a.questions.length),
      standards: (r.standards ?? []).filter((x: any) => quoteIds.includes(x.quote_id) && x.standard_id)
        .map((x: any) => ({ quote_id: x.quote_id, standard_id: s(x.standard_id),
          status: ['met', 'not_met', 'not_stated'].includes(x.status) ? x.status : 'not_stated',
          evidence: s(x.evidence) })),
    },
  };
}
