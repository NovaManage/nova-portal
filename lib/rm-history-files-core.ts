/**
 * Files on Rent Manager history notes, read the same way by every module (Collections for a tenant,
 * Leasing for a prospect). Pure; the reads are in lib/rm-history-files.ts.
 */

/**
 * One file on a tenant's or prospect's history: `id` is its Rent Manager FileID, `noteId` the history note it is on.
 * A note can carry several files (a lease photographed page by page, eleven pictures on one note);
 * until Dec 2026 only the note's own `Attachment` (its last file) was seen, and a lease on any other
 * file of the note was never found (owner, Dec 14 2026: "not reading the attachments").
 */
export type RmFile = { id: number; noteId: number; date: string; note: string; name: string; match: boolean;
  /** The file's place on its note when the note has more than one ("2 of 7"), else absent. */
  part?: { n: number; of: number }; ext?: string };

/** Every file on the notes, one entry each. Pure (tested in scripts/test-collections.mts). */
export function filesOfNotes(notes: any[], pattern: RegExp, since?: string | null): RmFile[] {
  const out: RmFile[] = [];
  for (const n of notes) {
    const date = String(n.HistoryDate ?? '').slice(0, 10);
    if (since && date < since) continue;
    const note = String(n.Note ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    // The note's list of attachments; an older note (or one read without it) has only its FileID.
    const list: { FileID: number; File?: any }[] = (Array.isArray(n.HistoryAttachments) && n.HistoryAttachments.length)
      ? n.HistoryAttachments.filter((a: any) => Number(a?.FileID) > 0)
      : Number(n.FileID) > 0 ? [{ FileID: Number(n.FileID), File: n.Attachment }] : [];
    list.forEach((a, i) => {
      const f = a.File ?? (Number(n.Attachment?.FileID ?? n.FileID) === Number(a.FileID) ? n.Attachment : null) ?? {};
      const raw = String(f.Name ?? f.FileName ?? '').trim();
      // Files added from a phone are named by a random code: those take the note's words instead.
      const coded = !raw || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);
      const base = coded ? (note ? note.slice(0, 60) : `File ${a.FileID}`) : raw;
      const part = list.length > 1 ? { n: i + 1, of: list.length } : undefined;
      const name = part ? `${base} (${part.n} of ${part.of})` : base;
      out.push({ id: Number(a.FileID), noteId: Number(n.HistoryID), date, note, name, part,
        ext: String(f.Extension ?? '').toLowerCase() || undefined, match: pattern.test(`${base} ${note}`) });
    });
  }
  return out.sort((a, b) => Number(b.match) - Number(a.match) || b.date.localeCompare(a.date) || b.noteId - a.noteId || a.id - b.id);
}
