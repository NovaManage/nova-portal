/**
 * Leasing: reading the leasing inbox into leads (owner, Dec 3–4 2026). Server only.
 *
 * Every few minutes (pg_cron → /api/cron/leasing-inbox) and on "Read the inbox now" (Leasing
 * setup), the portal asks Gmail for Zillow's emails still in the leasing inbox, turns each into a
 * lead or a line on a lead's timeline (lib/leasing-zillow.ts), and then archives it: out of the
 * inbox, under a label (Portal/Imported by default), never deleted. The inbox address and the
 * label are Leasing setup's; the key is GOOGLE_SERVICE_ACCOUNT_JSON (lib/google-workspace.ts).
 *
 * Archiving is a write to Gmail, so like every outside write it has its own switch:
 * LEASING_ARCHIVE_EMAILS must be `true`. Without it the reader still makes the leads and leaves
 * every email where it was, so the first days can be checked against the inbox by hand.
 *
 * Nothing is read twice: an email becomes one timeline line, unique on its Gmail id, and one
 * Zillow conversation (else email, else phone, per listing) is one lead, unique on its key, so a
 * run that overlaps another, or a run after a failed archive, adds nothing. An email from Zillow
 * the reader can't make sense of is kept on a list Today shows, and stays in the inbox for a person.
 * So is any other email in the inbox that might be a renter writing in (owner, Dec 9 2026: a lead that came in
 * by email never reached the portal, which read only Zillow's): not from Nova, not from a lead, not automated
 * (inboxOther, lib/leasing-contacts-core.ts). Those are never archived and never made into a lead by themselves.
 * Of those, a person sees only the ones that may be a renter (owner, Dec 10 2026): an email from a sender Leasing
 * setup lists as never a renter (the outside leasing agents, agencies, vendors) or from a tenant in Rent Manager is
 * left off. A message from the website's contact form that reads like someone looking for a home becomes a lead.
 *
 * Runs with the service-role client: the cron route checks CRON_SECRET, and the button's server
 * action checks the person's permission (leasing.read_inbox) before calling it.
 */
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { nodeOf } from '@/lib/property-foundation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { gmailArchive, gmailContent, gmailGet, gmailLabel, gmailSearch, googleConfigured, GoogleError } from '@/lib/google-workspace';
import { htmlToLines, parseZillowEmail, leadKey, type ZillowLead } from '@/lib/leasing-zillow';
import { inboxOther, addressesIn, looksLikeRenter, parseWebsiteMessage, senderIgnored } from '@/lib/leasing-contacts-core';
import { rmConfigured, withRm } from '@/lib/rm-client';
import { rewriteShowingEvents } from '@/lib/leasing-showing-calendar';
import type { Result as Done } from '@/lib/actions';

export const archiveEnabled = () => process.env.LEASING_ARCHIVE_EMAILS === 'true';

/** Zillow's sending domains: what the Gmail search asks for. */
const ZILLOW_FROM = 'from:(zillow.com OR zillowrentals.com OR zillowgroup.com OR hotpads.com OR trulia.com)';

export type InboxCounts = { read: number; leads: number; messages: number; skipped: number; unreadable: number; archived: number; archiveFailed: number; other?: number };
/** The shared answer (lib/actions.ts) with what was read; `setup` when it isn't set up yet, `busy` while another run reads. */
export type InboxResult = (Done & { ok: true; counts: InboxCounts; archiving: boolean; after?: Record<string, unknown> })
  | (Done & { ok: false; setup?: boolean; busy?: boolean });

/** A run still marked running after this long was ended by the server's time limit (the route may take 300 s). */
const STALE_MS = 10 * 60_000;

/** The kinds of Zillow email that are not a lead at all (a receipt, a listing notice): left alone. */
const NOT_A_LEAD = 'not_a_lead';

/**
 * Reads the inbox, one run at a time (sweep, Dec 15 2026): the schedule starts a run every five minutes and
 * one may take up to 300 seconds, so two could overlap and read, archive and answer the same emails twice. A
 * unique index on the running row (2027-01-26-leasing-inbox-one-run.sql) lets only one start; another
 * finds it `busy` and stops quietly. `after` runs inside the same run, before it is marked done: the
 * schedule's automatic replies and the 24-month reading, which must not overlap either.
 */
export async function readLeasingInbox(db: SupabaseClient, o: { trigger: 'schedule' | 'person'; by?: string | null; now?: Date;
  after?: () => Promise<Record<string, unknown>> }): Promise<InboxResult> {
  const now = o.now ?? new Date();
  const { data: settings } = await db.from('leasing_settings').select('mailbox, import_label').eq('id', 1).maybeSingle();
  const mailbox = (settings?.mailbox ?? '').trim();
  if (!mailbox) return { ok: false, error: 'No leasing inbox is set. Add its address in Leasing setup.', setup: true };
  if (!googleConfigured()) return { ok: false, error: 'Google Workspace is not connected yet: GOOGLE_SERVICE_ACCOUNT_JSON is not set in Vercel.', setup: true };

  // A run left marked running by a server that stopped it would otherwise hold every later run off.
  await db.from('leasing_inbox_runs').update({ status: 'failed', error: 'The server stopped this run before it finished.', finished_at: now.toISOString() })
    .eq('status', 'running').lt('started_at', new Date(+now - STALE_MS).toISOString());
  const { data: run, error: claim } = await db.from('leasing_inbox_runs')
    .insert({ trigger: o.trigger, by: o.by ?? null, status: 'running', started_at: now.toISOString() }).select('id').single();
  if (claim && /leasing_inbox_runs_one|duplicate key|23505/.test(`${claim.message} ${claim.code ?? ''}`))
    return { ok: false, busy: true, error: 'The inbox is being read right now. Try again in a few minutes.' };
  const counts: InboxCounts = { read: 0, leads: 0, messages: 0, skipped: 0, unreadable: 0, archived: 0, archiveFailed: 0 };
  const finish = async (status: 'done' | 'failed', error: string | null) => {
    if (run) await db.from('leasing_inbox_runs').update({ status, error, counts, finished_at: new Date().toISOString() }).eq('id', run.id);
  };

  try {
    // A month back is plenty: anything older still in the inbox was looked at by a person already.
    const ids = await gmailSearch(mailbox, `in:inbox ${ZILLOW_FROM} newer_than:30d`, 300);
    const [{ data: doneEvents }, { data: doneSkipped }] = await Promise.all([
      db.from('leasing_events').select('gmail_id').in('gmail_id', ids.length ? ids : ['-']),
      db.from('leasing_inbox_skipped').select('gmail_id, reason').in('gmail_id', ids.length ? ids : ['-']),
    ]);
    const imported = new Set((doneEvents ?? []).map((r) => r.gmail_id));
    const skipped = new Map((doneSkipped ?? []).map((r) => [r.gmail_id, r.reason]));
    const archiving = archiveEnabled();
    let labelId: string | null = null;
    const archive = async (id: string) => {
      if (!archiving) return;
      try {
        labelId ??= await gmailLabel(mailbox, (settings?.import_label || 'Portal/Imported').trim());
        await gmailArchive(mailbox, id, labelId);
        counts.archived++;
      } catch { counts.archiveFailed++; }   // tried again on the next run: the email is still in the inbox
    };

    // Oldest first, so a reply is read after the inquiry it answers.
    for (const id of [...ids].reverse()) {
      if (imported.has(id)) { await archive(id); continue; }          // made a lead earlier; archiving was off or failed
      if (skipped.has(id)) continue;                                   // looked at before: not a lead, or unreadable
      const m = await gmailGet(mailbox, id);
      const mail = gmailContent(m);
      counts.read++;
      const lead = parseZillowEmail({ from: mail.from, subject: mail.subject, html: mail.html, text: mail.text }, { ownDomains: [mailbox.split('@')[1] ?? ''] });
      const key = leadKey(lead);
      if (lead.kind === 'not_zillow') {
        await db.from('leasing_inbox_skipped').upsert({ gmail_id: id, received_at: mail.at.toISOString(), from_addr: mail.from.slice(0, 300), subject: mail.subject.slice(0, 300), reason: NOT_A_LEAD }, { onConflict: 'gmail_id', ignoreDuplicates: true });
        counts.skipped++;
        continue;
      }
      if (lead.kind === 'unreadable' || !key) {
        await db.from('leasing_inbox_skipped').upsert({ gmail_id: id, received_at: mail.at.toISOString(), from_addr: mail.from.slice(0, 300), subject: mail.subject.slice(0, 300), reason: 'unreadable' }, { onConflict: 'gmail_id', ignoreDuplicates: true });
        counts.unreadable++;
        continue;
      }
      const text = (mail.text?.trim() ? mail.text : mail.html ? htmlToLines(mail.html).join('\n') : '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
      const made = await saveZillowEmail(db, lead, key, { gmailId: id, at: mail.at,
        email: { from: mail.from.slice(0, 300), to: mail.to.slice(0, 600), subject: mail.subject.slice(0, 300), text: text.slice(0, 40_000) } });
      if (made === 'lead') counts.leads++; else if (made === 'message') counts.messages++;
      await archive(id);
    }
    await listOthers(db, mailbox, counts);
    // Inside the run, so the next five-minute run can't start them a second time alongside.
    const after = o.after ? await o.after().catch((e: any) => ({ error: String(e?.message ?? e).slice(0, 300) })) : undefined;
    await finish('done', null);
    return { ok: true, counts, archiving, after };
  } catch (e: any) {
    const msg = e instanceof GoogleError ? e.message : `The inbox read stopped: ${e?.message ?? e}`;
    await finish('failed', msg);
    return { ok: false, error: msg, setup: e instanceof GoogleError && e.kind === 'setup' };
  }
}

/**
 * One Zillow email onto its lead: the lead made if this is the first email of its conversation,
 * else a line on its timeline. Returns what it did ('lead', 'message' or 'seen' when the email
 * was already there).
 */
export async function saveZillowEmail(db: SupabaseClient, z: ZillowLead, key: string, o: { gmailId: string; at: Date; email?: Record<string, string> }): Promise<'lead' | 'message' | 'seen'> {
  const at = o.at.toISOString();
  const listingId = z.listing ? await listingFor(db, z.listing, at) : null;
  const { data: listing } = listingId
    ? await db.from('leasing_listings').select('property_id').eq('id', listingId).maybeSingle() : { data: null };

  let { data: lead } = await db.from('leasing_leads').select('id, name, email, phone, about, stage, conversation_url, property_id').eq('lead_key', key).maybeSingle();
  // A lead that moved in is done: nothing more is added to it (owner, Dec 8 2026).
  if (lead?.stage === 'moved') return 'seen';
  let made = false;
  if (!lead) {
    const agentId = listing?.property_id ? await agentFor(db, listing.property_id) : null;
    const row = {
      lead_key: key, source: 'zillow', source_detail: z.format === 'rental_manager' ? 'Rental Manager' : 'Zillow community listing',
      listing_id: listingId, property_id: listing?.property_id ?? null, name: z.name, email: z.email, phone: z.phone,
      message: z.message, about: aboutOf(z), conversation_url: z.conversationUrl, stage: 'new', agent_id: agentId,
      received_at: at, last_activity_at: at, waiting_since: null,
    };
    // Two runs at once: the second's insert meets the first's key and reads the lead instead.
    const ins = await db.from('leasing_leads').upsert(row, { onConflict: 'lead_key', ignoreDuplicates: true }).select('id, name, email, phone, about, stage, conversation_url, property_id');
    lead = ins.data?.[0] ?? (await db.from('leasing_leads').select('id, name, email, phone, about, stage, conversation_url, property_id').eq('lead_key', key).maybeSingle()).data;
    made = Boolean(ins.data?.length);
  }
  if (!lead) throw new Error('A lead could not be saved.');

  const kind = made ? 'zillow' : z.kind === 'reply' ? 'zillow_reply' : 'zillow';
  const label = z.kind === 'application' ? 'Asked for an application on Zillow' : z.kind === 'tour' ? 'Asked for a tour on Zillow'
    : kind === 'zillow_reply' ? 'New Zillow message' : 'Zillow inquiry';
  const ev = await db.from('leasing_events').upsert({
    lead_id: lead.id, at, kind, body: z.message, source: 'inbox', gmail_id: o.gmailId, email: o.email ?? null,
    detail: { title: label, listing: z.listing, format: z.format },
  }, { onConflict: 'gmail_id', ignoreDuplicates: true }).select('id');
  if (!ev.data?.length) return 'seen';

  if (!made) {
    // A later email: fill in what Zillow didn't give before, and if the renter wrote again on a lead
    // already being worked, it waits on Today until someone answers.
    const patch: Record<string, unknown> = { last_activity_at: at };
    if (!lead.name && z.name) patch.name = z.name;
    if (!lead.email && z.email) patch.email = z.email;
    if (!lead.phone && z.phone) patch.phone = z.phone;
    if (!lead.conversation_url && z.conversationUrl) patch.conversation_url = z.conversationUrl;
    const about = aboutOf(z);
    if (about && !lead.about) patch.about = about;
    if (lead.stage !== 'new' && lead.stage !== 'lost' && lead.stage !== 'moved') patch.waiting_since = at;
    await db.from('leasing_leads').update(patch).eq('id', lead.id);
    // A name, phone or email filled in: their showings' calendar events say it too.
    if (patch.name || patch.email || patch.phone) await rewriteShowingEvents(db, { lead_id: lead.id });
  }
  return made ? 'lead' : 'message';
}

function aboutOf(z: ZillowLead): Record<string, string> | null {
  const a: Record<string, string> = {};
  const names: Record<string, string> = { creditScore: 'Credit score', income: 'Income', pets: 'Pets', leaseLength: 'Lease length', bedrooms: 'Bedrooms', occupants: 'Occupants', moveIn: 'Move-in' };
  for (const [k, v] of Object.entries(z.about)) if (v) a[names[k] ?? k] = v;
  return Object.keys(a).length ? a : null;
}

/** The listing as Zillow names it, kept once; a new one waits in Leasing setup to be tied to a property. */
async function listingFor(db: SupabaseClient, name: string, at: string): Promise<string | null> {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 300);
  // Zillow writes a listing's name the same way every time, so it is matched as written.
  const { data: hit } = await db.from('leasing_listings').select('id').eq('name', clean).maybeSingle();
  if (hit) { await db.from('leasing_listings').update({ last_seen_at: at }).eq('id', hit.id); return hit.id; }
  const { data } = await db.from('leasing_listings').upsert({ name: clean, first_seen_at: at, last_seen_at: at }, { onConflict: 'name', ignoreDuplicates: true }).select('id');
  return data?.[0]?.id ?? (await db.from('leasing_listings').select('id').eq('name', clean).maybeSingle()).data?.id ?? null;
}

/**
 * The agent for a new lead: the first active agent who covers its property, or a property it is part
 * of, in setup's order. An agent taken off the team is never given a lead (the auto-reply already
 * checked; this didn't).
 */
async function agentFor(db: SupabaseClient, propertyId: string): Promise<string | null> {
  const path = nodeOf(await loadPropertyFoundation(db), propertyId)?.path ?? [propertyId];
  const { data } = await db.from('leasing_agent_properties').select('agent_id, leasing_agents!inner(active, sort, removed_at)').in('property_id', path);
  const live = (data ?? []).filter((r: any) => r.leasing_agents?.active && !r.leasing_agents?.removed_at).sort((a: any, b: any) => (a.leasing_agents.sort ?? 0) - (b.leasing_agents.sort ?? 0));
  return live[0]?.agent_id ?? null;
}

/** Every other email still in the inbox that might be a renter: listed for a person (see the top of this file). */
async function listOthers(db: SupabaseClient, mailbox: string, counts: InboxCounts) {
  const ownDomain = (mailbox.split('@')[1] ?? '').toLowerCase();
  const ids = await gmailSearch(mailbox, `in:inbox newer_than:30d -${ZILLOW_FROM} -from:${ownDomain} -from:telebroad.com`, 200);
  if (!ids.length) return;
  const [{ data: known }, { data: onLeads }] = await Promise.all([
    db.from('leasing_inbox_skipped').select('gmail_id').in('gmail_id', ids),
    db.from('leasing_events').select('gmail_id').in('gmail_id', ids),
  ]);
  const done = new Set([...(known ?? []), ...(onLeads ?? [])].map((r) => r.gmail_id));
  const fresh = ids.filter((id) => !done.has(id));
  if (!fresh.length) return;
  const { data: settings } = await db.from('leasing_settings').select('not_renter_senders').eq('id', 1).maybeSingle();
  const notRenters: string[] = Array.isArray(settings?.not_renter_senders) ? settings.not_renter_senders : [];
  const leadOf = new Map<string, { id: string; stage: string }>();
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from('leasing_leads').select('id, email, stage').not('email', 'is', null).order('received_at').range(from, from + 999);
    for (const r of data ?? []) for (const e of addressesIn(r.email)) leadOf.set(e, { id: r.id, stage: r.stage });
    if (!data || data.length < 1000) break;
  }
  const leadEmails = new Set(leadOf.keys());

  // Read each, and set aside what is plainly not a renter before Rent Manager is asked about the rest.
  type Mail = { id: string; at: string; from: string; subject: string; text: string; sender: string | null; web: ReturnType<typeof parseWebsiteMessage> };
  const left: Mail[] = [];
  // A website-form email is from the website's own address; the person who wrote is the one it names, so
  // the row shows them, and "Never list" offers their address, never the website's (owner, Dec 10 2026).
  const fromOf = (m: { from: string; web?: Mail['web'] }) => m.web ? `${m.web.name ? `${m.web.name} ` : ''}<${m.web.email}>` : m.from;
  const skip = (m: { id: string; at: string; from: string; subject: string; web?: Mail['web'] }, reason: string, extra: Record<string, unknown> = {}) =>
    db.from('leasing_inbox_skipped').upsert({ gmail_id: m.id, received_at: m.at, from_addr: fromOf(m).slice(0, 300), subject: m.subject.slice(0, 300), reason, ...extra },
      { onConflict: 'gmail_id', ignoreDuplicates: true });
  for (const id of fresh) {
    const g = await gmailGet(mailbox, id);
    const mail = gmailContent(g);
    const headers: Record<string, string> = {};
    for (const h of g.payload.headers ?? []) headers[h.name.toLowerCase()] = h.value;
    const text = (mail.text?.trim() ? mail.text : mail.html ? htmlToLines(mail.html).join('\n') : '').replace(/\r/g, '').trim();
    const m = { id, at: mail.at.toISOString(), from: mail.from, subject: mail.subject, text };
    // The website form's email comes from the website; the person is the one it names.
    const web = parseWebsiteMessage({ subject: mail.subject, text });
    const kind = web ? (leadEmails.has(web.email) ? 'lead' : 'review') : inboxOther({ from: mail.from, headers }, { ownDomain, leadEmails });
    if (kind === 'lead' && web) { await onLead(db, leadOf.get(web.email)!, m, web.message); continue; }
    if (kind === 'lead') continue;            // the emails read puts it on its lead
    if (kind !== 'review') { await skip({ ...m, web }, NOT_A_LEAD); continue; }
    const sender = web?.email ?? addressesIn(mail.from)[0] ?? null;
    if (senderIgnored(sender, notRenters)) { await skip({ ...m, web }, NOT_A_LEAD, { why: 'sender' }); continue; }
    left.push({ ...m, sender, web });
  }
  if (!left.length) return;

  const tenants = await tenantEmails(db, [...new Set(left.map((m) => m.sender).filter(Boolean) as string[])]);
  for (const m of left) {
    if (m.sender && tenants.has(m.sender)) { await skip(m, NOT_A_LEAD, { why: 'tenant' }); continue; }
    if (m.web && looksLikeRenter(m.web.message)) {
      if (await websiteLead(db, m.web, m)) { counts.leads++; continue; }
    }
    await skip(m, 'other', { snippet: m.text.replace(/\s+/g, ' ').slice(0, 600) });
    counts.other = (counts.other ?? 0) + 1;
  }
}

/**
 * Which of these addresses belong to a tenant in Rent Manager, in any location (each location is asked on its own).
 * Rent Manager busy or not connected: none, so the emails are listed for a person rather than lost.
 */
async function tenantEmails(db: SupabaseClient, emails: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!emails.length || !rmConfigured()) return out;
  // The locations the portal's properties are in, from the one property foundation.
  const locations = [...new Set((await loadPropertyFoundation(db)).properties.map((n) => n.locationId).filter((x): x is number => x != null))];
  try {
    await withRm(async (rm) => {
      for (const loc of locations) {
        for (let i = 0; i < emails.length; i += 40) {
          const chunk = emails.slice(i, i + 40).map((e) => e.replace(/[(),]/g, ''));
          const rows = await rm.getAll('Tenants', loc, { fields: 'TenantID,Contacts', embeds: 'Contacts', filters: `Contacts.Email,in,(${chunk.join(',')})` }).catch(() => []);
          for (const t of rows as any[]) for (const c of t.Contacts ?? []) for (const e of addressesIn(c.Email)) if (chunk.includes(e)) out.add(e);
        }
      }
    }, { waitMs: 20_000 });
  } catch { /* busy: list them for a person */ }
  return out;
}

/** A website message from someone already a lead: on their timeline, and waiting for an answer if they are being worked. */
async function onLead(db: SupabaseClient, lead: { id: string; stage: string }, m: { id: string; at: string; from: string; subject: string; text: string }, message: string) {
  if (lead.stage === 'moved') return;
  const ev = await db.from('leasing_events').upsert({
    lead_id: lead.id, at: m.at, kind: 'email', body: message.slice(0, 4000), source: 'inbox', gmail_id: m.id,
    email: { from: m.from.slice(0, 300), subject: m.subject.slice(0, 300), text: m.text.slice(0, 40_000) },
    detail: { title: 'Wrote on the website' },
  }, { onConflict: 'gmail_id', ignoreDuplicates: true }).select('id');
  if (!ev.data?.length) return;
  const patch: Record<string, unknown> = { last_activity_at: m.at };
  if (lead.stage !== 'new' && lead.stage !== 'lost') patch.waiting_since = m.at;
  await db.from('leasing_leads').update(patch).eq('id', lead.id);
}

/** A new lead from the website form: New, with what they wrote first on its timeline. False when it couldn't be saved. */
async function websiteLead(db: SupabaseClient, w: { name: string | null; email: string; message: string }, m: { id: string; at: string; from: string; subject: string; text: string }) {
  const ins = await db.from('leasing_leads').upsert({
    lead_key: `website:${w.email}`, source: 'website', source_detail: 'Contact form', name: w.name, email: w.email,
    message: w.message.slice(0, 4000), stage: 'new', received_at: m.at, last_activity_at: m.at, waiting_since: null,
  }, { onConflict: 'lead_key', ignoreDuplicates: true }).select('id');
  const id = ins.data?.[0]?.id ?? (await db.from('leasing_leads').select('id').eq('lead_key', `website:${w.email}`).maybeSingle()).data?.id;
  if (!id) return false;
  await db.from('leasing_events').upsert({
    lead_id: id, at: m.at, kind: 'email', body: w.message.slice(0, 4000), source: 'inbox', gmail_id: m.id,
    email: { from: m.from.slice(0, 300), subject: m.subject.slice(0, 300), text: m.text.slice(0, 40_000) },
    detail: { title: 'Wrote on the website' },
  }, { onConflict: 'gmail_id', ignoreDuplicates: true });
  return Boolean(ins.data?.length);
}

/**
 * Emails whoever holds the Overseer job when the scheduled inbox read failed (owner, Dec 15 2026: "notify me
 * when that happens so I can fix it"), once a New York day (lib/leasing-core.ts inboxAlertDue). The day is
 * claimed first with one conditional update, so two runs can't both send; it is given back when no email went.
 * Never throws: an alert that can't go is said in the answer, and the next failing run tries again.
 */
export async function alertInboxFailure(db: SupabaseClient, r: InboxResult, now = new Date()): Promise<string | null> {
  const { inboxAlertDue } = await import('@/lib/leasing-core');
  const { todayNY, dayWords } = await import('@/lib/dates');
  const today = todayNY(now);
  try {
    const { data: s } = await db.from('leasing_settings').select('inbox_alert_day').eq('id', 1).maybeSingle();
    const last = (s?.inbox_alert_day as string | null) ?? null;
    if (!inboxAlertDue(r, last, today)) return null;
    const { mailerConfigured, sendMail, emails } = await import('@/lib/mailer');
    if (!mailerConfigured) return 'Email is not configured.';
    const { data: to, error } = await db.rpc('security_check_recipients'); // whoever holds the Overseer job
    const list = ((to ?? []) as unknown[]).map(String).filter(Boolean);
    if (error || !list.length) return error?.message ?? 'Nobody holds the Overseer job.';
    const claim = db.from('leasing_settings').update({ inbox_alert_day: today }).eq('id', 1);
    const { data: won } = await (last ? claim.eq('inbox_alert_day', last) : claim.is('inbox_alert_day', null)).select('id');
    if (!won?.length) return null; // another run claimed today first
    const { portalUrl } = await import('@/lib/portal-url');
    const mail = emails.leasingInboxFailed({ day: dayWords(today), error: 'error' in r ? r.error : 'Unknown' }, `${portalUrl()}/leasing/setup`);
    let sent = 0;
    for (const address of list) { try { await sendMail(address, mail.subject, mail.html); sent++; } catch { /* counted below */ } }
    if (!sent) await db.from('leasing_settings').update({ inbox_alert_day: last }).eq('id', 1).eq('inbox_alert_day', today);
    return sent ? `alert sent to ${sent} of ${list.length}` : 'The alert would not send; the next failing run tries again.';
  } catch (e: any) {
    return `The alert would not send: ${String(e?.message ?? e).slice(0, 200)}`;
  }
}
