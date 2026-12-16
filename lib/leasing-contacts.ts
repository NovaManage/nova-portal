/**
 * Leasing: every email, voicemail and text with a lead, onto its timeline (owner, Dec 7 2026: "I want all
 * emails to show not only the Zillow email"; "Voicemail transcription is on on all mailboxes"; "Check all
 * older leads for phone calls, texts, emails and fill them in"). Server only, with the service-role
 * client: the cron route checks CRON_SECRET, the webhook route TELEBROAD_WEBHOOK_SECRET.
 *
 * Emails: the leasing mailbox (Leasing setup) and each active agent's own mailbox are searched for mail
 * from or to each lead's address, both ways (the team's replies are in their Sent mail), every few minutes for new mail, and once per lead for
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
import { zillowRelay } from '@/lib/leasing-autoreply-core';
import { readAll } from '@/lib/supabase/read-all';
import type { SupabaseClient } from '@supabase/supabase-js';
import { summarizeEmails } from '@/lib/leasing-summaries';
import { gmailContent, gmailGet, gmailSearch, googleConfigured, GoogleError } from '@/lib/google-workspace';
import { htmlToLines } from '@/lib/leasing-zillow';
import { smsConversation, smsConversations, smsSendCheck, telebroadConfigured } from '@/lib/telebroad';
import { normPhone } from '@/lib/leasing-core';
import { leadForCall, OUT_OF_RUN_TIME, textsBackOff } from '@/lib/leasing-sync-core';
import { leadForEmail, leavesWaiting, ownWords, parseVoicemailEmail, smsOf, type Sms } from '@/lib/leasing-contacts-core';
import type { Result as Done } from '@/lib/actions';

/** The shared answer (lib/actions.ts) with what was read; `setup` when it isn't set up yet. */
export type ContactResult = (Done & { ok: true; counts: Record<string, any> }) | (Done & { ok: false; setup?: boolean });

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
  // A run the server stopped at its time limit never says so: after ten minutes it is marked as stopped,
  // so Setup doesn't show it running for ever (texts, Dec 7 2026).
  await db.from('leasing_job_runs').update({ status: 'failed', error: OUT_OF_RUN_TIME, finished_at: new Date().toISOString() })
    .eq('job', job).eq('status', 'running').lt('started_at', new Date(Date.now() - 10 * 60_000).toISOString());
  const { data } = await db.from('leasing_job_runs').insert({ job, trigger, status: 'running' }).select('id').single();
  return async (status: 'done' | 'failed', counts: any, error: string | null) => {
    if (data) await db.from('leasing_job_runs').update({ status, counts, error, finished_at: new Date().toISOString() }).eq('id', data.id);
  };
}

/** The leads mail, voicemails and texts may be added to: every lead but one that moved in, which is done (owner, Dec 8
 * 2026: "close that lead and not import anything to it anymore"). */
async function allLeads(db: SupabaseClient): Promise<Lead[]> {
  const out: Lead[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('leasing_leads').select('id, email, lead_key, phone, stage, received_at, first_contact_at, waiting_since, last_activity_at')
      .neq('stage', 'moved').order('received_at').range(from, from + 999);
    if (error) throw new Error(`The leads could not be read: ${error.message}`);
    // A Zillow Rental Manager lead has only Zillow's relay address: mail sent to it from any mailbox read (an agent
    // answering from Gmail) goes into the Zillow conversation, so it is that lead's mail too (owner, Dec 16 2026:
    // "if we respond to someone through Zillow messaging it does not reflect on the portal").
    out.push(...((data ?? []) as any[]).map(({ lead_key, ...l }) => ({ ...l, email: l.email ?? zillowRelay(lead_key) }) as Lead));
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
  const newest = leavesWaiting(lead, at);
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
  } else if (!ours && !o.history && newest && open && lead.stage !== 'new' && !lead.waiting_since) {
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

/**
 * Each email is kept once however many mailboxes hold it (the agent's Sent and the leasing inbox in Cc):
 * by its Message-ID (`ext_id` 'msg:<id>'), else by the mailbox and Gmail id. The leasing inbox's own
 * Gmail ids are kept as they are, so the Zillow reader's and this one's never meet twice.
 */
const keyOf = (mailbox: string, leasing: string, id: string) => (mailbox === leasing ? id : `${mailbox}:${id}`);

/** One email onto its lead, once. */
async function saveEmail(db: SupabaseClient, mb: { mailbox: string; leasing: string }, id: string, leads: Lead[], ownDomain: string, history: boolean): Promise<'email' | 'none'> {
  const c = gmailContent(await gmailGet(mb.mailbox, id));
  if (ZILLOW.test(c.from)) return 'none';
  const hit = leadForEmail(leads, { from: c.from, to: c.to, at: c.at.toISOString() }, ownDomain);
  if (!hit) return 'none';
  const ext = c.messageId ? `msg:${c.messageId.replace(/[<>\s]/g, '').slice(0, 300)}` : null;
  if (ext) {
    const { data: had } = await db.from('leasing_events').select('id').eq('ext_id', ext).limit(1);
    if (had?.length) return 'none';
  }
  const whole = wholeOf(c);
  const at = c.at.toISOString();
  const ours = hit.direction === 'out';
  const ins = await db.from('leasing_events').insert({
    lead_id: hit.lead.id, at, kind: 'email', source: 'inbox', gmail_id: keyOf(mb.mailbox, mb.leasing, id), ext_id: ext,
    body: ownWords(whole.text) || null, email: whole,
    detail: { title: ours ? 'Emailed them' : 'They emailed', direction: ours ? 'out' : 'in', subject: whole.subject,
      ...(mb.mailbox !== mb.leasing ? { mailbox: mb.mailbox.split('@')[0] } : {}) },
  }).select('id');
  if (ins.error || !ins.data?.length) return 'none';   // kept already, by an overlapping run
  await touch(db, hit.lead, at, ours, { history, source: 'inbox', ext: `gm:${keyOf(mb.mailbox, mb.leasing, id)}` });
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

/** The emails of one mailbox found by a search, each saved once; returns how many were new. */
async function saveFound(db: SupabaseClient, mb: { mailbox: string; leasing: string }, ids: string[], leads: Lead[], ownDomain: string, history: boolean) {
  const keys = ids.map((id) => keyOf(mb.mailbox, mb.leasing, id));
  const { data: known } = await db.from('leasing_events').select('gmail_id').in('gmail_id', keys.length ? keys : ['-']);
  const seen = new Set((known ?? []).map((k) => k.gmail_id));
  let n = 0;
  for (const id of [...ids].reverse()) {       // oldest first, so a reply comes after what it answers
    if (seen.has(keyOf(mb.mailbox, mb.leasing, id))) continue;
    if ((await saveEmail(db, mb, id, leads, ownDomain, history)) === 'email') n++;
  }
  return n;
}

/**
 * The mailboxes read: the leasing inbox and each active agent's own mailbox on the same domain (owner,
 * Dec 7 2026: "I thought all emails back and forth to the prospect will come in"; agents also write to
 * renters from their own address). Only emails with a lead's address are kept.
 */
async function mailboxesOf(db: SupabaseClient, leasing: string): Promise<string[]> {
  const domain = leasing.split('@')[1]?.toLowerCase();
  const { data } = await db.from('leasing_agents').select('email, active').is('removed_at', null);
  const agents = (data ?? []).filter((a: any) => a.active && a.email && String(a.email).toLowerCase().endsWith(`@${domain}`)).map((a: any) => String(a.email).toLowerCase().trim());
  return [...new Set([leasing.toLowerCase(), ...agents])];
}

/**
 * New emails with leads since the last read, in every mailbox read; then voicemails; then a few leads'
 * earlier emails (or, from "Read everything now", as many as time allows). Every five minutes, with the
 * phone read (/api/cron/leasing-sync). A mailbox Google refuses is skipped and named; the others go on.
 */
export async function readEmails(db: SupabaseClient, o: { trigger: 'schedule' | 'person'; now?: Date; history?: { limit: number; until: number }; until?: number }): Promise<ContactResult> {
  const now = o.now ?? new Date();
  const { data: s } = await db.from('leasing_settings').select('mailbox, voicemail_mailbox, email_read_until').eq('id', 1).maybeSingle();
  const leasing = (s?.mailbox ?? '').trim().toLowerCase();
  if (!leasing) return { ok: false, error: 'No leasing inbox is set. Add its address in Leasing setup.', setup: true };
  if (!googleConfigured()) return { ok: false, error: 'Google Workspace is not connected yet: GOOGLE_SERVICE_ACCOUNT_JSON is not set in Vercel.', setup: true };
  const finish = await running(db, 'email', o.trigger);
  const counts = { emails: 0, voicemails: 0, mailboxes: 0, history: { leads: 0, emails: 0 } };
  const refused: string[] = [];
  try {
    const ownDomain = leasing.split('@')[1] ?? '';
    const leads = await allLeads(db);
    const withEmail = leads.filter((l) => l.email);
    const since = s?.email_read_until ? Date.parse(s.email_read_until) - OVERLAP_MS : +now - FIRST_READ_MS;
    const after = `after:${Math.floor(since / 1000)}`;
    const boxes = await mailboxesOf(db, leasing);
    const usable: string[] = [];

    // New mail with any lead still open, or closed within the last four months.
    const recent = withEmail.filter((l) => (l.stage !== 'moved' && l.stage !== 'lost') || Date.parse(l.last_activity_at) > +now - 120 * 86_400_000);
    const addrs = [...new Set(recent.map((l) => l.email!.toLowerCase()))];
    for (const mailbox of boxes) {
      try {
        const ids = addrs.length ? await mailWith(mailbox, addrs, after, 200) : [];
        counts.emails += await saveFound(db, { mailbox, leasing }, ids, leads, ownDomain, false);
        usable.push(mailbox);
      } catch (e: any) {
        if (mailbox === leasing) throw e;
        refused.push(`${mailbox.split('@')[0]}: ${String(e?.message ?? e).slice(0, 120)}`);
      }
    }
    counts.mailboxes = usable.length;

    counts.voicemails = await readVoicemails(db, (s?.voicemail_mailbox || leasing).trim(), leads, after);
    await db.from('leasing_settings').update({ email_read_until: now.toISOString() }).eq('id', 1);

    // Then the earlier emails of leads not looked up yet (all their mail, any age), in every mailbox.
    const { data: due } = await db.from('leasing_leads').select('id, email, lead_key').is('history_emails_at', null).neq('stage', 'moved').order('received_at').limit(o.history?.limit ?? HISTORY_PER_RUN);
    for (const d of (due ?? []) as { id: string; email: string | null; lead_key: string | null }[]) {
      if (Date.now() > (o.history?.until ?? o.until ?? Infinity)) break;
      // A Zillow chat lead has only its relay address: the earlier mail to and from it is its Zillow conversation
      // (owner, Dec 16 2026: "our messages are not in the portal, we should do a one time sweep of the old messages").
      const addr = d.email ?? zillowRelay(d.lead_key);
      if (addr) {
        for (const mailbox of usable) {
          const old = await mailWith(mailbox, [addr.toLowerCase()], '', 100);
          counts.history.emails += await saveFound(db, { mailbox, leasing }, old, leads, ownDomain, true);
        }
      }
      await db.from('leasing_leads').update({ history_emails_at: now.toISOString() }).eq('id', d.id);
      counts.history.leads++;
    }
    // Claude's one-sentence summaries of the emails kept (lib/leasing-summaries.ts).
    const sum = await summarizeEmails(db, { until: o.history?.until ?? o.until });
    (counts as any).summaries = sum.done;
    const notes = [refused.length ? `Not read: ${refused.join('; ')}` : null, sum.error ?? null].filter(Boolean);
    await finish('done', counts, notes.length ? notes.join(' ') : null);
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
  // A text sent from the portal is on the timeline already (sendLeadText); if Telebroad lists it under
  // another id than its send answer gave, the same words to them within ten minutes are that text.
  if (ours && sms.text) {
    const near = (ms: number) => new Date(Date.parse(sms.at) + ms).toISOString();
    const { data: mine } = await db.from('leasing_events').select('id').eq('lead_id', lead.id).eq('kind', 'text').eq('detail->>portal', 'true')
      .eq('body', sms.text.trim()).gte('at', near(-10 * 60_000)).lte('at', near(10 * 60_000)).limit(1);
    if (mine?.length) return 'seen';
  }
  const ins = await db.from('leasing_events').upsert({
    lead_id: lead.id, at: sms.at, kind: 'text', source: 'telebroad', ext_id: `tbsms:${sms.id}`, body: sms.text || null,
    detail: { title: ours ? 'Texted them' : 'They texted', direction: ours ? 'out' : 'in', line: sms.line, media: sms.media || undefined },
  }, { onConflict: 'ext_id', ignoreDuplicates: true }).select('id');
  if (!ins.data?.length) return 'seen';
  await touch(db, lead, sms.at, ours, { history: !!o.history, source: 'telebroad', ext: `tbsms:${sms.id}` });
  return 'text';
}

/** When a conversation last had a message, if Telebroad says; null when it doesn't. */
function lastOf(conv: any): number | null {
  for (const k of ['lastMessageTime', 'last_message_time', 'lastMessageAt', 'last_message_at', 'updated', 'updatedAt', 'updated_at', 'date', 'time', 'startTime']) {
    const v = conv?.[k] ?? conv?.lastMessage?.[k] ?? conv?.last_message?.[k];
    if (v == null || v === '') continue;
    const n = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(String(v));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * Texts from Telebroad's SMS conversations, every five minutes beside the webhook (owner, Dec 7 2026: "I
 * think texts should be updated every 5 minutes too"), so a text the webhook missed (Telebroad doesn't
 * retry) still arrives. Each conversation with a lead's number is read when it had a message since the
 * last read (ten minutes' overlap), or when Telebroad gives no time, while its lead is open; and every
 * conversation of a lead whose texts were never read is read whole, once (`history_texts_at`). Each text
 * is kept once (`tbsms:<id>`). A key that can't read messages says so on Leasing setup.
 */
export async function readTextHistory(db: SupabaseClient, o: { trigger: 'schedule' | 'person'; now?: Date; until?: number }): Promise<ContactResult> {
  if (!telebroadConfigured()) return { ok: false, error: 'Telebroad is not connected (TELEBROAD_API_KEY in Vercel).', setup: true };
  const now = o.now ?? new Date();
  const { data: lastRun } = await db.from('leasing_job_runs').select('started_at').eq('job', 'texts').eq('status', 'done').order('started_at', { ascending: false }).limit(1);
  const since = lastRun?.[0] ? Date.parse(lastRun[0].started_at) - OVERLAP_MS : 0;
  const finish = await running(db, 'texts', o.trigger);
  const counts = { conversations: 0, leads: 0, texts: 0 };
  let shape: Record<string, unknown> | null = null;
  try {
    const leads = (await allLeads(db)).filter((l) => l.phone);
    const { data: due } = await readAll(() => db.from('leasing_leads').select('id, phone').is('history_texts_at', null).neq('stage', 'moved').not('phone', 'is', null).order('id'));
    const fresh = new Set((due ?? []).map((d: any) => d.phone));
    const open = new Set(leads.filter((l) => l.stage !== 'moved' && l.stage !== 'lost').map((l) => l.phone));
    const all = new Set(leads.map((l) => l.phone));
    /* The numbers whose conversations were read whole this run. A run stops before the server's time limit
       (Dec 7 2026: the first full read of 260 leads' texts ran out of time every run, so none was ever marked
       read and each run began again); the leads read so far are marked, and the next run carries on. */
    const readWhole = new Set<string>();
    let stopped = false;
    for (const conv of await smsConversations()) {
      if (o.until && Date.now() > o.until) { stopped = true; break; }
      const other = normPhone(conv?.number ?? conv?.contact ?? conv?.remoteNumber ?? conv?.to ?? conv?.from ?? conv?.id);
      const line = normPhone(conv?.line ?? conv?.lid ?? conv?.sms_line ?? conv?.localNumber);
      if (!other || !line || !all.has(other)) continue;
      const last = lastOf(conv);
      const wanted = fresh.has(other) || (last != null ? last >= since : open.has(other));
      if (!wanted) continue;
      counts.conversations++;
      const msgs = await smsConversation(line, other);
      let kept = 0;
      for (const m of msgs) {
        // A conversation's message may leave out the numbers it is between: they are the conversation's.
        const sms = smsOf(m, { line, other });
        if (!sms) continue;
        kept++;
        if ((await saveText(db, sms, { history: Date.parse(sms.at) < +now - 86_400_000, leads })) === 'text') counts.texts++;
      }
      if (fresh.has(other)) readWhole.add(other);
      /* What Telebroad's answer looked like, by its field names only (never what was written), when its
         messages weren't understood: so a change in its shape shows on Setup and can be fixed. */
      if (!shape && (!msgs.length || kept < msgs.length)) {
        shape = { conversation: Object.keys(conv ?? {}).slice(0, 25), answer: (msgs as any).keys ?? null, messages: msgs.length, understood: kept,
          message: msgs[0] && typeof msgs[0] === 'object' ? Object.keys(msgs[0]).slice(0, 30) : null,
          direction: msgs[0] ? String(msgs[0].direction ?? msgs[0].dir ?? msgs[0].type ?? '').slice(0, 20) : null };
      }
    }
    // A lead with no conversation at all is read once every conversation was looked through.
    const done = (due ?? []).filter((d: any) => readWhole.has(d.phone) || !stopped);
    for (let i = 0; i < done.length; i += 200) {
      await db.from('leasing_leads').update({ history_texts_at: now.toISOString() }).in('id', done.slice(i, i + 200).map((d: any) => d.id));
    }
    counts.leads = done.length;
    if (stopped) (counts as any).left = (due?.length ?? 0) - done.length;
    if (shape) (counts as any).shape = shape;
    /* Once an hour (the run in the first five minutes of it) and on Read everything now: may the key send
       texts? Kept on the run for Leasing setup; nobody is texted by the check. */
    if (o.trigger === 'person' || now.getUTCMinutes() < 5) {
      const { data: st } = await db.from('leasing_settings').select('text_line').eq('id', 1).maybeSingle();
      if (st?.text_line) (counts as any).send = { ...(await smsSendCheck(String(st.text_line).replace(/\D/g, '')).catch((e) => ({ allowed: null, status: 0, said: String(e?.message ?? e).slice(0, 200) }))), at: now.toISOString() };
    }
    await finish('done', counts, shape && !counts.texts && counts.conversations ? 'Telebroad’s conversations were found but their texts weren’t understood; their fields are kept with this read.' : null);
    return { ok: true, counts };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 400);
    await finish('failed', counts, msg);
    return { ok: false, error: msg };
  }
}

/**
 * Texts are read every five minutes. After a refusal (a key without messages:read), only hourly, so a
 * refused key isn't asked every five minutes; once a read works, every five minutes again.
 */
export async function textsDue(db: SupabaseClient, now = new Date()): Promise<boolean> {
  const { data } = await db.from('leasing_job_runs').select('started_at, status, error').eq('job', 'texts').order('started_at', { ascending: false }).limit(1);
  const last = data?.[0];
  if (!last) return true;
  return +now - Date.parse(last.started_at) > (textsBackOff(last) ? 55 : 4) * 60_000;
}
