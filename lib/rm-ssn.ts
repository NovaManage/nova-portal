/**
 * The whole SSN from Rent Manager, shared by every module that needs it (Collections' attorney details, Leasing moving a
 * prospect between locations). Rent Manager's Contacts.FederalTaxID is always masked to the last four; the whole number
 * comes only from GET Contacts/{ContactID}/RetrieveUnmaskedSSN (not in Rent Manager's API documentation; API Support,
 * ticket 2762642, Dec 14 2026), and it is written with POST Contacts/{ContactID}/UpdateSSN, a plain string body.
 * The portal never stores, logs or emails the number. Pure.
 */

/** An SSN as it is written (123-45-6789). Rent Manager's masked form (only the last four) stays masked as XXX-XX-1234,
 *  so it is never mistaken for a full one. */
export function fmtSsn(raw: unknown): string | null {
  const t = String(raw ?? '').trim();
  const d = t.replace(/[^0-9]/g, '');
  if (!d) return null;
  if (d.length === 9) return `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
  if (/[xX*•]/.test(t) && d.length <= 4) return `XXX-XX-${d}`;
  return d;
}

/** True when what Rent Manager gave is not the whole SSN (it masked it, or it is short). */
export const ssnMasked = (ssn: string | null) => Boolean(ssn) && !/^\d{3}-\d{2}-\d{4}$/.test(ssn!);

/** The path of Rent Manager's unmasked SSN route for one contact. */
export const unmaskedSsnPath = (contactId: number) => `Contacts/${Number(contactId)}/RetrieveUnmaskedSSN`;
/** The path that writes a contact's SSN. */
export const updateSsnPath = (contactId: number) => `Contacts/${Number(contactId)}/UpdateSSN`;

/** What the unmasked route answers: a bare JSON string ("123-45-6789", or "" when the contact has none; checked
 *  Dec 14 2026). Anything else (an object, a masked value) is not taken as a whole SSN. */
export function unmaskedSsn(data: unknown): string | null {
  const v = typeof data === 'string' ? data
    : data && typeof data === 'object' && typeof (data as any).value === 'string' ? (data as any).value : null;
  const s = fmtSsn(v);
  return s && !ssnMasked(s) ? s : null;
}
