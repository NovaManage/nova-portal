/**
 * Reading an insurance document, and holding one against another.
 *
 * The pattern matcher in `quote-reader.ts` finds figures; this finds meaning.
 * They are deliberately both kept: the matcher works on every file for nothing
 * and never invents anything, and this fills in what no regular expression can
 * — whether a water backup limit is inside the premium or an option beside it,
 * whether "ALS" means the rent loss is covered, what the document is silent on.
 * The matcher also reads the first insurer it recognises as the carrier, which
 * on the Safeside proposal is a company mentioned in a list of other products.
 *
 * Two rules are enforced in the prompt and worth stating here, because they
 * are the whole difference between a useful reader and a dangerous one:
 *
 *  1. Nothing is inferred. If the proposal never names the carrier — and that
 *     Safeside proposal never does — the answer is "not stated", which is a
 *     question for the broker rather than a blank.
 *  2. No arithmetic. Savings, hurdles and apportionment are computed in code.
 *
 * Everything comes back as text, which is not laziness: a schema may only
 * carry so many nullable fields before the API refuses it, so "not stated" is
 * an empty string and a figure is digits, both turned into real types here
 * where a bad number can be caught instead of reaching a form as NaN.
 */

import { ask, type AskResult } from '@/lib/ai';

/** Bumped when the prompt or the schema changes, so old readings are not reused. */
export const READING_VERSION = 3;

export type QuoteReading = {
  /** The insurer that would carry the risk, only if the document names it. */
  carrier: string | null;
  carrier_basis: string | null;
  admitted: boolean | null;
  policy_number: string | null;
  named_insured: string | null;
  term: { effective: string | null; expiration: string | null };
  premium: {
    total: number | null;
    includes_taxes_and_fees: boolean | null;
    minimum_earned_pct: number | null;
    basis: string | null;
  };
  locations: {
    address: string | null;
    building_limit: number | null;
    valuation: string | null;
    cause_of_loss: string | null;
    deductible: number | null;
    wind_hail_deductible: string | null;
    business_income: string | null;
  }[];
  liability: {
    each_occurrence: number | null;
    general_aggregate: number | null;
    products_aggregate: number | null;
    fire_damage: number | null;
    medical_expense: number | null;
    basis: string | null;
  };
  ordinance_or_law: { coverage_a: string | null; coverage_b_c: string | null };
  water_backup: string | null;
  equipment_breakdown: string | null;
  endorsements: { name: string; charge: number | null; what_it_adds: string | null }[];
  /** Exclusions, matched to Nova's own list where the wording lines up. */
  exclusions: { id: string | null; name: string; how_it_appears: string }[];
  /** Sub-limits from Nova's list, with the amount the document gives. */
  sublimits: { id: string; amount: number | null; how_it_appears: string }[];
  additional_insured: boolean | null;
  /** Nova's standards for this kind of policy, and what the document says of each. */
  standards: { id: string; status: 'met' | 'not_met' | 'not_stated'; how_it_appears: string }[];
  requirements_to_bind: string[];
  /** What the document does not say — the broker questions, in effect. */
  not_stated: string[];
  summary: string;
};

/* ------------------------------------------------------- the schema itself */

const text = (description: string) => ({ type: 'string', description });
const figure = (description: string) => ({
  type: 'string',
  description: `${description} Digits only — no currency sign, no commas. Empty when the `
    + 'document does not state it.',
});
const yesNo = (description: string) => ({
  type: 'string', enum: ['yes', 'no', 'not stated'], description,
});

const obj = (props: Record<string, unknown>) => ({
  type: 'object', additionalProperties: false,
  required: Object.keys(props), properties: props,
});

const schema = (sublimitIds: string[], standardIds: string[]) => obj({
  carrier: text('The insurer named in the document. Empty when it never names one. '
    + 'A brokerage or a wholesaler is not the carrier.'),
  carrier_basis: text('Where the carrier name was found, or why you are unsure.'),
  admitted: yesNo('Whether the document says the paper is admitted.'),
  policy_number: text('Empty when there is none yet.'),
  named_insured: text('The entity to be insured.'),
  term: obj({
    effective: text('YYYY-MM-DD, or empty.'),
    expiration: text('YYYY-MM-DD, or empty.'),
  }),
  premium: obj({
    total: figure('The whole premium the document asks for.'),
    includes_taxes_and_fees: yesNo('Whether that figure already includes taxes and fees.'),
    minimum_earned_pct: figure('The minimum earned premium percentage.'),
    basis: text('The label the total appears under, in the document’s words.'),
  }),
  locations: {
    type: 'array',
    description: 'One per insured location the document schedules.',
    items: obj({
      address: text('As written.'),
      building_limit: figure('The building limit for this location.'),
      valuation: text('Replacement cost, actual cash value, or as stated.'),
      cause_of_loss: text('Special, broad, basic, or as stated.'),
      deductible: figure('The all-other-perils deductible.'),
      wind_hail_deductible: text('A figure or percentage where it is separate; '
        + '"same as all other" where it is not; empty where the document is silent.'),
      business_income: text('The limit or basis — for instance "actual loss sustained".'),
    }),
  },
  liability: obj({
    each_occurrence: figure(''),
    general_aggregate: figure(''),
    products_aggregate: figure(''),
    fire_damage: figure('Damage to premises rented to you.'),
    medical_expense: figure(''),
    basis: text('Occurrence or claims made.'),
  }),
  ordinance_or_law: obj({
    coverage_a: text('The Coverage A limit, in the document’s words — it is often '
      + '"same as building limit".'),
    coverage_b_c: text('The Coverage B and C limits.'),
  }),
  water_backup: text('The water or sewer backup limit, in the document’s words.'),
  equipment_breakdown: text('Included, excluded, or a limit.'),
  endorsements: {
    type: 'array',
    description: 'Named endorsements, enhancement packages included.',
    items: obj({
      name: text('As the document names it.'),
      charge: figure('Its own charge where the document shows one separately.'),
      what_it_adds: text('What it adds, and whether it is in the premium or offered '
        + 'as an option beside it.'),
    }),
  },
  exclusions: {
    type: 'array',
    description: 'Only exclusions the document actually applies. Silence is not an '
      + 'exclusion.',
    items: obj({
      id: text('The id from Nova’s list when the wording is plainly the same thing; '
        + 'empty otherwise.'),
      name: text('A short name for it.'),
      how_it_appears: text('The document’s own words, or the form number.'),
    }),
  },
  sublimits: {
    type: 'array',
    description: 'Sub-limits from Nova’s list that the document gives a figure or a '
      + 'position for.',
    items: obj({
      id: sublimitIds.length
        ? { type: 'string', enum: sublimitIds, description: 'The id from Nova’s list.' }
        : text('The id from Nova’s list.'),
      amount: figure('The limit the document gives.'),
      how_it_appears: text('The document’s own words.'),
    }),
  },
  additional_insured: yesNo('Whether anyone beyond the named insured is added.'),
  standards: {
    type: 'array',
    description: 'One entry for each of Nova’s standards listed, saying whether the document '
      + 'meets it. "not_stated" when the document does not show it either way.',
    items: obj({
      id: standardIds.length
        ? { type: 'string', enum: standardIds, description: 'The id from Nova’s standards.' }
        : text('The id from Nova’s standards.'),
      status: { type: 'string', enum: ['met', 'not_met', 'not_stated'], description: '' },
      how_it_appears: text('The document’s own words or form number; empty when not stated.'),
    }),
  },
  requirements_to_bind: {
    type: 'array', description: 'What the document says is needed before it binds.',
    items: { type: 'string' },
  },
  not_stated: {
    type: 'array',
    description: 'What an experienced office would ask about and this document does '
      + 'not answer.',
    items: { type: 'string' },
  },
  summary: text('Three sentences at most, plain English, no adjectives.'),
});

/* --------------------------------------------------- text back into types */

const str = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return !s || /^(not stated|none|n\/a|unknown)$/i.test(s) ? null : s;
};

const num = (v: unknown): number | null => {
  const s = String(v ?? '').replace(/[$,\s%]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

const tri = (v: unknown): boolean | null =>
  v === 'yes' ? true : v === 'no' ? false : null;

function normalise(r: any): QuoteReading {
  return {
    carrier: str(r.carrier),
    carrier_basis: str(r.carrier_basis),
    admitted: tri(r.admitted),
    policy_number: str(r.policy_number),
    named_insured: str(r.named_insured),
    term: {
      effective: str(r.term?.effective),
      expiration: str(r.term?.expiration),
    },
    premium: {
      total: num(r.premium?.total),
      includes_taxes_and_fees: tri(r.premium?.includes_taxes_and_fees),
      minimum_earned_pct: num(r.premium?.minimum_earned_pct),
      basis: str(r.premium?.basis),
    },
    locations: (r.locations ?? []).map((l: any) => ({
      address: str(l.address),
      building_limit: num(l.building_limit),
      valuation: str(l.valuation),
      cause_of_loss: str(l.cause_of_loss),
      deductible: num(l.deductible),
      wind_hail_deductible: str(l.wind_hail_deductible),
      business_income: str(l.business_income),
    })),
    liability: {
      each_occurrence: num(r.liability?.each_occurrence),
      general_aggregate: num(r.liability?.general_aggregate),
      products_aggregate: num(r.liability?.products_aggregate),
      fire_damage: num(r.liability?.fire_damage),
      medical_expense: num(r.liability?.medical_expense),
      basis: str(r.liability?.basis),
    },
    ordinance_or_law: {
      coverage_a: str(r.ordinance_or_law?.coverage_a),
      coverage_b_c: str(r.ordinance_or_law?.coverage_b_c),
    },
    water_backup: str(r.water_backup),
    equipment_breakdown: str(r.equipment_breakdown),
    endorsements: (r.endorsements ?? []).map((e: any) => ({
      name: String(e.name ?? '').trim(),
      charge: num(e.charge),
      what_it_adds: str(e.what_it_adds),
    })).filter((e: any) => e.name),
    exclusions: (r.exclusions ?? []).map((x: any) => ({
      id: str(x.id),
      name: String(x.name ?? '').trim(),
      how_it_appears: String(x.how_it_appears ?? '').trim(),
    })).filter((x: any) => x.name),
    sublimits: (r.sublimits ?? []).map((s: any) => ({
      id: String(s.id ?? '').trim(),
      amount: num(s.amount),
      how_it_appears: String(s.how_it_appears ?? '').trim(),
    })).filter((s: any) => s.id),
    additional_insured: tri(r.additional_insured),
    standards: (r.standards ?? []).map((x: any) => ({
      id: String(x.id ?? '').trim(),
      status: ['met', 'not_met', 'not_stated'].includes(x.status) ? x.status : 'not_stated',
      how_it_appears: String(x.how_it_appears ?? '').trim(),
    })).filter((x: any) => x.id),
    requirements_to_bind: (r.requirements_to_bind ?? []).filter(Boolean),
    not_stated: (r.not_stated ?? []).filter(Boolean),
    summary: String(r.summary ?? '').trim(),
  };
}

/* ------------------------------------------------------------- the reading */

const SYSTEM = `You read commercial property and liability documents for a New York
landlord's own office — proposals, quotes, binders and policies — and turn them into
records. You are not advising anyone and you are not selling anything.

Rules, in order of importance:

1. Never state anything the document does not. If it does not name the carrier, leave
   carrier empty and say so in carrier_basis. A proposal from a brokerage or a
   wholesaler often names only itself; that is not the carrier. An insurer mentioned in
   a list of other products on offer is not the carrier either. "Not stated" is a useful
   answer: it becomes a question for the broker.
2. Never calculate. Do not work out savings, percentages or totals. Report the figures
   the document prints, under the labels it prints them under.
3. Quote wording rather than paraphrasing it where the wording decides something —
   "actual loss sustained", "same as building limit", "included", "$15,000".
4. An amount offered as an option, or shown with a separate charge, is not part of the
   premium unless the document says it is. Say which it is in what_it_adds.
5. Match an exclusion to Nova's list only when it is plainly the same thing. A form
   number (CG 21 67) is better evidence than prose. A document that merely mentions a
   coverage it could sell you is not excluding it, and a list of things the broker also
   offers is not a list of exclusions.
6. not_stated is for what an experienced office would ask about and the document does
   not answer: a missing wind and hail deductible, no forms schedule, no ordinance or
   law limit, nothing about additional insured status, a term that does not match.

Every field is text. A figure is digits only. Where the document does not say, the
field is empty — never a guess, never a zero.`;

export async function readQuoteDocument(input: {
  /** The document's text when it has a text layer. */
  text?: string;
  /** The file itself, for a scan — base64, no data: prefix. */
  pdfBase64?: string;
  fileName: string;
  exclusions: { id: string; name: string }[];
  sublimits: { id: string; name: string; minimum_amount: number | null }[];
  /** Nova's standards for this kind of policy. */
  standards?: { id: string; name: string; requirement: string | null }[];
  /** What the portal already believes, so the reading can be held against it. */
  context?: string;
  ref?: { table: string; id: string | null };
}): Promise<AskResult<QuoteReading>> {
  const standards = input.standards ?? [];
  const lists = [
    'Nova’s exclusion list (id — name):',
    ...input.exclusions.map((e) => `  ${e.id} — ${e.name}`),
    '',
    'Nova’s sub-limit list (id — name — the minimum Nova wants):',
    ...input.sublimits.map((s) => `  ${s.id} — ${s.name}`
      + (s.minimum_amount == null ? '' : ` — wants at least ${s.minimum_amount}`)),
    '',
    'Nova’s standards for this kind of policy (id — name — what Nova requires):',
    ...(standards.length
      ? standards.map((s) => `  ${s.id} — ${s.name}${s.requirement ? ` — ${s.requirement}` : ''}`)
      : ['  (none)']),
  ].join('\n');

  const content: any[] = [];
  if (input.pdfBase64) {
    content.push({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: input.pdfBase64 },
    });
  }
  content.push({
    type: 'text',
    text: [
      `File: ${input.fileName}`,
      input.context ? `\nWhat the portal already records:\n${input.context}` : '',
      `\n${lists}`,
      input.text ? `\n--- the document's text ---\n${input.text}` : '',
    ].join('\n'),
  });

  const res = await ask<any>({
    purpose: 'quote_read',
    system: SYSTEM,
    content,
    schema: schema(input.sublimits.map((s) => s.id), standards.map((s) => s.id)),
    maxTokens: 8000,
    effort: 'medium',
    ref: input.ref,
  });

  return { ...res, data: normalise(res.data) };
}

/* ------------------------------------------------------------- comparison */

export type Comparison = {
  /** Two or three sentences: what this offer is, against what expires and the others. */
  position: string;
  /** Line by line, against the expiring policy and the other offers. */
  differences: {
    item: string;
    expiring: string;
    offered: string;
    /** What the other offers have for the same item, briefly. */
    others: string;
    /** better | worse | same | unclear — against the expiring policy, from the insured's side. */
    direction: 'better' | 'worse' | 'same' | 'unclear';
    why_it_matters: string;
  }[];
  /** Nova's standards, one by one. */
  standards: { id: string; status: 'met' | 'not_met' | 'not_stated'; evidence: string }[];
  /** Exclusions on this offer the expiring policy does not carry, by name. */
  new_exclusions: string[];
  /** Questions for the broker, answerable in writing. */
  questions: string[];
  /** What the comparison could not settle, and why. */
  limits_of_this_reading: string[];
};

const COMPARE_SCHEMA = (standardIds: string[]) => obj({
  position: text('Two or three sentences: what this offer is, against the expiring policy '
    + 'and the other offers. Plain, specific, no recommendation.'),
  differences: {
    type: 'array',
    description: 'Only the items that differ or matter: limits, deductibles, valuation, '
      + 'cause of loss, exclusions, sub-limits, endorsements, term. Skip lines that are the '
      + 'same everywhere.',
    items: obj({
      item: text('What is being compared — "building limit", "water backup".'),
      expiring: text('What the expiring policy has. Empty where it is not known.'),
      offered: text('What this offer has. Empty where it is not stated.'),
      others: text('What the other offers have for the same item, naming each briefly. '
        + 'Empty when there are no other offers or none say.'),
      direction: { type: 'string', enum: ['better', 'worse', 'same', 'unclear'],
        description: 'This offer against the expiring policy, from the insured’s side.' },
      why_it_matters: text('One line, or empty where it speaks for itself.'),
    }),
  },
  standards: {
    type: 'array',
    description: 'One entry for each of Nova’s standards listed.',
    items: obj({
      id: standardIds.length ? { type: 'string', enum: standardIds, description: '' }
        : text(''),
      status: { type: 'string', enum: ['met', 'not_met', 'not_stated'], description: '' },
      evidence: text('Where the offer shows it, or what is missing.'),
    }),
  },
  new_exclusions: { type: 'array', items: { type: 'string' },
    description: 'Exclusions on this offer that the expiring policy does not carry.' },
  questions: { type: 'array', items: { type: 'string' } },
  limits_of_this_reading: { type: 'array', items: { type: 'string' } },
});

const COMPARE_SYSTEM = `You compare one insurance offer with the policy it would replace
and with the other offers received for the same renewal, for the landlord's own office.
You are given what each document says, already read, plus what the portal records and
Nova's own standards for this kind of policy.

Rules:

1. Only compare what you were given. Where one side is unknown, the direction is
   "unclear" and the gap belongs in limits_of_this_reading. Do not assume a policy
   carries a term because most do.
2. Do no arithmetic. Premium differences and percentages are computed by the portal and
   given to you; quote them as given and explain what the money buys.
3. "worse" means worse for the insured: a lower limit, a higher deductible, a new
   exclusion, a narrower cause of loss, actual cash value instead of replacement cost, a
   sub-limit where there was none.
4. A standard is "met" only where the offer shows it. Silence is "not_stated" and becomes
   a question for the broker.
5. Questions are for the broker and must be answerable in writing. No advice, and no
   recommendation to bind, decline or move broker.
6. Short lines. A careful office manager's note, not a report.`;

export async function compareOffers(input: {
  offered: { label: string; reading: QuoteReading | null; recorded: string };
  expiring: { reading: QuoteReading | null; recorded: string };
  others: { label: string; reading: QuoteReading | null; recorded: string }[];
  standards: { id: string; name: string; requirement: string | null; severity: string }[];
  /** Premium differences, worked out in code. */
  arithmetic: string;
  ref?: { table: string; id: string | null };
}): Promise<AskResult<Comparison>> {
  /* Readings carry a summary and a list of questions of their own; the
     comparison needs the substance, so those are left out to keep it small. */
  const slim = (r: QuoteReading | null) => r
    ? JSON.stringify({ ...r, summary: undefined, not_stated: undefined })
    : 'not read — only what the portal records is available';

  const res = await ask<any>({
    purpose: 'quote_compare',
    system: COMPARE_SYSTEM,
    content: [{
      type: 'text',
      text: [
        `THE OFFER: ${input.offered.label}`,
        `Recorded: ${input.offered.recorded}`,
        `Read from its document: ${slim(input.offered.reading)}`,
        '',
        'THE EXPIRING POLICY',
        `Recorded: ${input.expiring.recorded}`,
        `Read from its document: ${slim(input.expiring.reading)}`,
        '',
        input.others.length ? 'THE OTHER OFFERS' : 'THE OTHER OFFERS: none yet.',
        ...input.others.flatMap((o) => [
          `- ${o.label}`, `  Recorded: ${o.recorded}`, `  Read: ${slim(o.reading)}`]),
        '',
        'NOVA’S STANDARDS FOR THIS KIND OF POLICY (id — name — requirement — required or preferred):',
        ...(input.standards.length
          ? input.standards.map((s) => `  ${s.id} — ${s.name} — ${s.requirement ?? ''} — `
            + (s.severity === 'must' ? 'required' : 'preferred'))
          : ['  (none)']),
        '',
        'THE PREMIUMS, AS THE PORTAL WORKED THEM OUT:',
        input.arithmetic,
      ].join('\n'),
    }],
    schema: COMPARE_SCHEMA(input.standards.map((s) => s.id)),
    maxTokens: 6000,
    effort: 'medium',
    ref: input.ref,
  });

  const r = res.data ?? {};
  const list = (v: any) => (Array.isArray(v) ? v : []).map((x) => String(x ?? '').trim())
    .filter(Boolean);
  return {
    ...res,
    data: {
      position: String(r.position ?? '').trim(),
      differences: (r.differences ?? []).map((d: any) => ({
        item: String(d.item ?? '').trim(),
        expiring: String(d.expiring ?? '').trim(),
        offered: String(d.offered ?? '').trim(),
        others: String(d.others ?? '').trim(),
        direction: ['better', 'worse', 'same', 'unclear'].includes(d.direction)
          ? d.direction : 'unclear',
        why_it_matters: String(d.why_it_matters ?? '').trim(),
      })).filter((d: any) => d.item),
      standards: (r.standards ?? []).map((x: any) => ({
        id: String(x.id ?? ''),
        status: ['met', 'not_met', 'not_stated'].includes(x.status) ? x.status : 'not_stated',
        evidence: String(x.evidence ?? '').trim(),
      })).filter((x: any) => x.id),
      new_exclusions: list(r.new_exclusions),
      questions: list(r.questions),
      limits_of_this_reading: list(r.limits_of_this_reading),
    },
  };
}
