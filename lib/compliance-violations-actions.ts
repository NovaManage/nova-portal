'use server';

/**
 * Compliance › Violations and Section 8: everything a person does. Each action checks its part first
 * (refusalAll), then works with the person's own session so row level security keeps them to their
 * properties. The service-role client is used only where the database keeps a table from signed-in
 * people on purpose: the AppWork write log, and the property links that say which AppWork property is
 * which (each read after the checks above).
 */
import { revalidatePath } from 'next/cache';
import type { Result as Shared } from '@/lib/actions';
import { PDFDocument } from 'pdf-lib';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusalAll, type Need } from '@/lib/permissions/server';
import { signedIn } from '@/lib/compliance-data';
import { todayNY } from '@/lib/dates';
import { sha256, AiUnavailable } from '@/lib/ai';
import {
  AppworkError, appworkConfigured, appworkWritesOn, awAddNote, awAddWebhook, awCreateOrder, awOrder, awUnits, awUpload, awWebhooks,
} from '@/lib/appwork';
import { normalizeOrder } from '@/lib/compliance-core';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { nodeOf } from '@/lib/property-foundation';
import {
  addDays, awUnitFor, categoriesOf, docTypeLabel, emailList, isDay, letterFileProblem, movedLetters, theLetterItself, LETTER_MAX_BYTES, phoneDigits, KIND_LABEL, orderDue, orderText, tenantMatch, APPEAL_RESULT_LABEL, CLOSED_HOW,
  type AppealResult, type Item, type Kind, type LetterDoc, type SameFile,
} from '@/lib/compliance-violations-core';
import { loadUnits, placeOf } from '@/lib/compliance-violations-data';
import { resolveUnit, settleUnits } from '@/lib/compliance-violations-unit';
import { callsForNumber, telebroadConfigured, TelebroadError } from '@/lib/telebroad';
import { readLetterFile, sniff } from '@/lib/compliance-violations-ai';
import { readHap, refreshHap, refreshOrders } from '@/lib/compliance-violations-run';
import { rmConfigured, withRm } from '@/lib/rm-client';
import { portalUrl } from '@/lib/payroll-notify';

/** The shared answer (lib/actions.ts), with what an action hands back beside it. */
type Result<T = object> = (Extract<Shared, { ok: true }> & T) | Extract<Shared, { ok: false }>;

const CASES = 'compliance.violations.cases';
const EDIT: Array<[string, Need]> = [[CASES, 'edit']];
const VIEW: Array<[string, Need]> = [[CASES, 'view']];
const READ_LETTERS: Array<[string, Need]> = [[CASES, 'edit'], ['compliance.read_letters', 'allow']];
const MAKE_ORDERS: Array<[string, Need]> = [[CASES, 'edit'], ['compliance.create_orders', 'allow']];
const SETUP: Array<[string, Need]> = [['compliance.settings.violations', 'edit']];

const MAX_PAGES = 100;

async function who(checks: Array<[string, Need]>): Promise<{ ok: true; sb: any; id: string } | { ok: false; error: string }> {
  const sb = await supabaseServer();
  const id = await signedIn(sb);
  if (!id) return { ok: false, error: 'Not signed in.' };
  const refused = await refusalAll(sb, checks);
  if (refused) return { ok: false, error: refused };
  return { ok: true, sb, id };
}

const touch = (caseId?: string | null) => {
  revalidatePath('/compliance', 'layout');
  if (caseId) revalidatePath(`/compliance/violations/${caseId}`);
};
const fail = (e: unknown): { ok: false; error: string } => ({ ok: false, error: String((e as any)?.message ?? e).slice(0, 300) });
const clip = (v: unknown, max = 500) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

async function event(sb: any, caseId: string, by: string, kind: string, text: string) {
  await sb.from('compliance_vio_events').insert({ case_id: caseId, by, kind, text: text.slice(0, 2000) });
}

/** The case's Rent Manager unit, found after it is filed or its address changes. AI only for someone who may
 *  have letters read with it; a case left without one is tried again in the morning, so this never fails the save. */
async function settle(sb: any, caseId: string) {
  try { await settleUnits(sb, [caseId], { ai: !(await refusalAll(sb, READ_LETTERS)) }); } catch { /* the morning tries again */ }
}

async function nameOf(sb: any, id: string) {
  const { data } = await sb.from('profiles').select('full_name, email').eq('id', id).maybeSingle();
  return data?.full_name || data?.email || 'a portal user';
}

/* ================================================================== letters */

const safeName = (name: string) => (String(name || 'letter').normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(-80) || 'letter');

/**
 * The first step of an upload: a row for each file, so the file's path (<row id>/<name>) can be held to
 * the row's property limit by storage's own rule. The browser then puts the file there itself (a file
 * through a server action would pass Vercel's 4.5 MB limit). The answer has one entry per file, in order:
 * a file that can't be taken says why and gets no row, and the others go on without it.
 */
export async function startLetters(files: { name: string; size: number; type: string }[]): Promise<Result<{ docs: ({ id: string; path: string } | { refused: string })[] }>> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!Array.isArray(files) || !files.length) return { ok: false, error: 'Choose a letter to upload.' };
  if (files.length > 20) return { ok: false, error: 'Up to 20 files at a time.' };
  const docs: ({ id: string; path: string } | { refused: string })[] = [];
  for (const f of files) {
    const refused = letterFileProblem(f);
    if (refused) { docs.push({ refused }); continue; }
    const { data, error } = await me.sb.from('compliance_vio_docs').insert({ file_name: String(f.name).slice(0, 200), mime: f.type, size_bytes: Number(f.size) || null,
      uploaded_by: me.id, status: 'uploading' }).select('id').single();
    if (error) return { ok: false, error: error.message };
    const path = `${data.id}/${safeName(f.name)}`;
    const { error: e2 } = await me.sb.from('compliance_vio_docs').update({ storage_path: path }).eq('id', data.id);
    if (e2) return { ok: false, error: e2.message };
    docs.push({ id: data.id, path });
  }
  return { ok: true, message: 'Ready to upload.', docs };
}

/**
 * Read an uploaded letter with AI. A file uploaded before (letters are forwarded two or three times) is
 * set aside as a copy, unread, so no case is made twice and no money is spent twice; the answer says where
 * the letter itself is, so the page can open it or offer to move it.
 */
export type CopyOf = { docId: string; status: string; caseId: string | null; kind: Kind | null; place: string | null };
export async function readLetter(docId: string): Promise<Result<{ copyOf?: CopyOf; documents?: number }>> {
  const me = await who(READ_LETTERS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(docId)) return { ok: false, error: 'No such letter.' };
  try {
    const { data: doc } = await me.sb.from('compliance_vio_docs').select('id, storage_path, file_name, status, case_id').eq('id', docId).maybeSingle();
    if (!doc) return { ok: false, error: 'No such letter, or not one of your properties.' };
    if (doc.status === 'filed' || doc.status === 'set_aside') return { ok: false, error: 'This letter has been dealt with already.' };
    if (!doc.storage_path?.startsWith(`${docId}/`)) return { ok: false, error: 'The file did not finish uploading. Upload it again.' };
    const dl = await me.sb.storage.from('compliance-docs').download(doc.storage_path);
    if (dl.error || !dl.data) return { ok: false, error: 'The file did not finish uploading. Upload it again.' };
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    const mime = sniff(bytes);
    if (!mime) return { ok: false, error: 'This file is not a PDF or a picture the reader can open.' };
    if (bytes.length > LETTER_MAX_BYTES) return { ok: false, error: 'This file is over 20 MB.' };
    const sha = await sha256(bytes);
    const { data: same } = await me.sb.from('compliance_vio_docs').select('id, file_name, created_at, case_id, status').eq('sha256', sha).neq('id', docId).order('created_at').limit(100);
    const c = theLetterItself((same ?? []) as SameFile[]);
    if (c) {
      const { data: on } = c.case_id ? await me.sb.from('compliance_vio_cases').select('kind, address, unit_name').eq('id', c.case_id).maybeSingle() : { data: null };
      const place = on ? placeOf(on, '') || null : null;
      await me.sb.from('compliance_vio_docs').update({ sha256: sha, mime, status: 'set_aside', case_id: c.case_id ?? null,
        set_aside_why: `The same file as ${c.file_name}, uploaded ${String(c.created_at).slice(0, 10)}.` }).eq('id', docId);
      touch(c.case_id);
      return { ok: true, message: `This is the same file as ${c.file_name}, uploaded before${place ? ` and on the case at ${place}` : ''}. It was set aside and not read again.`,
        copyOf: { docId: c.id, status: c.status, caseId: on ? c.case_id : null, kind: on?.kind ?? null, place } };
    }
    let pages: number | null = mime === 'application/pdf' ? null : 1;
    if (mime === 'application/pdf') {
      try { pages = (await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })).getPageCount(); } catch { pages = null; }
      if (pages != null && pages > MAX_PAGES) return { ok: false, error: `This PDF has ${pages} pages; the reader takes up to ${MAX_PAGES}. Split it and upload the parts.` };
    }
    await me.sb.from('compliance_vio_docs').update({ sha256: sha, mime, pages }).eq('id', docId);
    let documents: LetterDoc[];
    try {
      documents = await readLetterFile(me.sb, bytes, mime, docId, pages);
    } catch (e: any) {
      const msg = e instanceof AiUnavailable ? e.message : `The letter could not be read: ${String(e?.message ?? e).slice(0, 200)}`;
      await me.sb.from('compliance_vio_docs').update({ read_error: msg }).eq('id', docId);
      touch();
      return { ok: false, error: `${msg} You can still fill it in by hand.` };
    }
    // Each letter's Rent Manager unit, where its address alone does not find it: read here so the form opens with it.
    const units = await loadUnits(me.sb).catch(() => []);
    if (units.length) await Promise.all(documents.slice(0, 12).filter((d) => d.kind && d.address).map(async (d) => {
      const { found } = await resolveUnit(me.sb, d, units, { ai: true, ref: { table: 'compliance_vio_docs', id: docId } });
      if (found?.how === 'ai') d.rm_unit = { rm_location_id: found.unit.rm_location_id, rm_unit_id: found.unit.rm_unit_id, name: found.unit.name.trim(), sure: found.sure, why: found.why };
    }));
    if (!documents.length) {
      await me.sb.from('compliance_vio_docs').update({ read_error: 'The reader found no letter in this file.' }).eq('id', docId);
      return { ok: false, error: 'The reader found no letter in this file. Check the scan, or fill it in by hand.' };
    }
    const { error } = await me.sb.from('compliance_vio_docs').update({ reading: { documents }, read_error: null, read_at: new Date().toISOString(), status: 'read' }).eq('id', docId);
    if (error) return { ok: false, error: error.message };
    touch();
    return { ok: true, message: documents.length === 1 ? 'Read. Check it and file it.' : `Read: ${documents.length} letters in this file. Check each and file it.`, documents: documents.length };
  } catch (e) { return fail(e); }
}

/** Throw away an upload that went wrong (not yet on a case): its file and its row. */
export async function discardLetter(docId: string): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(docId)) return { ok: false, error: 'No such letter.' };
  const { data: doc } = await me.sb.from('compliance_vio_docs').select('id, storage_path, case_id, status').eq('id', docId).maybeSingle();
  if (!doc) return { ok: false, error: 'No such letter.' };
  if (doc.case_id || doc.status === 'filed') return { ok: false, error: 'This letter is on a case; it stays with the case.' };
  if (doc.storage_path) await me.sb.storage.from('compliance-docs').remove([doc.storage_path]);
  const { data: gone, error } = await me.sb.from('compliance_vio_docs').delete().eq('id', docId).select('id');
  if (error) return { ok: false, error: error.message };
  // A delete refused by row level security says nothing: check it took.
  if (!gone?.length) return { ok: false, error: 'It could not be removed (no access).' };
  touch();
  return { ok: true, message: 'Removed.' };
}

/** Set aside one letter in a file (index), or the whole file (null): a rental license, a stray letter, a copy. */
export async function setAsideLetter(docId: string, index: number | null, why: string): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  const reason = clip(why, 300);
  if (!reason) return { ok: false, error: 'Say why it is set aside.' };
  const { data: doc } = await me.sb.from('compliance_vio_docs').select('id, reading, status, case_id').eq('id', docId).maybeSingle();
  if (!doc) return { ok: false, error: 'No such letter.' };
  const docs: LetterDoc[] = Array.isArray(doc.reading?.documents) ? doc.reading.documents : [];
  if (index != null) {
    if (!docs[index]) return { ok: false, error: 'No such letter in this file.' };
    docs[index] = { ...docs[index], set_aside: reason };
  } else {
    docs.forEach((d, i) => { if (!d.filed_case_id) docs[i] = { ...d, set_aside: reason }; });
  }
  const done = index == null || docs.every((d) => d.filed_case_id || d.set_aside);
  const anyFiled = docs.some((d) => d.filed_case_id) || !!doc.case_id;
  const { error } = await me.sb.from('compliance_vio_docs').update({ reading: { ...(doc.reading ?? {}), documents: docs },
    ...(done ? { status: anyFiled ? 'filed' : 'set_aside', set_aside_why: anyFiled ? null : reason } : {}) }).eq('id', docId);
  if (error) return { ok: false, error: error.message };
  touch(doc.case_id);
  return { ok: true, message: 'Set aside.' };
}

/* ------------------------------------------------------------------ filing a letter */

export type ItemInput = { id?: string; code?: string | null; description: string; action?: string | null; location?: string | null;
  responsible: 'owner' | 'tenant' | 'both'; paperwork?: boolean; comply_text?: string | null; comply_days?: number | null;
  comply_hours?: number | null; due_on?: string | null; state?: Item['state']; fixed_on?: string | null };

export type CaseInput = {
  kind: Kind; category: string; issuer_id?: string | null; new_issuer?: { name: string; department?: string | null; inspection_firm?: string | null } | null;
  ref_no?: string | null; property_id: string; rm_location_id?: number | null; rm_unit_id?: number | null; unit_name?: string | null; address?: string | null;
  contact_name?: string | null; contact_email?: string | null; contact_phone?: string | null; inspector_name?: string | null;
  letter_date?: string | null; inspection_date?: string | null; received_on: string;
  reinspect_requested_on?: string | null; reinspect_on?: string | null; reinspect_window?: string | null; cited_on?: string | null;
  fine_assessed?: boolean; fine_cents?: number | null; fine_paid_on?: string | null; fine_threat?: string | null;
  tenant_name?: string | null; tenant_phone?: string | null; tenant_email?: string | null; rm_tenant_id?: number | null; abated_from?: string | null; contract_ends?: string | null; follow_by?: string | null;
  summary?: string | null; closed_on?: string | null; closed_how?: string | null;
};

const DAY_FIELDS = ['letter_date', 'inspection_date', 'received_on', 'reinspect_requested_on', 'reinspect_on', 'cited_on', 'fine_paid_on', 'abated_from', 'contract_ends', 'closed_on'] as const;
const TEXT_FIELDS: [keyof CaseInput, number][] = [['ref_no', 80], ['unit_name', 40], ['address', 240], ['contact_name', 160], ['contact_email', 160],
  ['contact_phone', 60], ['inspector_name', 160], ['reinspect_window', 80], ['fine_threat', 300], ['tenant_name', 160], ['tenant_phone', 60], ['tenant_email', 160], ['summary', 600]];
/* A case's notes are its history's notes (addCaseNote), one place for them: the 4,000-character notes column
   is no longer written (scripts/sql/2027-01-27-compliance-violation-notes.sql moved what it held into note events). */

/** A case's fields as a person sent them, checked: only known fields, real days, money in whole cents, no fine on Section 8. */
function caseFields(input: Partial<CaseInput>, whole: boolean): { ok: true; patch: Record<string, unknown> } | { ok: false; error: string } {
  const p: Record<string, unknown> = {};
  if (whole || input.kind !== undefined) {
    if (input.kind !== 'city' && input.kind !== 'section8') return { ok: false, error: 'Say whether it is a city violation or a Section 8 inspection.' };
    p.kind = input.kind;
  }
  const kind = (p.kind ?? input.kind) as Kind | undefined;
  if (whole || input.category !== undefined) {
    if (!kind || !categoriesOf(kind).some((c) => c.key === input.category)) return { ok: false, error: 'Choose what kind of letter it is.' };
    p.category = input.category;
  }
  if (whole || input.property_id !== undefined) {
    if (!isUuid(input.property_id)) return { ok: false, error: 'Choose the property.' };
    p.property_id = input.property_id;
  }
  for (const f of DAY_FIELDS) {
    if (input[f] === undefined && !(whole && f === 'received_on')) continue;
    const v = input[f];
    if (v == null || v === '') { if (f === 'received_on') return { ok: false, error: 'Say when the letter was received.' }; p[f] = null; continue; }
    if (!isDay(v)) return { ok: false, error: `${f.replace(/_/g, ' ')} is not a date.` };
    p[f] = v;
  }
  for (const [f, max] of TEXT_FIELDS) if (input[f] !== undefined) p[f] = clip(input[f], max);
  if (input.rm_location_id !== undefined) p.rm_location_id = Number.isInteger(input.rm_location_id) ? input.rm_location_id : null;
  if (input.rm_unit_id !== undefined) p.rm_unit_id = Number.isInteger(input.rm_unit_id) ? input.rm_unit_id : null;
  if (input.rm_tenant_id !== undefined) p.rm_tenant_id = Number.isInteger(input.rm_tenant_id) ? input.rm_tenant_id : null;
  if (input.issuer_id !== undefined) p.issuer_id = isUuid(input.issuer_id) ? input.issuer_id : null;
  if (input.follow_by !== undefined) p.follow_by = isUuid(input.follow_by) ? input.follow_by : null;
  if (input.closed_how !== undefined) p.closed_how = CLOSED_HOW.some((c) => c.key === input.closed_how) ? input.closed_how : null;
  if (input.fine_assessed !== undefined || input.fine_cents !== undefined) {
    const assessed = input.fine_assessed === true;
    const cents = input.fine_cents == null ? null : Number(input.fine_cents);
    if (cents != null && (!Number.isInteger(cents) || cents < 0)) return { ok: false, error: 'The fine is not an amount.' };
    if (kind === 'section8' && (assessed || cents)) return { ok: false, error: 'A Section 8 inspection has no fine.' };
    // Zero is a value: a fine assessed at $0.00 is kept as assessed.
    p.fine_assessed = assessed; p.fine_cents = assessed ? cents ?? 0 : null;
  }
  if (p.closed_on && input.closed_how === undefined && whole) p.closed_how = 'other';
  return { ok: true, patch: p };
}

function itemRow(i: ItemInput): Record<string, unknown> | null {
  const description = clip(i.description, 1500);
  if (!description) return null;
  return {
    code: clip(i.code, 60), description, action: clip(i.action, 1000), location: clip(i.location, 120),
    responsible: ['owner', 'tenant', 'both'].includes(i.responsible) ? i.responsible : 'owner', paperwork: i.paperwork === true,
    comply_text: clip(i.comply_text, 120),
    comply_days: Number.isInteger(i.comply_days) && (i.comply_days as number) >= 0 ? i.comply_days : null,
    comply_hours: Number.isInteger(i.comply_hours) && (i.comply_hours as number) >= 0 ? i.comply_hours : null,
    due_on: isDay(i.due_on) ? i.due_on : null,
    state: ['open', 'fixed', 'accepted', 'not_fixed'].includes(String(i.state)) ? i.state : 'open',
    fixed_on: isDay(i.fixed_on) ? i.fixed_on : null,
  };
}

async function issuerFor(sb: any, by: string, kind: Kind, input: CaseInput): Promise<string | null> {
  if (isUuid(input.issuer_id)) return input.issuer_id;
  const name = clip(input.new_issuer?.name, 160);
  if (!name) return null;
  const { data: had } = await sb.from('compliance_vio_issuers').select('id, name').eq('kind', kind).ilike('name', name.replace(/[%_]/g, (c: string) => `\\${c}`)).limit(1);
  if (had?.length) return had[0].id;
  const { data, error } = await sb.from('compliance_vio_issuers').insert({ kind, name, department: clip(input.new_issuer?.department, 160),
    inspection_firm: clip(input.new_issuer?.inspection_firm, 160), created_by: by }).select('id').single();
  if (error) throw new Error(error.message);
  return data.id;
}

/**
 * File a letter: a new case from it, or onto the case it follows. What is saved is what the person
 * checked on screen, never the reading as it came: the reading only filled in the form. For a follow-up,
 * `items` are new items and `itemStates` change the case's own (a citation's "still not corrected", a
 * re-inspection's results).
 */
export async function fileLetter(input: { docId: string | null; index: number | null; caseId: string | null; fields: Partial<CaseInput>;
  items: ItemInput[]; itemStates?: { id: string; state: Item['state']; fixed_on?: string | null }[] }): Promise<Result<{ caseId: string }>> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  try {
    let doc: any = null;
    if (input.docId) {
      if (!isUuid(input.docId)) return { ok: false, error: 'No such letter.' };
      const { data } = await me.sb.from('compliance_vio_docs').select('id, file_name, reading, status, case_id').eq('id', input.docId).maybeSingle();
      if (!data) return { ok: false, error: 'No such letter, or not one of your properties.' };
      if (data.status === 'set_aside') return { ok: false, error: 'This letter was set aside.' };
      doc = data;
    }
    const docs: LetterDoc[] = Array.isArray(doc?.reading?.documents) ? doc.reading.documents : [];
    const which = input.index != null ? docs[input.index] : null;
    if (input.index != null && !which) return { ok: false, error: 'No such letter in this file.' };
    if (which?.filed_case_id) return { ok: false, error: 'This letter is filed already.' };
    const rows = (input.items ?? []).map(itemRow).filter(Boolean) as Record<string, unknown>[];
    let caseId = input.caseId;
    const what = which ? docTypeLabel(which.doc_type) : 'Letter';

    if (!caseId) {
      const f = caseFields(input.fields, true);
      if ('error' in f) return { ok: false, error: f.error };
      const issuer_id = await issuerFor(me.sb, me.id, f.patch.kind as Kind, input.fields as CaseInput);
      const { data: made, error } = await me.sb.from('compliance_vio_cases').insert({ ...f.patch, issuer_id, created_by: me.id, follow_by: f.patch.follow_by ?? me.id })
        .select('id').single();
      if (error) return { ok: false, error: error.message.includes('row-level') ? 'That property is not one of yours.' : error.message };
      caseId = made.id as string;
      if (rows.length) {
        const { error: e2 } = await me.sb.from('compliance_vio_items').insert(rows.map((r, n) => ({ ...r, case_id: caseId, seq: n + 1 })));
        if (e2) {
          // No half-made case: its items failed, so the case goes too (and the delete is checked).
          await me.sb.from('compliance_vio_cases').delete().eq('id', caseId);
          return { ok: false, error: e2.message };
        }
      }
      await event(me.sb, caseId, me.id, 'opened', `Case opened${doc ? ` from ${doc.file_name}` : ''}: ${KIND_LABEL[f.patch.kind as Kind]}, ${rows.length} item${rows.length === 1 ? '' : 's'}`);
    } else {
      if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
      const { data: c } = await me.sb.from('compliance_vio_cases').select('id, kind').eq('id', caseId).maybeSingle();
      if (!c) return { ok: false, error: 'No such case, or not one of your properties.' };
      const f = caseFields({ ...input.fields, kind: c.kind }, false);
      if ('error' in f) return { ok: false, error: f.error };
      const { kind: _k, ...patch } = f.patch;
      if (input.fields.new_issuer || input.fields.issuer_id) patch.issuer_id = await issuerFor(me.sb, me.id, c.kind, { ...(input.fields as CaseInput), kind: c.kind });
      if (Object.keys(patch).length) {
        const { data: upd, error } = await me.sb.from('compliance_vio_cases').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', caseId).select('id');
        if (error) return { ok: false, error: error.message };
        if (!upd?.length) return { ok: false, error: 'The case could not be changed (no access).' };
      }
      if (rows.length) {
        const { data: last } = await me.sb.from('compliance_vio_items').select('seq').eq('case_id', caseId).order('seq', { ascending: false }).limit(1);
        const start = (last?.[0]?.seq ?? 0) + 1;
        const { error } = await me.sb.from('compliance_vio_items').insert(rows.map((r, n) => ({ ...r, case_id: caseId, seq: start + n })));
        if (error) return { ok: false, error: error.message };
      }
      for (const s of input.itemStates ?? []) {
        if (!isUuid(s.id) || !['open', 'fixed', 'accepted', 'not_fixed'].includes(s.state)) continue;
        await me.sb.from('compliance_vio_items').update({ state: s.state, fixed_on: s.state === 'fixed' ? (isDay(s.fixed_on) ? s.fixed_on : todayNY()) : null })
          .eq('id', s.id).eq('case_id', caseId);
      }
      await event(me.sb, caseId, me.id, 'letter', `${what} added${doc ? ` (${doc.file_name})` : ''}${which?.summary ? `: ${which.summary}` : ''}`);
    }

    if (doc) {
      const next = docs.map((d, i) => (i === input.index ? { ...d, filed_case_id: caseId } : d));
      const done = !next.length || next.every((d) => d.filed_case_id || d.set_aside);
      const { error } = await me.sb.from('compliance_vio_docs').update({
        reading: { ...(doc.reading ?? {}), documents: next }, case_id: doc.case_id ?? caseId, property_id: input.fields.property_id && isUuid(input.fields.property_id) ? input.fields.property_id : undefined,
        ...(done ? { status: 'filed', filed_by: me.id, filed_at: new Date().toISOString() } : {}),
      }).eq('id', doc.id);
      if (error) return { ok: false, error: error.message };
    }
    await settle(me.sb, caseId!);
    touch(caseId);
    return { ok: true, message: input.caseId ? 'Added to the case.' : 'Case opened.', caseId: caseId! };
  } catch (e) { return fail(e); }
}

/**
 * Move a filed letter to another case: for one filed on the wrong case, which could only be put right by
 * deleting that case. Only the letter moves. The items, dates and orders on both cases stay as they are,
 * since people may have worked on them; the person is told so. Copies set aside against it go with it.
 */
export async function moveLetter(docId: string, fromCase: string, toCase: string): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(docId) || !isUuid(fromCase) || !isUuid(toCase)) return { ok: false, error: 'No such letter or case.' };
  if (fromCase === toCase) return { ok: false, error: 'The letter is on this case already.' };
  try {
    const [{ data: doc }, { data: cases }] = await Promise.all([
      me.sb.from('compliance_vio_docs').select('id, file_name, reading, status, case_id, sha256').eq('id', docId).maybeSingle(),
      me.sb.from('compliance_vio_cases').select('id, kind, property_id, address, unit_name').in('id', [fromCase, toCase]),
    ]);
    const from = cases?.find((c: any) => c.id === fromCase), to = cases?.find((c: any) => c.id === toCase);
    if (!doc || !from || !to) return { ok: false, error: 'No such letter or case, or not one of your properties.' };
    if (doc.status !== 'filed' || doc.case_id !== fromCase) return { ok: false, error: 'The letter is no longer on that case. Refresh the page and look again.' };
    if (from.kind !== to.kind) return { ok: false, error: `This letter is on a ${KIND_LABEL[from.kind as Kind].toLowerCase()} case and can’t move to a ${KIND_LABEL[to.kind as Kind].toLowerCase()} case.` };
    const letters: LetterDoc[] = Array.isArray(doc.reading?.documents) ? doc.reading.documents : [];
    // Only while it is still on the case it was seen on: two people moving it at once move it once.
    const { data: moved, error } = await me.sb.from('compliance_vio_docs').update({ case_id: toCase, property_id: to.property_id,
      reading: { ...(doc.reading ?? {}), documents: movedLetters(letters, fromCase, toCase) } }).eq('id', docId).eq('case_id', fromCase).select('id');
    if (error) return { ok: false, error: error.message };
    if (!moved?.length) return { ok: false, error: 'The letter could not be moved. Refresh the page and look again.' };
    if (doc.sha256) await me.sb.from('compliance_vio_docs').update({ case_id: toCase }).eq('sha256', doc.sha256).eq('status', 'set_aside').eq('case_id', fromCase);
    const name = (c: any) => placeOf(c, '') || 'another address';
    await event(me.sb, fromCase, me.id, 'letter', `Letter moved to the case at ${name(to)} (${doc.file_name})`);
    await event(me.sb, toCase, me.id, 'letter', `Letter moved here from the case at ${name(from)} (${doc.file_name})`);
    touch(fromCase); touch(toCase);
    return { ok: true, message: 'The letter is on this case now. The other case keeps its items and dates.' };
  } catch (e) { return fail(e); }
}

/* ================================================================== a case */

const FIELD_WORDS: Record<string, string> = {
  ref_no: 'their number', unit_name: 'unit', address: 'address', contact_name: 'contact', contact_email: 'contact email', contact_phone: 'contact phone',
  inspector_name: 'inspector', letter_date: 'letter date', inspection_date: 'inspection date', received_on: 'received', reinspect_requested_on: 'called for re-inspection',
  reinspect_on: 're-inspection', reinspect_window: 're-inspection time', cited_on: 'cited', fine_assessed: 'fine', fine_cents: 'fine amount', fine_paid_on: 'fine paid',
  fine_threat: 'fine threatened', tenant_name: 'tenant', abated_from: 'abated from', contract_ends: 'contract ends', follow_by: 'followed by', summary: 'summary',
  category: 'kind', property_id: 'property', rm_unit_id: 'Rent Manager unit', issuer_id: 'sent by', closed_on: 'closed', closed_how: 'how it closed',
};

/** Change a case's details. Only the fields sent change; each change is said on the timeline. */
export async function updateCase(caseId: string, fields: Partial<CaseInput>): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  const { data: c } = await me.sb.from('compliance_vio_cases').select('*').eq('id', caseId).maybeSingle();
  if (!c) return { ok: false, error: 'No such case, or not one of your properties.' };
  const f = caseFields({ ...fields, kind: c.kind }, false);
  if ('error' in f) return { ok: false, error: f.error };
  const { kind: _k, ...patch } = f.patch;
  if (fields.new_issuer) patch.issuer_id = await issuerFor(me.sb, me.id, c.kind, { ...(fields as CaseInput), kind: c.kind });
  const clear: Record<string, null> = {};
  const changed = Object.keys(patch).filter((k) => JSON.stringify(patch[k] ?? null) !== JSON.stringify(c[k] ?? null));
  // A unit accepted as it was is looked at again once the unit or address is another one.
  if (c.unit_ok_at && changed.some((k) => ['address', 'unit_name', 'rm_unit_id', 'rm_location_id'].includes(k))) Object.assign(clear, { unit_ok_why: null, unit_ok_at: null, unit_ok_by: null });
  // The unit's location goes with the unit: one change, said once.
  const said = changed.filter((k) => k !== 'rm_location_id' || !changed.includes('rm_unit_id'));
  if (!changed.length) return { ok: true, message: 'Nothing changed.' };
  const { data: upd, error } = await me.sb.from('compliance_vio_cases').update({ ...Object.fromEntries(changed.map((k) => [k, patch[k]])), ...clear, updated_at: new Date().toISOString() })
    .eq('id', caseId).select('id');
  if (error) return { ok: false, error: error.message };
  if (!upd?.length) return { ok: false, error: 'The case could not be changed (no access).' };
  await event(me.sb, caseId, me.id, 'edit', `Changed ${said.map((k) => FIELD_WORDS[k] ?? k.replace(/_/g, ' ')).join(', ')}`);
  // Taken off by a person: it stays off (this line is newer than the edit, so nothing puts one back).
  if (changed.includes('rm_unit_id') && patch.rm_unit_id == null) await event(me.sb, caseId, me.id, 'unit', 'Rent Manager unit taken off: the case is left without one');
  else if (changed.some((k) => ['address', 'unit_name', 'rm_unit_id'].includes(k))) await settle(me.sb, caseId);
  touch(caseId);
  return { ok: true, message: 'Saved.' };
}

/** Accept a flagged unit as it is, with a reason: the flag goes until the case's unit or address changes. */
export async function acceptUnit(caseId: string, why: string): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  const reason = clip(why, 300);
  if (!reason) return { ok: false, error: 'Say why the unit is right.' };
  const now = new Date().toISOString();
  const { data, error } = await me.sb.from('compliance_vio_cases').update({ unit_ok_why: reason, unit_ok_at: now, unit_ok_by: me.id, updated_at: now })
    .eq('id', caseId).is('closed_on', null).select('rm_unit_id, unit_name');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'The case could not be changed (it is closed, or you have no access).' };
  await event(me.sb, caseId, me.id, 'unit', `${data[0].rm_unit_id ? `Unit ${data[0].unit_name ?? ''} accepted as it is` : 'Accepted without a Rent Manager unit'}: ${reason}`);
  touch(caseId);
  return { ok: true, message: 'Accepted.' };
}

/** The Rent Manager unit a case most likely means, for the person choosing it: a suggestion, nothing is saved. */
export async function suggestUnit(caseId: string): Promise<Result<{ key: string | null; why: string }>> {
  const me = await who(READ_LETTERS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  try {
    const { data: c } = await me.sb.from('compliance_vio_cases').select('address, unit_name').eq('id', caseId).maybeSingle();
    if (!c) return { ok: false, error: 'No such case, or not one of your properties.' };
    const r = await resolveUnit(me.sb, { address: c.address, unit: c.unit_name }, await loadUnits(me.sb), { ai: true, ref: { table: 'compliance_vio_cases', id: caseId } });
    if (r.error) return { ok: false, error: r.error };
    return { ok: true, message: '', key: r.found ? `${r.found.unit.rm_location_id}-${r.found.unit.rm_unit_id}` : null, why: r.found?.why ?? r.why };
  } catch (e) { return fail(e); }
}

/** Add or change one item. */
export async function saveItem(caseId: string, item: ItemInput): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  const row = itemRow(item);
  if (!row) return { ok: false, error: 'Say what the item is.' };
  if (item.id) {
    if (!isUuid(item.id)) return { ok: false, error: 'No such item.' };
    const { data, error } = await me.sb.from('compliance_vio_items').update(row).eq('id', item.id).eq('case_id', caseId).select('id');
    if (error) return { ok: false, error: error.message };
    if (!data?.length) return { ok: false, error: 'The item could not be changed (no access).' };
    await event(me.sb, caseId, me.id, 'item', `Item changed: ${String(row.description).slice(0, 120)}`);
  } else {
    const { data: last } = await me.sb.from('compliance_vio_items').select('seq').eq('case_id', caseId).order('seq', { ascending: false }).limit(1);
    const { error } = await me.sb.from('compliance_vio_items').insert({ ...row, case_id: caseId, seq: (last?.[0]?.seq ?? 0) + 1 });
    if (error) return { ok: false, error: error.message.includes('row-level') ? 'This case is not one of yours.' : error.message };
    await event(me.sb, caseId, me.id, 'item', `Item added: ${String(row.description).slice(0, 120)}`);
  }
  touch(caseId);
  return { ok: true, message: 'Saved.' };
}

export async function removeItem(caseId: string, itemId: string): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId) || !isUuid(itemId)) return { ok: false, error: 'No such item.' };
  const { data, error } = await me.sb.from('compliance_vio_items').delete().eq('id', itemId).eq('case_id', caseId).select('description');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'The item could not be removed (no access).' };
  await event(me.sb, caseId, me.id, 'item', `Item removed: ${String(data[0].description).slice(0, 120)}`);
  touch(caseId);
  return { ok: true, message: 'Removed.' };
}

/** Mark items fixed, accepted by the inspector, not fixed, or open again. */
export async function setItemStates(caseId: string, states: { id: string; state: Item['state'] }[], on: string | null): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  const day = isDay(on) ? on : todayNY();
  let n = 0;
  for (const s of states ?? []) {
    if (!isUuid(s.id) || !['open', 'fixed', 'accepted', 'not_fixed'].includes(s.state)) continue;
    // A person's choice settles what a work order left unclear: it is no longer asked about.
    const { data } = await me.sb.from('compliance_vio_items').update({ state: s.state, fixed_on: s.state === 'fixed' || s.state === 'accepted' ? day : null,
      order_checked_at: new Date().toISOString() })
      .eq('id', s.id).eq('case_id', caseId).select('id');
    n += data?.length ?? 0;
  }
  if (!n) return { ok: false, error: 'Nothing was changed (no access).' };
  const words: Record<string, string> = { fixed: 'fixed', accepted: 'accepted', not_fixed: 'not fixed', open: 'open again' };
  const by = [...new Set((states ?? []).map((s) => words[s.state]))].join(', ');
  await event(me.sb, caseId, me.id, 'item', `${n} item${n === 1 ? '' : 's'} marked ${by}`);
  touch(caseId);
  return { ok: true, message: 'Saved.' };
}

/**
 * What a re-inspection found. Passed: the case closes that day. Failed: the items the inspector found
 * not fixed stay open (marked so), the re-inspection date is cleared for the next one, and for Section 8
 * the abatement and contract end are kept as the letter says.
 */
export async function recordReinspection(caseId: string, input: { on: string; result: 'passed' | 'failed'; notFixed?: string[];
  abated_from?: string | null; contract_ends?: string | null }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId) || !isDay(input.on)) return { ok: false, error: 'Say when the re-inspection was.' };
  const { data: c } = await me.sb.from('compliance_vio_cases').select('id, kind, closed_on').eq('id', caseId).maybeSingle();
  if (!c) return { ok: false, error: 'No such case.' };
  if (c.closed_on) return { ok: false, error: 'This case is closed.' };
  const { data: items } = await me.sb.from('compliance_vio_items').select('id, state, responsible').eq('case_id', caseId);
  const open = (items ?? []).filter((i: any) => i.state === 'open' || i.state === 'not_fixed');
  if (input.result === 'passed') {
    for (const i of open) await me.sb.from('compliance_vio_items').update({ state: 'accepted', fixed_on: input.on }).eq('id', i.id);
    const { data: upd, error } = await me.sb.from('compliance_vio_cases').update({ closed_on: input.on, closed_how: c.kind === 'section8' ? 'passed' : 'complied',
      reinspect_on: input.on, updated_at: new Date().toISOString() }).eq('id', caseId).select('id');
    if (error || !upd?.length) return { ok: false, error: error?.message ?? 'The case could not be changed (no access).' };
    await event(me.sb, caseId, me.id, 'reinspection', `Re-inspection ${input.on}: passed. Case closed.`);
  } else {
    const nf = new Set(input.notFixed ?? []);
    for (const i of open) {
      const still = nf.size ? nf.has(i.id) : true;
      await me.sb.from('compliance_vio_items').update(still ? { state: 'not_fixed', fixed_on: null } : { state: 'accepted', fixed_on: input.on }).eq('id', i.id);
    }
    const patch: Record<string, unknown> = { reinspect_on: null, reinspect_requested_on: null, updated_at: new Date().toISOString() };
    if (c.kind === 'section8') {
      if (isDay(input.abated_from)) patch.abated_from = input.abated_from;
      if (isDay(input.contract_ends)) patch.contract_ends = input.contract_ends;
    }
    const { data: upd, error } = await me.sb.from('compliance_vio_cases').update(patch).eq('id', caseId).select('id');
    if (error || !upd?.length) return { ok: false, error: error?.message ?? 'The case could not be changed (no access).' };
    const left = nf.size ? open.filter((i: any) => nf.has(i.id)).length : open.length;
    await event(me.sb, caseId, me.id, 'reinspection', `Re-inspection ${input.on}: failed, ${left} item${left === 1 ? '' : 's'} not fixed`
      + `${patch.abated_from ? `; payment abated from ${patch.abated_from}` : ''}${patch.contract_ends ? `; contract ends ${patch.contract_ends}` : ''}.`);
  }
  touch(caseId);
  return { ok: true, message: input.result === 'passed' ? 'Passed: the case is closed.' : 'Failed: the items not fixed stay open.' };
}

export async function closeCase(caseId: string, input: { on: string; how: string; note?: string | null }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId) || !isDay(input.on)) return { ok: false, error: 'Say when it closed.' };
  const how = CLOSED_HOW.find((c) => c.key === input.how);
  if (!how) return { ok: false, error: 'Say how it closed.' };
  const { data, error } = await me.sb.from('compliance_vio_cases').update({ closed_on: input.on, closed_how: how.key, updated_at: new Date().toISOString() })
    .eq('id', caseId).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'The case could not be changed (no access).' };
  await event(me.sb, caseId, me.id, 'closed', `Closed ${input.on}: ${how.label}${clip(input.note) ? `. ${clip(input.note)}` : ''}`);
  touch(caseId);
  return { ok: true, message: 'Closed.' };
}

export async function reopenCase(caseId: string): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  const { data, error } = await me.sb.from('compliance_vio_cases').update({ closed_on: null, closed_how: null, updated_at: new Date().toISOString() }).eq('id', caseId).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'The case could not be changed (no access).' };
  await event(me.sb, caseId, me.id, 'reopened', 'Opened again');
  touch(caseId);
  return { ok: true, message: 'Opened again.' };
}

export async function addCaseNote(caseId: string, text: string): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  const t = clip(text, 2000);
  if (!isUuid(caseId) || !t) return { ok: false, error: 'Write the note first.' };
  const { error } = await me.sb.from('compliance_vio_events').insert({ case_id: caseId, by: me.id, kind: 'note', text: t });
  if (error) return { ok: false, error: error.message.includes('row-level') ? 'This case is not one of yours.' : error.message };
  touch(caseId);
  return { ok: true, message: 'Added.' };
}

/**
 * Take a case away: only one opened by mistake (no work order was made for it from here). Its letters go
 * back to Letters to check. A real case is closed instead, so its history stays.
 */
export async function deleteCase(caseId: string): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  const { data: made } = await me.sb.from('compliance_vio_orders').select('order_id').eq('case_id', caseId).eq('made_here', true).limit(1);
  if (made?.length) return { ok: false, error: `A work order was made in AppWork for this case (#${made[0].order_id}). Close the case instead, so its history stays.` };
  const { data: docs } = await me.sb.from('compliance_vio_docs').select('id, reading').eq('case_id', caseId);
  for (const d of docs ?? []) {
    const list: LetterDoc[] = Array.isArray(d.reading?.documents) ? d.reading.documents : [];
    await me.sb.from('compliance_vio_docs').update({ case_id: null, status: list.length ? 'read' : 'uploading', filed_by: null, filed_at: null,
      reading: list.length ? { ...d.reading, documents: list.map((x) => (x.filed_case_id === caseId ? { ...x, filed_case_id: null } : x)) } : d.reading }).eq('id', d.id);
  }
  const { data, error } = await me.sb.from('compliance_vio_cases').delete().eq('id', caseId).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'The case could not be removed (no access).' };
  touch();
  return { ok: true, message: 'Case removed; its letters are back in Letters to check.' };
}

/** A letter's file, to open: a link that works for ten minutes, for whoever may see the case. */
export async function letterLink(docId: string): Promise<Result<{ url: string }>> {
  const me = await who(VIEW);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(docId)) return { ok: false, error: 'No such letter.' };
  const { data: doc } = await me.sb.from('compliance_vio_docs').select('storage_path').eq('id', docId).maybeSingle();
  if (!doc?.storage_path) return { ok: false, error: 'No such letter.' };
  const { data, error } = await me.sb.storage.from('compliance-docs').createSignedUrl(doc.storage_path, 600);
  if (error || !data?.signedUrl) return { ok: false, error: 'The file could not be opened.' };
  return { ok: true, message: 'Opened.', url: data.signedUrl };
}

/* ================================================================== Rent Manager */

export type RmTenant = { tenant_id: number; name: string; phone: string | null; email: string | null; hap_cents: number;
  match: 'same' | 'partly' | 'differs' | 'no_name' };

/**
 * The tenant living in a unit today, from Rent Manager, to fill a Section 8 letter's form (owner, Dec 14
 * 2026): their name, phone and email, and the housing authority's monthly payment, with how the name
 * compares to the one on the letter. Read only, in the unit's own location; the unit must be one the
 * person can see.
 */
export async function tenantInUnit(rmLocationId: number, rmUnitId: number, letterName: string | null): Promise<Result<{ tenant: RmTenant | null }>> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!Number.isInteger(rmLocationId) || !Number.isInteger(rmUnitId)) return { ok: false, error: 'Choose the unit first.' };
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected (RM_* settings in Vercel).' };
  const { data: unit } = await me.sb.from('leasing_units').select('rm_unit_id').eq('rm_location_id', rmLocationId).eq('rm_unit_id', rmUnitId).maybeSingle();
  if (!unit) return { ok: false, error: 'That unit is not one of your properties.' };
  try {
    const r = await withRm((rm) => readHap(rm, rmLocationId, rmUnitId, todayNY()));
    if (!r) return { ok: true, message: 'Rent Manager has no one living in this unit today.', tenant: null };
    const match = tenantMatch(letterName, r.tenant_name);
    return { ok: true, message: `${r.tenant_name}, from Rent Manager.`,
      tenant: { tenant_id: r.tenant_id, name: r.tenant_name, phone: r.phone, email: r.email, hap_cents: r.hap_cents, match } };
  } catch (e) { return fail(e); }
}

/* ================================================================== AppWork */

async function logWrite(row: Record<string, unknown>): Promise<string | null> {
  const admin = supabaseAdmin();
  if (!admin) return null;
  const { data } = await admin.from('compliance_vio_writes').insert(row).select('id').single();
  return data?.id ?? null;
}
async function logDone(id: string | null, patch: Record<string, unknown>) {
  const admin = supabaseAdmin();
  if (admin && id) await admin.from('compliance_vio_writes').update(patch).eq('id', id);
}

/** The AppWork property of a portal property: its own confirmed link, else its parent's (a part under a Rent Manager property). */
async function awPropertyOf(propertyId: string): Promise<number | null> {
  const admin = supabaseAdmin();
  if (!admin) return null;
  const [{ data: links }, f] = await Promise.all([
    admin.from('property_links').select('ext_id, property_id').eq('system', 'appwork').eq('status', 'confirmed'),
    loadPropertyFoundation(admin),
  ]);
  const byProp = new Map((links ?? []).map((l: any) => [l.property_id, Number(l.ext_id)]));
  // Nearest first: the property itself, then each property above it.
  for (const p of [...(nodeOf(f, propertyId)?.path ?? [propertyId])].reverse()) {
    const id = byProp.get(p);
    if (id && Number.isFinite(id)) return id;
  }
  return null;
}

/**
 * Make the case's work order in AppWork: one per unit (owner, Dec 9 2026), with every repair of ours and
 * the tenant's items to check, due on the earliest repair. AppWork chooses the technician. The letters go
 * on the order as a note. Every write is logged; a create that got no answer is never sent again from
 * here until a person has looked in AppWork (it may have been made), and then links it by its number.
 */
export async function createWorkOrder(caseId: string): Promise<Result<{ orderId?: number }>> {
  const me = await who(MAKE_ORDERS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!appworkWritesOn()) return { ok: false, error: 'Making work orders in AppWork is switched off (APPWORK_ENABLE_ORDERS in Vercel). Make it in AppWork and link it here by its number.' };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  const admin = supabaseAdmin();
  if (!admin) return { ok: false, error: 'The portal has no service key to log the write with.' };
  try {
    const { data: c } = await me.sb.from('compliance_vio_cases').select('id, kind, category, ref_no, property_id, unit_name, rm_location_id, rm_unit_id, closed_on, reinspect_on, issuer_id')
      .eq('id', caseId).maybeSingle();
    if (!c) return { ok: false, error: 'No such case, or not one of your properties.' };
    if (c.closed_on) return { ok: false, error: 'This case is closed.' };
    // The unit as typed from the letter ("Unit 17") is often not AppWork’s name for it, and the order
    // can’t be placed (Dec 29 2026), so the Rent Manager unit is chosen first.
    if (c.rm_unit_id == null || c.rm_location_id == null) return { ok: false, error: 'AppWork makes orders for a unit. Choose the Rent Manager unit in the case’s details first (for a whole building, the unit the work is in or the building’s common unit).' };
    const { data: live } = await me.sb.from('compliance_vio_orders').select('order_id, state').eq('case_id', caseId).neq('state', 'cancelled');
    if (live?.some((o: any) => o.state !== 'completed')) return { ok: false, error: `This case already has an open work order (#${live.find((o: any) => o.state !== 'completed').order_id}).` };
    const { data: unsure } = await admin.from('compliance_vio_writes').select('at').eq('case_id', caseId).eq('action', 'create_order').is('status', null).eq('ok', false)
      .gte('at', new Date(Date.now() - 24 * 3600_000).toISOString()).limit(1);
    if (unsure?.length) return { ok: false, error: 'The last try at this order got no answer from AppWork, so it may have been made. Look for it in AppWork and link it here by its number.' };
    const { data: items } = await me.sb.from('compliance_vio_items').select('id, description, action, location, responsible, paperwork, due_on, state').eq('case_id', caseId).order('seq');
    const its = (items ?? []) as Item[];
    if (!its.some((i) => (i.state === 'open' || i.state === 'not_fixed') && i.responsible !== 'tenant' && !i.paperwork)) {
      return { ok: false, error: 'There is no open repair of ours on this case for a technician.' };
    }
    const awProp = await awPropertyOf(c.property_id);
    if (!awProp) return { ok: false, error: 'This property is not linked to AppWork yet (Administration › Properties).' };
    // A case at a part (a building under its Rent Manager property) goes on that property's AppWork property
    // (awPropertyOf walks up), where the unit is named as Rent Manager names it ("12-B6"), not as the
    // letter does ("B6"): so Rent Manager's name for the case's unit is looked up (in its own location).
    const [units, { data: rmUnit }] = await Promise.all([
      awUnits(awProp),
      c.rm_location_id != null && c.rm_unit_id != null
        ? me.sb.from('leasing_units').select('name').eq('rm_location_id', c.rm_location_id).eq('rm_unit_id', c.rm_unit_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const rmName: string | null = rmUnit?.name ? String(rmUnit.name).trim() : null;
    const unit = awUnitFor(units, { unit_name: c.unit_name, rm_unit_id: c.rm_unit_id, rm_unit_name: rmName });
    if (!unit) return { ok: false, error: `AppWork has no unit ${c.unit_name ?? rmName ?? ''}${rmName && c.unit_name && rmName !== c.unit_name.trim() ? ` (${rmName} in Rent Manager)` : ''} at this property. Check the unit on the case, or make the order in AppWork and link it.` };
    const { data: iss } = c.issuer_id ? await me.sb.from('compliance_vio_issuers').select('name').eq('id', c.issuer_id).maybeSingle() : { data: null };
    const { data: s } = await me.sb.from('compliance_vio_settings').select('order_priority_id').eq('id', 1).maybeSingle();
    const description = orderText({ kind: c.kind, category: c.category, ref_no: c.ref_no, issuer: iss?.name ?? null, reinspect_on: c.reinspect_on }, its);
    const due = orderDue(its);
    const person = await nameOf(me.sb, me.id);
    const logId = await logWrite({ case_id: caseId, by: me.id, action: 'create_order', request: { property_id: awProp, unit_id: unit.id, due_date: due, description } });
    let made: Awaited<ReturnType<typeof awCreateOrder>>;
    try {
      made = await awCreateOrder({ property_id: awProp, unit_id: unit.id, description, due_date: due, priority_id: s?.order_priority_id ?? null,
        created_by: `Nova portal (${person})` });
    } catch (e: any) {
      await logDone(logId, { ok: false, status: e instanceof AppworkError ? e.status : null, response: { error: String(e?.message ?? e).slice(0, 500) } });
      await event(me.sb, caseId, me.id, 'order', `Work order not made: ${String(e?.message ?? e).slice(0, 200)}`);
      touch(caseId);
      return { ok: false, error: String(e?.message ?? e) };
    }
    await logDone(logId, { ok: true, status: made.status, response: made.answer, order_id: made.id });
    const { error: e1 } = await me.sb.from('compliance_vio_orders').insert({ case_id: caseId, order_id: made.id, made_here: true, state: 'open', status: 'open', linked_by: me.id });
    if (e1) return { ok: false, error: `AppWork made order #${made.id}, but it could not be kept on the case (${e1.message}). Link it by its number.` };
    await event(me.sb, caseId, me.id, 'order', `Work order #${made.id} made in AppWork${due ? `, due ${due}` : ''}`);
    const attached = await attachLetters(me.sb, me.id, caseId, made.id);
    touch(caseId);
    return { ok: true, orderId: made.id, message: `Work order #${made.id} made in AppWork.${attached.error ? ` The letter was not attached: ${attached.error}` : attached.n ? ' The letter is on it.' : ''}` };
  } catch (e) { return fail(e); }
}

/** The case's letters on its order, as one note. */
async function attachLetters(sb: any, by: string, caseId: string, orderId: number): Promise<{ n: number; error?: string }> {
  const { data: docs } = await sb.from('compliance_vio_docs').select('id, storage_path, file_name, mime').eq('case_id', caseId).eq('status', 'filed').order('created_at');
  if (!docs?.length) return { n: 0 };
  const logId = await logWrite({ case_id: caseId, by, action: 'attach_letters', order_id: orderId, request: { files: docs.map((d: any) => d.file_name) } });
  try {
    const ids: string[] = [];
    for (const d of docs) {
      const dl = await sb.storage.from('compliance-docs').download(d.storage_path);
      if (dl.error || !dl.data) continue;
      ids.push(await awUpload(d.file_name, d.mime || 'application/pdf', new Uint8Array(await dl.data.arrayBuffer())));
    }
    if (!ids.length) throw new Error('the files could not be read');
    const r = await awAddNote(orderId, `The letter${ids.length === 1 ? '' : 's'} for this work order, from the Nova portal (${portalUrl()}/compliance/violations/${caseId}).`, ids);
    await logDone(logId, { ok: true, status: r.status, response: { note_id: r.id } });
    await event(sb, caseId, by, 'order', `Letter${ids.length === 1 ? '' : 's'} attached to work order #${orderId}`);
    return { n: ids.length };
  } catch (e: any) {
    await logDone(logId, { ok: false, status: e instanceof AppworkError ? e.status : null, response: { error: String(e?.message ?? e).slice(0, 500) } });
    return { n: 0, error: String(e?.message ?? e).slice(0, 200) };
  }
}

/** Attach the letters again, when it failed the first time. */
export async function attachLettersAgain(caseId: string, orderId: number): Promise<Result> {
  const me = await who(MAKE_ORDERS);
  if ('error' in me) return { ok: false, error: me.error };
  if (!appworkWritesOn()) return { ok: false, error: 'Writing to AppWork is switched off.' };
  const { data: o } = await me.sb.from('compliance_vio_orders').select('order_id').eq('case_id', caseId).eq('order_id', orderId).maybeSingle();
  if (!o) return { ok: false, error: 'No such order on this case.' };
  const r = await attachLetters(me.sb, me.id, caseId, orderId);
  touch(caseId);
  return r.error ? { ok: false, error: r.error } : { ok: true, message: r.n ? 'Attached.' : 'There is no letter on this case to attach.' };
}

/** Put a work order made in AppWork itself on the case, by its number. AppWork is only read. */
export async function linkOrder(caseId: string, orderNo: string): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  const id = Number(String(orderNo).replace(/[^\d]/g, ''));
  if (!isUuid(caseId) || !Number.isInteger(id) || id <= 0) return { ok: false, error: 'Type the work order’s number.' };
  if (!appworkConfigured()) return { ok: false, error: 'AppWork is not connected (APPWORK_* settings in Vercel).' };
  try {
    let o;
    try { o = normalizeOrder(await awOrder(id)); } catch (e: any) {
      return { ok: false, error: e instanceof AppworkError && e.status === 404 ? `AppWork has no work order #${id}.` : String(e?.message ?? e) };
    }
    const { error } = await me.sb.from('compliance_vio_orders').insert({ case_id: caseId, order_id: id, made_here: false, status: o.status || null, state: o.state,
      assigned_to: o.assignedTo, assigned_at: o.assignedAt, completed_at: o.completedAt, seen_at: new Date().toISOString(), linked_by: me.id });
    if (error) return { ok: false, error: error.code === '23505' ? 'That order is on this case already.' : error.message.includes('row-level') ? 'This case is not one of yours.' : error.message };
    await event(me.sb, caseId, me.id, 'order', `Work order #${id} linked${o.unitNumber ? ` (unit ${o.unitNumber})` : ''}${o.assignedTo ? `, with ${o.assignedTo}` : ''}`);
    touch(caseId);
    return { ok: true, message: `Order #${id} linked.` };
  } catch (e) { return fail(e); }
}

export async function unlinkOrder(caseId: string, orderId: number): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  const { data, error } = await me.sb.from('compliance_vio_orders').delete().eq('case_id', caseId).eq('order_id', orderId).eq('made_here', false).select('order_id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'Only an order linked by hand can be taken off; one made here stays with its case.' };
  await event(me.sb, caseId, me.id, 'order', `Work order #${orderId} taken off the case`);
  touch(caseId);
  return { ok: true, message: 'Taken off.' };
}

/** Read the case's orders from AppWork and its tenant's payment from Rent Manager again now. */
export async function refreshCase(caseId: string): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  const notes: string[] = [];
  const o = await refreshOrders(me.sb, [caseId]);
  if (o.errors.length) notes.push(o.errors[0]);
  const { data: c } = await me.sb.from('compliance_vio_cases').select('kind').eq('id', caseId).maybeSingle();
  if (c?.kind === 'section8') {
    try {
      const h = await refreshHap(me.sb, [caseId]);
      if (h.errors.length) notes.push(h.errors[0]);
    } catch (e: any) { notes.push(String(e?.message ?? e).slice(0, 160)); }
  }
  touch(caseId);
  return notes.length ? { ok: false, error: `Read again, with a problem: ${notes.join('; ')}` } : { ok: true, message: 'Read again.' };
}

/* ================================================================== calling for the re-inspection */

/**
 * We called the inspector (city) or the agency (Section 8) to come re-inspect (owner, Dec 14 2026). The
 * day goes on the case as its last call, which the stage shows as "Called for re-inspection" until a
 * date is set, and each call is a line on the timeline with what was said.
 */
export async function calledForReinspection(caseId: string, input: { on: string; who?: string | null; note?: string | null }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  const today = todayNY();
  if (!isDay(input.on) || input.on > today || input.on < addDays(today, -365)) return { ok: false, error: 'Give the day of the call (today or before).' };
  const { data: c } = await me.sb.from('compliance_vio_cases').select('id, kind, closed_on, reinspect_requested_on').eq('id', caseId).maybeSingle();
  if (!c) return { ok: false, error: 'No such case, or not one of your properties.' };
  if (c.closed_on) return { ok: false, error: 'The case is closed.' };
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  // The latest call is the one kept on the case; an earlier day entered late only goes on the timeline.
  if (!c.reinspect_requested_on || input.on >= c.reinspect_requested_on) patch.reinspect_requested_on = input.on;
  const { data: upd, error } = await me.sb.from('compliance_vio_cases').update(patch).eq('id', caseId).select('id');
  if (error) return { ok: false, error: error.message };
  if (!upd?.length) return { ok: false, error: 'The case could not be changed (no access).' };
  const whom = clip(input.who, 160) ?? (c.kind === 'section8' ? 'the agency' : 'the inspector');
  const note = clip(input.note, 600);
  await event(me.sb, caseId, me.id, 'call', `Called ${whom} for the re-inspection on ${input.on}${note ? `: ${note}` : ''}`);
  touch(caseId);
  return { ok: true, message: 'Saved: called for the re-inspection.' };
}

export type CallRow = { id: string; time: string; direction: string; with: string; status: string; talkSec: number; link: string | null };

/**
 * The calls between Nova's phones and the case's contact, inspector or agency over the last year, read from
 * Telebroad (read only) by the number on the case or its sender, so a person sees when they last called and
 * whether anyone answered. The number is the case's own, never one sent from the page.
 */
export async function callsWith(caseId: string, whose: 'contact' | 'issuer'): Promise<Result<{ phone: string; calls: CallRow[]; numberLink: string | null }>> {
  const me = await who(VIEW);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  const { data: c } = await me.sb.from('compliance_vio_cases').select('id, contact_phone, issuer_id').eq('id', caseId).maybeSingle();
  if (!c) return { ok: false, error: 'No such case, or not one of your properties.' };
  let raw: string | null = c.contact_phone;
  if (whose === 'issuer') {
    const { data: iss } = c.issuer_id ? await me.sb.from('compliance_vio_issuers').select('phone').eq('id', c.issuer_id).maybeSingle() : { data: null };
    raw = iss?.phone ?? null;
  }
  const phone = phoneDigits(raw);
  if (!phone) return { ok: false, error: 'There is no ten-digit phone number to look up.' };
  if (!telebroadConfigured()) return { ok: false, error: 'Telebroad is not connected to the portal (its API key is not set).' };
  const { data: st } = await me.sb.from('compliance_vio_settings').select('telebroad_call_link, telebroad_number_link').eq('id', 1).maybeSingle();
  const today = todayNY();
  try {
    const calls = await callsForNumber(phone, addDays(today, -365), today);
    const rows: CallRow[] = calls.slice().reverse().slice(0, 100).map((x) => {
      const out = /out/i.test(x.direction);
      return { id: String(x.id), time: x.time, direction: out ? 'out' : 'in', with: (out ? x.fromName || x.from : x.toName || x.to) || '',
        status: x.status, talkSec: Number(x.talkSec ?? 0), link: st?.telebroad_call_link ? st.telebroad_call_link.replace('{id}', encodeURIComponent(String(x.id))) : null };
    });
    return { ok: true, message: '', phone, calls: rows, numberLink: st?.telebroad_number_link ? st.telebroad_number_link.replace('{phone}', phone) : null };
  } catch (e) {
    return { ok: false, error: e instanceof TelebroadError ? e.message : `Telebroad could not be read: ${String((e as any)?.message ?? e).slice(0, 200)}` };
  }
}

/* ================================================================== appealing a citation */

/**
 * A citation's appeal (owner, Dec 14 2026: "we get 10 days to appeal ... the portal should track the appeal
 * process"): when it was filed, the hearing, the decision and the fine after it. Only city cases are cited.
 */
export async function saveAppeal(caseId: string, input: { filed_on: string | null; hearing_on: string | null; result: AppealResult | null;
  decided_on: string | null; fine_cents: number | null; note: string | null }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isUuid(caseId)) return { ok: false, error: 'No such case.' };
  const today = todayNY();
  const day = (v: string | null, future = false) => (v == null || v === '' ? null : isDay(v) && (future || v <= today) ? v : undefined);
  const filed = day(input.filed_on), hearing = day(input.hearing_on, true), decided = day(input.decided_on);
  if (filed === undefined || hearing === undefined || decided === undefined) return { ok: false, error: 'Give real days; filed and decided can’t be after today.' };
  if (input.result != null && !(input.result in APPEAL_RESULT_LABEL)) return { ok: false, error: 'Choose how the appeal ended.' };
  if ((hearing || input.result) && !filed) return { ok: false, error: 'Put in the day the appeal was filed first.' };
  const fine = input.result === 'reduced' ? input.fine_cents : input.result === 'won' || input.result === 'withdrawn' ? null : input.fine_cents;
  if (input.result === 'reduced' && (fine == null || !Number.isInteger(fine) || fine < 0)) return { ok: false, error: 'Give the fine after the appeal.' };
  if (fine != null && (!Number.isInteger(fine) || fine < 0)) return { ok: false, error: 'The fine is not an amount.' };
  const { data: c } = await me.sb.from('compliance_vio_cases').select('id, kind, cited_on').eq('id', caseId).maybeSingle();
  if (!c) return { ok: false, error: 'No such case, or not one of your properties.' };
  if (c.kind !== 'city') return { ok: false, error: 'Only a city citation is appealed.' };
  const patch = { appeal_filed_on: filed, appeal_hearing_on: hearing, appeal_result: input.result ?? null,
    appeal_decided_on: input.result ? decided ?? today : null, appeal_fine_cents: input.result === 'reduced' || input.result === 'lost' ? fine : null,
    appeal_note: clip(input.note, 2000), updated_at: new Date().toISOString() };
  const { data: upd, error } = await me.sb.from('compliance_vio_cases').update(patch).eq('id', caseId).select('id');
  if (error) return { ok: false, error: error.message };
  if (!upd?.length) return { ok: false, error: 'The case could not be changed (no access).' };
  const said = input.result ? `Appeal decided: ${APPEAL_RESULT_LABEL[input.result]}${patch.appeal_fine_cents != null ? ` ($${(patch.appeal_fine_cents / 100).toFixed(2)})` : ''}`
    : hearing ? `Appeal hearing ${hearing}` : filed ? `Appeal filed ${filed}` : 'Appeal cleared';
  await event(me.sb, caseId, me.id, 'appeal', said);
  touch(caseId);
  return { ok: true, message: 'Saved.' };
}

/* ================================================================== setup */

export async function saveVioSettings(input: { email_on: boolean; email_to: string; email_cc: string; due_soon_days: number;
  city_default_days: number; s8_default_days: number; order_priority_id: number | null;
  appeal_days: number; call_again_days: number; telebroad_call_link: string | null; telebroad_number_link: string | null }): Promise<Result> {
  const me = await who(SETUP);
  if ('error' in me) return { ok: false, error: me.error };
  const to = emailList(input.email_to), cc = emailList(input.email_cc);
  if (to.bad.length || cc.bad.length) return { ok: false, error: `Not an email address: ${[...to.bad, ...cc.bad].join(', ')}` };
  if (input.email_on && !to.ok.length) return { ok: false, error: 'Add at least one address to send the morning email to, or leave it off.' };
  const n = (v: unknown, lo: number, hi: number) => (Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);
  const soon = n(input.due_soon_days, 1, 60), city = n(input.city_default_days, 1, 365), s8 = n(input.s8_default_days, 1, 365);
  if (soon == null || city == null || s8 == null) return { ok: false, error: 'Days must be whole numbers (due soon 1 to 60; times to comply 1 to 365).' };
  const appealDays = n(input.appeal_days, 1, 90), againDays = n(input.call_again_days, 1, 60);
  if (appealDays == null || againDays == null) return { ok: false, error: 'Days to appeal must be 1 to 90, and days before calling again 1 to 60.' };
  const callLink = clip(input.telebroad_call_link, 400), numberLink = clip(input.telebroad_number_link, 400);
  if ((callLink && !/^https:\/\/\S+\{id\}/.test(callLink)) || (numberLink && !/^https:\/\/\S+\{phone\}/.test(numberLink))) {
    return { ok: false, error: 'A Telebroad link starts with https:// and has {id} (a call) or {phone} (a number) where it goes.' };
  }
  const prio = input.order_priority_id == null || String(input.order_priority_id) === '' ? null : n(input.order_priority_id, 1, 1_000_000);
  const { data, error } = await me.sb.from('compliance_vio_settings').update({ email_on: input.email_on === true, email_to: to.ok, email_cc: cc.ok, due_soon_days: soon,
    city_default_days: city, s8_default_days: s8, order_priority_id: prio,
    appeal_days: appealDays, call_again_days: againDays, telebroad_call_link: callLink, telebroad_number_link: numberLink, updated_at: new Date().toISOString(), updated_by: me.id }).eq('id', 1).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'Setup could not be saved (no access).' };
  revalidatePath('/compliance', 'layout');
  return { ok: true, message: 'Saved.' };
}

export async function saveIssuer(input: { id?: string | null; kind: Kind; name: string; department?: string | null; inspection_firm?: string | null;
  phone?: string | null; email?: string | null; notes?: string | null; active?: boolean; lookup_link?: string | null }): Promise<Result> {
  const me = await who(EDIT);
  if ('error' in me) return { ok: false, error: me.error };
  const name = clip(input.name, 160);
  if (!name) return { ok: false, error: 'Give the name.' };
  if (input.kind !== 'city' && input.kind !== 'section8') return { ok: false, error: 'Say whether it sends city letters or Section 8 letters.' };
  const email = clip(input.email, 160);
  if (email && emailList(email).bad.length) return { ok: false, error: 'That email address is not one.' };
  const lookup = clip(input.lookup_link, 400);
  if (lookup && !/^https:\/\/\S+$/.test(lookup)) return { ok: false, error: 'The records link starts with https:// (put {address} or {ref} where the case’s goes).' };
  const row = { kind: input.kind, name, department: clip(input.department, 160), inspection_firm: clip(input.inspection_firm, 160), phone: clip(input.phone, 60),
    email, notes: clip(input.notes, 1000), active: input.active !== false, lookup_link: lookup };
  const q = input.id && isUuid(input.id)
    ? me.sb.from('compliance_vio_issuers').update(row).eq('id', input.id).select('id')
    : me.sb.from('compliance_vio_issuers').insert({ ...row, created_by: me.id }).select('id');
  const { data, error } = await q;
  if (error) return { ok: false, error: error.code === '23505' ? `There is already one named ${name}.` : error.message };
  if (!data?.length) return { ok: false, error: 'It could not be saved (no access).' };
  revalidatePath('/compliance', 'layout');
  return { ok: true, message: 'Saved.' };
}

/**
 * Ask AppWork to tell the portal whenever a work order changes, so a case shows its technician and
 * "done" within minutes rather than the next morning. Needs APPWORK_WEBHOOK_SECRET on the server; the
 * address carries it, and the portal's own address comes from its setting, never from the request.
 */
export async function connectAppworkUpdates(): Promise<Result> {
  const me = await who([...SETUP, ['compliance.create_orders', 'allow']]);
  if ('error' in me) return { ok: false, error: me.error };
  const secret = process.env.APPWORK_WEBHOOK_SECRET ?? '';
  if (secret.length < 24) return { ok: false, error: 'Set APPWORK_WEBHOOK_SECRET (24 characters or more) in Vercel first.' };
  if (!appworkWritesOn()) return { ok: false, error: 'Writing to AppWork is switched off (APPWORK_ENABLE_ORDERS in Vercel).' };
  const url = `${portalUrl()}/api/webhooks/appwork?key=${encodeURIComponent(secret)}`;
  try {
    const have = await awWebhooks();
    if (have.some((w) => w.url.startsWith(`${portalUrl()}/api/webhooks/appwork`))) return { ok: true, message: 'AppWork already tells the portal about order changes.' };
    const logId = await logWrite({ by: me.id, action: 'add_webhook', request: { type: 'order', url: `${portalUrl()}/api/webhooks/appwork` } });
    const id = await awAddWebhook(url);
    await logDone(logId, { ok: true, status: 200, response: { id } });
    return { ok: true, message: 'Connected: AppWork now tells the portal when a work order changes.' };
  } catch (e) { return fail(e); }
}
