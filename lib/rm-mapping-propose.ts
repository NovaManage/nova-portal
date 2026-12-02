/**
 * The IDs one Rent Manager location would post with, proposed from the
 * read-only discovery pass: the location itself, the payee, each property the
 * portal bills there, and the accounts the bills post to. Used by the setup
 * page and by Step 9, so both propose exactly the same thing. Everything is
 * looked up inside that one location; nothing is carried between locations.
 */

/** Which portal location an RM location most likely is, by its name. */
const ALIASES: Record<string, string[]> = {
  Nova: ['nova'], CRA: ['carriage', 'regency', 'cra'],
  SBM: ['sbm'], HT: ['ht', 'hartford'],
};
export const guessPortal = (name: string, keys: string[]) => {
  const n = name.toLowerCase();
  return keys.find((k) => (ALIASES[k] ?? [k.toLowerCase()]).some((a) => n.includes(a))) ?? '';
};
const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
/** Who every payroll and contractor bill is to, as the bill files name it. */
export const PAYEE = 'Nova Realty Management';

export type MappingLine = { kind: string; portal_key: string; rm_id: string | null; rm_label: string | null };

export function proposeLocation(opts: {
  locationId: number; name: string; portal: string;
  /** The discovery rows for this location only. */
  rows: any[];
  properties: { shortName: string; payrollLocation: string | null }[];
  glRoles: { role: string; number: string }[];
}): MappingLine[] {
  const { locationId, name, portal, rows, properties, glRoles } = opts;
  const lookup = (path: string) => rows.find((r: any) => r.kind === 'lookup' && r.path === path);
  const docs = rows.filter((r: any) => r.kind === 'documents');
  const rmProps: any[] = lookup('Properties')?.records ?? [];
  const rmGl: any[] = lookup('GLAccounts')?.records ?? [];
  const propLines = properties.filter((p) => p.payrollLocation === portal).map((p) => {
    const hit = rmProps.find((x) => norm(x.ShortName) === norm(p.shortName));
    return { kind: 'property', portal_key: p.shortName,
      rm_id: hit ? String(hit.PropertyID) : null, rm_label: hit ? `${hit.ShortName} — ${hit.Name ?? ''}` : null };
  });
  /* Every account the portal posts to, read from this location's own chart of accounts —
     commission's 5003 included now that commission bills are posted (owner, Nov 2026). Security
     wages are SBM's alone. */
  const glLines = glRoles.filter((g) => g.role !== 'security_wages' || portal === 'SBM').map((g) => {
    const hit = rmGl.find((x) => String(x.Reference ?? '').trim() === g.number);
    return { kind: 'gl_account', portal_key: g.number,
      rm_id: hit ? String(hit.GLAccountID) : null, rm_label: hit ? `${hit.Reference} — ${hit.Name ?? ''}` : null };
  });
  /* The payee: the vendor on the bills already imported here, else the one by that name. */
  const rmVendors: any[] = lookup('Vendors')?.records ?? [];
  const onBills = docs.filter((x: any) => x.path === 'Bills').flatMap((x: any) => x.records ?? [])
    .map((h: any) => h.record?.AccountID).find((v: any) => v != null);
  const vHit = onBills != null
    ? rmVendors.find((v) => String(v.VendorID) === String(onBills))
    : rmVendors.filter((v) => norm(v.Name) === norm(PAYEE)).length === 1
      ? rmVendors.find((v) => norm(v.Name) === norm(PAYEE)) : undefined;
  const vendorLine = { kind: 'vendor', portal_key: PAYEE,
    rm_id: vHit ? String(vHit.VendorID) : null, rm_label: vHit ? String(vHit.Name) : null };
  return [{ kind: 'location', portal_key: portal, rm_id: portal ? String(locationId) : null, rm_label: name },
    vendorLine, ...propLines, ...glLines];
}
