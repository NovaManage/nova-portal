/**
 * Sends a resident what they asked the receptionist for (phone_sends, looked at by /api/cron/phone-watch). The
 * rules are in lib/phone-sends-core. `phone_settings.sends_to` decides where it goes: empty, nothing is sent;
 * "resident", to the email on file; an email address, everything goes there instead, to try it out.
 * Anything that isn't certain goes to the All PM group, with why. Server only.
 */
import { awOrders, awUnits } from '@/lib/appwork';
import { todayNY } from '@/lib/dates';
import { leaseFilesFor } from '@/lib/collections-stages';
import type { MailFile } from '@/lib/mailer';
import { sendOnce } from '@/lib/notify/send';
import { isEmail } from '@/lib/notify/address';
import { appworkUnit, matchUnit } from '@/lib/phone-repairs-core';
import { places, type PhoneSettings } from '@/lib/phone-watch';
import { repairLines, residentOf, senderFor, type From, type RepairLine, type Resident, type RmResident, type SendRequest } from '@/lib/phone-sends-core';

const MINUTE = 60_000, DAY = 86_400_000;
/** Past this, a request that keeps failing is given to a person: the caller was told it was on its way. */
const GIVE_UP_MS = 30 * MINUTE;

export type Sent = { kind: SendRequest['what']; resident: Resident; place: string; balanceCents?: number; repairs?: RepairLine[];
  /** What the tenant app asks for, when all of it is known. */
  app?: { code: string; community: string; account: string; twaId: string } };
export type SendsMail = {
  resident: (to: string, s: Sent, files: MailFile[], from: From) => Promise<void>;
  person: (to: string, r: SendRequest, why: string) => Promise<void>;
};
type Place = { location: number; rmPropertyId: number; unitId: number; unitName: string; property: string; propertyId: string };

/** What a send reads from Rent Manager and AppWork; the tests hand in stand-ins. */
export type SendsLink = {
  places: typeof places;
  residents: (p: Place) => Promise<RmResident[]>;
  manager: (p: Place) => Promise<string | null>;
  statement: (p: Place, r: Resident) => Promise<{ balanceCents: number; ties: boolean; file: MailFile }>;
  lease: (p: Place, r: Resident) => Promise<MailFile[]>;
  repairs: (p: Place, appworkProperty: number) => Promise<RepairLine[] | null>;
};
const LIVE: SendsLink = {
  places,
  residents: async (p) => {
    const { withRm } = await import('@/lib/rm-client');
    return withRm((rm) => rm.getAll('Tenants', p.location, { filters: `Leases.UnitID,eq,${p.unitId};Status,eq,Current`, embeds: 'Contacts,Leases,UserDefinedValues', fields: 'TenantID,TenantDisplayID,Name,Status,Contacts,Leases,UserDefinedValues' })) as Promise<RmResident[]>;
  },
  manager: async (p) => {
    const [{ withRm }, { rmManagers }] = await Promise.all([import('@/lib/rm-client'), import('@/lib/rm-managers')]);
    return withRm(async (rm) => (await rmManagers(rm, p.location, [p.unitId]))(p.unitId, p.rmPropertyId));
  },
  statement: async (p, r) => {
    const [{ tenantTransactions }, { ledgerPdfOf }] = await Promise.all([import('@/lib/collections-alloc'), import('@/lib/collections-ledger-pdf')]);
    const l = await tenantTransactions(p.location, r.tenantId);
    // Staff write comments for each other; the resident's copy goes without them.
    const own = { ...l, lines: l.lines.map((x) => ({ ...x, comment: '' })) };
    const pdf = await ledgerPdfOf({ name: r.name, tenant_display_id: r.displayId, tenant_id: r.tenantId, property_name: p.property, unit: p.unitName }, own);
    return { balanceCents: l.rmBalance ?? l.balance, ties: l.ties, file: { filename: 'Nova account statement.pdf', content: pdf } };
  },
  lease: async (p, r) => {
    const { historyFiles, historyFileBytes, signedFiles } = await import('@/lib/rm-history-files');
    const found = [...await signedFiles(p.location, 'Tenant', r.tenantId, /lease|renew/i), ...await historyFiles(p.location, 'Tenant', r.tenantId, /lease|renew/i)];
    const files: MailFile[] = [];
    for (const f of leaseFilesFor(found)) { const b = await historyFileBytes(p.location, 'Tenant', r.tenantId, f.noteId, f.id); if (b) files.push(b); }
    return files;
  },
  repairs: async (p, prop) => {
    const unit = appworkUnit(await awUnits(prop), p.unitName);
    return unit ? repairLines(await awOrders(prop, todayNY(new Date(Date.now() - 90 * DAY)), todayNY(new Date(Date.now() + DAY))), unit.id) : null;
  },
};

export type SendsResult = { sent: number; person: number; failed: string[] };

export async function handleSends(db: any, settings: PhoneSettings, mail: SendsMail, link: SendsLink = LIVE): Promise<SendsResult> {
  const out: SendsResult = { sent: 0, person: 0, failed: [] };
  const mode = settings.sends_to;
  if (!mode) return out;
  if (mode !== 'resident' && !isEmail(mode)) throw new Error('phone_settings.sends_to is neither "resident" nor an email address.');
  const { data, error } = await db.from('phone_sends').select('id, what, caller_name, callback_number, street_address, city, unit, created_at').eq('status', 'new').order('id').limit(10);
  if (error) throw new Error(`What residents asked for could not be read: ${error.message}`);
  if (!data?.length) return out;
  const { known, appworkProperty } = await link.places(db);

  const settle = async (r: SendRequest, status: 'sent' | 'needs_person', note: string) => {
    const { error: e } = await db.from('phone_sends').update({ status, note: note.slice(0, 500), processed_at: new Date().toISOString() }).eq('id', r.id);
    if (e) out.failed.push(`Send ${r.id}: done, but could not be marked (${e.message})`);
  };
  const toPerson = async (r: SendRequest, why: string) => {
    const group = mode === 'resident' ? settings.all_pm_emails.join(',') : mode;
    if (!group) { out.failed.push(`Send ${r.id}: nobody is set to be told (phone_settings.all_pm_emails). ${why}`); return; }
    const s = await sendOnce(db, `phone-send-person:${r.id}`, [group], (to) => mail.person(to, r, why));
    if (s.failed.length) { out.failed.push(`Send ${r.id}: ${s.failed[0].error}`); return; }
    await settle(r, 'needs_person', why); out.person++;
  };

  for (const r of data as SendRequest[]) {
    try {
      const m = matchUnit(r, known);
      if (!m.unit) { await toPerson(r, m.why); continue; }
      const p: Place = { location: Number(m.unit.rm_location_id), rmPropertyId: Number(m.unit.rm_property_id), unitId: Number(m.unit.rm_unit_id), unitName: m.unit.name, property: m.unit.property_name ?? '', propertyId: m.unit.property_id! };
      const who = residentOf(await link.residents(p), p.unitId, todayNY());
      if (!who.resident) { await toPerson(r, who.why); continue; }
      const sent: Sent = { kind: r.what, resident: who.resident, place: [r.street_address, r.unit].filter(Boolean).join(', ') };
      const code = settings.app_code, community = settings.communities?.[String(p.location)], { twaId, displayId } = who.resident;
      if (code && community && twaId) sent.app = { code, community, account: displayId, twaId };
      let files: MailFile[] = [];
      if (r.what === 'statement') {
        // Money with the attorney is the manager's to talk about, never an automatic email.
        const admin = db;   // the server's own client: whether a case is open, and nothing else about it
        const { data: open, error: e } = await admin.from('collections_cases').select('id').eq('location_id', p.location).eq('tenant_id', who.resident.tenantId).eq('status', 'open').limit(1);
        if (e) throw new Error(`Collections could not be read: ${e.message}`);
        if (open?.length) { await toPerson(r, 'The tenant has an open collections case, so the statement is the manager’s to send.'); continue; }
        const s = await link.statement(p, who.resident);
        if (!s.ties) { await toPerson(r, 'The tenant’s transactions do not add up to their balance in Rent Manager, so no statement was sent.'); continue; }
        sent.balanceCents = s.balanceCents; files = [s.file];
      } else if (r.what === 'lease') {
        files = await link.lease(p, who.resident);
        if (!files.length) { await toPerson(r, 'No lease was found in Rent Manager.'); continue; }
      } else if (r.what === 'repairs') {
        const prop = appworkProperty(p.propertyId);
        const lines = prop ? await link.repairs(p, prop) : null;
        if (!lines) { await toPerson(r, `AppWork has no single unit named ${p.unitName}.`); continue; }
        sent.repairs = lines;
      }
      // From the apartment's own manager, or Nova's service address; the resident never sees anyone else's.
      const from = senderFor(await link.manager(p), settings);
      if (!from) { await toPerson(r, 'No address is set to send from for that apartment.'); continue; }
      const s = await sendOnce(db, `phone-send:${r.id}`, [mode === 'resident' ? who.resident.email : mode], (to) => mail.resident(to, sent, files, from));
      if (s.failed.length) throw new Error(s.failed[0].error);
      await settle(r, 'sent', mode === 'resident' ? 'Sent to the email on file.' : 'Trying it out: sent to the test address.'); out.sent++;
    } catch (e: any) {
      const why = String(e?.message ?? e).slice(0, 300);
      if (Date.now() - Date.parse(r.created_at) > GIVE_UP_MS) await toPerson(r, `The portal could not send it: ${why}`);
      else out.failed.push(`Send ${r.id}: ${why}`);
    }
  }
  return out;
}
