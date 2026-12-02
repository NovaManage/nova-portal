/**
 * Reading a quote or a policy document, from wherever it is.
 *
 * A file used to come to the reader inside the request, and Vercel refuses a
 * request body over 4.5 MB before the code ever runs — answering in plain text,
 * which the page then failed to read as JSON ("Unexpected token 'R', "Request
 * En"..."). The browser now puts the file in storage first and the reader
 * fetches it from there, so a 20-page proposal of 6 MB reads like any other.
 *
 * Both the reading route and the comparison use this: the comparison reads the
 * expiring policy the first time it is needed, and never again for that file.
 */

import { extractQuote, extractFromText } from '@/lib/quote-reader';
import { budget, sha256, AiUnavailable } from '@/lib/ai';
import { readQuoteDocument, READING_VERSION } from '@/lib/ai-quote';
import { appliesTo } from '@/lib/renewal';

export const MAX_BYTES = 20_000_000;

/** Nova's lists, cut to the ones that belong on this kind of policy. */
export async function listsFor(sb: any, policyTypeId: string | null) {
  const [{ data: ex }, { data: sl }, { data: ca }, { data: st }] = await Promise.all([
    sb.from('exclusions').select('id, name, policy_type_ids').eq('active', true),
    sb.from('sublimits').select('id, name, minimum_amount, policy_type_ids').eq('active', true),
    sb.from('carriers').select('id, name').eq('active', true),
    sb.from('coverage_standards').select('id, name, requirement, severity, policy_type_ids')
      .eq('active', true).order('sort'),
  ]);
  const fit = (rows: any[] | null) => (rows ?? []).filter((r) => appliesTo(r, policyTypeId));
  return { ex: fit(ex), sl: fit(sl), ca: ca ?? [], st: fit(st) };
}

/** The policy type a renewal is for, so the lists can be cut to it. */
export async function policyTypeOfCycle(sb: any, cycleId: string | null) {
  if (!cycleId) return null;
  const { data } = await sb.from('renewal_cycles_seen')
    .select('policies:policies_seen(policy_type_id)').eq('id', cycleId).maybeSingle();
  return (data as any)?.policies?.policy_type_id ?? null;
}

export async function downloadStored(sb: any, storagePath: string) {
  const { data: file, error } = await sb.storage.from('policy-documents').download(storagePath);
  if (error || !file) throw new Error('Could not open that file from storage.');
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) throw new Error('That file is over 20 MB.');
  return bytes;
}

type Lists = Awaited<ReturnType<typeof listsFor>>;

/** A PDF read both ways — by pattern, and by Claude — with the second kept by hash. */
export async function readPdf(sb: any, o: {
  bytes: ArrayBuffer; fileName: string; lists: Lists; context?: string;
  quoteId: string | null; storagePath?: string | null;
  /** Read only if it has been read before — never spend on it. */
  cacheOnly?: boolean;
}) {
  const sha = await sha256(o.bytes);
  const result = await extractQuote(o.bytes.slice(0), o.lists.ex, o.lists.sl, o.lists.ca);
  const { text, ...rest } = result;
  const chars = text.replace(/\s/g, '').length;
  // A scan has no text to send, so the file itself goes instead — the one case
  // where reading the PDF directly is worth what it costs.
  const read = await readWithClaude(sb, {
    text: chars >= 200 ? text : undefined,
    pdfBase64: chars < 200 ? Buffer.from(new Uint8Array(o.bytes)).toString('base64') : undefined,
    fileName: o.fileName, lists: o.lists, context: o.context, quoteId: o.quoteId, sha,
    pages: result.pages, storagePath: o.storagePath ?? null, cacheOnly: o.cacheOnly,
  });
  return { ...rest, chars, ...read };
}

/** Text pasted out of an email, read the same way as a PDF. */
export async function readText(sb: any, o: {
  text: string; lists: Lists; context?: string; quoteId: string | null;
}) {
  const r = extractFromText(o.text, o.lists.ex, o.lists.sl, o.lists.ca);
  const { text, ...rest } = r;
  const read = await readWithClaude(sb, {
    text: o.text, fileName: 'pasted text', lists: o.lists, context: o.context,
    quoteId: o.quoteId, sha: await sha256(new TextEncoder().encode(o.text)), pages: 1,
    storagePath: null,
  });
  return { ...rest, chars: text.replace(/\s/g, '').length, ...read };
}

/**
 * The second reading, and its bookkeeping.
 *
 * Never throws: when the key is missing, the cap is reached or the call fails,
 * the pattern matcher's answer still goes back and the reason is shown beside
 * it. A reader that takes the whole upload down with it would be worse than no
 * reader at all.
 */
async function readWithClaude(sb: any, o: {
  text?: string; pdfBase64?: string; fileName: string; lists: Lists;
  context?: string; quoteId: string | null; sha: string; pages: number;
  storagePath: string | null; cacheOnly?: boolean;
}) {
  const { data: seen } = await sb.from('document_readings')
    .select('id, findings, model, read_at, cost_usd')
    .eq('sha256', o.sha).eq('prompt_version', READING_VERSION).eq('kind', 'quote')
    .maybeSingle();

  if (seen) {
    return { ai: seen.findings, readingId: seen.id, aiModel: seen.model,
      aiCached: true, aiCost: 0 };
  }
  if (o.cacheOnly) return { ai: null, aiUnavailable: 'Not read yet.' };

  const b = await budget(sb);
  if (!b.ok) return { ai: null, aiUnavailable: b.reason };

  try {
    const res = await readQuoteDocument({
      text: o.text, pdfBase64: o.pdfBase64, fileName: o.fileName,
      exclusions: o.lists.ex, sublimits: o.lists.sl, standards: o.lists.st,
      context: o.context, ref: { table: 'renewal_quotes', id: o.quoteId },
    });

    const { data: row } = await sb.from('document_readings').insert({
      sha256: o.sha, prompt_version: READING_VERSION, kind: 'quote',
      file_name: o.fileName, model: res.model, pages: o.pages,
      storage_path: o.storagePath,
      findings: res.data, cost_usd: Number(res.cost.toFixed(4)),
      source_table: o.quoteId ? 'renewal_quotes' : null, source_id: o.quoteId,
    }).select('id').maybeSingle();

    return {
      ai: res.data, readingId: row?.id ?? null, aiModel: res.model,
      aiCached: false, aiCost: Number(res.cost.toFixed(4)),
      aiSpentThisMonth: Number((b.spent + res.cost).toFixed(2)), aiCap: b.cap,
    };
  } catch (e: any) {
    return {
      ai: null,
      aiUnavailable: e instanceof AiUnavailable
        ? e.message
        : `The reading did not come back: ${String(e?.message ?? e).slice(0, 200)}`,
    };
  }
}
