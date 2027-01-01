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
import { textFor, type AccountRow, type TextKind } from '@/lib/phone-account-core';
import { sendSms } from '@/lib/telebroad';
import { leasingFacts, openApartments } from '@/lib/phone-apartments';
import { SEND_KINDS, repairLines, residentOf, senderFor, type From, type RepairLine, type Resident, type RmResident, type SendKind, type SendRequest } from '@/lib/phone-sends-core';

const MINUTE = 60_000, DAY = 86_400_000;
/** Past this, a request that keeps failing is given to a person: the caller was told it was on its way. */
const GIVE_UP_MS = 30 * MINUTE;

export type Sent = { kind: SendKind; resident: Resident; place: string; balanceCents?: number;
  /** Open Section 8 charges in the balance, which the housing program pays. */
  housingCents?: number; repairs?: RepairLine[];
  /** What the tenant app asks for, when all of it is known. */
  app?: { code: string; community: string; account: string; twaId: string };
  /** Open apartments, a line each, and where to apply. */
  homes?: string[]; applyUrl?: string | null };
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
  statement: (p: Place, r: Resident) => Promise<{ balanceCents: number; housingCents: number; ties: boolean; file: MailFile }>;
  lease: (p: Place, r: Resident) => Promise<MailFile[]>;
  repairs: (p: Place, appworkProperty: number) => Promise<RepairLine[] | null>;
  text: (from: string, to: string, body: string) => Promise<void>;
};
const LIVE: SendsLink = {
  places,
  text: async (from, to, body) => { await sendSms(from, to, body); },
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
    const housingCents = await openHousing(p.location, r.tenantId);
    // Staff write comments for each other; the resident's copy goes without them.
    const own = { ...l, lines: l.lines.map((x) => ({ ...x, comment: '' })) };
    const pdf = await ledgerPdfOf({ name: r.name, tenant_display_id: r.displayId, tenant_id: r.tenantId, property_name: p.property, unit: p.unitName }, own);
    return { balanceCents: l.rmBalance ?? l.balance, housingCents, ties: l.ties, file: { filename: 'Nova account statement.pdf', content: pdf } };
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

/** What the housing program still has to pay on a tenant's ledger: the open part of this location's Section 8 charges. */
async function openHousing(location: number, tenantId: number): Promise<number> {
  const { withRm } = await import('@/lib/rm-client');
  return withRm(async (rm) => {
    const types = (await rm.getAll('ChargeTypes', location, { fields: 'ChargeTypeID,Name' })).filter((t) => /^sec8$/i.test(String(t.Name ?? '').trim()));
    let cents = 0;
    for (const t of types) for (const c of await rm.getAll('Charges', location, { filters: `AccountID,eq,${tenantId};ChargeTypeID,eq,${t.ChargeTypeID};IsFullyAllocated,eq,false`, fields: 'ChargeID,Amount,AmountAllocated' })) cents += Math.max(0, Math.round(Number(c.Amount) * 100) - Math.round(Number(c.AmountAllocated ?? 0) * 100));
    return cents;
  });
}

const isEmailKind = (k: string): k is SendKind => (SEND_KINDS as readonly string[]).includes(k);
/** The email that says the same as a text that could not be sent. */
const EMAIL_FOR: Record<TextKind, SendKind | null> = { statement: 'statement', repairs: 'repairs', app_setup: 'payment_options', payment_options: 'payment_options', cashpay: 'payment_options', office: null, apply: null, apartments: 'apartments' };

export type SendsResult = { sent: number; person: number; failed: string[] };

export async function handleSends(db: any, settings: PhoneSettings, mail: SendsMail, link: SendsLink = LIVE): Promise<SendsResult> {
  const out: SendsResult = { sent: 0, person: 0, failed: [] };
  const mode = settings.sends_to;
  if (!mode) return out;
  if (mode !== 'resident' && !isEmail(mode)) throw new Error('phone_settings.sends_to is neither "resident" nor an email address.');
  const { data, error } = await db.from('phone_sends').select('id, what, caller_name, callback_number, street_address, city, unit, created_at, via, to_phone, location_id, tenant_id, details').eq('status', 'new').order('id').limit(10);
  if (error) throw new Error(`What residents asked for could not be read: ${error.message}`);
  if (!data?.length) return out;
  const { known, appworkProperty } = await link.places(db);

  // A test caller stands in for a real tenant, so nothing they ask for reaches that tenant or the managers, also once it is live.
  const tester = (r: SendRequest) => [r.to_phone, r.callback_number].some((n) => !!n && n in (settings.test_callers ?? {}));
  const goesTo = (r: SendRequest, live: string) => (mode !== 'resident' ? mode : tester(r) ? settings.service_mailbox ?? '' : live);

  const settle = async (r: SendRequest, status: 'sent' | 'needs_person' | 'failed' | 'test', note: string) => {
    const { error: e } = await db.from('phone_sends').update({ status, note: note.slice(0, 500), processed_at: new Date().toISOString() }).eq('id', r.id);
    if (e) out.failed.push(`Send ${r.id}: done, but could not be marked (${e.message})`);
  };
  const toPerson = async (r: SendRequest, why: string) => {
    const group = goesTo(r, settings.all_pm_emails.join(','));
    if (!group) { out.failed.push(`Send ${r.id}: nobody is set to be told (phone_settings.all_pm_emails). ${why}`); return; }
    const s = await sendOnce(db, `phone-send-person:${r.id}`, [group], (to) => mail.person(to, r, why));
    if (s.failed.length) { out.failed.push(`Send ${r.id}: ${s.failed[0].error}`); return; }
    await settle(r, 'needs_person', why); out.person++;
  };

  /** A text to the number on the line. Claimed first and never sent twice; one that fails becomes the email when there is one. */
  const text = async (r: SendRequest): Promise<void> => {
    const kind = r.what as TextKind, to = r.to_phone ?? '';
    if (mode !== 'resident' && !(to in (settings.test_callers ?? {}))) { await settle(r, 'test', 'Trying it out: this number is not one of the test callers, so nothing was texted.'); return; }
    if (!settings.text_line) throw new Error('No line is set to text from (phone_settings.text_line).');
    let row: AccountRow | null = null, app: Parameters<typeof textFor>[1]['app'] = null;
    if (r.tenant_id) {
      const q = await db.from('phone_accounts').select('location_id, tenant_id, phones, text_phones, data, read_at').eq('location_id', r.location_id).eq('tenant_id', r.tenant_id).limit(1);
      if (q.error) throw new Error(`The account could not be read: ${q.error.message}`);
      row = q.data?.[0] ?? null;
    }
    if (kind === 'app_setup' && row) {
      const u = matchUnit({ street_address: row.data.street, unit: row.data.unit, city: '' }, known).unit;
      const who = u ? residentOf(await link.residents({ location: Number(u.rm_location_id), rmPropertyId: Number(u.rm_property_id), unitId: Number(u.rm_unit_id), unitName: u.name, property: u.property_name ?? '', propertyId: u.property_id! }), Number(u.rm_unit_id), todayNY()).resident : null;
      const community = settings.communities?.[String(r.location_id)];
      if (who && who.tenantId === row.tenant_id && community && who.twaId) app = { community, account: who.displayId, twaId: who.twaId };
    }
    const leasing = kind === 'apply' || kind === 'apartments' ? await leasingFacts(db) : null, homes = kind === 'apartments' ? (await openApartments(db, r.details ?? {})).slice(0, 4) : null;
    const body = textFor(kind, { homes, applyUrl: leasing?.apply_url, applyFee: leasing?.fee, account: row?.data, code: settings.app_code, app, readAt: row?.read_at });
    if (!body && kind === 'apply') throw new Error('No application link is confirmed in Leasing’s building facts.');
    if (!body && kind === 'apartments') { await settle(r, 'failed', 'Nothing open fits any more, so nothing was texted.'); return; }
    if (!body) { await toPerson(r, 'There was not enough on the account to text it.'); return; }
    await settle(r, 'sent', 'Texted to the number that called.');
    try { await link.text(settings.text_line, to, body); out.sent++; }
    catch (e: any) {
      const why = `The text was not sent: ${String(e?.message ?? e).slice(0, 200)}`, email = row?.data.has_email ? EMAIL_FOR[kind] : null;
      if (email) { const { error: x } = await db.from('phone_sends').update({ status: 'new', via: 'email', what: email, note: why, processed_at: null }).eq('id', r.id); if (x) out.failed.push(`Send ${r.id}: ${why}`); }
      else if (row) await toPerson(r, why);
      else { await settle(r, 'failed', why); out.failed.push(`Send ${r.id}: ${why}`); }
    }
  };

  for (const r of data as SendRequest[]) {
    try {
      if (r.via === 'text') { await text(r); continue; }
      if (!isEmailKind(r.what)) { await toPerson(r, 'That can only be texted.'); continue; }
      const m = matchUnit(r, known);
      if (!m.unit) { await toPerson(r, m.why); continue; }
      const p: Place = { location: Number(m.unit.rm_location_id), rmPropertyId: Number(m.unit.rm_property_id), unitId: Number(m.unit.rm_unit_id), unitName: m.unit.name, property: m.unit.property_name ?? '', propertyId: m.unit.property_id! };
      const who = residentOf(await link.residents(p), p.unitId, todayNY());
      if (!who.resident) { await toPerson(r, who.why); continue; }
      if (r.tenant_id && (r.tenant_id !== who.resident.tenantId || Number(r.location_id) !== p.location)) { await toPerson(r, 'The caller’s account and the apartment’s tenant are not the same any more.'); continue; }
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
        sent.balanceCents = s.balanceCents; sent.housingCents = s.housingCents; files = [s.file];
      } else if (r.what === 'apartments') {
        sent.homes = await openApartments(db, r.details ?? {}); sent.applyUrl = (await leasingFacts(db)).apply_url;
        if (!sent.homes.length) { await settle(r, 'failed', 'Nothing open fits any more, so nothing was sent.'); continue; }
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
      const to = goesTo(r, who.resident.email);
      if (!to) { await settle(r, 'test', 'A test caller asked, and no mailbox is set for tests.'); continue; }
      const s = await sendOnce(db, `phone-send:${r.id}`, [to], (to) => mail.resident(to, sent, files, from));
      if (s.failed.length) throw new Error(s.failed[0].error);
      await settle(r, 'sent', to === who.resident.email ? 'Sent to the email on file.' : 'Trying it out: sent to the test address.'); out.sent++;
    } catch (e: any) {
      const why = String(e?.message ?? e).slice(0, 300);
      if (Date.now() - Date.parse(r.created_at) > GIVE_UP_MS) await toPerson(r, `The portal could not send it: ${why}`);
      else out.failed.push(`Send ${r.id}: ${why}`);
    }
  }
  return out;
}
