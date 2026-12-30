/**
 * The tenant's SSN and date of birth for the attorney (owner, Dec 10 2026: "I need the SSN and DOB handy
 * on the cases that are on the Return Date stage, we always need to give it to the attorney ... limited
 * to who can see it and not always visible, on a secure and safe way"; then: "I want it to be instant",
 * smaller on the page, and one copy for both).
 *
 * How it is kept safe:
 *   - The portal never stores the numbers. Rent Manager already holds them (every active contact on the
 *     tenant — the tenant, co-tenants and occupants, since Dec 14 2026: FederalTaxID and DateOfBirth); they are read from it when the case page opens, kept only
 *     in that page's memory, and not written to the database, the change log, an email or a server log.
 *     The morning read still keeps only whether each is filled in (lib/collections-rm).
 *   - They are read only for someone with Cases › Tenant identity (off unless turned on), and only on an
 *     open legal case at its return date (identityOpen), checked again on the server.
 *   - They stay masked until Show is pressed, and every Show (and Copy both) is recorded on the case's
 *     activity (who and when, never the numbers). Reading them ahead is what makes Show instant.
 *   - On screen they hide again by themselves after a minute, or when the tab is left.
 *   - The whole SSN comes from Rent Manager's own unmasked route, GET Contacts/{ContactID}/RetrieveUnmaskedSSN
 *     (NOT in Rent Manager's API documentation; given by Rent Manager API Support, ticket 2762642, Dec 14
 *     2026). Contacts.FederalTaxID is always masked to the last four (XXX-XX-1234) for every login, and the
 *     report route encrypts it, so that route is the only one that works. If it fails, the portal falls
 *     back to the last four and says so (ssnMasked). See ARCHITECTURE.md, "SSN and date of birth".
 * Pure: the tests check it (npm run test:collections).
 */
import { courtStatus } from '@/lib/collections';

/** Only on an open legal case at its return date, as the owner asked. */
export const identityOpen = (c: { status?: string | null; sent_attorney_on?: string | null; court?: any; closed_on?: string | null } | null | undefined) =>
  Boolean(c && c.status === 'open' && c.sent_attorney_on && !c.closed_on && courtStatus(c.sent_attorney_on, c.court ?? {}, null) === 'Return date');

/** How long the numbers stay on screen before they hide again. */
export const SHOW_SECONDS = 60;

// The SSN's own rules are shared with Leasing (lib/rm-ssn.ts); kept here under their old names for Collections.
export { fmtSsn, ssnMasked, unmaskedSsnPath, unmaskedSsn } from '@/lib/rm-ssn';
import { fmtSsn } from '@/lib/rm-ssn';

/** Both together, for one paste into the email to the attorney. */
export function identityText(name: string, got: { ssn: string | null; dob: string | null }): string {
  return [name, `SSN: ${got.ssn ?? 'not in Rent Manager'}`, `Date of birth: ${got.dob ?? 'not in Rent Manager'}`].join('\n');
}

/** A date of birth as MM/DD/YYYY, from Rent Manager's "1980-04-03T00:00:00". */
export function fmtDob(raw: unknown): string | null {
  const m = String(raw ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : null;
}

/** The tenant's own contact (the primary one, else the first), as the morning read picks it. `contactId` is
 *  what the unmasked route is asked with; `ssn` here is Rent Manager's masked last four. */
export function identityFrom(contacts: any[], tenantId: number): { ssn: string | null; dob: string | null; contactId: number | null } {
  const mine = (contacts ?? []).filter((x) => Number(x?.ParentID) === Number(tenantId) && (!x.ParentType || x.ParentType === 'Tenant'));
  const primary = mine.find((x) => x.IsPrimary) ?? mine[0];
  const id = Number(primary?.ContactID);
  return { ssn: fmtSsn(primary?.FederalTaxID), dob: fmtDob(primary?.DateOfBirth), contactId: Number.isFinite(id) && id > 0 ? id : null };
}

/** One person listed on the tenant in Rent Manager, for the attorney. */
export type Occupant = { contactId: number | null; name: string; primary: boolean; ssn: string | null; dob: string | null };

/**
 * Every person listed on the tenant in Rent Manager (its contacts: the tenant, co-tenants and occupants),
 * the primary one first, then as Rent Manager lists them (owner, Dec 14 2026: "all SSN and DOB for every
 * single occupant listed in RM"). A contact marked not active (moved out) is left off. `ssn` is still
 * Rent Manager's masked last four here; the whole one is asked per contact.
 */
export function occupantsFrom(contacts: any[], tenantId: number, tenantName = 'The tenant'): Occupant[] {
  const mine = (contacts ?? []).filter((x) => Number(x?.ParentID) === Number(tenantId) && (!x.ParentType || x.ParentType === 'Tenant') && x.IsActive !== false);
  const ordered = [...mine.filter((x) => x.IsPrimary), ...mine.filter((x) => !x.IsPrimary)];
  return ordered.map((x, i) => {
    const id = Number(x?.ContactID);
    const name = [x?.FirstName, x?.LastName].map((v) => String(v ?? '').trim()).filter(Boolean).join(' ')
      || (i === 0 ? tenantName : `Occupant ${i + 1}`);
    return { contactId: Number.isFinite(id) && id > 0 ? id : null, name, primary: Boolean(x?.IsPrimary) || (i === 0 && !mine.some((y) => y.IsPrimary)),
      ssn: fmtSsn(x?.FederalTaxID), dob: fmtDob(x?.DateOfBirth) };
  });
}

/** Everyone together, for one paste into the email to the attorney. */
export function occupantsText(people: { name: string; ssn: string | null; dob: string | null }[]): string {
  return people.map((p) => identityText(p.name, p)).join('\n\n');
}

