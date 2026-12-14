/**
 * Which Rent Manager eviction stage a case's court record belongs to, with the dates that go
 * on the eviction. Pure (no Rent Manager), so it is tested (scripts/test-collections.mts).
 *
 * Each list is tried in order, by part of the stage's name, in the case's own location. Most
 * locations have the nine stages (Notice To Quit, Summons & Complaint, Filed for Default
 * Judgement, Court, Stipulation, Filed Non Compliance, Obtained Judgement, Filed for Execution,
 * Obtained Execution); Tucker Pond and Marshall/Orange/… have only Notice, Court and Post Court
 * (read Nov 2026), so every list ends in one of those. Until Nov 2026 those two locations could
 * not be moved at all, and no location was ever moved to Filed for Execution.
 */
export function escalation(c: { sent_attorney_on?: string | null; docket_no?: string | null; court?: Record<string, any> | null }):
  { stage: string[] | null; date: string | null; fields: Record<string, unknown> } {
  const ct = c.court ?? {};
  const yes = (v: any) => String(v ?? '').toLowerCase() === 'yes';
  const fields: Record<string, unknown> = {};
  if (c.sent_attorney_on) fields.DateSentToAttorney = c.sent_attorney_on;
  if (ct.filed_on) fields.EvictionFiledDate = ct.filed_on;
  if (ct.court_on) fields.CourtDate = ct.court_on;
  if (ct.execution_on) fields.WritDate = ct.execution_on;
  if (ct.eviction_on) fields.LockoutDate = ct.eviction_on;
  if (c.docket_no) fields.CaseNumber = c.docket_no;
  if (ct.execution_on) return { stage: ['obtained execution', 'post court'], date: ct.execution_on, fields };
  if (ct.execution_filed_on) return { stage: ['filed for execution', 'post court'], date: ct.execution_filed_on, fields };
  if (ct.noncompliance_on) return { stage: ['non compliance', 'post court'], date: ct.noncompliance_on, fields };
  if (ct.judgment_on) return { stage: yes(ct.stipulation) ? ['stipulation', 'court'] : ['obtained judgement', 'judgement', 'judgment', 'court'], date: ct.judgment_on, fields };
  if (ct.court_on) return { stage: yes(ct.appeared) ? ['court'] : ['default', 'court'], date: ct.court_on, fields };
  // A default the court denied stays at the default stage until it is re-filed.
  if (ct.default_denied_on) return { stage: ['default', 'court'], date: ct.default_denied_on, fields };
  if (ct.filed_on) return { stage: ['summons', 'court'], date: ct.filed_on, fields };
  return { stage: null, date: null, fields };
}

/** The Notice To Quit stage's names, in every location (Tucker Pond and Marshall/Orange/… call it "Notice"). */
export const NTQ_STAGE = ['notice to quit', 'ntq', 'notice'];

/**
 * A late fee the tenant's payment was applied to stays (a person decides); one with nothing on
 * it, or only prepaid credit Rent Manager applied by itself, goes.
 */
export function keepsLateFee(x: { AmountAllocated?: any; Allocations?: any[] }): boolean {
  if (!(Number(x.AmountAllocated ?? 0) > 0)) return false;
  const allocs = ((x.Allocations ?? []) as any[]).filter((a) => Number(a?.Amount ?? 0) !== 0);
  if (!allocs.length) return true; // allocated, but Rent Manager did not say by what: leave it
  return allocs.some((a) => String(a.AllocationType ?? '') !== 'PrepayAllocation');
}


/** One file on the tenant's history, as the model read it for the attorney's email. */
export type LeaseReading = { id: number; date: string; name: string;
  kind: 'lease' | 'renewal' | 'other'; signed: boolean; start: string | null; end: string | null; summary: string };

/**
 * Which files go to the attorney as the lease (owner, Nov 2026). The files are gone through from
 * the newest back until a signed lease is found. A lease still running is enough on its own; one
 * that has ended goes with the renewals after it. With no lease on the history, the renewals go
 * alone; with neither, nothing does, and the email can say that Nova has no lease for the tenant.
 * Pure (tested in scripts/test-collections.mts).
 */
export function pickLeaseFiles(readings: LeaseReading[], today: string):
  { ids: number[]; status: 'lease' | 'lease_renewals' | 'renewals' | 'none'; text: string } {
  const newest = [...readings].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const leaseAt = newest.findIndex((r) => r.kind === 'lease' && r.signed);
  const renewalsOf = (list: LeaseReading[]) => list.filter((r) => r.kind === 'renewal' && r.signed);
  if (leaseAt >= 0) {
    const lease = newest[leaseAt];
    const active = !lease.end || lease.end >= today;
    const later = renewalsOf(newest.slice(0, leaseAt)).reverse();
    if (active || !later.length) {
      return { ids: [lease.id], status: 'lease', text: active ? `The signed lease (${lease.name}) is still running${lease.end ? ` to ${lease.end}` : ''}.`
        : `The signed lease (${lease.name}) ended ${lease.end}; no renewal after it was found.` };
    }
    return { ids: [lease.id, ...later.map((r) => r.id)], status: 'lease_renewals',
      text: `The signed lease (${lease.name}) ended ${lease.end}; the ${later.length} renewal${later.length === 1 ? '' : 's'} after it go with it.` };
  }
  const renewals = renewalsOf(newest).reverse();
  if (renewals.length) return { ids: renewals.map((r) => r.id), status: 'renewals', text: `No signed lease on the tenant’s history; the ${renewals.length} signed renewal${renewals.length === 1 ? '' : 's'} go instead.` };
  return { ids: [], status: 'none', text: 'No signed lease or renewal was found on the tenant’s history in Rent Manager.' };
}

/**
 * One file on the tenant's history: `id` is its Rent Manager FileID, `noteId` the history note it is on.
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

/** A file read as a whole, or the pictures of one note read together as one document (a lease photographed page by page). */
export type LeaseDoc = { key: string; files: RmFile[] };


/**
 * Groups the files into what is read in one go: every picture on a note together (the pages of one
 * photographed document), every other file on its own. Keys are by FileID (`f…`), never the note's
 * HistoryID, so a reading kept on the case before Dec 2026 (by note) is not mistaken for a file's.
 * Pure (tested in scripts/test-collections.mts).
 */
export function docsOf(files: RmFile[]): LeaseDoc[] {
  const docs: LeaseDoc[] = [];
  const pics = new Map<number, RmFile[]>();
  for (const f of files) {
    const pic = /^\.(jpe?g|png)$/i.test(f.ext ?? '') && (f.part?.of ?? 1) > 1;
    if (pic) { const l = pics.get(f.noteId) ?? []; l.push(f); if (l.length === 1) docs.push({ key: '', files: l }); pics.set(f.noteId, l); }
    else docs.push({ key: `f${f.id}`, files: [f] });
  }
  for (const d of docs) if (!d.key) d.key = d.files.length === 1 ? `f${d.files[0].id}` : `n${d.files[0].noteId}:${d.files.map((f) => f.id).join('-')}`;
  return docs;
}

/**
 * The lease files to send the attorney: the newest signed lease and every renewal since it
 * ("Latest signed lease + signed renewals"). Files are sorted likeliest first, newest first.
 */
export function leaseFilesFor<F extends { name: string; note: string; date: string }>(files: F[]): F[] {
  const isLease = (f: F) => /lease/i.test(`${f.name} ${f.note}`) && !/renew/i.test(`${f.name} ${f.note}`);
  const isRenewal = (f: F) => /renew/i.test(`${f.name} ${f.note}`);
  const lease = [...files].filter(isLease).sort((a, b) => b.date.localeCompare(a.date))[0];
  const renewals = files.filter((f) => isRenewal(f) && (!lease || f.date >= lease.date));
  return [...(lease ? [lease] : []), ...renewals].slice(0, 5);
}


/** One logged write to Rent Manager (`collections_rm_writes`), as the undo reads it. */
export type LoggedWrite = { step: string; ok: boolean; path?: string | null; response?: any };

/** What an undo puts back in Rent Manager, read from the writes the step itself made. */
export type RmUndoPlan = {
  /** The eviction the step closed, with the close date it set: reopened only if it is still that close. */
  reopen: { evictionId: number; closedOn: string | null } | null;
  /** The step switched late fees back on: they go off again. */
  lateOff: boolean;
  /** Recurring charges the step changed from U&O to rent: changed back to U&O. */
  recurringToUo: number[];
  /** Done by the step that the portal does not put back on its own: a person does it, and is told. */
  byHand: string[];
};

const rows = (r: any): any[] => (Array.isArray(r) ? r : r ? [r] : []);

/**
 * Undo reverses in Rent Manager what the step did there (owner, Dec 2 2026: a case closed as
 * Evicted by mistake was undone in the portal, and the tenant stayed evicted in Rent Manager,
 * with late fees back on, until someone noticed). Only the writes that step logged count, so
 * the undo never touches anything the step did not change. A deleted close-out charge is not
 * posted again by the portal: what it was owed is a person's call. Pure (scripts/test-collections.mts).
 */
export function rmUndoPlan(writes: LoggedWrite[]): RmUndoPlan {
  const done = writes.filter((w) => w.ok);
  const closed = done.filter((w) => w.step === 'close_eviction').flatMap((w) => rows(w.response)).at(-1);
  const evictionId = Number(closed?.EvictionID);
  const recurringToUo = [...new Set(done.filter((w) => w.step === 'recurring_back').flatMap((w) => rows(w.response))
    .map((r) => Number(r?.RecurringChargeID)).filter((id) => id > 0))];
  const byHand: string[] = [];
  if (done.some((w) => w.step === 'close_out_removed')) {
    byHand.push('post the stipulation’s close-out invoice again if it is still owed (the close took it off the ledger)');
  }
  return {
    reopen: evictionId > 0 ? { evictionId, closedOn: closed?.CloseDate ? String(closed.CloseDate).slice(0, 10) : null } : null,
    lateOff: done.some((w) => w.step === 'late_on'),
    recurringToUo,
    byHand,
  };
}

/** Whether an undo has anything to do in Rent Manager. */
export const rmUndoNeeded = (p: RmUndoPlan) => Boolean(p.reopen || p.lateOff || p.recurringToUo.length);
