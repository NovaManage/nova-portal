/**
 * Leasing: one email to a renter from the leasing inbox, through Gmail as that mailbox (the inbox reader's
 * service account, scope gmail.modify). Server only. Used by "Email them" on a lead (lib/leasing-actions.ts)
 * and by the automatic reply (lib/leasing-autoreply.ts); each caller checks the person's permission, or runs
 * as the scheduled sync, first. Sent once and never retried: a retry after a slow answer could send it twice.
 */
import { randomUUID } from 'node:crypto';
import { gapi, GMAIL_SCOPE } from '@/lib/google-workspace';
import { mimeMessage } from '@/lib/leasing-mail';
import { NOVA_MARK_BASE64 } from '@/lib/signature-logo';
import { flagOn, flagOffMessage } from '@/lib/env-flags';

/** The Content-ID the signature's logo goes under: the HTML signature points at "cid:" this. */
export const LEASING_LOGO_CID = 'leasingmark';

/**
 * Sends `text` (body and signature, for readers that show plain text) and, with `html`, the same email laid out
 * with the team's signature and its logo inside the message.
 */
export async function sendFromInbox(mailbox: string, m: { to: string; subject: string; text: string; html?: string }): Promise<{ gmailId: string | null; messageId: string }> {
  // The owner's switch (lib/env-flags.ts): on unless GMAIL_ENABLE_SEND is "false". Thrown like any failed send.
  if (!flagOn('GMAIL_ENABLE_SEND')) throw new Error(flagOffMessage('GMAIL_ENABLE_SEND'));
  const domain = mailbox.split('@')[1];
  const messageId = `${randomUUID()}@${domain}`;
  const inline = m.html?.includes(`cid:${LEASING_LOGO_CID}`) ? [{ cid: LEASING_LOGO_CID, type: 'image/png', base64: NOVA_MARK_BASE64, name: 'nova.png' }] : undefined;
  const r = await gapi<{ id: string }>(mailbox, GMAIL_SCOPE, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    { method: 'POST', body: { raw: mimeMessage({ from: mailbox, to: m.to, subject: m.subject, text: m.text, html: m.html, inline, messageId }) } }, 1);
  return { gmailId: r?.id ?? null, messageId };
}
