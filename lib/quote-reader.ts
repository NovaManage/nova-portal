/**
 * Reads a quote PDF and suggests what to record.
 *
 * This is pattern matching over the document's text, not comprehension. Every
 * figure it returns is a *candidate* the person confirms — an insurance quote
 * has a dozen numbers on it and picking the wrong one silently would be worse
 * than typing it in. Where it cannot find something it says so, which is often
 * the more useful output: a missing sub-limit is a question for the broker.
 */

export type Extracted = {
  text: string;
  pages: number;
  /** True when the PDF carries no readable text layer. */
  scanned?: boolean;
  /** True when the file embeds no fonts at all — every page is a picture. */
  imageOnly?: boolean;
  chars?: number;
  premium: { value: number; label: string; context: string }[];
  dates: { effective?: string; expiration?: string };
  carrier: string | null;
  policyNumber: string | null;
  /** Exclusion names from our own list that appear in the document. */
  exclusionsFound: { id: string; name: string; context: string }[];
  /** Sub-limits from our list, with any amount found nearby. */
  sublimitsFound: { id: string; name: string; amount: number | null; context: string }[];
  additionalInsured: boolean | null;
  /** Things worth asking the broker, derived from what is missing. */
  questions: string[];
};

const num = (s: string) => Number(s.replace(/[$,\s]/g, ''));

/** About 17,000 tokens: a long proposal whole, or a policy's declarations and forms schedule. */
const MAX_TEXT = 60_000;

/**
 * Standard exclusion forms, and the words Nova's own list is likely to use for
 * them. A form number is far more reliable than prose: "CG 21 67" means fungi
 * and bacteria whichever way the sentence is written.
 */
const FORM_CODES: { code: RegExp; keywords: string[]; label: string }[] = [
  { code: /CG\s*21\s*67/i, keywords: ['mold', 'fungus', 'fungi', 'bacteria'],
    label: 'Fungi or bacteria (CG 21 67)' },
  { code: /CG\s*21\s*46/i, keywords: ['abuse', 'molestation', 'sexual'],
    label: 'Abuse and molestation (CG 21 46)' },
  { code: /CG\s*21\s*47/i, keywords: ['employment', 'epli', 'practices'],
    label: 'Employment-related practices (CG 21 47)' },
  { code: /CG\s*21\s*44/i, keywords: ['designated', 'premises'],
    label: 'Limited to designated premises (CG 21 44)' },
  { code: /CG\s*21\s*35/i, keywords: ['medical'],
    label: 'Medical payments excluded (CG 21 35)' },
  { code: /CG\s*21\s*96/i, keywords: ['silica'], label: 'Silica (CG 21 96)' },
  { code: /CG\s*21\s*65/i, keywords: ['pollution'], label: 'Total pollution (CG 21 65)' },
  { code: /CG\s*21\s*06/i, keywords: ['cyber', 'data'], label: 'Data liability (CG 21 06)' },
  { code: /CG\s*33\s*76/i, keywords: ['communicable', 'disease'],
    label: 'Communicable disease (CG 33 76)' },
  { code: /CG\s*21\s*70/i, keywords: ['terrorism'], label: 'Terrorism cap (CG 21 70)' },
  { code: /ALX\s*01\s*20|asbestos\s+or\s+lead/i, keywords: ['lead', 'asbestos'],
    label: 'Asbestos or lead (FGL ALX 01 20)' },
];

/** Words too common to identify anything on their own. */
const WEAK = new Set(['and', 'the', 'from', 'with', 'for', 'any', 'all', 'other', 'cost',
  'increased', 'construction', 'coverage', 'damage', 'loss', 'law', 'sign', 'rents',
  'backup', 'drain', 'removal', 'breakdown', 'equipment']);

const around = (text: string, index: number, width = 90) =>
  text.slice(Math.max(0, index - width), index + width).replace(/\s+/g, ' ').trim();

/** Amount labels ranked by how likely they are to be the number we want. */
const PREMIUM_LABELS: [RegExp, string][] = [
  [/total\s+(?:estimated\s+)?(?:policy\s+)?premium/i, 'Total premium'],
  [/grand\s+total/i,                          'Grand total'],
  [/annual\s+premium/i,                       'Annual premium'],
  [/premium\s+(?:due|payable|amount)/i,       'Premium due'],
  [/total\s+(?:amount\s+)?due/i,              'Total due'],
  [/total\s+cost/i,                           'Total cost'],
  [/policy\s+premium/i,                       'Policy premium'],
  [/(?:estimated\s+)?premium\s*[:\-]/i,       'Premium'],
  [/\bpremium\b/i,                            'Premium'],
];

/** The same reading, over text that came from somewhere other than a PDF. */
export function extractFromText(
  raw: string,
  exclusions: { id: string; name: string }[],
  sublimits: { id: string; name: string; minimum_amount: number | null }[],
  carriers: { id: string; name: string }[],
): Extracted {
  return parse(raw, 1, exclusions, sublimits, carriers);
}

export async function extractQuote(
  buffer: ArrayBuffer,
  exclusions: { id: string; name: string }[],
  sublimits: { id: string; name: string; minimum_amount: number | null }[],
  carriers: { id: string; name: string }[],
): Promise<Extracted> {
  // Look at the file itself first: a PDF that renders text embeds font objects.
  // If there are none, every page is a picture and no parser will ever read it.
  // This has to happen before unpdf runs, which detaches the buffer.
  const bytes = new Uint8Array(buffer.slice(0));
  const head = new TextDecoder('latin1')
    .decode(bytes.subarray(0, Math.min(bytes.length, 4_000_000)));
  const hasFonts = /\/(FontFile2?|FontFile3|ToUnicode)\b/.test(head)
    || /\/Subtype\s*\/(TrueType|Type1|Type0)/.test(head);

  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buffer.slice(0)));
  const { text, totalPages } = await extractText(pdf, { mergePages: true });
  const flat = String(text).replace(/\u0000/g, ' ');

  // Under ~200 characters across a whole quote means there is no text layer —
  // a scan or a photo. No amount of pattern matching will help.
  if (flat.replace(/\s/g, '').length < 200) {
    return {
      text: flat, pages: totalPages, scanned: true, imageOnly: !hasFonts,
      chars: flat.replace(/\s/g, '').length,
      premium: [], dates: {}, carrier: null, policyNumber: null,
      exclusionsFound: [], sublimitsFound: [], additionalInsured: null,
      questions: [],
    };
  }

  return parse(flat, totalPages, exclusions, sublimits, carriers);
}

function parse(
  flat: string,
  totalPages: number,
  exclusions: { id: string; name: string }[],
  sublimits: { id: string; name: string; minimum_amount: number | null }[],
  carriers: { id: string; name: string }[],
): Extracted {

  /* ------------------------------------------------------------- premiums */
  const premium: Extracted['premium'] = [];
  for (const [re, label] of PREMIUM_LABELS) {
    const rx = new RegExp(`${re.source}[^0-9$]{0,40}\\$?\\s*([0-9][0-9,]*\\.?[0-9]{0,2})`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = rx.exec(flat))) {
      const value = num(m[1]);
      if (value > 50 && value < 100_000_000 && !premium.some((p) => p.value === value)) {
        premium.push({ value, label, context: around(flat, m.index) });
      }
      if (premium.length > 8) break;
    }
  }

  /* ---------------------------------------------------------------- dates */
  const MONTHS = ['january','february','march','april','may','june','july',
                  'august','september','october','november','december'];
  const wordDate = (t: string): string | undefined => {
    const m = /\b([A-Z][a-z]{2,8})\.?\s+(\d{1,2}),?\s+(20\d{2})\b/.exec(t);
    if (!m) return undefined;
    const i = MONTHS.findIndex((x) => x.startsWith(m[1].toLowerCase().slice(0, 3)));
    if (i < 0) return undefined;
    return `${m[3]}-${String(i + 1).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
  };

  const dateRx = /\b(0?[1-9]|1[0-2])[\/\-](0?[1-9]|[12]\d|3[01])[\/\-](20\d{2})\b/g;
  const found: string[] = [];
  let d: RegExpExecArray | null;
  while ((d = dateRx.exec(flat)) && found.length < 40) {
    found.push(`${d[3]}-${String(d[1]).padStart(2, '0')}-${String(d[2]).padStart(2, '0')}`);
  }
  // "Policy period 03/01/2026 to 03/01/2027" is as common as a labelled pair.
  const periodM =
    /(?:policy\s*(?:period|term)|coverage\s*period)\s*[:\-]?\s*([^\n]{0,90})/i.exec(flat);
  const effIdx = flat.search(/effective(?:\s*date)?|inception/i);
  const expIdx = flat.search(/expir|to\s+\d{1,2}\/\d{1,2}\/20\d{2}/i);
  const near = (idx: number) => {
    if (idx < 0) return undefined;
    const window = flat.slice(idx, idx + 180);
    const m = /\b(0?[1-9]|1[0-2])[\/\-](0?[1-9]|[12]\d|3[01])[\/\-](20\d{2})\b/.exec(window);
    if (m) return `${m[3]}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
    return wordDate(window);
  };
  const periodPair: string[] = [];
  if (periodM) {
    const seg = periodM[1];
    const rx = /\b(0?[1-9]|1[0-2])[\/\-](0?[1-9]|[12]\d|3[01])[\/\-](20\d{2})\b/g;
    let pm: RegExpExecArray | null;
    while ((pm = rx.exec(seg))) {
      periodPair.push(`${pm[3]}-${String(pm[1]).padStart(2, '0')}-${String(pm[2]).padStart(2, '0')}`);
    }
    // "September 6, 2026 – September 6, 2027" is as common as the numeric form.
    if (periodPair.length < 2) {
      const wrx = /\b([A-Z][a-z]{2,8})\.?\s+(\d{1,2}),?\s+(20\d{2})\b/g;
      let wm: RegExpExecArray | null;
      while ((wm = wrx.exec(seg))) {
        const i = MONTHS.findIndex((x) => x.startsWith(wm![1].toLowerCase().slice(0, 3)));
        if (i >= 0) {
          periodPair.push(
            `${wm[3]}-${String(i + 1).padStart(2, '0')}-${String(wm[2]).padStart(2, '0')}`);
        }
      }
    }
  }
  const dates = {
    effective: periodPair[0] ?? near(effIdx) ?? found[0],
    expiration: periodPair[1] ?? near(expIdx) ?? found[1],
  };

  /* -------------------------------------------------------------- carrier */
  // Match on the most distinctive word in the carrier's name — "Kinsale",
  // "Trisura" — rather than the whole string, which rarely appears verbatim.
  const GENERIC = new Set(['insurance', 'company', 'group', 'the', 'specialty', 'co',
    'inc', 'llc', 'indemnity', 'casualty', 'mutual', 'underwriters', 'america',
    'american', 'national', 'of', 'and', 'ins']);
  let carrier: string | null = null;
  let carrierScore = 0;
  for (const c of carriers) {
    for (const w of c.name.toLowerCase().split(/[^a-z]+/)) {
      if (w.length < 5 || GENERIC.has(w)) continue;
      if (new RegExp(`\\b${w}`, 'i').test(flat) && w.length > carrierScore) {
        carrier = c.name;
        carrierScore = w.length;
      }
    }
  }

  const polM =
    /(?:policy|quote|submission)\s*(?:number|no\.?|#|id)\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-\/]{4,24})/i
      .exec(flat);
  const policyNumber = polM ? polM[1].trim() : null;

  /* ----------------------------------------------------------- exclusions */
  const exclusionsFound: Extracted['exclusionsFound'] = [];
  for (const e of exclusions) {
    const words = e.name.toLowerCase().split(/[^a-z]+/)
      .filter((w) => w.length > 3 && !WEAK.has(w));
    if (!words.length) continue;

    // A matching ISO form number is the strongest signal there is.
    let hit: { index: number; why: string } | null = null;
    for (const f of FORM_CODES) {
      if (!f.keywords.some((k) => words.includes(k))) continue;
      const m = f.code.exec(flat);
      if (m) { hit = { index: m.index, why: f.label }; break; }
    }

    // Otherwise the most distinctive word in the name, near the word "exclu".
    if (!hit) {
      const distinctive = [...words].sort((a, b) => b.length - a.length)[0];
      const rx = new RegExp(`\\b${distinctive}\\w*`, 'i');
      const m = rx.exec(flat);
      if (m) hit = { index: m.index, why: '' };
    }

    if (hit) {
      exclusionsFound.push({
        id: e.id, name: e.name,
        context: (hit.why ? `${hit.why} — ` : '') + around(flat, hit.index),
      });
    }
  }

  /* ------------------------------------------------------------ sublimits */
  const sublimitsFound: Extracted['sublimitsFound'] = [];
  for (const sl of sublimits) {
    const words = sl.name.toLowerCase()
      .split(/[^a-z]+/).filter((w) => w.length > 3 && !['and', 'the', 'cost'].includes(w));
    if (!words.length) continue;
    const rx = new RegExp(words.slice(0, 2).map((w) => `\\b${w}`).join('[\\s\\S]{0,30}'), 'i');
    const m = rx.exec(flat);
    if (!m) continue;
    const window = flat.slice(m.index, m.index + 200);
    const amt = /\$\s*([0-9][0-9,]*)/.exec(window);
    sublimitsFound.push({
      id: sl.id, name: sl.name,
      amount: amt ? num(amt[1]) : null,
      context: around(flat, m.index),
    });
  }

  /* --------------------------------------------------- additional insured */
  const aiRx = /additional\s+insured/i;
  const additionalInsured = aiRx.test(flat)
    ? /nova\s+realty/i.test(flat) ? true : null
    : null;

  /* ------------------------------------------------------------ questions */
  const questions: string[] = [];
  const foundAnything = premium.length > 0 || carrier || dates.effective
    || exclusionsFound.length > 0 || sublimitsFound.length > 0;
  if (!foundAnything) {
    questions.push('Nothing recognisable was found — check this is the quote itself rather '
      + 'than a cover email, and enter the figures by hand below.');
  }
  if (!premium.length) questions.push('What is the total premium, including taxes and fees?');
  if (premium.length > 1) {
    questions.push('Several amounts appear — confirm which is the total premium payable.');
  }
  if (!dates.effective || !dates.expiration) questions.push('Confirm the policy period.');
  if (additionalInsured !== true) {
    questions.push('Will Nova Realty Management be named as additional insured?');
  }
  for (const sl of sublimits) {
    const got = sublimitsFound.find((f) => f.id === sl.id);
    if (!got) questions.push(`What is the ${sl.name.toLowerCase()} sub-limit?`);
    else if (got.amount == null) {
      questions.push(`The ${sl.name.toLowerCase()} sub-limit is mentioned but no figure was found — confirm it.`);
    } else if (sl.minimum_amount != null && got.amount < Number(sl.minimum_amount)) {
      questions.push(`${sl.name} is quoted at $${got.amount.toLocaleString()}, below the $${Number(sl.minimum_amount).toLocaleString()} we ask for — can it be increased?`);
    }
  }
  if (exclusionsFound.length) {
    questions.push('Can any of the flagged exclusions be bought back, and at what cost?');
  }
  questions.push('Is this quote subject to a survey, inspection or any subjectivities?');
  questions.push('What are the deductibles, and do they differ by peril?');

  return {
    // The whole text up to a ceiling a long policy can reach; past it the reader is
    // told the document was shortened rather than left to assume it ended there.
    text: flat.length > MAX_TEXT
      ? `${flat.slice(0, MAX_TEXT)}\n[The document continues for another `
        + `${(flat.length - MAX_TEXT).toLocaleString()} characters, not included here.]`
      : flat,
    pages: totalPages,
    premium: premium.slice(0, 6),
    dates,
    carrier,
    policyNumber,
    exclusionsFound,
    sublimitsFound,
    additionalInsured,
    questions,
  };
}
