'use server';

/**
 * Leasing: the whole email behind a lead's timeline entry (owner, Dec 7 2026: "an email should have the
 * same info as now visible but add an option to expand and show the whole email"; "I want all emails to
 * show"). The email reader keeps the whole message with the entry (leasing_events.email); a Zillow email
 * read before it did is read from the leasing inbox when someone opens it.
 *
 * Row level security decides whether the person may see the entry: a lead outside their property limit
 * reads as no entry. Only then is Gmail read, as the inbox address on Leasing setup.
 */
import { emailEnglish } from '@/lib/leasing-english';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { gmailContent, gmailGet, googleConfigured } from '@/lib/google-workspace';
import { htmlToLines } from '@/lib/leasing-zillow';
import { cleanEmail } from '@/lib/leasing-contacts-core';

export type WholeEmail = { ok: true; from: string; to: string; subject: string; text: string;
  /** The email in English when it was written in Spanish (lib/leasing-english.ts). */
  english?: string | null } | { ok: false; error: string };

export async function wholeEmail(eventId: string): Promise<WholeEmail> {
  if (typeof eventId !== 'string' || !/^[0-9a-f-]{36}$/i.test(eventId)) return { ok: false, error: 'That entry wasn’t found.' };
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'leasing.leads.leads', 'view');
  if (refused) return { ok: false, error: refused };
  const [{ data: ev }, { data: settings }] = await Promise.all([
    sb.from('leasing_events').select('gmail_id, email').eq('id', eventId).maybeSingle(),
    sb.from('leasing_settings').select('mailbox').eq('id', 1).maybeSingle(),
  ]);
  const kept = ev?.email as { from?: string; to?: string; subject?: string; text?: string } | null;
  // Shown without quoted replies, the signature or footers (owner, Dec 7 2026: "don't show email signatures and other noise").
  if (kept?.text !== undefined) { const text = cleanEmail(kept.text); return { ok: true, from: kept.from ?? '', to: kept.to ?? '', subject: kept.subject ?? '', text: text || 'The email has no text.', english: text ? await emailEnglish(text) : null }; }
  if (!ev?.gmail_id) return { ok: false, error: 'This entry has no email behind it.' };
  if (!settings?.mailbox || !googleConfigured()) return { ok: false, error: 'The leasing inbox isn’t connected, so the email can’t be opened from here.' };
  try {
    // An email read from an agent's mailbox is kept as '<mailbox>:<id>' (lib/leasing-contacts.ts).
    const [box, gid] = ev.gmail_id.includes(':') ? [ev.gmail_id.slice(0, ev.gmail_id.lastIndexOf(':')), ev.gmail_id.slice(ev.gmail_id.lastIndexOf(':') + 1)] : [settings.mailbox, ev.gmail_id];
    const c = gmailContent(await gmailGet(box, gid));
    const text = (c.text?.trim() ? c.text : c.html ? htmlToLines(c.html).join('\n') : '').replace(/\n{3,}/g, '\n\n').trim();
    const clean = cleanEmail(text);
    return { ok: true, from: c.from, to: c.to, subject: c.subject, text: clean || 'The email has no text.', english: clean ? await emailEnglish(clean) : null };
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    return { ok: false, error: /404|not ?found/i.test(msg) ? 'The email is no longer in the leasing inbox (it may have been deleted).' : `The email couldn’t be read: ${msg.slice(0, 160)}` };
  }
}
