import nodemailer, { type Transporter } from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import { flagOn, flagOffMessage } from '@/lib/env-flags';
import { gapi, GMAIL_SCOPE } from '@/lib/google-workspace';
import { dayWords, todayNY } from '@/lib/dates';
import { fmtDate, fmtDateTime, fmtMoney, fmtTime, plural } from '@/components/ui/format';
import type { Waiting } from '@/lib/phone-unreturned-core';
import { phoneWords, voicemailTranscript } from '@/lib/phone-repairs-core';
import type { Sent } from '@/lib/phone-sends';
import { SEND_WORDS, type SendRequest } from '@/lib/phone-sends-core';
import { mailModuleLabel, type MailModule } from '@/lib/notify/modules';
import { NOVA_LOGO_BASE64 } from '@/lib/email-logo';
import { signatureHtml, signatureText, SIGNATURE_LOGO_CID, type Signer } from '@/lib/signature';
import { NOVA_MARK_BASE64 } from '@/lib/signature-logo';

/**
 * Every email this app sends leaves through here.
 *
 * Supabase's built-in mailer only delivers to addresses on the Supabase
 * organisation's team and is capped at a couple of messages an hour — fine for
 * development, useless for staff. So the app never asks Supabase to send
 * anything: it asks for the link and posts it itself, from Nova's own address.
 */

const HOST = process.env.SMTP_HOST;
const PORT = Number(process.env.SMTP_PORT ?? 465);
const USER = process.env.SMTP_USER;
const PASS = process.env.SMTP_PASS;
const FROM = process.env.SMTP_FROM ?? USER;
const FROM_NAME = process.env.SMTP_FROM_NAME ?? 'Nova Management';

export const mailerConfigured = Boolean(HOST && USER && PASS);

let transport: Transporter | null = null;
function getTransport() {
  if (!mailerConfigured) return null;
  if (!transport) {
    transport = nodemailer.createTransport({
      host: HOST,
      port: PORT,
      secure: PORT === 465,          // 465 is implicit TLS; 587 upgrades
      auth: { user: USER, pass: PASS },
    });
  }
  return transport;
}

/** Text from a person (a name), made safe to put in an email. */
const escHtml = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]);

/**
 * The brand wrapper. Inline styles only — mail clients strip stylesheets. Each coloured cell carries
 * its colour twice, as `bgcolor` and in its style: Gmail's compose window and Outlook drop a style's
 * background, and the reversed logo was then white on white (owner, Nov 23 2026).
 */
function shell(heading: string, body: string, cta?: { label: string; href: string },
               footnote?: string, module: MailModule = 'portal') {
  return `
<table width="100%" cellpadding="0" cellspacing="0" bgcolor="#fbf9f6"
  style="background:#fbf9f6;padding:32px 0;font-family:'Source Sans 3',Segoe UI,Arial,sans-serif">
  <tr><td align="center">
    <table width="480" cellpadding="0" cellspacing="0" bgcolor="#ffffff"
      style="background:#ffffff;border:1px solid #e9e4dc;border-radius:10px;overflow:hidden">
      <tr><td bgcolor="#240c04" style="background:#240c04;background-color:#240c04;padding:22px 28px">
        <img src="cid:novalogo" alt="Nova Management" width="176"
          style="display:block;border:0;width:176px;height:auto" />
      </td></tr>
      <tr><td style="padding:28px">
        <h1 style="margin:0 0 12px;font-size:20px;color:#240c04;font-weight:600">${heading}</h1>
        <div style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#4a352b">${body}</div>
        ${cta ? `<a href="${cta.href}"
          style="display:inline-block;background:#8a6a22;color:#ffffff;text-decoration:none;
          padding:11px 22px;border-radius:7px;font-weight:600;font-size:14px">${cta.label}</a>
          <p style="margin:18px 0 0;font-size:11.5px;line-height:1.5;color:#7d6f66;
            word-break:break-all">Or paste this into your browser:<br>${cta.href}</p>` : ''}
        ${footnote ? `<p style="margin:20px 0 0;font-size:12px;line-height:1.6;color:#7d6f66">
          ${footnote}</p>` : ''}
      </td></tr>
      <tr><td bgcolor="#fbf9f6" style="background:#fbf9f6;border-top:1px solid #f2efe9;padding:14px 28px;
        font-size:11.5px;color:#7d6f66">
        Nova Management &middot; ${mailModuleLabel(module)}
      </td></tr>
    </table>
  </td></tr>
</table>`;
}

/** Said on every email the All PM group gets, so five people don't all call the same person (owner, Dec 31 2026). */
const ALL_PM_NOTE = 'Everyone on All PM got this email. Only one person should call back: reply all with \u201cI\u2019ve got it\u201d first, then call.';

export type MailFile = { filename: string; content: Buffer | Uint8Array; contentType?: string };

/**
 * One email from a colleague's own address, through Gmail as their mailbox, so the person who gets it sees that
 * address and nobody else's (owner, Jan 1 2027: residents see their manager's). An address the mailbox may not
 * send as is refused here: Gmail would quietly put the mailbox's own in its place. Sent once, never retried.
 */
export async function sendMailAs(from: { address: string; name: string; mailbox: string }, to: string, subject: string, html: string, files: MailFile[] = []) {
  if (!flagOn('GMAIL_ENABLE_SEND')) throw new Error(flagOffMessage('GMAIL_ENABLE_SEND'));
  const api = 'https://gmail.googleapis.com/gmail/v1/users/me';
  if (from.address.toLowerCase() !== from.mailbox.toLowerCase()) {
    const r = await gapi<{ sendAs?: Array<{ sendAsEmail: string; verificationStatus?: string }> }>(from.mailbox, GMAIL_SCOPE, `${api}/settings/sendAs`);
    const a = (r?.sendAs ?? []).find((x) => x.sendAsEmail.toLowerCase() === from.address.toLowerCase());
    if (!a || a.verificationStatus !== 'accepted') throw new Error('The service address is not set up under "Send mail as" in the mailbox that sends for it.');
  }
  const raw = await new MailComposer({ from: { name: from.name, address: from.address }, to, subject, html,
    attachments: [...files.map((f) => ({ filename: f.filename, content: Buffer.from(f.content), contentType: f.contentType ?? 'application/pdf' })),
      { filename: 'nova.png', content: Buffer.from(NOVA_LOGO_BASE64, 'base64'), cid: 'novalogo', contentType: 'image/png', contentDisposition: 'inline' as const }] }).compile().build();
  await gapi(from.mailbox, GMAIL_SCOPE, `${api}/messages/send`, { method: 'POST', body: { raw: raw.toString('base64url') } }, 1);
}

export async function sendMail(to: string, subject: string, html: string, files: MailFile[] = [], cc?: string,
  /** Where replies go, when not Nova's sending address (collections' attorney and marshal emails). */
  replyTo?: string) {
  const t = getTransport();
  if (!t) throw new Error('Email is not configured yet — no SMTP details are set.');
  await t.sendMail({
    from: `"${FROM_NAME}" <${FROM}>`,
    sender: USER,          // the authenticated mailbox, which Gmail requires
    replyTo: replyTo || FROM,
    to,
    ...(cc ? { cc } : {}),
    subject,
    html,
    attachments: [...files.map((f) => ({ filename: f.filename, content: Buffer.from(f.content), contentType: f.contentType ?? 'application/pdf' })), {
      filename: 'nova.png',
      content: Buffer.from(NOVA_LOGO_BASE64, 'base64'),
      cid: 'novalogo',     // referenced by the <img> in the header
      contentType: 'image/png',
    }],
  });
}

/** A labelled row in the branded table used by the renewal notice. */
const row = (label: string, value: string | null | undefined) => value == null || value === ''
  ? ''
  : `<tr>
      <th style="border-bottom:1px solid #f1ede6;padding:9px 12px;text-align:left;
        font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#7d6f66;
        font-weight:700;white-space:nowrap;vertical-align:top">${label}</th>
      <td style="border-bottom:1px solid #f1ede6;padding:9px 12px;font-size:13.5px;
        color:#241408">${value}</td>
     </tr>`;

/**
 * A plain message to a broker.
 *
 * The message itself is deliberately unstyled: this is correspondence, not a
 * notification, and a broker replying to a heavily formatted email ends up
 * quoting a wall of table markup. The one piece of design is the signature,
 * which is the firm's own and tells the broker who wrote to them. Reply-To
 * still points at the office mailbox so answers land in one place whoever
 * pressed send.
 *
 * The portal sends from its own mailbox, so what it sends never appeared in the
 * office mailbox's Sent folder and the office lost track of what went to whom.
 * A blind copy to the office mailbox puts every one of them there (owner, Nov 25 2026).
 */
export async function sendBrokerMail(
  to: string, subject: string, body: string, replyTo: string, signer: Signer,
  /** Copied blind, so the email shows up in the office mailbox too (owner, Nov 25 2026). */
  bcc?: string[],
) {
  const t = getTransport();
  if (!t) throw new Error('Email is not configured yet — no SMTP details are set.');
  await t.sendMail({
    from: `"${FROM_NAME}" <${FROM}>`,
    sender: USER,
    replyTo,
    to,
    ...(bcc?.length ? { bcc: bcc.join(', ') } : {}),
    subject,
    text: `${body}

${signatureText(signer)}`,
    html: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;
      line-height:1.6;color:#241408;white-space:pre-wrap">${
        body.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div>
      <div style="height:18px"></div>
      ${signatureHtml(signer)}`,
    attachments: [{
      filename: 'nova.png',
      content: Buffer.from(NOVA_MARK_BASE64, 'base64'),
      cid: SIGNATURE_LOGO_CID,   // the <img> in the signature points here
      contentType: 'image/png',
    }],
  });
}

export const emails = {
  /**
   * Compliance › Violations and Section 8, each morning when Setup turns it on: the cases late, then those
   * due soon, then units whose housing payment is stopped. Places and dates only; no tenant names.
   */
  violationsMorning: (d: { late: { title: string; place: string; due: string; note: string; href: string }[];
    soon: { title: string; place: string; due: string; note: string; href: string }[];
    abated: { title: string; place: string; due: string; note: string; href: string }[]; dayWords: string }, url: string) => {
    const list = (rows: typeof d.late) => `<ul style="margin:0 0 16px;padding-left:18px">${rows.map((r) =>
      `<li style="margin:0 0 8px"><a href="${escHtml(r.href)}" style="color:#240c04;font-weight:600">${escHtml(r.place)}</a><br>`
      + `<span style="color:#7d6f66">${escHtml(r.title)} &middot; ${escHtml(r.due)}${r.note ? ` &middot; ${escHtml(r.note)}` : ''}</span></li>`).join('')}</ul>`;
    const part = (h: string, rows: typeof d.late) => (rows.length ? `<p style="margin:0 0 6px;font-weight:600">${escHtml(h)} (${rows.length})</p>${list(rows)}` : '');
    const n = d.late.length;
    return {
      subject: n ? `Violations and Section 8: ${n} late${d.soon.length ? `, ${d.soon.length} due soon` : ''}` : `Violations and Section 8: ${d.soon.length} due soon`,
      html: shell(`Violations and Section 8, ${escHtml(d.dayWords)}`,
        part('Late', d.late) + part('Due soon', d.soon) + part('Payment stopped (abated)', d.abated),
        { label: 'Open the cases', href: url },
        'Sent each morning while Compliance › Setup › Violations and Section 8 has the email on. Change who gets it there.', 'compliance'),
    };
  },
  /** Last month's move-outs, on the 5th, to whoever holds the Move-out report job (lib/compliance-move-out-report). No tenant names. */
  moveOutReport: (n: { subject: string; title: string; asOf: string; summary: { label: string; text: string }[]; needs: { place: string; text: string }[] }, url: string) => {
    const shown = n.needs.slice(0, 15), more = n.needs.length - shown.length;
    return {
      subject: n.subject,
      html: shell(
        escHtml(n.title),
        `<table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #f1ede6">${n.summary.map((s) => row(escHtml(s.label), escHtml(s.text))).join('')}</table>`
          + (shown.length ? `<p style="margin:18px 0 6px;font-weight:600">Inspections not done (${n.needs.length})</p>
             <ul style="margin:0;padding-left:18px">${shown.map((x) => `<li style="margin:0 0 8px"><strong>${escHtml(x.place)}</strong><br>${escHtml(x.text)}</li>`).join('')}</ul>` : '')
          + (more > 0 ? `<p style="margin:0">And ${more} more, in the attached report.</p>` : '')
          + `<p style="margin:18px 0 0">The attached report lists every move-out: the unit and its type, how long the tenant stayed, whether it was an eviction, and the inspection and who has it.</p>`,
        { label: 'Open the move-outs', href: url },
        `As of ${escHtml(n.asOf)}. Sent by the portal on the 5th of each month, or the Monday after a weekend, to whoever holds the Move-out report job (Permissions › Jobs).`,
        'compliance',
      ),
    };
  },
  /** The weekly security check's result, to whoever holds the Overseer job (lib/security-check). */
  securityCheck: (said: { ok: boolean; subject: string; heading: string; lines: string[] }, url: string) => ({
    subject: said.subject,
    html: shell(
      escHtml(said.heading),
      said.ok
        ? `<p style="margin:0">${escHtml(said.lines[0] ?? '')}</p>`
        : `<p style="margin:0 0 12px">The portal's weekly check of its own security rules found:</p>
           <ul style="margin:0;padding-left:18px">${said.lines.map((l) => `<li style="margin:0 0 8px">${escHtml(l)}</li>`).join('')}</ul>
           <p style="margin:12px 0 0">Home shows this to everyone who manages permissions until a run passes.
           scripts/sql/check-security.sql says what each rule means.</p>`,
      said.ok ? undefined : { label: 'Open the portal', href: url },
      'Sent every Monday morning by the portal itself, to whoever holds the Overseer job (Permissions › Jobs).',
      'admin',
    ),
  }),

  /** The morning Collections Performance run, when it needs a look (lib/collections-dashboard-notify). */
  /** The scheduled leasing inbox read failed (owner, Dec 15 2026): once a day, to whoever holds the Overseer job. */
  leasingInboxFailed: (n: { day: string; error: string }, url: string) => ({
    subject: `Leasing: the inbox couldn’t be read on ${n.day}`,
    html: shell(
      'The leasing inbox couldn’t be read',
      `<p style="margin:0 0 10px">The five-minute read of the leasing inbox failed, so no new Zillow leads came in, and the automatic replies and the inbox reading are waiting for a read that works.</p>`
        + `<p style="margin:0 0 10px"><strong>What it said:</strong> ${escHtml(n.error)}</p>`
        + '<p style="margin:0">It tries again every five minutes on its own. Leasing setup shows each read; fix what it says, or press Read the inbox now there to try at once.</p>',
      { label: 'Open Leasing setup', href: url },
      'Sent once a day while the read fails, to whoever holds the Overseer job (Permissions › Jobs).',
      'leasing',
    ),
  }),

  /** Inventory's weekly run (docs/inventory-plan.md 3.4): ready to look at and post, or posted by itself. */
  inventoryRun: (n: { subject: string; heading: string; lines: string[] }, url: string) => ({
    subject: n.subject,
    html: shell(
      escHtml(n.heading),
      `<ul style="margin:0;padding-left:18px">${n.lines.map((l) => `<li style="margin:0 0 8px">${escHtml(l)}</li>`).join('')}</ul>`,
      { label: 'Open Inventory billing', href: url },
      'Sent by the portal each Monday after it prepares the week’s run, to whoever holds the Inventory lead job (Permissions › Jobs).',
      'inventory',
    ),
  }),

  collectionsDashboard: (n: { subject: string; heading: string; intro: string; groups: { title: string; lines: string[] }[] }, url: string) => ({
    subject: n.subject,
    html: shell(
      escHtml(n.heading),
      `<p style="margin:0 0 12px">${escHtml(n.intro)}</p>`
        + n.groups.map((g) => `<p style="margin:12px 0 6px;font-weight:600">${escHtml(g.title)}</p>
           <ul style="margin:0;padding-left:18px">${g.lines.map((l) => `<li style="margin:0 0 8px">${escHtml(l)}</li>`).join('')}</ul>`).join(''),
      { label: 'Open Collections performance', href: url },
      'Sent by the portal after its morning run, only when something needs a look, to whoever holds the Overseer job (Permissions › Jobs).',
      'collections',
    ),
  }),

  /** Something went wrong somewhere in the portal (lib/notify/overseer-watch). */
  overseerTrouble: (n: { subject: string; heading: string; intro: string; groups: { title: string; lines: string[] }[] }, url: string) => ({
    subject: n.subject,
    html: shell(
      escHtml(n.heading),
      `<p style="margin:0 0 12px">${escHtml(n.intro)}</p>`
        + n.groups.map((g) => `<p style="margin:12px 0 6px;font-weight:600">${escHtml(g.title)}</p>
           <ul style="margin:0;padding-left:18px">${g.lines.map((l) => `<li style="margin:0 0 8px">${escHtml(l)}</li>`).join('')}</ul>`).join(''),
      { label: 'Open the portal', href: url },
      'Sent by the portal when something goes wrong, to whoever holds the Overseer job (Permissions › Jobs). It looks every half hour and tells each thing once.',
    ),
  }),

  /** A repair taken by phone after hours that could not be made a work order by itself (lib/phone-watch). */
  phoneRepair: (r: { caller_name: string | null; callback_number: string | null; street_address: string; city: string | null; unit: string | null;
    problem: string; location_in_unit: string | null; permission_to_enter: string | null }, why: string) => ({
    subject: `Repair needs a work order: ${[r.street_address, r.unit].filter(Boolean).join(', ')}`,
    html: shell(
      'This repair needs a work order',
      `<p style="margin:0 0 12px">${escHtml(ALL_PM_NOTE)}</p>
       <p style="margin:0 0 12px">The phone receptionist took this repair, but no work order was made: ${escHtml(why)}</p>
       <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
         ${row('Address', escHtml([r.street_address, r.unit ? `Apt ${r.unit}` : '', r.city].filter(Boolean).join(', ')))}
         ${row('Problem', escHtml(r.problem))}${row('Where', escHtml(r.location_in_unit ?? ''))}
         ${row('Caller', escHtml(r.caller_name ?? ''))}${row('Phone', escHtml(phoneWords(r.callback_number)))}
         ${row('May enter', escHtml(r.permission_to_enter || 'Not given'))}
       </table>`,
    ),
  }),

  /** What a resident asked the receptionist for, to the email on file (lib/phone-sends). */
  phoneSend: (s: Sent) => {
    const hello = `<p style="margin:0 0 12px">Hello${s.resident.firstName ? ` ${escHtml(s.resident.firstName)}` : ''},</p>`;
    const end = '<p style="margin:12px 0 0">Questions? Reply to this email, or call us at 860-256-8000. If you did not ask for this, someone else in your home may have, or you can ignore it.</p>';
    const li = (t: string) => `<li style="margin:0 0 4px">${t}</li>`;
    const part = (t: string, steps: string[], ordered = true) => `<p style="margin:14px 0 4px;font-weight:600;color:#240c04">${t}</p><${ordered ? 'ol' : 'ul'} style="margin:0;padding-left:20px">${steps.map(li).join('')}</${ordered ? 'ol' : 'ul'}>`;
    const app = s.app;
    // Fees: Nova's own for cards (owner); CashPay's from Zego's resident help, Flex's from Flex's (both read Jan 1 2027).
    const pay = part('In the app or online', [
      'Get the free <b>rmResident</b> app from Google Play or the App Store.',
      app ? `Company code: <b>${escHtml(app.code)}</b>. Community: <b>${escHtml(app.community)}</b>.` : 'Ask us for your company code and community.',
      app ? `New to it? Tap Sign Up. Your account number is <b>${escHtml(app.account)}</b> and your TWA ID is <b>${escHtml(app.twaId)}</b>. Use this same email address, then open the email you get to set your password.` : 'New to it? Tap Sign Up with your account number. Ask us for it.',
      'Choose to make a payment, then the amount and how to pay. You see any fee before you confirm.',
      ...(app ? [`On a computer, do the same at <a href="https://${escHtml(app.code)}.twa.rentmanager.com">${escHtml(app.code)}.twa.rentmanager.com</a>.`] : []),
      'Bank account (ACH): free. Credit card: 3.09%. Debit card: $7.12.'])
      + part('With cash, at a store (CashPay)', [
        'Reply to this email and ask for your CashPay number. It is not the same as your account number.',
        'Find a store near you, such as Walmart, at <a href="https://www.paylease.com/cashpay/locations">paylease.com/cashpay/locations</a>.',
        'Tell the clerk you are paying a bill to <b>PayLease</b> through <b>CheckFreePay</b>. Not MoneyGram, and not the building\u2019s name. There is no PIN.',
        'Give them your CashPay number and the cash. There is a $4.00 fee each time. One payment can be up to $6,500.',
        'Keep the receipt.'])
      + part('Check or money order', ['Free. Bring it to 36 Forest Street, Hartford, Monday to Friday, 9 AM to 5 PM. We don\u2019t take cash at the office or by mail.'], false)
      + part('Split your rent in two (Flex)', [
        'Sign up in the Flex app or at <a href="https://getflex.com">getflex.com</a>. Flex decides if you are approved.',
        'You pay Flex the first part when rent is due. Flex sends us the full rent, and you pay Flex the rest later in the month.',
        'Flex charges its own fees: $5.99 a month, 0.6% of your rent, and up to 3% of the part you pay later. A credit card adds 2.5%. Flex can change these; the app shows yours.']);
    // Section 8 money on the ledger is the housing program's to pay, so it is never called the tenant's (owner's collections rule).
    const housing = s.housingCents ?? 0, b = (s.balanceCents ?? 0) - housing;
    const body = s.kind === 'statement'
      ? `<p style="margin:0 0 12px">${b > 0 ? `Your balance today is <b>${fmtMoney(b / 100)}</b>.` : b < 0 ? `You have a credit of <b>${fmtMoney(-b / 100)}</b>.` : 'Your balance today is <b>$0.00</b>.'}${housing > 0 ? ` That is your own part. The attached statement also shows ${fmtMoney(housing / 100)} that the housing program still has to pay.` : ''} Your full statement is attached.</p><p style="margin:0">Ways to pay:</p>${pay}`
      : s.kind === 'lease' ? '<p style="margin:0">The lease we have on file for you is attached.</p>'
      : s.kind === 'apartments' ? `<p style="margin:0 0 6px">These are open now, as you asked on the phone:</p><ul style="margin:0;padding-left:18px">${(s.homes ?? []).map((h) => li(escHtml(h))).join('')}</ul><p style="margin:12px 0 0">${s.applyUrl ? `To apply: <a href="${escHtml(s.applyUrl)}">${escHtml(s.applyUrl)}</a>. ` : ''}To see one, call us. Openings change daily, and nothing is held until an application is approved.</p>`
      : s.kind === 'payment_options' ? `<p style="margin:0">Here is how to pay your rent, step by step.</p>${pay}`
      : s.repairs?.length ? `<p style="margin:0 0 6px">Your open repairs:</p><ul style="margin:0;padding-left:18px">${s.repairs.map((r) => `<li>${escHtml(r.what)}: work order ${r.number}, opened ${escHtml(fmtDate(r.opened))}: ${escHtml(r.status)}</li>`).join('')}</ul>`
      : '<p style="margin:0">We have no open repairs for your apartment. If something needs fixing, call us and we will record it.</p>';
    const title = { statement: 'Your account statement', lease: 'Your lease', repairs: 'Your repairs', payment_options: 'Ways to pay your rent', apartments: 'Open apartments' }[s.kind];
    return { subject: `${title} - Nova Management`, html: shell(title, hello + body + end) };
  },
  /** The same, when it could not be sent by itself. */
  phoneSendPerson: (r: SendRequest, why: string) => ({
    subject: `Resident asked for a ${SEND_WORDS[r.what]}: ${[r.street_address, r.unit].filter(Boolean).join(', ')}`,
    html: shell('A resident is waiting for something', `<p style="margin:0 0 12px">${escHtml(ALL_PM_NOTE)}</p>
       <p style="margin:0 0 12px">They asked the phone receptionist for a ${escHtml(SEND_WORDS[r.what])}, and it was not sent: ${escHtml(why)} Check who you are speaking with before sharing anything.</p>
       <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
         ${row('Address', escHtml([r.street_address, r.unit ? `Apt ${r.unit}` : '', r.city].filter(Boolean).join(', ')))}${row('Caller', escHtml(r.caller_name ?? ''))}${row('Phone', escHtml(phoneWords(r.callback_number)))}
       </table>`),
  }),

  /** Callers nobody has got back to, only when there are some (lib/phone-unreturned). */
  unreturnedCallers: (people: Waiting[], slow: Array<{ queue: string; answered: number; total: number }>, today: string) => {
    const when = (t: string) => (todayNY(new Date(t)) === today ? fmtTime(t) : fmtDateTime(t));
    const cell = (v: string) => `<td style="padding:6px 10px 6px 0;border-bottom:1px solid #e5e5e5;vertical-align:top">${v}</td>`;
    const head = (v: string) => `<th align="left" style="padding:6px 10px 6px 0;border-bottom:1px solid #bbb">${v}</th>`;
    const never = people.filter((p) => !p.reached).length;
    return {
      subject: `Callers still waiting - ${dayWords(today, { year: false })}`,
      html: shell(
        'Callers still waiting',
        `<p style="margin:0 0 12px">You get this because you follow up on callers nobody has got back to. It only comes when somebody is waiting.</p>
         <p style="margin:0 0 12px">${plural(people.length, 'person has', 'people have')} called two or more times without an answer. ${never} of them ${never === 1 ? 'has' : 'have'} not reached anyone at all.</p>
         ${slow.map((q) => `<p style="margin:0 0 6px">${escHtml(q.queue)}: ${q.answered} of ${q.total} calls answered today.</p>`).join('')}
         <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px">
           <tr>${['Name', 'Phone', 'Unanswered calls', 'Tried to reach', 'Last reached someone'].map(head).join('')}</tr>
           ${people.map((p) => `<tr>${[escHtml(p.name || 'Not shown'), escHtml(phoneWords(p.phone)), escHtml(`${p.calls.length}: ${p.calls.map(when).join(', ')}`), escHtml(p.queues.join(', ') || 'Not shown'), escHtml(p.reached ? when(p.reached) : 'Nobody yet')].map(cell).join('')}</tr>`).join('')}
         </table>
         <p style="margin:12px 0 0">Callbacks from a personal cell phone don't show in Telebroad, so some of these may already be handled.</p>`,
      ),
    };
  },

  /** A voicemail left for All PM, to the whole group at once (lib/phone-watch). */
  allPmVoicemail: (v: { name: string; phone: string; at: Date; html: string | null; text: string | null }, attached: boolean) => ({
    subject: `All PM voicemail from ${[v.name, v.phone].filter(Boolean).join(' ') || 'an unknown number'} - one person please call back`,
    html: shell(
      'New All PM voicemail',
      `<p style="margin:0 0 12px;font-weight:600">${escHtml(ALL_PM_NOTE)}</p>
       <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
         ${row('Caller', escHtml(v.name))}${row('Phone', escHtml(v.phone || 'Not shown'))}${row('Left', escHtml(fmtDateTime(v.at.toISOString())))}
         ${row('Message', escHtml(voicemailTranscript(v)))}
       </table>
       <p style="margin:12px 0 0">${attached ? 'The recording is attached.' : 'Listen to it in mailbox 302 in Telebroad.'}</p>`,
    ),
  }),

  invite: (name: string | null, url: string, invitedBy: string | null, payroll = false) => ({
    subject: 'Your access to the Nova Management portal',
    html: shell(
      'You have been given access',
      `<p style="margin:0 0 12px">${name ? `Hello ${name},` : 'Hello,'}</p>
       <p style="margin:0">${invitedBy ? `${invitedBy} has` : 'You have been'} set you up with
       access to ${payroll ? 'the payroll side of the Nova Management portal'
         : 'the Nova Management portal, where Nova\u2019s insurance, payroll, collections and compliance work comes together'}.
       What you can open there is set by whoever manages people.
       Use the button below to choose a password and sign in.</p>`,
      { label: 'Set up my account', href: url },
      'This link works once and expires in fourteen days. If you were not expecting it, ignore it.',
      payroll ? 'payroll' : 'portal'
    ),
  }),

  /**
   * The renewal notice.
   *
   * The old script listed the policy and said "please initiate the renewal
   * process". This says what is due, by when, and what the next two deadlines
   * are — the parts of the process that were previously carried in someone's
   * head.
   */
  renewal: (p: {
    policyNumber: string; policyType: string; carrier: string | null;
    entity: string | null; properties: string[]; premium: string;
    effective: string; expiration: string; daysOut: number;
    brokerage: string | null; contact: string | null; contactEmail: string | null;
    contactPhone: string | null;
    incumbentDue: string; othersDue: string; hurdle: string; url: string;
    kind: 'start' | 'incumbent_due' | 'others_due';
    /** Set when the policy is still a draft: what its record is missing. */
    draftMissing?: string[] | null;
  }) => {
    const heading = p.kind === 'start' ? 'Time to shop this renewal'
      : p.kind === 'incumbent_due' ? 'The incumbent quote is due'
      : 'Other brokers must answer';

    const lead = p.kind === 'start'
      ? `<strong>${p.policyNumber}</strong> expires in ${p.daysOut} days. Ask
         ${p.contact ?? 'the broker'} to shop it now.`
      : p.kind === 'incumbent_due'
      ? `The incumbent's best quote on <strong>${p.policyNumber}</strong> is due today.
         Once it is in, ask for the market list and loss runs and put it to two other
         brokers.`
      : `<strong>${p.policyNumber}</strong> expires in ${p.daysOut} days. The other brokers
         owe an answer today, then the incumbent gets the chance to match the best price.`;

    /* An unfinished policy expires on the same day a finished one does. The
       reminder says so rather than presenting half a record as the whole. */
    const draftNote = p.draftMissing ? `
      <div style="margin:0 0 16px;padding:12px 14px;background:#fdf6e7;
        border:1px solid #e8d9ae;border-radius:8px;font-size:13px;line-height:1.55;
        color:#5a4412">
        <strong>This policy isn&rsquo;t finished in the portal.</strong>
        ${p.draftMissing.length
          ? `Still missing: ${p.draftMissing.join(', ')}. `
          : ''}The figures below are what was imported — check them against the
        policy itself before quoting from them.
      </div>` : '';

    return {
      subject: `${heading} — ${p.policyNumber} (${p.policyType})`,
      html: shell(heading,
        `${draftNote}<p style="margin:0 0 16px">${lead}</p>
         <table style="border-collapse:collapse;width:100%;border:1px solid #e8e3da;
           border-radius:8px;overflow:hidden">
           ${row('Policy', p.policyNumber)}
           ${row('Type', p.policyType)}
           ${row('Carrier', p.carrier)}
           ${row('Entity', p.entity)}
           ${row('Property', p.properties.join(', '))}
           ${row('Premium', p.premium)}
           ${row('Term', `${p.effective} &ndash; ${p.expiration}`)}
           ${row('Brokerage', p.brokerage)}
           ${row('Contact', [p.contact, p.contactEmail, p.contactPhone]
                  .filter(Boolean).join(' &middot; '))}
         </table>

         <div style="margin:18px 0 0;padding:14px 16px;background:#faf8f4;
           border:1px solid #e8e3da;border-radius:8px">
           <div style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;
             color:#7d6f66;font-weight:700;margin-bottom:8px">What happens next</div>
           <table style="border-collapse:collapse;width:100%;font-size:13px;color:#4a352b">
             <tr><td style="padding:3px 0">Incumbent's best quote due</td>
                 <td style="padding:3px 0;text-align:right;font-weight:600">
                   ${p.incumbentDue}</td></tr>
             <tr><td style="padding:3px 0">Other brokers answer by</td>
                 <td style="padding:3px 0;text-align:right;font-weight:600">
                   ${p.othersDue}</td></tr>
             <tr><td style="padding:3px 0">Policy expires</td>
                 <td style="padding:3px 0;text-align:right;font-weight:600">
                   ${p.expiration}</td></tr>
           </table>
           <p style="margin:10px 0 0;font-size:12px;color:#7d6f66">
             A challenger has to come in ${p.hurdle} cheaper before we would move from the
             incumbent, on equivalent or broader cover with Nova Realty Management named as
             additional insured.
           </p>
         </div>`,
        { label: 'Open the renewal', href: p.url },
        'Sent by the Nova portal (Insurance). Recipients and timing are set on the '
        + 'Renewals page.', 'insurance'),
    };
  },

  /**
   * The notices still outstanding, grouped by how close the date is.
   *
   * One email a day at most, whatever is pressing in it. The ladder is in
   * business days, so "3 days left" means three days the office is open.
   */
  noticeDigest: (p: {
    items: {
      noticeId: string; policyId: string; policyNumber: string;
      policyType: string | null; kindLabel: string; property: string | null;
      deadline: string | null; effective: string | null;
      businessDays: number | null; heading: string; summary: string | null;
      source: string | null;
    }[];
    url: string;
  }) => {
    const fmtDay = (d: string | null) => d
      ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US',
          { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
      : '—';

    const late = p.items.filter((i) => (i.businessDays ?? 0) < 0);
    const now = p.items.filter((i) => i.businessDays === 0);
    const soon = p.items.filter((i) => (i.businessDays ?? 0) > 0);

    const heading = late.length
      ? `${late.length} notice${late.length === 1 ? '' : 's'} overdue`
      : now.length
        ? `${now.length} notice${now.length === 1 ? '' : 's'} due today`
        : `${p.items.length} notice${p.items.length === 1 ? '' : 's'} to answer`;

    const card = (i: typeof p.items[number], tone: 'stop' | 'warn' | 'mute') => {
      const colour = tone === 'stop' ? '#a1330c' : tone === 'warn' ? '#8a5a00' : '#7d6f66';
      const wash = tone === 'stop' ? '#fbe6de' : tone === 'warn' ? '#fbeed6' : '#faf8f4';
      return `
      <table width="100%" cellpadding="0" cellspacing="0"
        style="border:1px solid #e8e3da;border-left:3px solid ${colour};
        border-radius:7px;margin:0 0 10px;background:${wash}">
        <tr><td style="padding:11px 13px">
          <div style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;
            font-weight:700;color:${colour}">${i.heading}</div>
          <div style="font-size:14px;color:#241408;margin-top:3px">
            <strong>${i.policyNumber}</strong>${i.policyType ? ` · ${i.policyType}` : ''}
            — ${i.kindLabel.toLowerCase()}
          </div>
          ${i.property ? `<div style="font-size:12.5px;color:#4a352b">${i.property}</div>` : ''}
          <div style="font-size:12px;color:#7d6f66;margin-top:4px">
            answer by ${fmtDay(i.deadline)}${
              i.effective && i.effective !== i.deadline
                ? ` — worked to ${fmtDay(i.effective)}, the last working day before it`
                : ''}${i.source ? ` · from ${i.source}` : ''}
          </div>
          ${i.summary ? `<div style="font-size:12.5px;color:#4a352b;margin-top:6px">${
            i.summary}</div>` : ''}
        </td></tr>
      </table>`;
    };

    const section = (title: string, rows: string) => rows
      ? `<div style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;
          color:#7d6f66;font-weight:700;margin:16px 0 8px">${title}</div>${rows}`
      : '';

    return {
      subject: `${heading} — Nova insurance`,
      html: shell(heading,
        `<p style="margin:0 0 4px">
           These are the letters with a date on them that nobody has closed out.
           The countdown is in business days.
         </p>
         ${section('Overdue', late.map((i) => card(i, 'stop')).join(''))}
         ${section('Today', now.map((i) => card(i, 'stop')).join(''))}
         ${section('Coming up', soon.map((i) =>
             card(i, (i.businessDays ?? 99) <= 3 ? 'stop' : 'warn')).join(''))}`,
        { label: 'Open the portal', href: p.url },
        'Closing a notice in the portal stops these. Sent by the Nova portal '
        + 'on the same schedule as the renewal reminders.', 'insurance'),
    };
  },

  /**
   * The time-card exceptions for one payroll, to the person who fixes them in
   * Fingercheck. One line each: who, which day, what is wrong, what to fix.
   */
  exceptionsReview: (p: {
    period: string; url: string; test: boolean; to: string;
    groups: { title: string; fix: string; flags: { who: string; date: string | null; detail: string; still: boolean;
      /** Why the office reopened it, when it did: written to the reviewer. */
      office?: string | null }[] }[];
    /** Employees whose gas, position, department and properties she confirms. */
    rowsToConfirm?: number;
  }) => {
    const usDay = (d: string | null) => dayWords(d, { weekday: true });
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const total = p.groups.reduce((t, g) => t + g.flags.length, 0);
    const heading = `${total} time-card exception${total === 1 ? '' : 's'} to review`;
    const groups = p.groups.map((g) => `
      <div style="margin:18px 0 6px;font-size:13px;font-weight:700;color:#240c04">${esc(g.title)}
        <span style="font-weight:400;color:#7d6f66">· ${g.flags.length}</span></div>
      <div style="margin:0 0 6px;font-size:12px;color:#7d6f66">Fix in Fingercheck: ${esc(g.fix)}</div>
      <table style="border-collapse:collapse;width:100%;font-size:12.5px;color:#241408">
        ${g.flags.map((f) => `<tr>
          <td style="border-bottom:1px solid #f1ede6;padding:5px 6px;white-space:nowrap;vertical-align:top">${esc(f.who)}</td>
          <td style="border-bottom:1px solid #f1ede6;padding:5px 6px;white-space:nowrap;vertical-align:top">${esc(usDay(f.date))}</td>
          <td style="border-bottom:1px solid #f1ede6;padding:5px 6px">${esc(f.detail)}${f.still
            ? ' <strong style="color:#a1330c">— marked fixed but still present</strong>' : ''}${f.office
            ? `<div style="margin-top:3px;color:#5a4412"><strong>Reopened by the office:</strong> “${esc(f.office)}”</div>` : ''}</td>
        </tr>`).join('')}
      </table>`).join('');
    return {
      subject: `${p.test ? '[TEST] ' : ''}Payroll ${p.period}: ${heading}`,
      html: shell(heading,
        `${p.test ? `<div style="margin:0 0 14px;padding:10px 12px;background:#fdf6e7;border:1px solid #e8d9ae;
           border-radius:8px;font-size:12.5px;color:#5a4412">A test: this is what the reviewer would get. It went
           only to ${esc(p.to)}.</div>` : ''}
         <p style="margin:0 0 4px">Payroll for <strong>${esc(p.period)}</strong>. Please fix these in Fingercheck,
         then mark each one on the review page — <em>Fixed</em>, or <em>Not an error</em> with a note saying why.
         Nothing to press at the end: the list empties as you work.</p>
         ${p.rowsToConfirm ? `<p style="margin:10px 0 0">Also on the review page: confirm gas, position, department and
         properties for <strong>${p.rowsToConfirm} employee${p.rowsToConfirm === 1 ? '' : 's'}</strong> paid this period —
         <em>Correct</em>, or <em>Needs change</em> with a note.</p>` : ''}
         ${groups}`,
        { label: 'Open the review page', href: p.url },
        'Anything already reviewed is left out. Sent by the Nova portal when an administrator asked.', 'payroll'),
    };
  },

  /**
   * The payroll put in front of the approver for approval: the figures in the email, and a link
   * to the whole run — what each location is billed, what is worth a second look, and
   * one button to approve it.
   */
  payrollApproval: (p: { name: string | null; period: string; url: string; checkDate: string | null;
    /** The run in the portal, for an approver who also has a Nova login. */
    runUrl?: string | null;
    source: 'estimate' | 'register' | 'checks';
    rows: { label: string; indent?: boolean; amount: number | null }[] }) => {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    // The portal's one money format (brackets for a negative), as on every page.
    const money = (n: number | null) => fmtMoney(n);
    const table = `<table style="border-collapse:collapse;width:100%;font-size:13px;color:#241408;margin:14px 0 0">
      ${p.rows.map((r) => `<tr>
        <td style="border-bottom:1px solid #f1ede6;padding:6px 6px;${r.indent ? 'padding-left:22px;color:#6b584c' : 'font-weight:600'}">${esc(r.label)}</td>
        <td style="border-bottom:1px solid #f1ede6;padding:6px 6px;text-align:right;white-space:nowrap;${r.indent ? 'color:#6b584c' : 'font-weight:600'}">${money(r.amount)}</td>
      </tr>`).join('')}
    </table>`;
    const how = p.source === 'checks' ? 'These are final: read from the checks Fingercheck processed.'
      : p.source === 'register' ? 'These are exact, from Fingercheck’s Preview register — the payroll has not been processed yet.'
      : 'These are estimated from the time cards: Fingercheck has not priced the payroll yet.';
    return {
      subject: `Payroll ${p.period} is ready for your approval`,
      html: shell('Payroll for your approval',
        `<p style="margin:0 0 4px">${p.name ? `Hi ${esc(p.name)},` : 'Hi,'}</p>
         <p style="margin:0">Payroll for <strong>${esc(p.period)}</strong>`
         + `${p.checkDate ? `, check date ${esc(p.checkDate)}` : ''}. ${how}</p>
         ${table}
         <p style="margin:16px 0 0">The link below opens the whole run: every location’s back-charge, the
         property-by-property detail, anything worth a second look, and how the time cards were checked.
         Approve it there, or send a question back instead.</p>`
         + (p.runUrl ? `<p style="margin:12px 0 0">With your Nova login you can also open
         <a href="${p.runUrl}" style="color:#8a6a22">the run in the portal</a>: every figure behind it, and the time-card review.</p>` : ''),
        { label: 'Open the payroll and approve it', href: p.url },
        'The link is yours alone and works until this payroll is approved. If the figures change before you '
          + 'answer, it stops and the office sends a fresh one.', 'payroll'),
    };
  },

  /** The commission run, summed up for the approver: nothing to approve (lib/payroll-commission-summary). */
  commissionSummary: (p: { name: string | null; period: string; checkDate: string | null;
    rows: { label: string; indent?: boolean; cents: number | null }[];
    portfolios: { label: string; lines: number; paidCents: number; chargedCents: number; madeCents: number }[];
    mix: { label: string; count: number; billedCents: number }[];
    agents: { name: string; cents: number }[]; byCheck: { name: string; cents: number }[]; notes: string[] }) => {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const money = (c: number | null) => (c == null ? fmtMoney(null) : fmtMoney(c / 100));
    const cell = 'border-bottom:1px solid #f1ede6;padding:6px 6px';
    const table = (rows: string) => `<table style="border-collapse:collapse;width:100%;font-size:13px;color:#241408;margin:14px 0 0">${rows}</table>`;
    const head = (a: string, b: string, c?: string) => `<tr><td style="${cell};color:#6b584c;font-size:12px">${a}</td>`
      + `${c != null ? `<td style="${cell};color:#6b584c;font-size:12px;text-align:right">${c}</td>` : ''}`
      + `<td style="${cell};color:#6b584c;font-size:12px;text-align:right">${b}</td></tr>`;
    const figures = table(p.rows.map((r) => `<tr>
        <td style="${cell};${r.indent ? 'padding-left:22px;color:#6b584c' : 'font-weight:600'}">${esc(r.label)}</td>
        <td style="${cell};text-align:right;white-space:nowrap;${r.indent ? 'color:#6b584c' : 'font-weight:600'}">${money(r.cents)}</td>
      </tr>`).join(''));
    const num = `${cell};text-align:right;white-space:nowrap`;
    const portfolios = p.portfolios.length ? table(`<tr><td style="${cell};color:#6b584c;font-size:12px">Portfolio</td>`
      + ['Lines', 'Paid', 'Charged', 'Nova made'].map((h) => `<td style="${cell};color:#6b584c;font-size:12px;text-align:right">${h}</td>`).join('') + '</tr>'
      + p.portfolios.map((x) => `<tr><td style="${cell}">${esc(x.label)}</td><td style="${num}">${x.lines}</td>`
        + `<td style="${num}">${money(x.paidCents)}</td><td style="${num}">${money(x.chargedCents)}</td>`
        + `<td style="${num};font-weight:600">${money(x.madeCents)}</td></tr>`).join('')) : '';
    const mix = table(head('Leases', 'Billed', 'Lines') + p.mix.map((m) => `<tr><td style="${cell}">${esc(m.label)}</td>`
      + `<td style="${cell};text-align:right">${m.count}</td><td style="${cell};text-align:right;white-space:nowrap">${money(m.billedCents)}</td></tr>`).join(''));
    const people = (list: { name: string; cents: number }[], title: string) => list.length ? table(head(title, 'Paid')
      + list.map((a) => `<tr><td style="${cell}">${esc(a.name)}</td><td style="${cell};text-align:right;white-space:nowrap">${money(a.cents)}</td></tr>`).join('')) : '';
    return {
      subject: `Commission ${p.period}: summary`,
      html: shell('Commission summary',
        `<p style="margin:0 0 4px">${p.name ? `Hi ${esc(p.name)},` : 'Hi,'}</p>
         <p style="margin:0">Commission for <strong>${esc(p.period)}</strong>${p.checkDate ? `, check date ${esc(p.checkDate)}` : ''}.
         There is nothing to approve: this is what it came to.</p>
         ${figures}${portfolios}${mix}${people(p.agents, 'Agents')}${people(p.byCheck, 'Paid by check, not on payroll')}
         ${p.notes.length ? `<p style="margin:16px 0 0;color:#6b584c">${p.notes.map(esc).join('<br>')}</p>` : ''}`,
        undefined,
        'Sent by the Nova portal from the commission run. Every line, and how each was checked against Rent Manager, is kept with the run.',
        'payroll'),
    };
  },

  /** The approver has answered: what he said, for the office. */
  payrollApprovalAnswered: (p: { who: string; period: string; approved: boolean; note: string | null; url: string }) => {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const heading = p.approved ? `${esc(p.who)} approved payroll ${esc(p.period)}`
      : `${esc(p.who)} has a question on payroll ${esc(p.period)}`;
    return {
      subject: p.approved ? `Payroll ${p.period}: approved by ${p.who}`
        : `Payroll ${p.period}: ${p.who} sent a question back`,
      html: shell(heading,
        `<p style="margin:0">${p.approved
          ? 'The run is recorded as approved and Step 8 is open: Complete Payroll in Fingercheck.'
          : 'Nothing is recorded as approved. The run waits where it was.'}</p>
         ${p.note ? `<p style="margin:12px 0 0;padding:10px 12px;background:#faf7f2;border:1px solid #ece5da;
           border-radius:8px;white-space:pre-wrap">${esc(p.note)}</p>` : ''}`,
        { label: 'Open the run', href: p.url },
        'Sent by the Nova portal when the approval link was answered.', 'payroll'),
    };
  },

  /**
   * The processed payroll against what the approver approved (owner, Nov 24 2026): each portfolio approved,
   * final and the change, the bills that moved, and why — the reasons the run itself gives (Step 8).
   */
  payrollFinalChanges: (p: { name: string | null; period: string; checkDate: string | null; approvedOn: string | null;
    rows: { label: string; indent?: boolean; approved: number | null; final: number; diff: number | null }[];
    reasons: string[]; url: string }) => {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const money = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const cell = 'border-bottom:1px solid #f1ede6;padding:6px 6px';
    const num = `${cell};text-align:right;white-space:nowrap`;
    /* Laid out as his approval email was (owner, Nov 24 2026): totals in bold, each bill indented under its back-charge. */
    const rows = p.rows.map((r) => {
      const tone = r.indent ? ';color:#6b584c' : ';font-weight:600';
      const moved = r.diff != null && Math.round(r.diff * 100) !== 0;
      return `<tr>
        <td style="${cell}${tone}${r.indent ? ';padding-left:22px' : ''}">${esc(r.label)}</td>
        <td style="${num}${tone}">${r.approved == null ? 'Not kept' : money(r.approved)}</td>
        <td style="${num}${tone}">${money(r.final)}</td>
        <td style="${num}${moved ? ';font-weight:600' : ';color:#6b584c'}">${r.diff == null ? '' : moved ? money(r.diff) : 'None'}</td></tr>`;
    }).join('');
    const table = `<table style="border-collapse:collapse;width:100%;font-size:13px;color:#241408;margin:14px 0 0">
      <tr><th style="${cell};text-align:left;color:#6b584c;font-weight:600"></th><th style="${num};color:#6b584c;font-weight:600">Approved</th>
        <th style="${num};color:#6b584c;font-weight:600">Final</th><th style="${num};color:#6b584c;font-weight:600">Change</th></tr>
      ${rows}
    </table>`;
    const why = p.reasons.length
      ? `<p style="margin:16px 0 4px;font-weight:600">Why it changed</p><ul style="margin:0;padding-left:18px">${p.reasons.map((r) => `<li style="margin:0 0 4px">${esc(r)}</li>`).join('')}</ul>`
      : `<p style="margin:16px 0 0">The run gives no single reason for it: the full comparison is on Step 8 of the run.</p>`;
    return {
      subject: `Payroll ${p.period}: the final figures changed from what you approved`,
      html: shell('The final payroll differs from what you approved',
        `<p style="margin:0 0 4px">${p.name ? `Hi ${esc(p.name)},` : 'Hi,'}</p>
         <p style="margin:0">Payroll for <strong>${esc(p.period)}</strong> is processed in Fingercheck${p.checkDate ? `, check date ${esc(p.checkDate)}` : ''}.
         The figures you approved${p.approvedOn ? ` on ${esc(p.approvedOn)}` : ''} came from the Preview register; these are the final ones, from the processed checks.</p>
         ${table}${why}`,
        { label: 'Open the run', href: p.url },
        'Sent once by the Nova portal when the processed checks differ from the approved figures. Nothing to approve again.', 'payroll'),
    };
  },

  /** A short notice from the payroll run, with a link to it. */
  notice: (subject: string, text: string, url: string) => ({
    subject,
    html: shell(subject.replace(/^Payroll [^:]*: /, ''),
      `<p style="margin:0;white-space:pre-wrap">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`,
      { label: 'Open the run', href: url },
      'Sent by the Nova portal. Each kind of notice can be turned off on Payroll setup.', 'payroll'),
  }),

  /** The reviewer is done: what they marked, for the administrator who sent it. */
  reset: (name: string | null, url: string) => ({
    subject: 'Reset your Nova portal password',
    html: shell(
      'Choose a new password',
      `<p style="margin:0 0 12px">${name ? `Hello ${name},` : 'Hello,'}</p>
       <p style="margin:0">Someone asked to reset the password on this account. Use the
       button below to set a new one.</p>`,
      { label: 'Set a new password', href: url },
      'If this was not you, ignore this email and your password stays as it is. The link works once and expires within the hour.'
    ),
  }),
};

/**
 * A finished report from an outside job, sent as it was given: the caller's own
 * HTML and one PDF, with none of the portal's branding added. The SMTP message
 * ID comes back so the caller can record what went out.
 */
export async function sendReportMail(
  to: string[], subject: string, html: string, file: MailFile,
): Promise<{ messageId: string }> {
  const t = getTransport();
  if (!t) throw new Error('Email is not configured yet — no SMTP details are set.');
  const info = await t.sendMail({
    from: `"${FROM_NAME}" <${FROM}>`,
    sender: USER,
    replyTo: FROM,
    to,
    subject,
    html,
    attachments: [{
      filename: file.filename,
      content: Buffer.from(file.content),
      contentType: file.contentType ?? 'application/pdf',
    }],
  });
  return { messageId: info.messageId };
}
