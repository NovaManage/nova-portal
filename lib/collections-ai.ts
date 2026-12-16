/**
 * Reading a delinquent tenant's history notes the way the collections lead
 * does: is there a dated promise, has the PM been calling, how does the tenant
 * come across, and how did the PM handle it.
 *
 * Through lib/ai.ts like every other model call, so it is capped and ledgered.
 * Tenants are read a dozen at a time with the light model; a month's review
 * costs cents. The model describes — it never decides, and nothing it says is
 * acted on without a person pressing a button. When reading is off or over
 * its cap, the review still works on the plain rules in lib/collections.ts.
 */

import { ask, AiUnavailable, type Db, aiSettings } from '@/lib/ai';
import type { NoteLite } from '@/lib/collections';

export type NoteReading = {
  promise_date: string | null;
  /** The date of the note the promise is in (YYYY-MM-DD). */
  promise_noted_on?: string | null;
  promise_amount: number | null;
  /** Everything promised, in the note's own terms ("November's full rent, the $461 and the late charge"). */
  promise_what: string | null;
  /** The promise is to clear the whole balance ("the rest", "in full", "everything"). */
  promise_full?: boolean;
  /** A death, a move-out the tenant reports as done, or a notice that they will move out. */
  life_event?: 'deceased' | 'moved_out' | 'notice_to_vacate' | 'none';
  /** For a move-out or a notice: the move-out date given (YYYY-MM-DD). */
  life_event_on?: string | null;
  /** The date of the note that says it. */
  life_event_noted_on?: string | null;
  tenant_tone: 'cooperative' | 'neutral' | 'evasive' | 'hostile' | 'unknown';
  pm_followup: 'strong' | 'some' | 'none';
  summary: string;
};

const SYSTEM = `You read Rent Manager history notes for a property manager's collections review.
For each tenant, from the notes only:
- promise_date: the date of the latest dated promise to pay (YYYY-MM-DD). Resolve every relative date against the note's own date:
  "Friday", "the 23rd", "tomorrow", "tonight", "next week" (7 days on), "in 2 weeks", "end of the month", "before next month" (the note month's last day).
  A note with two promises ("$700 tonight and the rest next week") gives the later one. null if none.
  Only a promise: a hope or a maybe ("may pay next week, hopefully", "will try", "hopes to", "might") is not one; give null for it.
  Money someone else has committed and is sending counts as a promise: a rental assistance program, charity, housing authority or
  agency letter or email saying a check is approved, on the way or "to follow". A window gives its far end, counted from that
  note's date: "within 15-30 business days" is 30 business days on (weekdays), "within thirty days" 30 days on.
  A note that says it was written by the Nova portal ("Case closed in the Nova portal", "Uploaded from the Nova portal") is a
  record of what staff did, never a promise.
- promise_noted_on: the date of the note that promise is in (YYYY-MM-DD). null if no promise.
- promise_what: EVERYTHING that promise covers, short, in the note's terms — every part, never just one figure. E.g. "full November rent, the $461 balance and the late charge". null if no promise.
- promise_amount: the promised total in dollars ONLY when the note states one single total, or every part is a dollar figure you can add up. If any part has no figure (e.g. "full rent", "the rest"), null — do not report one part as the amount.
- promise_full: true when the promise is to clear the whole balance ("the rest", "the balance", "in full", "everything"); else false.
- life_event: "deceased" if a note says the tenant died; "moved_out" only if a note says the tenant HAS already moved out or returned the keys;
  "notice_to_vacate" if the tenant says they WILL move out or are not renewing (a notice, even with a date); else "none". The newest one wins; deceased outranks the others.
- life_event_on: for moved_out or notice_to_vacate, the move-out date given (YYYY-MM-DD), else null.
- life_event_noted_on: the date of the note that says it, else null.
- tenant_tone: how the tenant comes across with staff: cooperative, neutral, evasive (avoids, broken promises), hostile (rude, threatening), or unknown.
- pm_followup: how well the PM has chased in the last 30 days: strong (several real contacts), some, none.
- summary: at most 18 words, plain, factual. No advice, no legal opinion.
Lines in the [Attachment] category are files attached to the notes, already read and summarised; treat them as notes.
Lines whose category starts with "Email:" are emails in the history, most often the tenant's own: a promise in one counts like any
other ("I'll make a $500 payment on Friday 12/18/2026 then the final $605 on 12/23/2026" gives 2026-12-23). A tenant's email is not
the PM following up.
Never invent facts that are not in the notes.`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['tenants'],
  properties: {
    tenants: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      required: ['key', 'promise_date', 'promise_noted_on', 'promise_amount', 'promise_what', 'promise_full',
        'life_event', 'life_event_on', 'life_event_noted_on', 'tenant_tone', 'pm_followup', 'summary'],
      properties: {
        key: { type: 'string' },
        promise_date: { type: ['string', 'null'] },
        promise_noted_on: { type: ['string', 'null'] },
        promise_amount: { type: ['number', 'null'] },
        promise_what: { type: ['string', 'null'] },
        promise_full: { type: 'boolean' },
        life_event: { type: 'string', enum: ['deceased', 'moved_out', 'notice_to_vacate', 'none'] },
        life_event_on: { type: ['string', 'null'] },
        life_event_noted_on: { type: ['string', 'null'] },
        tenant_tone: { type: 'string', enum: ['cooperative', 'neutral', 'evasive', 'hostile', 'unknown'] },
        pm_followup: { type: 'string', enum: ['strong', 'some', 'none'] },
        summary: { type: 'string' },
      },
    } },
  },
};

/** Tenants read in one call. Twelve with three months of notes ran past the answer's length and came back cut off. */
const NOTES_BATCH = 5;
const NOTES_MAX_TOKENS = 4000;

/**
 * key → reading. Tenants with no notes are not sent at all.
 *
 * Until Nov 2026 the first batch of twelve always ran past its 2,500-token answer, came back
 * cut off, and the error stopped every batch after it: no tenant on a full review was ever
 * read. Now batches are small, a batch that fails is read again one tenant at a time, and
 * only running out of budget (or reading switched off) stops the rest.
 */
export async function readNotes(db: Db, today: string,
  items: { key: string; notes: NoteLite[] }[]): Promise<{ readings: Map<string, NoteReading>; error?: string }> {
  const readings = new Map<string, NoteReading>();
  const todo = items.filter((i) => i.notes.length);
  if (!todo.length) return { readings };
  const model = (await aiSettings(db)).model_light;
  const failed: string[] = [];

  const read = async (batch: typeof todo) => {
    const text = `Today is ${today}.\n\n` + batch.map((b) => `### ${b.key}\n` + b.notes.slice(0, 30)
      .map((n) => `- ${String(n.at).slice(0, 16).replace('T', ' ')} [${n.category}] ${n.text}`).join('\n')).join('\n\n');
    const r = await ask<{ tenants: (NoteReading & { key: string })[] }>({
      purpose: 'collections_notes', system: SYSTEM, schema: SCHEMA, model,
      content: [{ type: 'text', text }], maxTokens: NOTES_MAX_TOKENS, effort: 'low', db,
    });
    for (const t of r.data.tenants ?? []) {
      const { key, ...rest } = t;
      if (batch.some((b) => b.key === key)) readings.set(key, rest);
    }
  };

  for (let i = 0; i < todo.length; i += NOTES_BATCH) {
    const batch = todo.slice(i, i + NOTES_BATCH);
    try { await read(batch); }
    catch (e: any) {
      // Out of budget or switched off: stop asking, keep what was read.
      if (e instanceof AiUnavailable) return { readings, error: e.message };
      // Anything else (an answer cut off): each tenant on their own, so one long history spoils nothing else.
      for (const one of batch) {
        try { await read([one]); }
        catch (e2: any) {
          if (e2 instanceof AiUnavailable) return { readings, error: e2.message };
          failed.push(one.key);
        }
      }
    }
  }
  return { readings, error: failed.length ? `${failed.length} tenant${failed.length === 1 ? '' : 's'} not read by AI` : undefined };
}

/* ----------------------------------------------- the signed NTQ, checked */

export type SignedNtqReading = {
  is_ntq: boolean; signed: boolean; notarized: boolean; marshal_return: boolean;
  served_on: string | null; quit_on: string | null; tenant_name: string | null; problems: string;
  /** The premises on the notice: street, unit, city. */
  address?: string | null;
};

const NTQ_SYSTEM = `You check a scanned Connecticut Notice to Quit returned by the state marshal.
Answer from the document only:
- is_ntq: it is a Notice to Quit (possession).
- signed: the landlord/agent signature line is signed (handwritten or wet-ink mark present).
- notarized: a notary/commissioner jurat is completed (signature and/or stamp). Not required; report it only.
- marshal_return: a marshal's return of service is attached or endorsed.
- served_on: the date of service on the marshal's return (YYYY-MM-DD), else null.
- quit_on: the quit date printed on the notice (YYYY-MM-DD), else null.
- tenant_name: the tenant(s) named on the notice (Occupants line), as written.
- address: the premises address on the notice (street number, street, unit, city), as written; null if unreadable.
- problems: short plain list of anything missing or unreadable, or "". A missing notary is not a problem: the NTQ does not need one.`;

const NTQ_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['is_ntq', 'signed', 'notarized', 'marshal_return', 'served_on', 'quit_on', 'tenant_name', 'address', 'problems'],
  properties: {
    is_ntq: { type: 'boolean' }, signed: { type: 'boolean' }, notarized: { type: 'boolean' },
    marshal_return: { type: 'boolean' }, served_on: { type: ['string', 'null'] }, quit_on: { type: ['string', 'null'] },
    tenant_name: { type: ['string', 'null'] }, address: { type: ['string', 'null'] }, problems: { type: 'string' },
  },
};

/** Reads the uploaded, signed NTQ from Rent Manager's file link. The PDF is not kept. */
export async function readSignedNtq(db: Db, url: string, caseId: string): Promise<SignedNtqReading> {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`Could not open the file from Rent Manager (HTTP ${r.status}).`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length > 20_000_000) throw new Error('The file is too large to read.');
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50;
  if (!isPdf) throw new Error('The uploaded file is not a PDF; it has to be checked by eye.');
  const res = await ask<SignedNtqReading>({
    purpose: 'collections_signed_ntq', system: NTQ_SYSTEM, schema: NTQ_SCHEMA, maxTokens: 800, effort: 'low',
    content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf',
      data: Buffer.from(bytes).toString('base64') } }, { type: 'text', text: 'Check this notice.' }],
    ref: { table: 'collections_cases', id: caseId }, db,
  });
  return res.data;
}

/* ------------------------------------------------------- a court document */

export type CourtDocReading = {
  title: string; doc_date: string | null;
  kind: 'summons_complaint' | 'return_of_service' | 'appearance' | 'default_motion' | 'court_notice' | 'judgment'
    | 'stipulation' | 'noncompliance' | 'execution' | 'motion_to_open' | 'withdrawal' | 'other';
  milestone: { key: string | null; date: string | null };
  appeared: 'yes' | 'no' | null; stipulation: 'yes' | 'no' | null;
  docket_no: string | null; summary: string;
};

const DOC_SYSTEM = `You read one Connecticut Housing Session (summary process / eviction) court document.
Return:
- title: short name of the document.
- doc_date: the date on it (filing, entry or hearing date) YYYY-MM-DD.
- kind: one of the listed kinds.
- milestone: which tracker date it gives and that date: filed_on (summons & complaint filed), return_on (return date),
  court_on (court date / default judgment filed), judgment_on (judgment or stipulated judgment entered),
  noncompliance_on (affidavit of non-compliance filed), execution_on (execution issued), motion_on (motion to open hearing date),
  eviction_on (scheduled eviction / lockout date). null if none.
- appeared: "yes" if it shows the tenant filed an appearance, "no" if it shows none / default, else null.
- stipulation: "yes" if a stipulated judgment/agreement, "no" if a judgment without stipulation, else null.
- docket_no: the docket number if shown.
- summary: one plain sentence, no legal advice.`;

const DOC_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['title', 'doc_date', 'kind', 'milestone', 'appeared', 'stipulation', 'docket_no', 'summary'],
  properties: {
    title: { type: 'string' }, doc_date: { type: ['string', 'null'] },
    kind: { type: 'string', enum: ['summons_complaint', 'return_of_service', 'appearance', 'default_motion', 'court_notice',
      'judgment', 'stipulation', 'noncompliance', 'execution', 'motion_to_open', 'withdrawal', 'other'] },
    milestone: { type: 'object', additionalProperties: false, required: ['key', 'date'], properties: {
      key: { anyOf: [{ type: 'string', enum: ['filed_on', 'return_on', 'court_on', 'judgment_on', 'noncompliance_on', 'execution_on', 'motion_on', 'eviction_on'] }, { type: 'null' }] },
      date: { type: ['string', 'null'] } } },
    appeared: { anyOf: [{ type: 'string', enum: ['yes', 'no'] }, { type: 'null' }] },
    stipulation: { anyOf: [{ type: 'string', enum: ['yes', 'no'] }, { type: 'null' }] },
    docket_no: { type: ['string', 'null'] }, summary: { type: 'string' },
  },
};

export async function readCourtDoc(db: Db, bytes: Uint8Array, caseId: string): Promise<CourtDocReading> {
  const res = await ask<CourtDocReading>({
    purpose: 'collections_court_doc', system: DOC_SYSTEM, schema: DOC_SCHEMA, maxTokens: 900, effort: 'low',
    content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf',
      data: Buffer.from(bytes).toString('base64') } }, { type: 'text', text: 'Read this court document.' }],
    ref: { table: 'collections_cases', id: caseId }, db,
  });
  return res.data;
}

/* ------------------------------------------------ a stipulation, read whole (handwriting included) */

export type StipReading = {
  docket_no: string | null;
  /** The day the parties signed it (or the court approved it). */
  agreed_on: string | null;
  /** "NON-FINAL stay" → no; "FINAL stay" → yes. */
  final_stay: 'yes' | 'no' | null;
  stay_through: string | null;
  uo_amount: number | null;
  arrearage_total: number | null;
  reinstated_on: string | null;
  payments: { due: string; amount: number | null; kind: 'uo' | 'arrearage' | 'other'; note: string | null }[];
  doubts: string[];
};

const STIP_SYSTEM = `You read a Connecticut Housing Session "Stipulated Agreement of the Parties" (summary process). It is usually
a printed form filled in by hand. Read the handwriting carefully.
Return:
- docket_no as written.
- agreed_on: the date the parties signed (YYYY-MM-DD), else the judge's signed date.
- final_stay: "no" when the stay of execution is NON-FINAL, "yes" when FINAL, else null.
- stay_through: the date the stay of execution runs through, as the judgment's header sentence gives it ("Judgment for possession may enter in
  favor of the Plaintiff with a NON-FINAL (or FINAL) stay of execution through <date>"). This is the stipulation's end, not the last payment's date.
- uo_amount: the monthly use and occupancy (U&O) amount in paragraph 1.
- arrearage_total: the total the tenant acknowledges owing in paragraph 2.
- reinstated_on: the date the tenant is reinstated in good standing (paragraph 8).
- payments: every payment in paragraph 3, one row per due date. A line like "$781 (arrearage) due on or before 10/31, 11/30, 12/31/26 & 1/31/27"
  is four rows of $781. Work out the year of each date from the agreement's dates (the schedule runs forward from the agreement).
  kind: "uo" for use and occupancy / rent, "arrearage" for arrears, "other" for anything else. note: a few words if something is unusual, else null.
  Sort by due date. Dates as YYYY-MM-DD.
- doubts: anything hard to read or that a person should check (empty if none).
Never guess an amount you cannot read: use null and say so in doubts.`;

const STIP_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['docket_no', 'agreed_on', 'final_stay', 'stay_through', 'uo_amount', 'arrearage_total', 'reinstated_on', 'payments', 'doubts'],
  properties: {
    docket_no: { type: ['string', 'null'] }, agreed_on: { type: ['string', 'null'] },
    final_stay: { anyOf: [{ type: 'string', enum: ['yes', 'no'] }, { type: 'null' }] }, stay_through: { type: ['string', 'null'] },
    uo_amount: { type: ['number', 'null'] }, arrearage_total: { type: ['number', 'null'] }, reinstated_on: { type: ['string', 'null'] },
    payments: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['due', 'amount', 'kind', 'note'], properties: {
      due: { type: 'string' }, amount: { type: ['number', 'null'] }, kind: { type: 'string', enum: ['uo', 'arrearage', 'other'] }, note: { type: ['string', 'null'] } } } },
    doubts: { type: 'array', items: { type: 'string' } },
  },
};

export async function readStipulation(db: Db, bytes: Uint8Array, caseId: string): Promise<StipReading> {
  const res = await ask<StipReading>({
    purpose: 'collections_stipulation', system: STIP_SYSTEM, schema: STIP_SCHEMA, maxTokens: 2500, effort: 'medium',
    content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf',
      data: Buffer.from(bytes).toString('base64') } }, { type: 'text', text: 'Read this stipulation and its payment schedule.' }],
    ref: { table: 'collections_cases', id: caseId }, db,
  });
  const ok = (d: any) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
  const r = res.data;
  return { ...r, agreed_on: ok(r.agreed_on), stay_through: ok(r.stay_through), reinstated_on: ok(r.reinstated_on),
    payments: (r.payments ?? []).filter((p) => ok(p.due)).sort((a, b) => a.due.localeCompare(b.due)) };
}

/* ------------------------------------------- a file attached to a history note */

export type AttachmentReading = {
  /** Whether it bears on what the tenant owes or on an eviction. Only relevant files are brought into the review. */
  relevant: boolean;
  kind: 'payment_proof' | 'payment_plan' | 'assistance' | 'hardship' | 'court_or_attorney' | 'notice' | 'lease'
    | 'correspondence' | 'other';
  doc_date: string | null;
  summary: string;
  promise_date: string | null;
  promise_amount: number | null;
};

const FILE_SYSTEM = `You read one file attached to a tenant's history note in Rent Manager, for a monthly collections review
(who owes rent, and whether to start an eviction).
Decide:
- relevant: true only if the file bears on what the tenant owes, on paying it, or on an eviction: a payment receipt,
  money order or check copy; a payment plan or promise to pay; a rental assistance application or approval (UniteCT,
  social services, a charity, a housing authority); a hardship letter; a court, marshal or attorney paper; a notice to the
  tenant about money or the lease; a lease, renewal or rent change; a letter or message about the balance.
  Also relevant: proof of money the tenant is waiting on to pay (a benefits, Social Security, workers' compensation, unemployment
  or insurance approval, award, hearing or check), or a screenshot of a payment sent or a message promising one.
  Not relevant: maintenance, inspection or unit photos, ID copies, applications and screening, anything unrelated to money owed.
- kind: the closest listed kind.
- doc_date: the date on the file (YYYY-MM-DD), else null.
- summary: at most 25 words, plain and factual, what it says that matters for collections. For a file that is not relevant, say what it is in a few words.
  Never repeat a Social Security number, date of birth, bank or card number, or any other identifying number.
- promise_date / promise_amount: a dated promise or agreement to pay in the file (YYYY-MM-DD; dollars only when one total is stated), else null.
  A program's or agency's commitment to send money is one: "check to follow within 15-30 business days" is promise_date = the far end of
  the window counted from the file's date (30 business days, weekdays only), promise_amount = the amount committed.
  In the summary, keep any window or date for the money in the file's own words ("check to follow within 15-30 business days").
No advice, no legal opinion. Never invent what is not on the page.`;

const FILE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['relevant', 'kind', 'doc_date', 'summary', 'promise_date', 'promise_amount'],
  properties: {
    relevant: { type: 'boolean' },
    kind: { type: 'string', enum: ['payment_proof', 'payment_plan', 'assistance', 'hardship', 'court_or_attorney', 'notice', 'lease', 'correspondence', 'other'] },
    doc_date: { type: ['string', 'null'] }, summary: { type: 'string' },
    promise_date: { type: ['string', 'null'] }, promise_amount: { type: ['number', 'null'] },
  },
};

/** What kind of file the bytes are, from their first bytes: only PDFs and pictures can be read. */
function fileType(b: Uint8Array): 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | null {
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

/**
 * Reads one attached file from Rent Manager's download link and says whether it matters
 * to the review. The file itself is not kept: only the reading is.
 * A file that is not a PDF or a picture, or too large, comes back unread (relevant: false)
 * with the reason, so it is not tried again every month.
 */
export async function readAttachment(db: Db, url: string): Promise<AttachmentReading & { unread?: string }> {
  const unread = (why: string) => ({ relevant: false, kind: 'other' as const, doc_date: null, summary: why,
    promise_date: null, promise_amount: null, unread: why });
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`Could not open the file from Rent Manager (HTTP ${r.status}).`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length > 15_000_000) return unread('Too large to read');
  const type = fileType(bytes);
  if (!type) return unread('Not a PDF or a picture; not read');
  const data = Buffer.from(bytes).toString('base64');
  const res = await ask<AttachmentReading>({
    purpose: 'collections_attachment', system: FILE_SYSTEM, schema: FILE_SCHEMA, maxTokens: 900, effort: 'low',
    model: (await aiSettings(db)).model_light,
    content: [type === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: type, data } }
      : { type: 'image', source: { type: 'base64', media_type: type, data } },
    { type: 'text', text: 'Read this file.' }],
    db,
  });
  const ok = (d: any) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
  return { ...res.data, doc_date: ok(res.data.doc_date), promise_date: ok(res.data.promise_date),
    summary: String(res.data.summary ?? '').slice(0, 300) };
}
