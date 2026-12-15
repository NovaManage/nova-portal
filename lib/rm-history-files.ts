/**
 * Files on a Rent Manager history note, for every module (owner, Dec 14 2026: leases were missed when
 * only a note's own FileID/Attachment was read). A note can carry several files: they are listed with
 * `embeds=HistoryAttachments.File`, each with its own DownloadURL, and read fresh (the links expire).
 * Read only, in the record's own location: a location is a separate database.
 */
import { withRm } from '@/lib/rm-client';
import { filesOfNotes, type RmFile } from '@/lib/rm-history-files-core';

export type { RmFile };
export type HistoryEntity = 'Tenant' | 'Prospect';
export type HistoryFile = { filename: string; content: Uint8Array; contentType: string };

/** Every file on the person's history notes, one entry each; `pattern` marks the likely ones; `since` (YYYY-MM-DD) drops older notes. */
export async function historyFiles(location: number, entity: HistoryEntity, parentId: number, pattern: RegExp, since?: string | null): Promise<RmFile[]> {
  return withRm(async (rm) => {
    const notes = await rm.getAll('HistoryNotes', location, {
      filters: `ParentID,eq,${parentId};EntityType,eq,${entity}`, fields: 'HistoryID,HistoryDate,Note,FileID,Attachment,HistoryAttachments',
      embeds: 'Attachment,HistoryAttachments.File' });
    return filesOfNotes(notes, pattern, since);
  });
}

/**
 * One file of one note, read fresh. `fileId` names one file of the note; without it, the note's own file.
 * The note must be this person's and the file on that note, so an id sent from the browser reaches nothing else.
 */
export async function historyFileBytes(location: number, entity: HistoryEntity, parentId: number, noteId: number, fileId?: number | null): Promise<HistoryFile | null> {
  return withRm(async (rm) => {
    const r = await rm.request('GET', `HistoryNotes/${noteId}`, { locationId: location, query: { embeds: 'Attachment,HistoryAttachments.File' } });
    const n = Array.isArray(r.data) ? r.data[0] : r.data;
    if (!n || Number(n.ParentID) !== Number(parentId) || (n.EntityType && n.EntityType !== entity)) return null;
    const att = fileId ? (n.HistoryAttachments ?? []).find((a: any) => Number(a?.FileID) === Number(fileId))?.File
      ?? (Number(n.FileID) === Number(fileId) ? n.Attachment : null) : n.Attachment;
    const url = att?.DownloadURL;
    if (!url) return null;
    const f = await fetch(url, { cache: 'no-store' });
    if (!f.ok) return null;
    // Rent Manager keeps the file's type apart from its name; its own printed letters (.rmd) are RTF.
    const bytes = new Uint8Array(await f.arrayBuffer());
    const ext0 = String(att.Extension ?? '').toLowerCase();
    const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50;
    const isRtf = bytes[0] === 0x7b && bytes[1] === 0x5c;
    const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8;
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
    const ext = isPdf ? '.pdf' : isRtf ? '.rtf' : isJpg ? '.jpg' : isPng ? '.png' : ext0 && ext0 !== '.rmd' ? ext0 : '';
    const raw = String(att.Name ?? '');
    const coded = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(raw);
    const base = (coded || !raw ? `document-${noteId}${fileId ? `-${fileId}` : ''}` : raw).replace(/\.(pdf|rmd|rtf|docx?|jpe?g|png)$/i, '');
    return { filename: `${base}${ext}`, content: bytes,
      contentType: isPdf ? 'application/pdf' : isRtf ? 'application/rtf' : isJpg ? 'image/jpeg' : isPng ? 'image/png' : 'application/octet-stream' };
  });
}
