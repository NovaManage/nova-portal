/**
 * The Nova email signature.
 *
 * The same block the office uses in Outlook, rebuilt so the portal can sign a
 * broker email with whoever pressed send rather than with the company name
 * twice. Only the name and the address change; everything else is the firm's,
 * and the direct extension is deliberately left off — a broker replying to a
 * renewal should reach the office, not one desk.
 *
 * Tables and inline styles, because mail clients strip stylesheets.
 */

import { OFFICE_MAILBOX } from '@/lib/office-mailbox';

export type Signer = {
  /** The person sending. Falls back to the company when we do not know them. */
  name: string | null;
  /** Their address, shown in the signature; replies are steered by Reply-To. */
  email: string | null;
};

const COMPANY = 'Nova Realty Management LLC';
const ADDRESS = '400 Rella Blvd Suite 310 Montebello NY 10901';
const MAPS = 'https://maps.google.com/?q=400+Rella+Blvd+Suite+310+Montebello+NY+10901';
const PHONE = '860.256.8000';
const FAX = '860.851.0008';
const WEBSITE = 'www.NovaManage.com';
const FALLBACK_EMAIL = OFFICE_MAILBOX;

/**
 * The mark travels with the message rather than being fetched.
 *
 * Outlook and Gmail both block remote images from an unknown sender by
 * default, which left a hole where the logo goes on the first email a broker
 * ever got from us. The mailer attaches the file under this id; anything that
 * renders the signature outside an email passes its own source instead.
 */
export const SIGNATURE_LOGO_CID = 'novasignature';
export const SIGNATURE_LOGO_URL =
  'https://rmwebpro.rentmanager.com/wp-content/uploads/2023/05/Nova-Logo.-01.png';

const esc = (s: string) => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const nameOf = (s: Signer) => (s.name ?? '').trim() || 'Nova Realty Management';
const emailOf = (s: Signer) => (s.email ?? '').trim() || FALLBACK_EMAIL;

/**
 * The address as the office writes it.
 *
 * Accounts are stored in lower case, but the house signature reads
 * Name@NovaManage.com. Only the display changes — the mailto keeps whatever was
 * typed, and an address on any other domain is left exactly as it is.
 */
function pretty(email: string) {
  const at = email.lastIndexOf('@');
  if (at < 1) return email;
  const local = email.slice(0, at), domain = email.slice(at + 1);
  if (domain.toLowerCase() !== 'novamanage.com') return email;
  return `${local === local.toLowerCase() ? local[0].toUpperCase() + local.slice(1) : local}`
    + '@NovaManage.com';
}

/** The signature as it appears at the bottom of a sent email. */
export function signatureHtml(s: Signer, logo = `cid:${SIGNATURE_LOGO_CID}`): string {
  const name = esc(nameOf(s));
  const address = emailOf(s);
  const email = esc(pretty(address));
  const mailto = esc(address);
  return `
<table border="0" cellpadding="0" cellspacing="0" width="100%" style="font-family: Arial, sans-serif; max-width: 560px;">
  <tr><td style="height: 2px; background: linear-gradient(90deg, #D4AF60, #F0F0F0);"></td></tr>
  <tr><td style="height: 10px;"></td></tr>
</table>
<table cellpadding="0" cellspacing="0" style="border-collapse: collapse; font-family: Arial; line-height: 1.15; color:#000;">
  <tr>
    <td style="vertical-align: middle; padding: 0.01px 14px 0.01px 1px; width: 94px; text-align: center;">
      <img src="${logo}" height="94" width="94" alt="Nova Realty Management"
        style="width:94px; height:94px; vertical-align: middle; border:0;">
    </td>
    <td valign="top" style="padding: 0.01px 0.01px 0.01px 14px; vertical-align:top; border-left: solid 1px #CAA932;">
      <table cellpadding="0" cellspacing="0" style="border-collapse: collapse;">
        <tr>
          <td style="line-height: 1.2; padding: 0.01px; font-family: Arial;">
            <span style="font-weight: bold; font-family: Arial; color: #D4AF60; line-height: 1.2; font-size: 18px;">${name}</span>
            <br>
            <span style="font-weight: bold; font-family: Arial; color: #646464; line-height: 1.6; font-size: 13px;">${COMPANY}</span>
          </td>
        </tr>
        <tr>
          <td style="padding-top: 14px; white-space: nowrap; font-family: Arial;">
            <p style="margin: 0.1px; line-height: 1;">
              <span style="font-size: 11px; color: #212121; white-space: nowrap;">
                <a href="${MAPS}" target="_blank" rel="nofollow noreferrer"
                  style="font-family: Arial; text-decoration: none; color: #212121;">${ADDRESS}</a>
              </span>
            </p>
          </td>
        </tr>
        <tr>
          <td style="padding-top: 7px; white-space: nowrap; font-family: Arial;">
            <p style="margin: 0.1px; line-height: 1;">
              <span style="font-size: 11px; color: #212121; white-space: nowrap;">
                <a href="tel:${PHONE}" target="_blank" rel="nofollow noreferrer"
                  style="font-family: Arial; text-decoration: none; color: #212121;">${PHONE}</a>
                &nbsp;|&nbsp;Fax: ${FAX}
              </span>
            </p>
          </td>
        </tr>
        <tr>
          <td style="padding-top: 3px; white-space: nowrap; font-family: Arial;">
            <p style="margin: 0.1px; line-height: 1;">
              <span style="font-size: 11px; white-space: nowrap;">
                <a href="mailto:${mailto}" target="_blank" rel="nofollow noreferrer"
                  style="font-family: Arial; text-decoration: none; color: #D4AF60;">${email}</a>
                &nbsp;|&nbsp;
                <a href="https://${WEBSITE}" target="_blank" rel="nofollow noreferrer"
                  style="font-family: Arial; text-decoration: none; color: #D4AF60;">${WEBSITE}</a>
              </span>
            </p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`;
}

/** The same thing for the plain-text alternative, which some brokers read. */
export function signatureText(s: Signer): string {
  return [
    nameOf(s),
    COMPANY,
    ADDRESS,
    `${PHONE} | Fax: ${FAX}`,
    `${pretty(emailOf(s))} | ${WEBSITE}`,
  ].join('\n');
}

/** One line for the interface, so the sender can see what will be attached. */
export const signatureSummary = (s: Signer) => `${nameOf(s)} · ${pretty(emailOf(s))}`;
