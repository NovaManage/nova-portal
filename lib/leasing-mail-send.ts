/**
 * Leasing: one email to a renter from the leasing inbox, through Gmail as that mailbox (the inbox reader's
 * service account, scope gmail.modify). Server only. Used by "Email them" on a lead (lib/leasing-actions.ts)
 * and by the automatic reply (lib/leasing-autoreply.ts); each caller checks the person's permission, or runs
 * as the scheduled sync, first. Sent once and never retried: a retry after a slow answer could send it twice.
 */
import { randomUUID } from 'node:crypto';
import { gapi, GMAIL_SCOPE } from '@/lib/google-workspace';
import { mimeMessage } from '@/lib/leasing-mail';

export async function sendFromInbox(mailbox: string, m: { to: string; subject: string; text: string }): Promise<{ gmailId: string | null; messageId: string }> {
  const domain = mailbox.split('@')[1];
  const messageId = `${randomUUID()}@${domain}`;
  const r = await gapi<{ id: string }>(mailbox, GMAIL_SCOPE, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    { method: 'POST', body: { raw: mimeMessage({ from: mailbox, to: m.to, subject: m.subject, text: m.text, messageId }) } }, 1);
  return { gmailId: r?.id ?? null, messageId };
}
