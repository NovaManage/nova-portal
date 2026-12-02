/**
 * The lease for the attorney's email, found by reading the tenant's files (owner, Nov 2026).
 *
 * Every file attached to the tenant's history notes in Rent Manager is read by the model
 * (through `ask()`), newest first, until a signed lease is found; `pickLeaseFiles` then says
 * which go: the lease if it is still running, else the lease and the renewals after it; only
 * renewals when there is no lease; nothing (and the email says so) when there is neither.
 * Until Nov 2026 the files were picked by their names ("lease", "renew"), and a lease saved as
 * "scan_0412.pdf" was never found.
 *
 * A file is read once: its reading is kept on the case (`checks.lease_reads`, by history note),
 * never the file itself. Server-only; the caller has already checked the person may see the case.
 */
import type { Db } from '@/lib/ai';
import { ask, aiSettings } from '@/lib/ai';
import { rmHistoryFiles, rmFileBytes, type RmFile } from '@/lib/collections-emails';
import { pickLeaseFiles, leaseFilesFor, type LeaseReading } from '@/lib/collections-stages';
import { todayNY } from '@/lib/collections';

/** At most this many files are read for one email (newest first), so one email cannot run away with the budget. */
const MAX_READS = 40;
const AT_ONCE = 4;

const SYSTEM = `You read one file attached to a tenant's history in Rent Manager (property management), to find the tenant's lease
for an eviction attorney. Say:
- kind: "lease" for a residential lease agreement (the full lease, not a single page about something else); "renewal" for a lease
  renewal, extension or rent-change agreement that continues an earlier lease; "other" for anything else (notices, receipts,
  applications, IDs, letters, court papers, photos, inspection reports).
- signed: true only if the tenant's signature (handwritten or electronic) is on it.
- start / end: the term it covers (YYYY-MM-DD), else null. A month-to-month term has no end (null).
- summary: at most 15 words, what the file is. Never repeat a Social Security number, date of birth or account number.
Never invent what is not on the page.`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['kind', 'signed', 'start', 'end', 'summary'],
  properties: {
    kind: { type: 'string', enum: ['lease', 'renewal', 'other'] }, signed: { type: 'boolean' },
    start: { type: ['string', 'null'] }, end: { type: ['string', 'null'] }, summary: { type: 'string' },
  },
};

const day = (d: any) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);

/** Reads one history-note file: what it is, whether it is signed, its term. Unreadable files are "other". */
async function readOne(db: Db, c: any, f: RmFile): Promise<Omit<LeaseReading, 'id' | 'date' | 'name'>> {
  const file = await rmFileBytes(c, f.id);
  if (!file) return { kind: 'other', signed: false, start: null, end: null, summary: 'Could not be opened from Rent Manager' };
  const b = file.content;
  const pdf = b[0] === 0x25 && b[1] === 0x50;
  const img = (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50);
  if ((!pdf && !img) || b.length > 15_000_000) return { kind: 'other', signed: false, start: null, end: null, summary: 'Not a PDF or a picture; not read' };
  const data = Buffer.from(b).toString('base64');
  const res = await ask<{ kind: LeaseReading['kind']; signed: boolean; start: string | null; end: string | null; summary: string }>({
    purpose: 'collections_lease', system: SYSTEM, schema: SCHEMA, maxTokens: 400, effort: 'low',
    model: (await aiSettings(db)).model_light,
    content: [pdf ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
      : { type: 'image', source: { type: 'base64', media_type: b[0] === 0xff ? 'image/jpeg' : 'image/png', data } },
    { type: 'text', text: `File name: ${f.name}. History note: ${f.note || '(none)'}. Read this file.` }],
    ref: { table: 'collections_cases', id: c.id }, db,
  });
  const r = res.data;
  return { kind: ['lease', 'renewal'].includes(r.kind) ? r.kind : 'other', signed: Boolean(r.signed), start: day(r.start), end: day(r.end),
    summary: String(r.summary ?? '').slice(0, 160) };
}

export type LeaseFind = {
  /** Every file on the tenant's history, newest first, with what it was read as (when it was). */
  files: (RmFile & { read?: Omit<LeaseReading, 'id' | 'date' | 'name'> })[];
  ids: number[]; status: 'lease' | 'lease_renewals' | 'renewals' | 'none'; text: string;
  /** Reading stopped early (the budget, or too many files): the names were used instead for the rest. */
  partial?: string;
};

/** Finds the lease files for the attorney's email, reading the tenant's files as needed. */
export async function findLeaseFiles(db: Db, c: any): Promise<LeaseFind> {
  const all = (await rmHistoryFiles(c, /lease|renew/i)).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const kept: Record<string, any> = { ...(c.checks?.lease_reads ?? {}) };
  const readings: LeaseReading[] = [];
  let partial: string | undefined;
  let found = false;
  let fresh = 0;
  for (let i = 0; i < all.length && !found; i += AT_ONCE) {
    const batch = all.slice(i, i + AT_ONCE);
    if (i >= MAX_READS) { partial = `Only the newest ${MAX_READS} files were read.`; break; }
    try {
      const got = await Promise.all(batch.map(async (f) => {
        if (kept[f.id]) return kept[f.id];
        const r = await readOne(db, c, f); kept[f.id] = r; fresh++; return r;
      }));
      batch.forEach((f, j) => readings.push({ id: f.id, date: f.date, name: f.name, ...got[j] }));
      found = readings.some((r) => r.kind === 'lease' && r.signed);
    } catch (e: any) {
      partial = `The files could not all be read (${String(e?.message ?? e).slice(0, 140)}); the rest were picked by their names.`;
      break;
    }
  }
  // What was read is kept on the case, so the next email does not read the same files again.
  if (fresh) await (db as any).from('collections_cases').update({ checks: { ...(c.checks ?? {}), lease_reads: kept } }).eq('id', c.id);
  const pick = pickLeaseFiles(readings, todayNY());
  if (partial && pick.status === 'none') {
    // Reading stopped before a lease was found: fall back to the names for the files not read.
    const read = new Set(readings.map((r) => r.id));
    const byName = leaseFilesFor(all.filter((f) => !read.has(f.id)));
    if (byName.length) return { files: all.map((f) => ({ ...f, read: kept[f.id] })), ids: byName.map((f) => f.id), status: 'lease',
      text: `Picked by file name (not read): ${byName.map((f) => f.name).join(', ')}. Check it is the signed, current lease.`, partial };
  }
  return { files: all.map((f) => ({ ...f, read: kept[f.id], match: pick.ids.includes(f.id) })), ...pick, partial };
}
