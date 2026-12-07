/**
 * Leasing: every email, voicemail and text with a lead, onto its timeline (owner, Dec 7 2026: "I want all
 * emails to show not only the Zillow email"; "Voicemail transcription is on on all mailboxes"; "Check all
 * older leads for phone calls, texts, emails and fill them in"). Server only, with the service-role
 * client: the cron route checks CRON_SECRET, the webhook route TELEBROAD_WEBHOOK_SECRET.
 *
 * Emails: the leasing mailbox (Leasing setup) is searched for mail from or to each lead's address, both
 * ways (the team's replies are in its Sent mail), every few minutes for new mail, and once per lead for
 * everything earlier. Zillow's own emails are the inbox reader's (lib/leasing-inbox.ts) and are left to
 * it. Each email is kept once (leasing_events.gmail_id) with its whole text, so it opens on the lead page.
 *
 * Voicemails: Telebroad emails each voicemail, with its transcript, to the mailbox's owner. The mailbox
 * on Leasing setup that receives them (blank: the leasing inbox) is searched for them; each goes on the
 * lead whose phone left it, onto the call it was (or as its own entry when the call isn't read yet).
 *
 * Texts: Telebroad posts each text to /api/webhooks/telebroad as it happens (saveText). The texts from
 * before are read once from Telebroad's SMS conversations (readTextHistory), with the same API key.
 *
 * Nothing here writes to Gmail or Telebroad.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { gmailContent, gmailGet, gmailSearch, googleConfigured, GoogleError } from '@/lib/google-workspace';
import { htmlToLines } from '@/lib/leasing-zillow';
import { smsConversation, smsConversations, telebroadConfigured } from '@/lib/telebroad';
import { normPhone } from '@/lib/leasing-core';
import { leadForCall } from '@/lib/leasing-sync-core';
import { leadForEmail, ownWords, parseVoicemailEmail, smsOf, type Sms } from '@/lib/leasing-contacts-core';

export type ContactResult = { ok: true; counts: Record<string, any> } | { ok: false; error: string; setup?: boolean };

/** Zillow's mail is the inbox reader's; the reader here leaves it. */
const ZILLOW = /@(.+\.)?(zillow\.com|zillowrentals\.com|zillowgroup\.com|hotpads\.com|trulia\.com)\b/i;
/** Each search names this many addresses, so the query stays short. */
const PER_QUERY = 15;
/** New mail is read from the last read, with ten minutes of overlap; the first read looks back two days. */
const OVERLAP_MS = 10 * 60_000, FIRST_READ_MS = 2 * 86_400_000;
/** How many leads' earlier emails are looked up a run. */
const HISTORY_PER_RUN = 20;

type Lead = { id: string; email: string | null; phone: string | null; stage: string; received_at: string; first_contact_at: string | null;
  waiting_since: string | null; last_activity_at: string };

async function running(db: SupabaseClient, job: 'email' | 'texts', trigger: 'schedule' | 'person') {
  const { data } = await db.from('leasing_job_runs').insert({ job, trigger, status: 'running' }).select('id').single();
  return async (status: 'done' | 'failed', counts: any, error: string | null) => {
    if (data) await db.from('leasing_job_runs').update({ status, counts, error, finished_at: new Date().toISOString() }).eq('id', data.id);
  };
}

async function allLeads(db: SupabaseClient): Promise<Lead[]> {
  const out: Lead[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('leasing_leads').select('id, email, phone, stage, received_at, first_contact_at, waiting_since, last_activity_at')
      .order('received_at').range(from, from + 999);
    if (error) throw new Error(`The leads could not be read: ${error.message}`);
    out.push(...((data ?? []) as Lead[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/**
 * What a contact does to its lead. Ours (an email sent, a text sent) answers them: a new lead becomes
 * Contacted, its first contact stamped, and one waiting on us is answered. Theirs (an email or text in)
 * on a lead being worked shows it waiting, like a Zillow message; not when reading history, where an
 * old message says nothing about now.
 */
async function touch(db: SupabaseClient, lead: Lead, at: string, ours: boolean, o: { history: boolean; source: string; ext: string }) {
  const patch: Record<string, unknown> = {};
  if (at > lead.last_activity_at) patch.last_activity_at = at;
  const open = lead.stage !== 'moved' && lead.stage !== 'lost';
  if (ours && at >= lead.received_at) {
    if (lead.waiting_since && lead.waiting_since <= at) patch.waiting_since = null;
    if (lead.stage === 'new') {
      patch.stage = 'contacted';
      patch.first_contact_at = lead.first_contact_at ?? at;
      await db.from('leasing_events').insert({ lead_id: lead.id, at, kind: 'stage', source: o.source, ext_id: `${o.ext}:stage`, detail: { from: 'new', to: 'contacted' } });
    } else if (lead.first_contact_at && at < lead.first_contact_at) {
      patch.first_contact_at = at;
    }
  } else if (!ours && !o.history && open && lead.stage !== 'new' && !lead.waiting_since) {
    patch.waiting_since = at;
  }
  if (Object.keys(patch).length) {
    await db.from('leasing_leads').update(patch).eq('id', lead.id);
    Object.assign(lead, patch);
  }
}

/* ------------------------------------------------------------------ emails */

/** The whole email as kept on its timeline entry: who, to whom, the subject and every line. */
function wholeOf(c: ReturnType<typeof gmailContent>) {
  const text = (c.text?.trim() ? c.text : c.html ? htmlToLines(c.html).join('\n') : '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return { from: c.from.slice(0, 300), to: c.to.slice(0, 600), subject: c.subject.slice(0, 300), text: text.slice(0, 40_000) };
}

/** One email onto its lead, once. Returns true when it was new. */
async function saveEmail(db: SupabaseClient, mailbox: string, id: string, leads: Lead[], ownDomain: string, history: boolean): Promise<'email' | 'none'> {
  const c = gmailContent(await gmailGet(mailbox, id));
  if (ZILLOW.test(c.from)) return 'none';
  const hit = leadForEmail(leads, { from: c.from, to: c.to, at: c.at.toISOString() }, ownDomain);
  if (!hit) return 'none';
  const whole = wholeOf(c);
  const at = c.at.toISOString();
  const ours = hit.direction === 'out';
  const ins = await db.from('leasing_events').upsert({
    lead_id: hit.lead.id, at, kind: 'email', source: 'inbox', gmail_id: id, body: ownWords(whole.text) || null, email: whole,
    detail: { title: ours ? 'Emailed them' : 'They emailed', direction: ours ? 'out' : 'in', subject: whole.subject },
  }, { onConflict: 'gmail_id', ignoreDuplicates: true }).select('id');
  if (!ins.data?.length) return 'none';
  await touch(db, hit.lead, at, ours, { history, source: 'inbox', ext: `gm:${id}` });
  return 'email';
}

/** The ids of every email from or to any of the addresses, newest first, with an extra Gmail search term. */
async function mailWith(mailbox: string, addrs: string[], extra: string, max: number): Promise<string[]> {
  const ids = new Set<string>();
  for (let i = 0; i < addrs.length; i += PER_QUERY) {
    const part = addrs.slice(i, i + PER_QUERY);
    const q = `{${part.map((a) => `from:${a} to:${a} cc:${a}`).join(' ')}} ${extra}`.trim();
    for (const id of await gmailSearch(mailbox, q, max)) ids.add(id);
  }
  return [...ids];
}

/**
 * New emails with leads since the last read; then voicemails; then a few leads' earlier emails.
 * Every few minutes, with the phone read (/api/cron/leasing-sync).
 */
export async function readEmails(db: SupabaseClient, o: { trigger: 'schedule' | 'person'; now?: Date }): Promise<ContactResult> {
  const now = o.now ?? new Date();
  const { data: s } = await db.from('leasing_settings').select('mailbox, voicemail_mailbox, email_read_until').eq('id', 1).maybeSingle();
  const mailbox = (s?.mailbox ?? '').trim();
  if (!mailbox) return { ok: false, error: 'No leasing inbox is set. Add its address in Leasing setup.', setup: true };
  if (!googleConfigured()) return { ok: false, error: 'Google Workspace is not connected yet: GOOGLE_SERVICE_ACCOUNT_JSON is not set in Vercel.', setup: true };
  const finish = await running(db, 'email', o.trigger);
  const counts = { emails: 0, voicemails: 0, history: { leads: 0, emails: 0 } };
  try {
    const ownDomain = mailbox.split('@')[1]?.toLowerCase() ?? '';
    const leads = await allLeads(db);
    const withEmail = leads.filter((l) => l.email);
    const since = s?.email_read_until ? Date.parse(s.email_read_until) - OVERLAP_MS : +now - FIRST_READ_MS;
    const after = `after:${Math.floor(since / 1000)}`;

    // New mail with any lead still open, or closed within the last four months.
    const recent = withEmail.filter((l) => (l.stage !== 'moved' && l.stage !== 'lost') || Date.parse(l.last_activity_at) > +now - 120 * 86_400_000);
    const addrs = [...new Set(recent.map((l) => l.email!.toLowerCase()))];
    const ids = addrs.length ? await mailWith(mailbox, addrs, after, 200) : [];
    const { data: known } = await db.from('leasing_events').select('gmail_id').in('gmail_id', ids.length ? ids : ['-']);
    const seen = new Set((known ?? []).map((k) => k.gmail_id));
    for (const id of [...ids].reverse()) {       // oldest first, so a reply comes after what it answers
      if (seen.has(id)) continue;
      if ((await saveEmail(db, mailbox, id, leads, ownDomain, false)) === 'email') counts.emails++;
    }

    counts.voicemails = await readVoicemails(db, (s?.voicemail_mailbox || mailbox).trim(), leads, after);
    await db.from('leasing_settings').update({ email_read_until: now.toISOString() }).eq('id', 1);

    // Then the earlier emails of a few leads not looked up yet (all their mail, any age).
    const { data: due } = await db.from('leasing_leads').select('id, email').is('history_emails_at', null).order('received_at').limit(HISTORY_PER_RUN);
    for (const d of (due ?? []) as { id: string; email: string | null }[]) {
      if (d.email) {
        const old = await mailWith(mailbox, [d.email.toLowerCase()], '', 100);
        const { data: had } = await db.from('leasing_events').select('gmail_id').in('gmail_id', old.length ? old : ['-']);
        const done = new Set((had ?? []).map((k) => k.gmail_id));
        for (const id of [...old].reverse()) {
          if (done.has(id)) continue;
          if ((await saveEmail(db, mailbox, id, leads, ownDomain, true)) === 'email') counts.history.emails++;
        }
      }
      await db.from('leasing_leads').update({ history_emails_at: now.toISOString() }).eq('id', d.id);
      counts.history.leads++;
    }
    await finish('done', counts, null);
    return { ok: true, counts };
  } catch (e: any) {
    const msg = e instanceof GoogleError ? e.message : `The email read stopped: ${String(e?.message ?? e).slice(0, 300)}`;
    await finish('failed', counts, msg);
    return { ok: false, error: msg, setup: e instanceof GoogleError && e.kind === 'setup' };
  }
}

/**
 * Telebroad's voicemail emails since `after` (and, the first time, the last 60 days): each put on the lead
 * whose phone left it, onto its call when the call is on the timeline within ten minutes, else as its own
 * entry. Kept once: the email's id is on the entry (detail.vm).
 */
async function readVoicemails(db: SupabaseClient, mailbox: string, leads: Lead[], after: string): Promise<number> {
  const phoned = leads.filter((l) => l.phone);
  if (!phoned.length) return 0;
  const { count } = await db.from('leasing_events').select('id', { count: 'exact', head: true }).not('detail->>vm', 'is', null);
  const window = count ? after : 'newer_than:60d';
  const ids = await gmailSearch(mailbox, `from:telebroad.com subject:"new voicemail" ${window}`, 200);
  let n = 0;
  for (const id of [...ids].reverse()) {
    const { data: had } = await db.from('leasing_events').select('id').eq('detail->>vm', id).limit(1);
    if (had?.length) continue;
    const c = gmailContent(await gmailGet(mailbox, id));
    const vm = parseVoicemailEmail({ from: c.from, subject: c.subject, text: c.text ?? (c.html ? htmlToLines(c.html).join('\n') : '') });
    if (!vm) continue;
    const at = vm.at ?? c.at.toISOString();
    const lead = leadForCall(phoned.map((l) => ({ ...l, stage: l.stage as any })), { outside_number: vm.phone, at });
    if (!lead) continue;
    const vmDetail = { vm: id, status: 'voicemail', transcript: vm.transcript, vm_seconds: vm.seconds, mailbox: vm.mailbox };
    // The call it was: an incoming call from that number on the lead within ten minutes.
    const { data: calls } = await db.from('leasing_events').select('id, at, detail').eq('lead_id', lead.id).eq('kind', 'call').eq('source', 'telebroad')
      .gte('at', new Date(Date.parse(at) - 10 * 60_000).toISOString()).lte('at', new Date(Date.parse(at) + 10 * 60_000).toISOString());
    const call = (calls ?? []).find((x: any) => x.detail?.direction === 'incoming' && !x.detail?.vm);
    if (call) {
      await db.from('leasing_events').update({ detail: { ...(call as any).detail, ...vmDetail, title: 'Called and left a voicemail' } }).eq('id', call.id);
    } else {
      await db.from('leasing_events').insert({ lead_id: lead.id, at, kind: 'call', source: 'telebroad', ext_id: `vm:${id}`,
        detail: { ...vmDetail, title: 'Called and left a voicemail', direction: 'incoming' } });
      await touch(db, lead as Lead, at, false, { history: Date.parse(at) < Date.now() - 86_400_000, source: 'telebroad', ext: `vm:${id}` });
    }
    n++;
  }
  return n;
}

/* ------------------------------------------------------------------ texts */

/**
 * One text onto its lead's timeline, once (ext_id 'tbsms:<id>'), matched by the outside number the way a
 * call is. A text with no lead's number is left out. Returns what it did.
 */
export async function saveText(db: SupabaseClient, sms: Sms, o: { history?: boolean; leads?: Lead[] } = {}): Promise<'text' | 'seen' | 'none'> {
  const leads = (o.leads ?? (await allLeads(db))).filter((l) => l.phone);
  const lead = leadForCall(leads.map((l) => ({ ...l, stage: l.stage as any })), { outside_number: sms.outside, at: sms.at }) as Lead | null;
  if (!lead) return 'none';
  const ours = sms.direction === 'outgoing';
  const ins = await db.from('leasing_events').upsert({
    lead_id: lead.id, at: sms.at, kind: 'text', source: 'telebroad', ext_id: `tbsms:${sms.id}`, body: sms.text || null,
    detail: { title: ours ? 'Texted them' : 'They texted', direction: ours ? 'out' : 'in', line: sms.line, media: sms.media || undefined },
  }, { onConflict: 'ext_id', ignoreDuplicates: true }).select('id');
  if (!ins.data?.length) return 'seen';
  await touch(db, lead, sms.at, ours, { history: !!o.history, source: 'telebroad', ext: `tbsms:${sms.id}` });
  return 'text';
}

/**
 * The texts from before the webhook, once: every SMS conversation on the account with a lead's number,
 * read message by message. Leads whose texts were read are stamped, so a run reads only new leads'.
 * A key that can't read messages says so on Leasing setup, and nothing is stamped.
 */
export async function readTextHistory(db: SupabaseClient, o: { trigger: 'schedule' | 'person'; now?: Date }): Promise<ContactResult> {
  if (!telebroadConfigured()) return { ok: false, error: 'Telebroad is not connected (TELEBROAD_API_KEY in Vercel).', setup: true };
  const now = o.now ?? new Date();
  const { data: due } = await db.from('leasing_leads').select('id, phone').is('history_texts_at', null).not('phone', 'is', null).limit(500);
  if (!due?.length) return { ok: true, counts: { leads: 0, texts: 0 } };
  const finish = await running(db, 'texts', o.trigger);
  const counts = { conversations: 0, leads: due.length, texts: 0 };
  try {
    const leads = await allLeads(db);
    const wanted = new Set(due.map((d: any) => d.phone));
    for (const conv of await smsConversations()) {
      const other = normPhone(conv?.number ?? conv?.contact ?? conv?.id ?? conv?.remoteNumber ?? conv?.to ?? conv?.from);
      const line = normPhone(conv?.line ?? conv?.lid ?? conv?.sms_line ?? conv?.localNumber);
      if (!other || !line || !wanted.has(other)) continue;
      counts.conversations++;
      for (const m of await smsConversation(line, other)) {
        // A conversation's message may leave out the numbers it is between: they are the conversation's.
        const sms = smsOf({ fromNumber: /^(in|received)/i.test(String(m?.direction ?? m?.dir)) ? other : line,
          toNumber: /^(in|received)/i.test(String(m?.direction ?? m?.dir)) ? line : other, ...m });
        if (sms && (await saveText(db, sms, { history: true, leads })) === 'text') counts.texts++;
      }
    }
    await db.from('leasing_leads').update({ history_texts_at: now.toISOString() }).in('id', due.map((d: any) => d.id));
    await finish('done', counts, null);
    return { ok: true, counts };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await finish('failed', counts, msg);
    return { ok: false, error: msg };
  }
}

/** Texts' history is tried at most hourly while leads wait for it, so a refused key isn't asked every five minutes. */
export async function textsDue(db: SupabaseClient, now = new Date()): Promise<boolean> {
  const { count } = await db.from('leasing_leads').select('id', { count: 'exact', head: true }).is('history_texts_at', null).not('phone', 'is', null);
  if (!count) return false;
  const { data } = await db.from('leasing_job_runs').select('started_at').eq('job', 'texts').order('started_at', { ascending: false }).limit(1);
  return !data?.[0] || +now - Date.parse(data[0].started_at) > 55 * 60_000;
}

