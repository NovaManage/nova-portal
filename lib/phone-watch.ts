/**
 * What the phones hand to the portal, looked at every two minutes by /api/cron/phone-watch (owner, Dec 31 2026):
 *
 *   - a repair the receptionist took (phone_maintenance_requests, status "new") becomes an AppWork
 *     work order, when it fits exactly one apartment (matchUnit); otherwise the All PM group is emailed;
 *   - a voicemail in the All PM mailbox is emailed to the whole group in one email that says all of them have it
 *     and only one should call back. It is read from Telebroad itself, so it passes through nobody's inbox
 *     (owner, Jan 1 2027). Until the API key may read voicemails, phone_settings.voicemail_mailbox names the
 *     mailbox Telebroad emails them to, and they are read there instead.
 *
 * Who is in the group is data (phone_settings), never here. Every AppWork write is logged in phone_repair_writes.
 * Server only: `db` is the service-role client, which the route has guarded with the scheduler's secret.
 */
import { awCreateOrder, awOrders, awUnits, AppworkError, appworkWritesOn } from '@/lib/appwork';
import { gapi, gmailArchive, gmailContent, gmailGet, gmailLabel, gmailSearch, GMAIL_SCOPE, type GmailMessage } from '@/lib/google-workspace';
import { sendOnce } from '@/lib/notify/send';
import { excludedFrom, nodeOf } from '@/lib/property-foundation';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { readAll } from '@/lib/supabase/read-all';
import { todayNY } from '@/lib/dates';
import { voicemailAudio, voicemails } from '@/lib/telebroad';
import { looksEnglish, translateAll } from '@/lib/translate';
import { appworkUnit, hasMark, matchUnit, mayEnter, orderText, phoneWords, sameRepair, voicemailBox, voicemailCaller, type KnownUnit, type RepairRequest } from '@/lib/phone-repairs-core';
import type { MailFile } from '@/lib/mailer';

export type PhoneSettings = { all_pm_emails: string[]; voicemail_mailbox: string | null; voicemail_box: string | null; sends_to?: string | null;
  /** Each manager's name as Rent Manager has it, and where a resident's reply to them goes. */
  manager_emails?: Record<string, string>;
  /** The address residents see when the apartment has no manager of its own, and the mailbox allowed to send as it. */
  service_email?: string | null; service_mailbox?: string | null;
  /** The tenant app: its company code, and what it calls each Rent Manager location ("community"). */
  app_code?: string | null; communities?: Record<string, string>;
  /** The line residents are texted from, and the numbers that stand in for a tenant while it is tried out (number → "location:tenant"). */
  text_line?: string | null; test_callers?: Record<string, string> };
export type PhoneMail = {
  repair: (to: string, r: RepairRequest, why: string) => Promise<void>;
  voicemail: (to: string, v: { name: string; phone: string; at: Date; html: string | null; text: string | null }, files: MailFile[]) => Promise<void>;
};
const HOUR = 3600_000;
const dayNY = (msAgo: number) => todayNY(new Date(Date.now() - msAgo));

export async function phoneSettings(db: any): Promise<PhoneSettings> {
  const { data, error } = await db.from('phone_settings').select('all_pm_emails, voicemail_mailbox, voicemail_box, sends_to, manager_emails, service_email, service_mailbox, app_code, communities, text_line, test_callers').eq('id', true).maybeSingle();
  if (error) throw new Error(`The phone settings could not be read: ${error.message}`);
  return { all_pm_emails: data?.all_pm_emails ?? [], voicemail_mailbox: data?.voicemail_mailbox ?? null, voicemail_box: data?.voicemail_box ?? null, sends_to: data?.sends_to ?? null, manager_emails: data?.manager_emails ?? {},
    service_email: data?.service_email ?? null, service_mailbox: data?.service_mailbox ?? null, app_code: data?.app_code ?? null, communities: data?.communities ?? {}, text_line: data?.text_line ?? null, test_callers: data?.test_callers ?? {} };
}

/* ------------------------------------------------------------------ repairs */

const FIELDS = 'id, caller_name, callback_number, street_address, city, unit, problem, location_in_unit, permission_to_enter, created_at';

/** Open orders at a property from the last few days, as AppWork lists them. */
const recentOrders = (prop: number) => awOrders(prop, dayNY(4 * 24 * HOUR), dayNY(-24 * HOUR));
const isOpen = (o: any) => !o.completed_at && !/complet|cancel/i.test(String(o.status ?? ''));

/** Every unit a caller could mean, and the AppWork property each is under. */
export async function places(db: any) {
  const [f, units, { data: links, error }] = await Promise.all([
    loadPropertyFoundation(db),
    readAll(() => db.from('leasing_units').select('name, street, city, property_id, rm_location_id, rm_unit_id, rm_property_id').is('gone_at', null).order('rm_location_id').order('rm_unit_id')),
    db.from('property_links').select('ext_id, property_id').eq('system', 'appwork').eq('status', 'confirmed'),
  ]);
  if (units.error || error) throw new Error(`The units could not be read: ${(units.error ?? error).message}`);
  const byProp = new Map((links ?? []).map((l: any) => [l.property_id, Number(l.ext_id)]));
  const known: KnownUnit[] = units.data
    .filter((u: any) => u.property_id && !excludedFrom(f, 'compliance', u.property_id))
    .map((u: any) => ({ ...u, property_name: nodeOf(f, u.property_id)?.name ?? null }));
  // The nearest AppWork property: the unit's own, then each property above it.
  const appworkProperty = (propertyId: string): number | null => {
    for (const p of [...(nodeOf(f, propertyId)?.path ?? [propertyId])].reverse()) { const id = byProp.get(p) as number | undefined; if (id) return id; }
    return null;
  };
  return { known, appworkProperty };
}

/** What the repairs need from AppWork and the property list; the tests hand in stand-ins. */
export type AppworkLink = {
  on: () => boolean; places: (db: any) => Promise<{ known: KnownUnit[]; appworkProperty: (propertyId: string) => number | null }>;
  units: typeof awUnits; orders: (property: number) => Promise<any[]>; create: typeof awCreateOrder;
  /** The problem in English, or null when it is English already or can't be translated now. */
  english: (db: any, text: string) => Promise<string | null>;
};
async function inEnglish(db: any, text: string): Promise<string | null> {
  const said = text.trim();
  if (!said || looksEnglish(said)) return null;
  const { map, error } = await translateAll(db, [said]);
  if (error) console.error('phone repair not translated:', error);
  const en = map.get(said)?.translated.trim();
  return en && en.toLowerCase() !== said.toLowerCase() ? en : null;
}
const LIVE: AppworkLink = { on: appworkWritesOn, places, units: awUnits, orders: recentOrders, create: awCreateOrder, english: inEnglish };

export type RepairsResult = { created: number; duplicate: number; person: number; waiting: number; failed: string[] };

export async function handleRepairs(db: any, settings: PhoneSettings, mail: PhoneMail, aw: AppworkLink = LIVE): Promise<RepairsResult> {
  const out: RepairsResult = { created: 0, duplicate: 0, person: 0, waiting: 0, failed: [] };
  const { data, error } = await db.from('phone_maintenance_requests').select(`${FIELDS}, status, processed_at, aw_property`).in('status', ['new', 'sending']).order('id').limit(25);
  if (error) throw new Error(`The repairs taken by phone could not be read: ${error.message}`);
  if (!data?.length) return out;
  const { known, appworkProperty } = await aw.places(db);

  const settle = async (r: RepairRequest, status: 'created' | 'duplicate', order: number, note: string) => {
    const { error: e } = await db.from('phone_maintenance_requests').update({ status, appwork_ref: String(order), note, processed_at: new Date().toISOString() }).eq('id', r.id);
    if (e) out.failed.push(`Request ${r.id}: order #${order} is in AppWork but could not be kept (${e.message})`); else out[status]++;
  };
  /** A person must look: the group is told first, so a failed email leaves the request where it is, to be tried again. */
  const toPerson = async (r: RepairRequest, why: string) => {
    if (!settings.all_pm_emails.length) { out.failed.push(`Request ${r.id}: nobody is set to be told (phone_settings.all_pm_emails). ${why}`); return; }
    const sent = await sendOnce(db, `phone-repair:${r.id}`, [settings.all_pm_emails.join(',')], (to) => mail.repair(to, r, why));
    if (sent.failed.length) { out.failed.push(`Request ${r.id}: ${sent.failed[0].error}`); return; }
    await db.from('phone_maintenance_requests').update({ status: 'needs_person', note: why.slice(0, 500), processed_at: new Date().toISOString() }).eq('id', r.id);
    out.person++;
  };

  for (const row of data as Array<RepairRequest & { status: string; processed_at: string | null; aw_property: number | null }>) {
    try {
      if (row.status === 'sending') {
        // Sent, and AppWork's answer never came. It is looked for, and never sent again.
        const made = row.aw_property ? (await aw.orders(row.aw_property)).find((o) => hasMark(o.description, row.id)) : null;
        if (made) await settle(row, 'created', Number(made.id), 'Found in AppWork after no answer.');
        else if (Date.now() - Date.parse(row.processed_at ?? row.created_at) > 10 * 60_000) await toPerson(row, 'AppWork did not answer when the work order was sent, and it is not there. Check AppWork before making it.');
        else out.waiting++;
        continue;
      }
      if (!aw.on()) { await toPerson(row, 'Making work orders in AppWork is switched off for the portal.'); continue; }
      const m = matchUnit(row, known);
      if (!m.unit) { await toPerson(row, m.why); continue; }
      const prop = appworkProperty(m.unit.property_id!);
      if (!prop) { await toPerson(row, `${m.unit.name} is at a property that is not in AppWork.`); continue; }
      const unit = appworkUnit(await aw.units(prop), m.unit.name);
      if (!unit) { await toPerson(row, `AppWork has no single unit named ${m.unit.name}.`); continue; }
      // A translator that is down never holds up a repair: it goes as it was said.
      const english = await aw.english(db, row.problem).catch(() => null);
      const already = (await aw.orders(prop)).find((o) => Number(o.unit_id) === unit.id && isOpen(o) && [row.problem, english].some((p) => p && sameRepair(p, String(o.description ?? ''))));
      if (already) { await settle(row, 'duplicate', Number(already.id), `The same repair is already open for ${m.unit.name}.`); continue; }

      // Claimed before it is sent, so two runs at once can't both send it.
      const { data: mine, error: claim } = await db.from('phone_maintenance_requests')
        .update({ status: 'sending', aw_property: prop, processed_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'new').select('id');
      if (claim) throw new Error(claim.message);
      if (!mine?.length) continue;
      const order = { property_id: prop, unit_id: unit.id, description: orderText(row, english), entry_allowed: mayEnter(row.permission_to_enter), created_by: 'Nova portal (phone receptionist)' };
      const { data: log, error: noLog } = await db.from('phone_repair_writes').insert({ request_id: row.id, request: order }).select('id').single();
      if (noLog) {   // nothing is sent that can't be logged
        await db.from('phone_maintenance_requests').update({ status: 'new' }).eq('id', row.id);
        throw new Error(`The write could not be logged: ${noLog.message}`);
      }
      try {
        const made = await aw.create(order);
        await db.from('phone_repair_writes').update({ ok: true, status: made.status, response: made.answer }).eq('id', log.id);
        await settle(row, 'created', made.id, `Made for ${m.unit.name}.`);
      } catch (e: any) {
        const status = e instanceof AppworkError ? e.status : null;
        await db.from('phone_repair_writes').update({ ok: false, status, response: { error: String(e?.message ?? e).slice(0, 500) } }).eq('id', log.id);
        // A plain refusal made nothing. No answer, or a fault on their side, may have: the next run looks for it.
        if (status != null && status >= 400 && status < 500) await toPerson(row, String(e.message)); else out.waiting++;
      }
    } catch (e: any) { out.failed.push(`Request ${row.id}: ${String(e?.message ?? e).slice(0, 300)}`); }
  }
  return out;
}

/* ------------------------------------------------------------------ All PM voicemail */

async function attachments(mailbox: string, m: GmailMessage): Promise<MailFile[]> {
  const out: MailFile[] = [];
  const walk = async (p: any): Promise<void> => {
    if (p.filename && p.body?.attachmentId) {
      const a = await gapi<{ data: string }>(mailbox, GMAIL_SCOPE, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}/attachments/${p.body.attachmentId}`);
      out.push({ filename: p.filename, content: Buffer.from(a.data, 'base64url'), contentType: p.mimeType });
    }
    for (const c of p.parts ?? []) await walk(c);
  };
  await walk(m.payload);
  return out.filter((f) => /^audio\//.test(f.contentType ?? '') || /\.(mp3|wav|ogg|m4a)$/i.test(f.filename));
}

export type VoicemailLink = { list: typeof voicemails; audio: typeof voicemailAudio };
/** The same, read from Telebroad itself: nothing lands in anyone's inbox but the group's. */
async function shareFromTelebroad(db: any, s: PhoneSettings, mail: PhoneMail, from: VoicemailLink): Promise<{ sent: number; failed: string[] }> {
  const out = { sent: 0, failed: [] as string[] };
  const since = Date.now() - 3 * 24 * HOUR;
  const rows = (await from.list(s.voicemail_box!)).filter((v) => v.mailbox === s.voicemail_box && v.at.getTime() > since);
  if (!rows.length) return out;
  const key = (v: { name: string }) => `all-pm-voicemail:tb:${v.name}`;
  const { data: had, error } = await db.from('notify_sent').select('key').in('key', rows.map(key));
  if (error) throw new Error(`What was sent already could not be read: ${error.message}`);
  const done = new Set((had ?? []).map((x: any) => x.key));
  for (const v of rows.filter((x) => !done.has(key(x))).reverse()) {
    try {
      // Its words may still be on the way: it waits a few minutes for them, then goes without.
      if (!v.transcript && Date.now() - v.at.getTime() < 5 * 60_000) continue;
      const wav = await from.audio(v.mailbox, v.name);
      const files: MailFile[] = wav ? [{ filename: 'voicemail.wav', content: wav, contentType: 'audio/wav' }] : [];
      const r = await sendOnce(db, key(v), [s.all_pm_emails.join(',')], (to) => mail.voicemail(to, { name: v.callerName, phone: phoneWords(v.callerNumber), at: v.at, html: null, text: v.transcript ? `Transcript: ${v.transcript.replace(/[\s|]+/g, ' ')}` : null }, files));
      out.sent += r.sent.length;
      out.failed.push(...r.failed.map((f) => `Voicemail: ${f.error}`));
    } catch (e: any) { out.failed.push(`Voicemail: ${String(e?.message ?? e).slice(0, 300)}`); }
  }
  return out;
}

/** Each new voicemail in the All PM mailbox, to the whole group in one email, once (notify_sent). Only Telebroad's emails for that mailbox are opened. */
export async function shareVoicemails(db: any, s: PhoneSettings, mail: PhoneMail, from: VoicemailLink = { list: voicemails, audio: voicemailAudio }): Promise<{ sent: number; failed: string[] }> {
  const out = { sent: 0, failed: [] as string[] };
  if (!s.voicemail_box || !s.all_pm_emails.length) return out;
  if (!s.voicemail_mailbox) return shareFromTelebroad(db, s, mail, from);
  const ids = await gmailSearch(s.voicemail_mailbox, `from:telebroad.com subject:"new voicemail" subject:"mailbox ${s.voicemail_box}" newer_than:3d`, 50);
  if (!ids.length) return out;
  const { data: had, error } = await db.from('notify_sent').select('key').in('key', ids.map((id) => `all-pm-voicemail:${id}`));
  if (error) throw new Error(`What was sent already could not be read: ${error.message}`);
  const done = new Set((had ?? []).map((x: any) => x.key));
  for (const id of ids.reverse()) {
    if (done.has(`all-pm-voicemail:${id}`)) continue;
    try {
      const m = await gmailGet(s.voicemail_mailbox, id), c = gmailContent(m);
      if (!/telebroad\.com/i.test(c.from) || voicemailBox(c.subject) !== s.voicemail_box) continue;
      const files = await attachments(s.voicemail_mailbox, m);
      const r = await sendOnce(db, `all-pm-voicemail:${id}`, [s.all_pm_emails.join(',')], (to) => mail.voicemail(to, { ...voicemailCaller(c.subject), at: c.at, html: c.html, text: c.text }, files));
      out.sent += r.sent.length;
      // Out of the landing mailbox's inbox once the group has it: it is the group's to answer, nobody else's (owner, Jan 1 2027).
      if (r.sent.length || r.already.length) await gmailArchive(s.voicemail_mailbox, id, await gmailLabel(s.voicemail_mailbox, 'Portal/All PM voicemail'));
      out.failed.push(...r.failed.map((f) => `Voicemail: ${f.error}`));
    } catch (e: any) { out.failed.push(`Voicemail: ${String(e?.message ?? e).slice(0, 300)}`); }
  }
  return out;
}
