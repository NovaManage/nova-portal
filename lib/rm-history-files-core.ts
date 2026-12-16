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

/**
 * The documents of a person's completed e-signing packets in Rent Manager, as files (owner, Dec 16 2026:
 * a lease signed electronically was never sent to the attorney, because it is kept on the packet and not
 * on a history note). A packet's file has `noteId` = minus the packet's id (no history note has a
 * negative id), so it travels the same way as a note's file and is read back from its packet. Only a
 * completed packet counts: one still out for signing is not signed. Pure (tested in scripts/test-collections.mts).
 */
export function filesOfPackets(packets: any[], pattern: RegExp): RmFile[] {
  const out: RmFile[] = [];
  for (const p of packets) {
    if (String(p.Status ?? '') !== 'Completed' || !(Number(p.SignableDocumentPacketID) > 0)) continue;
    const date = String(p.CompletedDate ?? p.UpdateDate ?? '').slice(0, 10);
    const note = `Signed electronically in Rent Manager: ${String(p.Name ?? 'signing packet').trim()}`.slice(0, 160);
    for (const d of p.SignableDocuments ?? []) {
      const id = Number(d.CurrentFileID ?? d.CurrentFile?.FileID);
      if (!(id > 0)) continue;
      const name = String(d.Name ?? d.CurrentFile?.Name ?? `File ${id}`).trim();
      out.push({ id, noteId: -Number(p.SignableDocumentPacketID), date, note, name,
        ext: String(d.CurrentFile?.Extension ?? '.pdf').toLowerCase(), match: pattern.test(`${name} ${p.Name ?? ''}`) });
    }
  }
  return out;
}
