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

const b64 = (t: string | Buffer) => (typeof t === 'string' ? Buffer.from(t, 'utf8') : t).toString('base64').replace(/.{76}/g, '$&\r\n');
const crlf = (t: string) => t.replace(/\r\n|\r/g, '\n').replace(/\n/g, '\r\n');

/**
 * The whole message, ready for Gmail's send (base64url of RFC 2822 text). With `html`, the plain text and the
 * HTML go together (a reader shows the one it can), and `inline` images travel inside the message, named by
 * their Content-ID ("cid:…" in the HTML), so a mail client that blocks outside images still shows the logo.
 */
export function mimeMessage(m: { from: string; to: string; subject: string; text: string; messageId: string; date?: Date;
  html?: string; inline?: { cid: string; type: string; base64: string; name: string }[] }): string {
  const head = [
    `From: ${m.from}`,
    `To: ${m.to}`,
    `Subject: ${headerWord(m.subject)}`,
    `Message-ID: <${m.messageId}>`,
    `Date: ${(m.date ?? new Date()).toUTCString().replace('GMT', '+0000')}`,
    'MIME-Version: 1.0',
  ];
  // Base64 in lines of 76, so long lines and any language arrive whole.
  const part = (type: string, body: string) => [`Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', b64(crlf(body))].join('\r\n');
  let lines: string[];
  if (!m.html) {
    lines = [...head, part('text/plain', m.text)];
  } else {
    const id = m.messageId.replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
    const alt = `alt_${id}`, rel = `rel_${id}`;
    const alternative = [`Content-Type: multipart/alternative; boundary="${alt}"`, '', `--${alt}`, part('text/plain', m.text), `--${alt}`, part('text/html', m.html), `--${alt}--`].join('\r\n');
    if (!m.inline?.length) lines = [...head, alternative];
    else {
      lines = [...head, `Content-Type: multipart/related; boundary="${rel}"`, '', `--${rel}`, alternative,
        ...m.inline.flatMap((f) => [`--${rel}`, [`Content-Type: ${f.type}; name="${f.name}"`, 'Content-Transfer-Encoding: base64', `Content-ID: <${f.cid}>`,
          `Content-Disposition: inline; filename="${f.name}"`, '', b64(Buffer.from(f.base64, 'base64'))].join('\r\n')]),
        `--${rel}--`];
    }
  }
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
