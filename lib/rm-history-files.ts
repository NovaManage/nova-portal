/**
 * Files on a Rent Manager history note, for every module (owner, Dec 14 2026: leases were missed when
 * only a note's own FileID/Attachment was read). A note can carry several files: they are listed with
 * `embeds=HistoryAttachments.File`, each with its own DownloadURL, and read fresh (the links expire).
 * Read only, in the record's own location: a location is a separate database.
 */
import { withRm } from '@/lib/rm-client';
import { filesOfNotes, filesOfPackets, type RmFile } from '@/lib/rm-history-files-core';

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

/** A person's completed e-signing packets' documents (a lease signed in Rent Manager is kept there, not on a note). */
export async function signedFiles(location: number, entity: HistoryEntity, accountId: number, pattern: RegExp): Promise<RmFile[]> {
  return withRm(async (rm) => {
    const packets = await rm.getAll('SignableDocumentPackets', location, {
      filters: `AccountID,eq,${accountId};AccountType,eq,${accountType(entity)};Status,eq,Completed`,
      fields: 'SignableDocumentPacketID,Name,AccountID,AccountType,Status,CompletedDate,UpdateDate,SignableDocuments',
      embeds: 'SignableDocuments.CurrentFile' });
    return filesOfPackets(packets, pattern);
  });
}

const accountType = (entity: HistoryEntity) => (entity === 'Tenant' ? 'Customer' : 'Prospect');

/**
 * One file of one note, read fresh. A negative `noteId` names a signing packet instead (`filesOfPackets`). `fileId` names one file of the note; without it, the note's own file.
 * The note must be this person's and the file on that note, so an id sent from the browser reaches nothing else.
 */
export async function historyFileBytes(location: number, entity: HistoryEntity, parentId: number, noteId: number, fileId?: number | null): Promise<HistoryFile | null> {
  if (noteId < 0) return packetFileBytes(location, entity, parentId, -noteId, fileId);
  return withRm(async (rm) => {
    const r = await rm.request('GET', `HistoryNotes/${noteId}`, { locationId: location, query: { embeds: 'Attachment,HistoryAttachments.File' } });
    const n = Array.isArray(r.data) ? r.data[0] : r.data;
    if (!n || Number(n.ParentID) !== Number(parentId) || (n.EntityType && n.EntityType !== entity)) return null;
    const att = fileId ? (n.HistoryAttachments ?? []).find((a: any) => Number(a?.FileID) === Number(fileId))?.File
      ?? (Number(n.FileID) === Number(fileId) ? n.Attachment : null) : n.Attachment;
    return fetchFile(att, `${noteId}${fileId ? `-${fileId}` : ''}`);
  });
}

/** One signed document of a completed signing packet. The packet must be this person's and the file one of its documents. */
async function packetFileBytes(location: number, entity: HistoryEntity, accountId: number, packetId: number, fileId?: number | null): Promise<HistoryFile | null> {
  if (!fileId) return null;
  return withRm(async (rm) => {
    const [p] = await rm.getAll('SignableDocumentPackets', location, {
      filters: `SignableDocumentPacketID,eq,${packetId}`, embeds: 'SignableDocuments.CurrentFile' });
    if (!p || Number(p.AccountID) !== Number(accountId) || String(p.AccountType ?? '') !== accountType(entity) || p.Status !== 'Completed') return null;
    const d = (p.SignableDocuments ?? []).find((x: any) => Number(x.CurrentFileID) === Number(fileId));
    return d?.CurrentFile ? fetchFile({ ...d.CurrentFile, Name: d.Name ?? d.CurrentFile.Name }, `packet-${packetId}-${fileId}`) : null;
  });
}

/** Downloads a Rent Manager file by its (short-lived) link and names it by what it is. */
async function fetchFile(att: any, fallback: string): Promise<HistoryFile | null> {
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
    const base = (coded || !raw ? `document-${fallback}` : raw).replace(/\.(pdf|rmd|rtf|docx?|jpe?g|png)$/i, '');
    return { filename: `${base}${ext}`, content: bytes,
      contentType: isPdf ? 'application/pdf' : isRtf ? 'application/rtf' : isJpg ? 'image/jpeg' : isPng ? 'image/png' : 'application/octet-stream' };
}
