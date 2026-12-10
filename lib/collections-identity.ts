/**
 * The tenant's SSN and date of birth for the attorney (owner, Dec 10 2026: "I need the SSN and DOB handy
 * on the cases that are on the Return Date stage, we always need to give it to the attorney ... limited
 * to who can see it and not always visible, on a secure and safe way"; then: "I want it to be instant",
 * smaller on the page, and one copy for both).
 *
 * How it is kept safe:
 *   - The portal never stores the numbers. Rent Manager already holds them (the tenant's primary
 *     contact: FederalTaxID and DateOfBirth); they are read from it when the case page opens, kept only
 *     in that page's memory, and not written to the database, the change log, an email or a server log.
 *     The morning read still keeps only whether each is filled in (lib/collections-rm).
 *   - They are read only for someone with Cases › Tenant identity (off unless turned on), and only on an
 *     open legal case at its return date (identityOpen), checked again on the server.
 *   - They stay masked until Show is pressed, and every Show (and Copy both) is recorded on the case's
 *     activity (who and when, never the numbers). Reading them ahead is what makes Show instant.
 *   - On screen they hide again by themselves after a minute, or when the tab is left.
 *   - Rent Manager decides whether it gives the whole SSN: for a login without the right to see it, it
 *     sends only the last four (XXX-XX-1234). The portal shows that as it is and says so (ssnMasked).
 * Pure: the tests check it (npm run test:collections).
 */
import { courtStatus } from '@/lib/collections';

/** Only on an open legal case at its return date, as the owner asked. */
export const identityOpen = (c: { status?: string | null; sent_attorney_on?: string | null; court?: any; closed_on?: string | null } | null | undefined) =>
  Boolean(c && c.status === 'open' && c.sent_attorney_on && !c.closed_on && courtStatus(c.sent_attorney_on, c.court ?? {}, null) === 'Return date');

/** How long the numbers stay on screen before they hide again. */
export const SHOW_SECONDS = 60;

/** An SSN as the attorney writes it (123-45-6789). Rent Manager's masked form (only the last four, for a
 *  login not allowed the whole number) stays masked as XXX-XX-1234, so it is never mistaken for a full one. */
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

/** Both together, for one paste into the email to the attorney. */
export function identityText(name: string, got: { ssn: string | null; dob: string | null }): string {
  return [name, `SSN: ${got.ssn ?? 'not in Rent Manager'}`, `Date of birth: ${got.dob ?? 'not in Rent Manager'}`].join('\n');
}

/** A date of birth as MM/DD/YYYY, from Rent Manager's "1980-04-03T00:00:00". */
export function fmtDob(raw: unknown): string | null {
  const m = String(raw ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : null;
}

/** The tenant's own contact (the primary one, else the first), as the morning read picks it. */
export function identityFrom(contacts: any[], tenantId: number): { ssn: string | null; dob: string | null } {
  const mine = (contacts ?? []).filter((x) => Number(x?.ParentID) === Number(tenantId) && (!x.ParentType || x.ParentType === 'Tenant'));
  const primary = mine.find((x) => x.IsPrimary) ?? mine[0];
  return { ssn: fmtSsn(primary?.FederalTaxID), dob: fmtDob(primary?.DateOfBirth) };
}
