/**
 * Served NTQs back from the marshal in one scanned PDF.
 *
 * The model reads the file, fifteen pages at a time, and says which pages are one tenant's
 * notice (a notice can run to more than one page: the NTQ, the return of
 * service, the Right to Counsel). Each group is matched to an open case by
 * the same check a single upload gets (names, street number and unit, quit
 * date). A person sees the proposal, changes any match, and only then is the
 * file split: each part is attached to its case and posted to Rent Manager.
 */

import { PDFDocument } from 'pdf-lib';
import { ask } from '@/lib/ai';
import { ntqMatches } from '@/lib/collections';
import { partsOf, joinParts, servedFileOn, type BatchGroup, type PartGroup } from '@/lib/collections-batch-parts';
import { fmtDay } from '@/lib/collections';

type Db = any;

export type { BatchGroup };
export type BatchProposal = BatchGroup & { case_id: string | null; case_name: string | null; why: string; score: number };

const SYSTEM = `You sort a scanned batch of Connecticut Notices to Quit returned by the state marshal.
The PDF holds many tenants' notices one after another. One tenant's notice may be one page or several
(the notice, the marshal's return of service, the Right to Counsel notice in English and Spanish).
Group the pages by tenant, in order, covering every page exactly once. For each group, from the pages only:
- pages: the page numbers (1-based) of that tenant's notice.
- tenant_name: the occupants named on the notice, as written.
- address: the premises (street number, street, unit, city), as written.
- served_on: the date of service on the marshal's return (YYYY-MM-DD), else null.
- quit_on: the quit date printed on the notice (YYYY-MM-DD), else null.
- is_ntq, signed (landlord/agent line signed), marshal_return (return of service present), notarized (report only; not required).
- problems: short plain list of anything missing or unreadable, or "". A missing notary is not a problem.
A page that belongs to no notice (a cover sheet, a blank page) goes in its own group with is_ntq false.
You may be given one part of a longer batch: number its pages from 1 all the same.
continues_previous: true only for a group starting on page 1 when it is said this is not the first part,
and its pages carry on a notice begun before it (a return of service or Right to Counsel with no notice
of its own); else false.`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['groups'],
  properties: { groups: { type: 'array', items: {
    type: 'object', additionalProperties: false,
    required: ['continues_previous', 'pages', 'tenant_name', 'address', 'served_on', 'quit_on', 'is_ntq', 'signed', 'marshal_return', 'notarized', 'problems'],
    properties: {
      continues_previous: { type: 'boolean' },
      pages: { type: 'array', items: { type: 'integer' } },
      tenant_name: { type: ['string', 'null'] }, address: { type: ['string', 'null'] },
      served_on: { type: ['string', 'null'] }, quit_on: { type: ['string', 'null'] },
      is_ntq: { type: 'boolean' }, signed: { type: 'boolean' }, marshal_return: { type: 'boolean' }, notarized: { type: 'boolean' },
      problems: { type: 'string' },
    },
  } } },
};

async function readInParts(db: Db, pdf: PDFDocument, pages: number): Promise<BatchGroup[]> {
  const parts = partsOf(pages);
  const settled = await Promise.allSettled(parts.map(async ({ from, to }, i) => {
    const one = await PDFDocument.create();
    const idx = Array.from({ length: to - from + 1 }, (_, k) => from - 1 + k);
    for (const p of await one.copyPages(pdf, idx)) one.addPage(p);
    const bytes = await one.save();
    const r = await ask<{ groups: PartGroup[] }>({
      purpose: 'collections_served_batch', system: SYSTEM, schema: SCHEMA, maxTokens: 8000, effort: 'medium',
      content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from(bytes).toString('base64') } },
        { type: 'text', text: `This PDF has ${to - from + 1} pages, numbered 1 to ${to - from + 1}. `
          + (i === 0 ? 'It is the first part (or the whole batch). ' : 'It is not the first part of the batch. ')
          + 'Group them by tenant.' }],
      ref: { table: 'collections_cases', id: null }, db,
    });
    /* The model numbers the part's own pages; they are put back in the batch's numbering here,
       and a number outside the part is dropped (its page then shows as not read, never lost). */
    const groups = (r.data.groups ?? []).map((g) => ({ ...g,
      continues_previous: i > 0 && Boolean(g.continues_previous),
      pages: (g.pages ?? []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= to - from + 1).map((n) => n + from - 1) }));
    return { from, groups };
  }));
  // One part failing leaves its pages "not read" to match by hand; only when none was read is it an error.
  const read = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  if (!read.length) throw (settled[0] as PromiseRejectedResult).reason;
  return joinParts(read);
}

/** Reads the batch and proposes a case for each tenant's pages. Nothing is attached yet. */
export async function proposeBatch(db: Db, path: string): Promise<{ pages: number; groups: BatchProposal[] }> {
  const dl = await db.storage.from('collections-docs').download(path);
  if (dl.error || !dl.data) throw new Error(dl.error?.message ?? 'The file did not upload.');
  const bytes = new Uint8Array(await dl.data.arrayBuffer());
  if (!(bytes[0] === 0x25 && bytes[1] === 0x50)) throw new Error('Only a PDF can be split.');
  if (bytes.length > 30_000_000) throw new Error('The PDF is over 30 MB — split it in two and upload each half.');
  const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = pdf.getPageCount();
  if (pages > 100) throw new Error(`The PDF has ${pages} pages; upload at most 100 at a time.`);

  const read = await readInParts(db, pdf, pages);

  // Cases waiting for their served NTQ (and any issued case, in case it was marked served by hand).
  const { data: open } = await db.from('collections_cases_seen').select('id, name, unit, quit_on, letters, issued_on, served_on, signed_ntq')
    .eq('status', 'open').not('issued_on', 'is', null);
  const seen = new Set<number>();
  const groups: BatchProposal[] = [];
  for (const g of read) {
    const pg = [...new Set((g.pages ?? []).map(Number).filter((n) => n >= 1 && n <= pages && !seen.has(n)))].sort((a, b) => a - b);
    if (!pg.length) continue;
    pg.forEach((n) => seen.add(n));
    let best: { c: any; m: ReturnType<typeof ntqMatches> } | null = null;
    if (g.is_ntq) for (const c of open ?? []) {
      const m = ntqMatches(c, g);
      if (m.ok && (!best || m.score > best.m.score)) best = { c, m };
    }
    // The case these pages are for already has its served NTQ on file: skipped, and said so.
    const had = best ? servedFileOn(best.c) : null;
    if (best && had !== null) {
      groups.push({ ...g, pages: pg, case_id: null, case_name: best.c.name, score: best.m.score,
        why: `${best.c.name} already has a served NTQ uploaded${had ? ` (${fmtDay(had)})` : ''}, so these pages are skipped` });
      continue;
    }
    groups.push({ ...g, pages: pg, case_id: best?.c.id ?? null, case_name: best?.c.name ?? null,
      why: best ? 'matches' : g.is_ntq ? 'no open case matches these names and address' : 'not a notice', score: best?.m.score ?? 0 });
  }
  // Any page the reading missed is shown on its own, so nothing silently drops out.
  for (let n = 1; n <= pages; n++) if (!seen.has(n)) groups.push({ pages: [n], tenant_name: null, address: null, served_on: null, quit_on: null,
    is_ntq: false, signed: false, marshal_return: false, notarized: false, problems: 'Not read', case_id: null, case_name: null, why: 'not read', score: 0 });
  groups.sort((a, b) => a.pages[0] - b.pages[0]);
  return { pages, groups };
}

/** One tenant's pages cut out of the batch, saved on the case. Returns the new file's path. */
export async function cutPages(db: Db, path: string, pages: number[], caseId: string): Promise<{ path: string; bytes: Uint8Array }> {
  const dl = await db.storage.from('collections-docs').download(path);
  if (dl.error || !dl.data) throw new Error(dl.error?.message ?? 'The batch file is gone; upload it again.');
  const src = await PDFDocument.load(new Uint8Array(await dl.data.arrayBuffer()), { ignoreEncryption: true });
  const out = await PDFDocument.create();
  for (const p of await out.copyPages(src, pages.map((n) => n - 1))) out.addPage(p);
  const bytes = await out.save();
  const dest = `${caseId}/served-${Date.now()}.pdf`;
  const { error } = await db.storage.from('collections-docs').upload(dest, bytes, { contentType: 'application/pdf' });
  if (error) throw new Error(error.message);
  return { path: dest, bytes };
}
