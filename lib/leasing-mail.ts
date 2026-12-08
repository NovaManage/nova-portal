/**
 * Leasing: an email to a lead, written in the portal and sent from the leasing inbox through Google
 * (owner, Dec 8 2026: "the user should be able to call, text, or email the lead right from the portal",
 * from the leasing inbox). This is the one place a person's own words go out by email outside
 * lib/mailer.ts: the renter answers the leasing inbox, and the reply comes back onto the lead's
 * timeline with the rest of the conversation. Pure, so the message is tested (scripts/test-leasing-contacts.mts).
 */

/** A header value with anything outside plain ASCII written the way mail readers expect (RFC 2047). */
export function headerWord(s: string): string {
  const one = s.replace(/[\r\n]+/g, ' ').trim();
  return /^[\x20-\x7e]*$/.test(one) ? one : `=?UTF-8?B?${Buffer.from(one, 'utf8').toString('base64')}?=`;
}

/** The whole message, ready for Gmail's send (base64url of RFC 2822 text). */
export function mimeMessage(m: { from: string; to: string; subject: string; text: string; messageId: string; date?: Date }): string {
  const body = m.text.replace(/\r\n|\r/g, '\n').replace(/\n/g, '\r\n');
  const lines = [
    `From: ${m.from}`,
    `To: ${m.to}`,
    `Subject: ${headerWord(m.subject)}`,
    `Message-ID: <${m.messageId}>`,
    `Date: ${(m.date ?? new Date()).toUTCString().replace('GMT', '+0000')}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    // Base64 in lines of 76, so long lines and any language arrive whole.
    Buffer.from(body, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n'),
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

/** Checks an email before it is sent: a subject and some words, within reason. */
export function checkEmail(x: { subject: string; text: string }): { ok: true; subject: string; text: string } | { ok: false; error: string } {
  const subject = String(x.subject ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  const text = String(x.text ?? '').trim();
  if (!subject) return { ok: false, error: 'Give the email a subject.' };
  if (!text) return { ok: false, error: 'Write the email first.' };
  if (text.length > 10_000) return { ok: false, error: 'The email is too long: keep it under 10,000 characters.' };
  return { ok: true, subject, text };
}

/** Checks a text before it is sent: some words, and not more than a few messages' worth. */
export function checkText(s: string): { ok: true; text: string } | { ok: false; error: string } {
  const text = String(s ?? '').trim();
  if (!text) return { ok: false, error: 'Write the text first.' };
  if (text.length > 1000) return { ok: false, error: 'The text is too long: keep it under 1,000 characters.' };
  return { ok: true, text };
}
