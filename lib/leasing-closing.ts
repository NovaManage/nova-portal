/**
 * Leasing: proving a step after approval with a file in the prospect's Rent Manager history (owner, Dec 8
 * 2026): a lease signed outside Rent Manager is accepted "only if it can find the signed lease in the
 * prospect's history notes attachments, same way we do for collections to find a lease, but here it will
 * have to be recent"; an agency's promise-to-pay letter is read "to make sure what the letter covers".
 *
 * Each recent file (lib/leasing-closing-core.ts RECENT_FILE_DAYS) attached to the prospect's history notes
 * is read by the model through `ask()`, newest first, until one proves the step. Nothing is written to Rent
 * Manager. Server only: the caller (lib/leasing-actions.ts) has checked the person may edit the lead.
 */
import { ask, aiSettings, type Db } from '@/lib/ai';
import { withRm } from '@/lib/rm-client';
import { todayNY } from '@/lib/dates';
import { recentFile, type FileReading } from '@/lib/leasing-closing-core';

/** At most this many files are read for one check, so one press cannot run away with the month's budget. */
const MAX_READS = 8;

export type ProspectFile = { note_id: number; date: string; name: string; note: string };

/** The files attached to the prospect's history notes in its own location, newest first, recent only. */
export async function prospectFiles(location: number, prospectId: number): Promise<ProspectFile[]> {
  const today = todayNY();
  return withRm(async (rm) => {
    const notes = await rm.getAll('HistoryNotes', location, {
      filters: `ParentID,eq,${prospectId};EntityType,eq,Prospect`, fields: 'HistoryID,HistoryDate,Note,FileID,Attachment', embeds: 'Attachment' });
    return notes.filter((n: any) => Number(n.FileID) > 0 && recentFile(String(n.HistoryDate), today))
      .map((n: any) => ({ note_id: Number(n.HistoryID), date: String(n.HistoryDate).slice(0, 10),
        name: String(n.Attachment?.Name ?? n.Attachment?.FileName ?? `File ${n.FileID}`), note: String(n.Note ?? '').replace(/\s+/g, ' ').trim().slice(0, 160) }))
      .sort((a: ProspectFile, b: ProspectFile) => b.date.localeCompare(a.date) || b.note_id - a.note_id);
  });
}

/** One file's bytes, only if it is still on this prospect's history. */
async function fileBytes(location: number, prospectId: number, noteId: number): Promise<Uint8Array | null> {
  return withRm(async (rm) => {
    const r = await rm.request('GET', `HistoryNotes/${noteId}`, { locationId: location, query: { embeds: 'Attachment' } });
    const n = Array.isArray(r.data) ? r.data[0] : r.data;
    if (!n || Number(n.ParentID) !== prospectId || !n.Attachment?.DownloadURL) return null;
    const f = await fetch(n.Attachment.DownloadURL, { cache: 'no-store' });
    return f.ok ? new Uint8Array(await f.arrayBuffer()) : null;
  });
}

const SYSTEM = `You read one file attached to a rental applicant's history in Rent Manager (property management), after their
application was approved. Say what it is:
- kind: "lease" for a residential lease agreement for this applicant (the lease itself, not an addendum, application or notice);
  "agency_letter" for a letter from a housing agency, charity or program promising to pay money for this applicant
  (a promise-to-pay, a commitment or voucher letter); "other" for anything else.
- signed: a lease with the tenant's signature on it (handwritten or electronic). false for anything else.
- agency: the agency's name for a letter, else null.
- covers_deposit / covers_rent: whether the letter promises to pay the security deposit / the first month's rent.
- deposit_cents / rent_cents: the amount promised for each, in cents (e.g. $1,195.00 is 119500), or null when no amount is named.
- summary: at most 15 words, what the file is. Never repeat a Social Security number, date of birth or account number.
Never invent what is not on the page.`;

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['kind', 'signed', 'agency', 'covers_deposit', 'deposit_cents', 'covers_rent', 'rent_cents', 'summary'],
  properties: {
    kind: { type: 'string', enum: ['lease', 'agency_letter', 'other'] }, signed: { type: 'boolean' }, agency: { type: ['string', 'null'] },
    covers_deposit: { type: 'boolean' }, deposit_cents: { type: ['integer', 'null'] },
    covers_rent: { type: 'boolean' }, rent_cents: { type: ['integer', 'null'] }, summary: { type: 'string' },
  },
};

async function readOne(db: Db, location: number, prospectId: number, f: ProspectFile, leadId: string): Promise<FileReading> {
  const other = (summary: string): FileReading => ({ kind: 'other', signed: false, agency: null, covers_deposit: false, deposit_cents: null,
    covers_rent: false, rent_cents: null, summary });
  const b = await fileBytes(location, prospectId, f.note_id);
  if (!b) return other('Could not be opened from Rent Manager');
  const pdf = b[0] === 0x25 && b[1] === 0x50;
  const img = (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50);
  if ((!pdf && !img) || b.length > 15_000_000) return other('Not a PDF or a picture; not read');
  const data = Buffer.from(b).toString('base64');
  const r = await ask<FileReading>({
    purpose: 'leasing_closing_file', system: SYSTEM, schema: SCHEMA, maxTokens: 400, effort: 'low', model: (await aiSettings(db)).model_light,
    content: [pdf ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
      : { type: 'image', source: { type: 'base64', media_type: b[0] === 0xff ? 'image/jpeg' : 'image/png', data } },
    { type: 'text', text: `File name: ${f.name}. History note: ${f.note || '(none)'}. Read this file.` }],
    ref: { table: 'leasing_leads', id: leadId }, db,
  });
  const x = r.data;
  const cents = (v: any) => (Number.isInteger(v) && v >= 0 ? v : null);
  return { kind: x.kind === 'lease' || x.kind === 'agency_letter' ? x.kind : 'other', signed: Boolean(x.signed), agency: x.agency ? String(x.agency).slice(0, 120) : null,
    covers_deposit: Boolean(x.covers_deposit), deposit_cents: cents(x.deposit_cents), covers_rent: Boolean(x.covers_rent), rent_cents: cents(x.rent_cents),
    summary: String(x.summary ?? '').slice(0, 160) };
}

/**
 * The newest recent file that is what is looked for: a signed lease, or an agency's letter. Returns it with
 * what it was read as, or null with what was read, so the person is told what was found instead.
 */
export async function findFile(db: Db, o: { location: number; prospectId: number; leadId: string; want: 'signed_lease' | 'agency_letter' }):
  Promise<{ file: ProspectFile; reading: FileReading } | { file: null; looked: number; read: { name: string; summary: string }[] }> {
  const files = await prospectFiles(o.location, o.prospectId);
  const read: { name: string; summary: string }[] = [];
  // A file whose name or note says what it is goes first; the rest after, newest first.
  const likely = o.want === 'signed_lease' ? /lease|sign/i : /agency|promise|letter|voucher|commit|pay/i;
  const order = [...files].sort((a, b) => Number(likely.test(`${b.name} ${b.note}`)) - Number(likely.test(`${a.name} ${a.note}`)));
  for (const f of order.slice(0, MAX_READS)) {
    const r = await readOne(db, o.location, o.prospectId, f, o.leadId);
    if (o.want === 'signed_lease' ? r.kind === 'lease' && r.signed : r.kind === 'agency_letter') return { file: f, reading: r };
    read.push({ name: f.name, summary: r.summary });
  }
  return { file: null, looked: files.length, read };
}
