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
 *
 * Runs with the service-role client: the cron route checks CRON_SECRET, and the button's server
 * action checks the person's permission (leasing.read_inbox) before calling it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { gmailArchive, gmailContent, gmailGet, gmailLabel, gmailSearch, googleConfigured, GoogleError } from '@/lib/google-workspace';
import { htmlToLines, parseZillowEmail, leadKey, type ZillowLead } from '@/lib/leasing-zillow';
import { inboxOther, addressesIn } from '@/lib/leasing-contacts-core';

export const archiveEnabled = () => process.env.LEASING_ARCHIVE_EMAILS === 'true';

/** Zillow's sending domains: what the Gmail search asks for. */
const ZILLOW_FROM = 'from:(zillow.com OR zillowrentals.com OR zillowgroup.com OR hotpads.com OR trulia.com)';

export type InboxCounts = { read: number; leads: number; messages: number; skipped: number; unreadable: number; archived: number; archiveFailed: number; other?: number };
export type InboxResult = { ok: true; counts: InboxCounts; archiving: boolean } | { ok: false; error: string; setup?: boolean };

/** The kinds of Zillow email that are not a lead at all (a receipt, a listing notice): left alone. */
const NOT_A_LEAD = 'not_a_lead';

export async function readLeasingInbox(db: SupabaseClient, o: { trigger: 'schedule' | 'person'; by?: string | null; now?: Date } ): Promise<InboxResult> {
  const now = o.now ?? new Date();
  const { data: settings } = await db.from('leasing_settings').select('mailbox, import_label').eq('id', 1).maybeSingle();
  const mailbox = (settings?.mailbox ?? '').trim();
  if (!mailbox) return { ok: false, error: 'No leasing inbox is set. Add its address in Leasing setup.', setup: true };
  if (!googleConfigured()) return { ok: false, error: 'Google Workspace is not connected yet: GOOGLE_SERVICE_ACCOUNT_JSON is not set in Vercel.', setup: true };

  const { data: run } = await db.from('leasing_inbox_runs')
    .insert({ trigger: o.trigger, by: o.by ?? null, status: 'running', started_at: now.toISOString() }).select('id').single();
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
    await finish('done', null);
    return { ok: true, counts, archiving };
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

/** The agent for a new lead: the first active agent who covers its property, in setup's order. */
async function agentFor(db: SupabaseClient, propertyId: string): Promise<string | null> {
  const { data } = await db.from('leasing_agent_properties').select('agent_id, leasing_agents!inner(active, sort)').eq('property_id', propertyId);
  const live = (data ?? []).filter((r: any) => r.leasing_agents?.active).sort((a: any, b: any) => (a.leasing_agents.sort ?? 0) - (b.leasing_agents.sort ?? 0));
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
  const leadEmails = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from('leasing_leads').select('email').not('email', 'is', null).range(from, from + 999);
    for (const r of data ?? []) for (const e of addressesIn(r.email)) leadEmails.add(e);
    if (!data || data.length < 1000) break;
  }
  for (const id of fresh) {
    const m = await gmailGet(mailbox, id);
    const mail = gmailContent(m);
    const headers: Record<string, string> = {};
    for (const h of m.payload.headers ?? []) headers[h.name.toLowerCase()] = h.value;
    const kind = inboxOther({ from: mail.from, headers }, { ownDomain, leadEmails });
    if (kind === 'lead') continue;            // the emails read puts it on its lead
    const text = (mail.text?.trim() ? mail.text : mail.html ? htmlToLines(mail.html).join('\n') : '').replace(/\s+/g, ' ').trim();
    await db.from('leasing_inbox_skipped').upsert({ gmail_id: id, received_at: mail.at.toISOString(), from_addr: mail.from.slice(0, 300),
      subject: mail.subject.slice(0, 300), reason: kind === 'review' ? 'other' : NOT_A_LEAD, snippet: kind === 'review' ? text.slice(0, 600) : null },
      { onConflict: 'gmail_id', ignoreDuplicates: true });
    if (kind === 'review') counts.other = (counts.other ?? 0) + 1;
  }
}
