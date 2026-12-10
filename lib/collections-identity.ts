/**
 * The tenant's SSN and date of birth for the attorney (owner, Dec 10 2026: "I need the SSN and DOB handy
 * on the cases that are on the Return Date stage, we always need to give it to the attorney ... limited
 * to who can see it and not always visible, on a secure and safe way").
 *
 * How it is kept safe:
 *   - The portal never stores the numbers. Rent Manager already holds them (the tenant's primary
 *     contact: FederalTaxID and DateOfBirth); they are read from it only when a person presses Show,
 *     returned to that person's screen, and not written to the database, the change log, an email or
 *     a server log. The morning read still keeps only whether each is filled in (lib/collections-rm).
 *   - Only someone with Cases › Tenant identity (off unless turned on) can press Show, and only on an
 *     open legal case at its return date (identityOpen), checked again on the server.
 *   - Every Show is recorded on the case's activity (who and when, never the numbers) before anything
 *     is shown; if it can't be recorded, nothing is shown.
 *   - On screen they hide again by themselves after a minute, or when the tab is left.
 * Pure: the tests check it (npm run test:collections).
 */
import { courtStatus } from '@/lib/collections';

/** Only on an open legal case at its return date, as the owner asked. */
export const identityOpen = (c: { status?: string | null; sent_attorney_on?: string | null; court?: any; closed_on?: string | null } | null | undefined) =>
  Boolean(c && c.status === 'open' && c.sent_attorney_on && !c.closed_on && courtStatus(c.sent_attorney_on, c.court ?? {}, null) === 'Return date');

/** How long the numbers stay on screen before they hide again. */
export const SHOW_SECONDS = 60;

/** An SSN as the attorney writes it (123-45-6789); anything not nine digits as Rent Manager has it, digits only. */
export function fmtSsn(raw: unknown): string | null {
  const d = String(raw ?? '').replace(/[^0-9]/g, '');
  if (!d) return null;
  return d.length === 9 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : d;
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
