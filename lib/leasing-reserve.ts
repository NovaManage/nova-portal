/**
 * Leasing: reserving a unit for a lead in Rent Manager, and changing a reserved unit's move-in (owner, Dec 29 2026).
 * Server only. The rules are in lib/leasing-reserve-core.ts.
 *
 * Runs with the service-role client: the server actions (lib/leasing-unit-actions.ts) check the person's permission
 * (Reserve units in Rent Manager, Change move-in dates in Rent Manager) and that they can see the lead and the unit
 * with their own session before calling here. Every write needs RM_ENABLE_POSTING and goes through the leasing scope
 * of lib/rm-client.ts (a prospect, nothing else), and is kept in leasing_rm_writes with Rent Manager's answer. Only the
 * unit's own location is used: its prospect, its property and its phone types belong to that location alone.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { withRm, rmConfigured, rmPostingEnabled } from '@/lib/rm-client';
import { nowNY, todayNY } from '@/lib/dates';
import { lostRecord, mobileType, moveInProblem, moveInRecord, newProspect, phoneTypesSeen, released, releaseRecord, rentedElsewhereId, reserveRecord,
  saved, ssnPairs, transferNote, transferRecord, unitProblem } from '@/lib/leasing-reserve-core';
import { historyFileBytes, historyFiles, signedFiles } from '@/lib/rm-history-files';
import { unmaskedSsn, unmaskedSsnPath, updateSsnPath } from '@/lib/rm-ssn';
import type { Result } from '@/lib/actions';

type Unit = { id: string; name: string; status: string; gone_at: string | null; rm_location_id: number; rm_unit_id: number; rm_property_id: number;
  rm_prospect_id: number | null };
const UNIT = 'id, name, status, gone_at, rm_location_id, rm_unit_id, rm_property_id, rm_prospect_id';
const one = (d: any) => (Array.isArray(d) ? d[0] : d) ?? null;

function ready(): string | null {
  if (!rmConfigured()) return 'Rent Manager isn’t connected (RM_* settings in Vercel).';
  if (!rmPostingEnabled()) return 'Writing to Rent Manager is switched off (RM_ENABLE_POSTING), so nothing was reserved.';
  return null;
}

async function log(db: SupabaseClient, row: Record<string, unknown>) {
  await db.from('leasing_rm_writes').insert(row);
}

/**
 * Reserve a vacant unit for a lead: on the lead's prospect in the unit's location (sent back whole with the
 * reservation), or on a new prospect made with the name given and the lead's email and phone. Read back from Rent
 * Manager before the portal shows it reserved.
 */
export async function reserveUnit(db: SupabaseClient, x: { leadId: string; unitId: string; moveIn: string; first: string; last: string; by: string;
  /** Move the lead's prospect from its own location to the unit's, then reserve (owner, Dec 30 2026). */
  transfer?: boolean }): Promise<Result> {
  const stop = ready();
  if (stop) return { ok: false, error: stop };
  const today = todayNY();
  const bad = moveInProblem(x.moveIn, today);
  if (bad) return { ok: false, error: bad };
  const { data: unit } = await db.from('leasing_units').select(UNIT).eq('id', x.unitId).maybeSingle<Unit>();
  const no = unitProblem(unit);
  if (no) return { ok: false, error: no };
  const u = unit!;
  const [{ data: lead }, { data: link }] = await Promise.all([
    db.from('leasing_leads').select('id, name, email, phone').eq('id', x.leadId).maybeSingle(),
    db.from('leasing_lead_rm').select('rm_location_id, rm_prospect_id').eq('id', x.leadId).maybeSingle(),
  ]);
  if (!lead) return { ok: false, error: 'That lead wasn’t found.' };
  // The lead's prospect, only when it is in the unit's own location: a prospect ID means nothing in another one.
  const prospectId = link && Number(link.rm_location_id) === u.rm_location_id ? Number(link.rm_prospect_id) : null;
  // A lead with a prospect reserves only in that prospect's location (owner, Dec 30 2026), unless it is moved there first.
  if (link && !prospectId) {
    if (!x.transfer) return { ok: false, error: 'This lead’s prospect is in another Rent Manager location. Move the prospect to this unit’s location first.' };
    return transferAndReserve(db, { lead, from: { loc: Number(link.rm_location_id), pid: Number(link.rm_prospect_id) }, u, moveIn: x.moveIn, by: x.by, today });
  }
  if (!prospectId && (!x.first.trim() && !x.last.trim())) return { ok: false, error: 'Give the name for the new prospect in Rent Manager.' };
  if (!prospectId && !x.last.trim()) return { ok: false, error: 'Give the last name for the new prospect in Rent Manager.' };
  const loc = u.rm_location_id;
  const base = { by: x.by, lead_id: x.leadId, unit_id: u.id, rm_location_id: loc, rm_unit_id: u.rm_unit_id };
  let pid = prospectId;
  try {
    const back = await withRm(async (rm) => {
      if (pid) {
        const r = await rm.request('GET', `Prospects/${pid}`, { locationId: loc });
        const rec = reserveRecord(one(r.data), { unitId: u.rm_unit_id, propertyId: u.rm_property_id, moveIn: x.moveIn });
        if (rec.ok === false) throw new Error(rec.error);
        await rm.request('POST', 'Prospects', { locationId: loc, scope: 'leasing', body: [rec.record] });
        await log(db, { ...base, action: 'reserve', rm_prospect_id: pid, ok: true, detail: { move_in: x.moveIn, property: u.rm_property_id } });
      } else {
        const types = await phoneTypesIn(rm, loc);
        const body = newProspect({ first: x.first.trim(), last: x.last.trim(), propertyId: u.rm_property_id, unitId: u.rm_unit_id, moveIn: x.moveIn,
          email: lead.email, phone: lead.phone, phoneTypeId: mobileType(types) });
        const r = await rm.request('POST', 'Prospects', { locationId: loc, scope: 'leasing', body: [body] });
        pid = Number(one(r.data)?.ProspectID) || null;
        if (!pid) throw new Error('Rent Manager didn’t say which prospect it made.');
        await log(db, { ...base, action: 'create_prospect', rm_prospect_id: pid, ok: true, detail: { move_in: x.moveIn, property: u.rm_property_id } });
        // The new prospect is the lead's in this location: the outcomes read follows it from now on.
        await db.from('leasing_lead_rm').upsert({ id: x.leadId, rm_location_id: loc, rm_prospect_id: pid, matched_by: 'portal', seen_at: new Date().toISOString() }, { onConflict: 'id' });
      }
      const r = await rm.request('GET', `Prospects/${pid}`, { locationId: loc, query: { fields: 'ProspectID,Name,ReservedUnitID,ReservedMoveIn' } });
      return one(r.data);
    });
    if (!saved(back, { unitId: u.rm_unit_id, moveIn: x.moveIn })) {
      return { ok: false, error: 'Rent Manager took the save but doesn’t show the reservation. Check the prospect in Rent Manager before trying again.' };
    }
    const name = String(back?.Name ?? `${x.first} ${x.last}`).replace(/\s+/g, ' ').trim() || lead.name;
    await db.from('leasing_units').update({ status: 'reserved', status_since: x.moveIn <= today ? x.moveIn : null, rm_prospect_id: pid,
      held_for: name, reserved_move_in: x.moveIn }).eq('id', u.id);
    await db.from('leasing_events').insert({ lead_id: x.leadId, at: new Date().toISOString(), kind: 'rm', source: 'person', by: x.by,
      detail: { title: `Reserved ${u.name} in Rent Manager`, unit_id: u.id, move_in: x.moveIn } });
    return { ok: true, message: `${u.name} is reserved in Rent Manager for ${name}, moving in ${x.moveIn}.` };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await log(db, { ...base, action: pid ? 'reserve' : 'create_prospect', rm_prospect_id: pid, ok: false, error: msg, detail: { move_in: x.moveIn } });
    return { ok: false, error: `Rent Manager didn’t reserve it: ${msg}` };
  }
}

/** Change a reserved unit's move-in on its prospect in Rent Manager, then in the portal (the make-ready board reads it). */
export async function setMoveIn(db: SupabaseClient, x: { unitId: string; moveIn: string; by: string }): Promise<Result> {
  const stop = ready();
  if (stop) return { ok: false, error: stop.replace('nothing was reserved', 'the move-in wasn’t changed') };
  const bad = moveInProblem(x.moveIn, todayNY());
  if (bad) return { ok: false, error: bad };
  const { data: u } = await db.from('leasing_units').select(UNIT).eq('id', x.unitId).maybeSingle<Unit>();
  if (!u || u.gone_at) return { ok: false, error: 'That unit isn’t in Rent Manager any more.' };
  if (u.status !== 'reserved' || !u.rm_prospect_id) return { ok: false, error: 'That unit isn’t reserved in Rent Manager.' };
  const loc = u.rm_location_id, pid = u.rm_prospect_id;
  const base = { by: x.by, unit_id: u.id, rm_location_id: loc, rm_unit_id: u.rm_unit_id, rm_prospect_id: pid, action: 'move_in' };
  try {
    const back = await withRm(async (rm) => {
      const r = await rm.request('GET', `Prospects/${pid}`, { locationId: loc });
      const rec = moveInRecord(one(r.data), { unitId: u.rm_unit_id, moveIn: x.moveIn });
      if (rec.ok === false) throw new Error(rec.error);
      await rm.request('POST', 'Prospects', { locationId: loc, scope: 'leasing', body: [rec.record] });
      const b = await rm.request('GET', `Prospects/${pid}`, { locationId: loc, query: { fields: 'ProspectID,ReservedUnitID,ReservedMoveIn' } });
      return one(b.data);
    });
    if (!saved(back, { unitId: u.rm_unit_id, moveIn: x.moveIn })) {
      await log(db, { ...base, ok: false, error: 'Read back without the new date', detail: { move_in: x.moveIn } });
      return { ok: false, error: 'Rent Manager took the save but still shows the old move-in. Check the prospect in Rent Manager.' };
    }
    await log(db, { ...base, ok: true, detail: { move_in: x.moveIn } });
    await db.from('leasing_units').update({ reserved_move_in: x.moveIn }).eq('id', u.id);
    return { ok: true, message: `${u.name} moves in ${x.moveIn}: changed in Rent Manager and on the make-ready board.` };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await log(db, { ...base, ok: false, error: msg, detail: { move_in: x.moveIn } });
    return { ok: false, error: `Rent Manager didn’t change it: ${msg}` };
  }
}

/**
 * The phone types of a location, as its own prospects' phones show them: Rent Manager has no list of phone types to read
 * (PhoneNumberTypes answers "no resource", Dec 30 2026), so the ones in use in the last two years are taken.
 */
async function phoneTypesIn(rm: any, loc: number) {
  const rows = await rm.getAll('Prospects', loc, { fields: 'ProspectID,Contacts', embeds: 'Contacts.PhoneNumbers.PhoneNumberType',
    filters: `CreateDate,gt,${new Date(Date.parse(`${todayNY()}T12:00:00Z`) - 730 * 86_400_000).toISOString().slice(0, 10)}` }).catch(() => [] as any[]);
  return phoneTypesSeen(rows);
}

/** A Rent Manager location's name, as the portal keeps it. */
async function locationName(db: SupabaseClient, loc: number) {
  const { data } = await db.from('rm_properties').select('location_name').eq('location_id', loc).limit(1);
  return String((data as any)?.[0]?.location_name ?? '').trim() || `location ${loc}`;
}

/** A unit row back to vacant in the portal once its prospect no longer holds it (the next units read agrees). */
const freeUnit = (db: SupabaseClient, q: { id?: string; loc?: number; pid?: number }) => {
  let u = db.from('leasing_units').update({ status: 'vacant', status_since: null, rm_prospect_id: null, held_for: null, reserved_move_in: null }).eq('status', 'reserved');
  u = q.id ? u.eq('id', q.id) : u.eq('rm_location_id', q.loc!).eq('rm_prospect_id', q.pid!);
  return u;
};

/**
 * Move the lead's prospect to the unit's location and reserve the unit there (owner, Dec 30 2026: "take ALL information
 * we have in location 1 and put it in location 2, then mark the prospect in location 1 as lost with the reason 'rented
 * elsewhere' and write in the comment which location they were transferred to"). In order, each step logged:
 *   1. everything is read first (the prospect with its contacts, phones and fields; the new location's phone types and
 *      fields; the old location's lost reason), so nothing is written when something is missing;
 *   2. the new prospect is made in the unit's location, holding the unit, and read back;
 *   3. the lead follows the new prospect (pinned: the outcomes read never takes it back to the old one);
 *   4. the old prospect is marked lost, Rented Elsewhere, with the comment, and its own reservation (if any) taken off;
 *   5. its history is copied: each note as a note, each file (on a note or a signed document) as a note with the file.
 * A failure after step 2 doesn't undo it: the renter is in the new location holding the unit, and the message says what
 * is left to do by hand in Rent Manager.
 */
async function transferAndReserve(db: SupabaseClient, x: { lead: any; from: { loc: number; pid: number }; u: Unit; moveIn: string; by: string; today: string }): Promise<Result> {
  const { lead, from, u } = x;
  const loc = u.rm_location_id;
  const [fromName, toName] = await Promise.all([locationName(db, from.loc), locationName(db, loc)]);
  const base = { by: x.by, lead_id: lead.id, unit_id: u.id, rm_unit_id: u.rm_unit_id };
  let pid: number | null = null, display: number | null = null;
  const done: string[] = [], todo: string[] = [];
  try {
    const made = await withRm(async (rm) => {
      const [r, toFields, reasons, toTypes] = await Promise.all([
        rm.request('GET', `Prospects/${from.pid}`, { locationId: from.loc, query: { embeds: 'Contacts.PhoneNumbers.PhoneNumberType,UserDefinedValues' } }),
        rm.getAll('UserDefinedFields', loc, { filters: 'ParentType,eq,Prospect' }).catch(() => [] as any[]),
        rm.getAll('ProspectLostReasons', from.loc, {}),
        phoneTypesIn(rm, loc),
      ]);
      const read = one(r.data);
      const reasonId = rentedElsewhereId(reasons);
      if (!reasonId) throw new Error(`${fromName} has no lost reason “Rented Elsewhere” in Rent Manager; add it there first.`);
      const rec = transferRecord(read, { propertyId: u.rm_property_id, unitId: u.rm_unit_id, moveIn: x.moveIn, fromLocation: fromName }, { toPhoneTypes: toTypes, toFields });
      if (rec.ok === false) throw new Error(rec.error);
      const p = await rm.request('POST', 'Prospects', { locationId: loc, scope: 'leasing', body: [rec.record] });
      pid = Number(one(p.data)?.ProspectID) || null;
      if (!pid) throw new Error('Rent Manager didn’t say which prospect it made.');
      await log(db, { ...base, action: 'transfer', rm_location_id: loc, rm_prospect_id: pid, ok: true,
        detail: { from_location: from.loc, from_prospect: from.pid, move_in: x.moveIn, left_out: rec.left } });
      todo.push(...rec.left);
      const b = await rm.request('GET', `Prospects/${pid}`, { locationId: loc, query: { fields: 'ProspectID,ProspectDisplayID,Name,ReservedUnitID,ReservedMoveIn' } });
      return { back: one(b.data), reasonId, read };
    });
    display = Number(made.back?.ProspectDisplayID) || null;
    await db.from('leasing_lead_rm').upsert({ id: lead.id, rm_location_id: loc, rm_prospect_id: pid, matched_by: 'portal', seen_at: new Date().toISOString() }, { onConflict: 'id' });
    if (saved(made.back, { unitId: u.rm_unit_id, moveIn: x.moveIn })) {
      const name = String(made.back?.Name ?? '').replace(/\s+/g, ' ').trim() || lead.name;
      await db.from('leasing_units').update({ status: 'reserved', status_since: x.moveIn <= x.today ? x.moveIn : null, rm_prospect_id: pid,
        held_for: name, reserved_move_in: x.moveIn }).eq('id', u.id);
      done.push(`${u.name} is reserved in ${toName}`);
    } else todo.push(`the reservation of ${u.name} (Rent Manager made the prospect but doesn’t show the unit held)`);

    // 3b. The whole SSN of each person, from the old location's unmasked route to the new contact. Kept only in memory for
    // the two calls: never stored, logged or put in a message (CLAUDE.md). Checked by the last four Rent Manager shows.
    try {
      const s = await copySsns(made.read, { from, to: { loc, pid: pid! } });
      if (s.copied) done.push(`the SSN${s.copied === 1 ? '' : 's'} copied`);
      if (s.failed.length) todo.push(...s.failed);
      await log(db, { ...base, action: 'ssn', rm_location_id: loc, rm_prospect_id: pid, ok: !s.failed.length,
        detail: { copied: s.copied, not_copied: s.failed.length }, error: s.failed.length ? s.failed.join('; ').slice(0, 300) : null });
    } catch (e: any) {
      const msg = String(e?.message ?? e).slice(0, 200);
      await log(db, { ...base, action: 'ssn', rm_location_id: loc, rm_prospect_id: pid, ok: false, error: msg });
      todo.push(`the SSN (${msg})`);
    }

    // 4. The old prospect: lost, Rented Elsewhere, and where they went.
    try {
      await withRm(async (rm) => {
        const r = await rm.request('GET', `Prospects/${from.pid}`, { locationId: from.loc });
        const rec = lostRecord(one(r.data), { reasonId: made.reasonId, note: transferNote(toName, display, x.today) });
        if (rec.ok === false) throw new Error(rec.error);
        await rm.request('POST', 'Prospects', { locationId: from.loc, scope: 'leasing', body: [rec.record] });
      });
      await log(db, { ...base, unit_id: null, action: 'lost', rm_location_id: from.loc, rm_prospect_id: from.pid, ok: true, detail: { to_location: loc, to_prospect: pid } });
      await freeUnit(db, { loc: from.loc, pid: from.pid });
      done.push(`the prospect in ${fromName} is marked lost (Rented Elsewhere)`);
    } catch (e: any) {
      const msg = String(e?.message ?? e).slice(0, 300);
      await log(db, { ...base, unit_id: null, action: 'lost', rm_location_id: from.loc, rm_prospect_id: from.pid, ok: false, error: msg });
      todo.push(`marking the prospect in ${fromName} lost (${msg})`);
    }

    // 5. The history and its files.
    const h = await copyHistory(db, { from, to: { loc, pid: pid! }, fromName, base });
    if (h.notes || h.files) done.push(`${h.notes} note${h.notes === 1 ? '' : 's'} and ${h.files} file${h.files === 1 ? '' : 's'} copied`);
    if (h.failed.length) todo.push(...h.failed);

    await db.from('leasing_events').insert({ lead_id: lead.id, at: new Date().toISOString(), kind: 'rm', source: 'person', by: x.by,
      detail: { title: `Moved to ${toName} in Rent Manager and reserved ${u.name}`, unit_id: u.id, move_in: x.moveIn, from_location: from.loc, to_location: loc } });
    const head = `Moved to ${toName}: ${done.join('; ')}.`;
    return todo.length ? { ok: true, message: `${head} Still to do in Rent Manager: ${todo.join('; ')}.` } : { ok: true, message: head };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await log(db, { ...base, action: 'transfer', rm_location_id: loc, rm_prospect_id: pid, ok: false, error: msg, detail: { from_location: from.loc, from_prospect: from.pid } });
    return { ok: false, error: pid ? `The prospect was made in ${toName}, but: ${msg}` : `Nothing was changed in Rent Manager: ${msg}` };
  }
}

/**
 * The whole SSN of each person on the old prospect written to the same person on the new one. The number is read and
 * written inside this function only; what comes back is how many were copied and the people who weren't, by name.
 */
async function copySsns(read: any, x: { from: { loc: number; pid: number }; to: { loc: number; pid: number } }): Promise<{ copied: number; failed: string[] }> {
  return withRm(async (rm) => {
    const back = await rm.request('GET', `Prospects/${x.to.pid}`, { locationId: x.to.loc, query: { embeds: 'Contacts', fields: 'ProspectID,Contacts' } });
    const { pairs, unmatched } = ssnPairs(read?.Contacts ?? [], one(back.data)?.Contacts ?? []);
    const failed = unmatched.map((w) => `the SSN of ${w} (no matching person on the new prospect)`);
    let copied = 0;
    for (const p of pairs) {
      try {
        const full = unmaskedSsn((await rm.request('GET', unmaskedSsnPath(p.from), { locationId: x.from.loc })).data);
        if (!full) { failed.push(`the SSN of ${p.who} (Rent Manager didn’t give the whole number)`); continue; }
        await rm.request('POST', updateSsnPath(p.to), { locationId: x.to.loc, scope: 'leasing', body: full });
        // Read back: Rent Manager shows the last four of what it holds.
        const c = await rm.request('GET', `Contacts/${p.to}`, { locationId: x.to.loc, query: { fields: 'ContactID,FederalTaxID' } });
        const shown = String(one(c.data)?.FederalTaxID ?? '').replace(/\D/g, '').slice(-4);
        if (shown && shown === full.replace(/\D/g, '').slice(-4)) copied++;
        else failed.push(`the SSN of ${p.who} (sent, but Rent Manager doesn’t show it on the new prospect)`);
      } catch (e: any) {
        failed.push(`the SSN of ${p.who} (${String(e?.message ?? e).slice(0, 120)})`);
      }
    }
    return { copied, failed };
  });
}

/** Kinds of history Rent Manager writes itself when a prospect is made: not copied (the new one gets its own). */
const SKIP = /^account created$/i;
/** The most files copied in one move; the rest are named to copy by hand. */
const MAX_FILES = 40;

/**
 * The old prospect's history into the new one's: each note's words, dated and typed as they were, as a note; each file,
 * on a note or a signed document, as a note with the file attached (Rent Manager's form upload). Each write is logged.
 */
async function copyHistory(db: SupabaseClient, x: { from: { loc: number; pid: number }; to: { loc: number; pid: number }; fromName: string; base: Record<string, unknown> }) {
  const out = { notes: 0, files: 0, failed: [] as string[] };
  try {
    const [notes, files, signed, cats] = await Promise.all([
      withRm((rm) => rm.getAll('HistoryNotes', x.from.loc, { filters: `ParentID,eq,${x.from.pid};EntityType,eq,Prospect`,
        fields: 'HistoryID,HistoryDate,HistoryType,Note,Result' })).catch(() => [] as any[]),
      historyFiles(x.from.loc, 'Prospect', x.from.pid, /./).catch(() => []),
      signedFiles(x.from.loc, 'Prospect', x.from.pid, /./).catch(() => []),
      withRm((rm) => rm.getAll('HistoryCategories', x.to.loc, { fields: 'HistoryCategoryID,Name' })).catch(() => [] as any[]),
    ]);
    const cat = Number(cats.find((c: any) => /^note$/i.test(String(c.Name ?? '').trim()))?.HistoryCategoryID) || -1;
    const say = (n: any) => [String(n.Note ?? '').trim(), String(n.Result ?? '').trim()].filter(Boolean).join(' — ');
    const writable = notes.filter((n: any) => say(n) && !SKIP.test(say(n)))
      .sort((a: any, b: any) => String(a.HistoryDate).localeCompare(String(b.HistoryDate)));
    await withRm(async (rm) => {
      for (const n of writable) {
        const text = `From ${x.fromName}, ${String(n.HistoryDate ?? '').slice(0, 10)}${n.HistoryType ? ` (${n.HistoryType})` : ''}: ${say(n)}`.slice(0, 4000);
        try {
          await rm.request('POST', `Prospects/${x.to.pid}/HistoryNotes`, { locationId: x.to.loc, scope: 'leasing', body: [{ HistoryCategoryID: cat, HistoryDate: n.HistoryDate, Note: text }] });
          out.notes++;
        } catch (e: any) { out.failed.push(`a note of ${String(n.HistoryDate ?? '').slice(0, 10)} (${String(e?.message ?? e).slice(0, 120)})`); }
      }
      const all = [...files, ...signed];
      for (const f of all.slice(0, MAX_FILES)) {
        const label = String(f.name || "a file");
        try {
          const bytes = await historyFileBytes(x.from.loc, 'Prospect', x.from.pid, Number((f as any).noteId), Number((f as any).id) || null);
          if (!bytes) throw new Error('it could not be read');
          const made = await rm.request('POST', `Prospects/${x.to.pid}/HistoryNotes`, { locationId: x.to.loc, scope: 'leasing',
            body: [{ HistoryCategoryID: cat, HistoryDate: nowNY(), Note: `File from ${x.fromName}: ${bytes.filename}` }] });
          const noteId = Number(one(made.data)?.HistoryID);
          if (!(noteId > 0)) throw new Error('Rent Manager made the note but did not say its number');
          const form = new FormData();
          form.append('file', new Blob([new Uint8Array(bytes.content)], { type: bytes.contentType }), bytes.filename.replace(/[^\w .,()-]/g, '').slice(0, 90) || 'file');
          await rm.request('POST', `HistoryNotes/${noteId}/UploadAttachment`, { locationId: x.to.loc, form, scope: 'leasing' });
          out.files++;
        } catch (e: any) { out.failed.push(`the file “${label}” (${String(e?.message ?? e).slice(0, 120)})`); }
      }
      if (all.length > MAX_FILES) out.failed.push(`${all.length - MAX_FILES} more files`);
    });
  } catch (e: any) { out.failed.push(`the history (${String(e?.message ?? e).slice(0, 160)})`); }
  await log(db, { ...x.base, unit_id: null, action: 'history', rm_location_id: x.to.loc, rm_prospect_id: x.to.pid, ok: !out.failed.length,
    error: out.failed.length ? out.failed.join('; ').slice(0, 800) : null, detail: { notes: out.notes, files: out.files, from_location: x.from.loc, from_prospect: x.from.pid } });
  return out;
}

/**
 * Take a unit's reservation off in Rent Manager, then in the portal (owner, Dec 30 2026: "give the user the option to
 * remove it in the portal which should reflect RM too"). The prospect is sent back whole with no unit and read back.
 */
export async function releaseUnit(db: SupabaseClient, x: { unitId: string; by: string }): Promise<Result> {
  const stop = ready();
  if (stop) return { ok: false, error: stop.replace('nothing was reserved', 'the reservation wasn’t removed') };
  const { data: u } = await db.from('leasing_units').select(UNIT).eq('id', x.unitId).maybeSingle<Unit>();
  if (!u || u.gone_at) return { ok: false, error: 'That unit isn’t in Rent Manager any more.' };
  if (u.status !== 'reserved' || !u.rm_prospect_id) return { ok: false, error: 'That unit isn’t reserved in Rent Manager.' };
  const loc = u.rm_location_id, pid = u.rm_prospect_id;
  const { data: link } = await db.from('leasing_lead_rm').select('id').eq('rm_location_id', loc).eq('rm_prospect_id', pid).limit(1);
  const leadId = (link as any)?.[0]?.id ?? null;
  const base = { by: x.by, lead_id: leadId, unit_id: u.id, rm_location_id: loc, rm_unit_id: u.rm_unit_id, rm_prospect_id: pid, action: 'release' };
  try {
    const back = await withRm(async (rm) => {
      const r = await rm.request('GET', `Prospects/${pid}`, { locationId: loc });
      const rec = releaseRecord(one(r.data), { unitId: u.rm_unit_id });
      if (rec.ok === false) throw new Error(rec.error);
      await rm.request('POST', 'Prospects', { locationId: loc, scope: 'leasing', body: [rec.record] });
      const b = await rm.request('GET', `Prospects/${pid}`, { locationId: loc, query: { fields: 'ProspectID,ReservedUnitID,ReservedMoveIn' } });
      return one(b.data);
    });
    if (!released(back)) {
      await log(db, { ...base, ok: false, error: 'Read back still holding the unit' });
      return { ok: false, error: 'Rent Manager took the save but still shows the unit reserved. Remove the reservation in Rent Manager.' };
    }
    await log(db, { ...base, ok: true });
    await freeUnit(db, { id: u.id });
    if (leadId) await db.from('leasing_events').insert({ lead_id: leadId, at: new Date().toISOString(), kind: 'rm', source: 'person', by: x.by,
      detail: { title: `Removed the reservation of ${u.name} in Rent Manager`, unit_id: u.id } });
    return { ok: true, message: `${u.name} is no longer reserved, in Rent Manager and in the portal.` };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await log(db, { ...base, ok: false, error: msg });
    return { ok: false, error: `Rent Manager didn’t remove it: ${msg}` };
  }
}
