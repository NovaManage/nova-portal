/**
 * The stipulation's PDF in the tenant's history in Rent Manager (owner, Dec 14 2026: "I like when the
 * property managers can access it"): a note with the file attached, the way the served NTQ goes.
 *
 * Posted when a stipulation is saved (caseAction 'stip', after its Write to Rent Manager check), and by the
 * morning run for any open stipulation still missing (those saved before this existed, or a post that
 * failed). Once per document: the case keeps stip.rm_note, and a stipulation note with a file already in
 * the tenant's history (posted by hand, say) is taken as posted rather than doubled.
 */
import type { Db } from '@/lib/ai';
import { withRm, rmConfigured } from '@/lib/rm-client';
import { CaseWriter } from '@/lib/collections-rm-write';
import { event } from '@/lib/collections-run';
import { addDays, plainRmError, stipNeedsRm, stipNoteText, todayNY, type Stip } from '@/lib/collections';

/**
 * Posts this case's stipulation document and notes it on the case (stip.rm_note). The caller has checked
 * who may do it. Returns what happened, said on the case's activity too; never throws.
 */
export async function postStipulationDoc(db: any, c: any, by: string | null, next: Stip, earlier: any[]): Promise<{ ok: boolean; text: string }> {
  let ok = false; let text: string;
  try {
    if (!rmConfigured()) throw new Error('Rent Manager is not connected (RM_* settings in Vercel).');
    const { data: doc } = await db.from('collections_court_docs').select('storage_path, title')
      .eq('id', next.doc_id).eq('case_id', c.id).maybeSingle();
    if (!doc?.storage_path) throw new Error('the stipulation’s file is not on the case');
    const dl = await db.storage.from('collections-docs').download(doc.storage_path);
    if (dl.error || !dl.data) throw new Error(dl.error?.message ?? 'the file could not be read');
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    if (!(bytes[0] === 0x25 && bytes[1] === 0x50)) throw new Error('the stipulation’s file is not a PDF');
    const since = addDays((next.obtained_on ?? todayNY()) as string, -3);
    const r = await withRm(async (rm) => {
      const w = new CaseWriter(rm, db, c, by, null);
      const there = await w.noteWithFile(since, /stipulat/i);
      if (there != null) return { noteId: there || null, already: true };
      const p = await w.postLetter('stipulation', bytes, `${doc.title || 'Stipulation'}.pdf`, stipNoteText(next, c.docket_no),
        ['eviction', 'legal', 'notice to quit', 'note']);
      return { noteId: p.noteId ?? null, already: false };
    });
    next.rm_note = { doc_id: next.doc_id!, note_id: r.noteId, on: todayNY() };
    const { error } = await db.from('collections_cases').update({ stip: { ...next, earlier } }).eq('id', c.id);
    ok = !error;
    text = error ? `The stipulation is in Rent Manager, but the case could not note it: ${error.message}`
      : r.already ? 'The stipulation was already in the tenant’s history in Rent Manager (with its file); not added again'
      : 'Stipulation added to the tenant’s history in Rent Manager';
  } catch (e: any) { text = `⚠ The stipulation was not added to Rent Manager: ${plainRmError(String(e?.message ?? e)).slice(0, 200)}`; }
  await event(db, { case_id: c.id, by, kind: 'rm', text });
  return { ok, text };
}

/** Every open case's stipulation not yet in Rent Manager, posted one after another (the morning run, and the catch-up). */
export async function postMissingStipulations(db: Db, opts: { cap?: number } = {}) {
  const { data } = await db.from('collections_cases_seen').select('id, location_id, tenant_id, docket_no, stip, is_test, status')
    .eq('status', 'open').not('stip', 'is', null);
  const due = (data ?? []).filter((c: any) => !c.is_test && stipNeedsRm(c.stip)).slice(0, opts.cap ?? 40);
  let posted = 0, already = 0; const failed: string[] = [];
  for (const c of due) {
    const { earlier = [], ...st } = c.stip ?? {};
    const r = await postStipulationDoc(db, c, null, st as Stip, earlier as any[]);
    if (!r.ok) failed.push(`${c.id}: ${r.text}`);
    else if (/already/.test(r.text)) already++; else posted++;
  }
  return { checked: due.length, posted, already, failed };
}
