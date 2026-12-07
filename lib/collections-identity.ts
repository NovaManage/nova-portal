/**
 * The tenant's SSN and date of birth, for the attorney (owner, Dec 7 2026: "they always ask for it
 * when we reach the return date"). Until then the portal only said whether Rent Manager had them.
 *
 * The numbers are read from Rent Manager when someone with Tenant identity clicks Show on a legal
 * case, handed to their browser once, and dropped: never saved in the portal, never written to the
 * case's activity or the change log, never logged, never given to the AI.
 *
 * Pure: the tests check it (npm run test:collections).
 */

/** The tenant's own contact: Rent Manager's primary one, else the first. The same pick as "SSN on file". */
export function tenantContact<T extends { ParentID?: any; ParentType?: any; IsPrimary?: any }>(contacts: T[], tenantId: number): T | null {
  const mine = contacts.filter((x) => Number(x.ParentID) === tenantId && (!x.ParentType || x.ParentType === 'Tenant'));
  return mine.find((x) => x.IsPrimary) ?? mine[0] ?? null;
}

/** An SSN as the attorney writes it, 123-45-6789; anything that is not nine digits is kept as typed in Rent Manager. */
export function fmtSsn(v: unknown): string | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const d = s.replace(/[^0-9]/g, '');
  if (!d) return null;
  return d.length === 9 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : s;
}

/** A date of birth as 04/12/1985. Rent Manager's empty date (0001-01-01) is no date. */
export function fmtDob(v: unknown): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ''));
  if (!m || m[1] === '0001') return null;
  return `${m[2]}/${m[3]}/${m[1]}`;
}

export type TenantIdentity = { name: string | null; ssn: string | null; dob: string | null };

/** What the box shows, from one tenant's Rent Manager contacts. */
export function identityOf(contacts: any[], tenantId: number): TenantIdentity {
  const c = tenantContact(contacts, tenantId);
  if (!c) return { name: null, ssn: null, dob: null };
  const name = [c.FirstName, c.LastName].map((x: any) => String(x ?? '').trim()).filter(Boolean).join(' ') || null;
  return { name, ssn: fmtSsn(c.FederalTaxID), dob: fmtDob(c.DateOfBirth) };
}

/**
 * Whether the step card offers the SSN and date of birth: a legal case that is open, from the
 * return date (the summons is filed) until the judgment, which is when the attorney asks for them.
 * The Rent Manager tab offers them at any stage.
 */
export function identityStep(c: { sent_attorney_on?: string | null; closed_on?: string | null; court?: any }): boolean {
  const ct = c.court ?? {};
  return Boolean(c.sent_attorney_on && !c.closed_on && ct.filed_on && !ct.judgment_on);
}
