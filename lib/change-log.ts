import { TABLE_OWNER, PART_BY_KEY } from '@/lib/permissions/pages';

/**
 * The change log's "sign-in time" rows: the portal stamps profiles.last_sign_in_at on every
 * sign-in, and the audit trigger records each one. They are about a fifth of the log and say
 * nothing anyone edited, so the log leaves them out unless asked to show them.
 */
export function isSignInOnly(r: { table_name?: string | null; operation?: string | null; fields?: string[] | null }): boolean {
  return r.table_name === 'profiles' && r.operation === 'UPDATE'
    && Array.isArray(r.fields) && r.fields.length > 0 && r.fields.every((f) => f === 'last_sign_in_at');
}

/**
 * The section a change belongs to, by the part that owns its table in the permission catalog
 * (lib/permissions/pages.ts `tables`), never by the table's name (Dec 15 2026: AppWork's tub and paint
 * pay, Rent Manager's property list, properties and buildings all landed under Insurance by name).
 *
 *  - The shared property foundation (properties, their Rent Manager list, buildings, groups) is every
 *    module's, so its changes are Administration's, like the property ties.
 *  - Administration's own tables: people, invitations, permissions, jobs and the module list.
 *  - Any other table: the module of the part that owns it.
 *  - A table no part owns (the retired carrier logins): by its name's prefix, else Insurance.
 *
 * The database decides the same way: private.change_log_section is generated from this file
 * (`changeLogSectionSql`), and npm run test:permissions checks the newest migration holds exactly it.
 */
export type ChangeSection = 'insurance' | 'payroll' | 'collections' | 'compliance' | 'leasing' | 'inventory' | 'admin';

/** Administration's tables: people, invitations, permissions and the module list. */
export const ADMIN_LOG_TABLES = ['profiles', 'module_access', 'signup_invites', 'modules', 'job_assignments', 'property_links'];
/** The property foundation every module builds on: filed under Administration, not the module that edits it. */
export const PROPERTY_LOG_TABLES = ['properties', 'rm_properties', 'buildings', 'property_groups', 'property_group_members', 'module_exclusions', 'property_streets'];

const PREFIXES: Array<[string, ChangeSection]> = [
  ['payroll_', 'payroll'], ['collections_', 'collections'], ['compliance_', 'compliance'],
  ['leasing_', 'leasing'], ['inventory_', 'inventory'], ['perm_', 'admin'],
];

/** Every table the catalog names, with its section: the base of both the app's and the database's answer. */
export function changeLogSections(): Map<string, ChangeSection> {
  const out = new Map<string, ChangeSection>();
  for (const [t, owner] of TABLE_OWNER) out.set(t, (PART_BY_KEY.get(owner)?.module ?? 'insurance') as ChangeSection);
  for (const t of [...ADMIN_LOG_TABLES, ...PROPERTY_LOG_TABLES]) out.set(t, 'admin');
  return out;
}
const SECTIONS = changeLogSections();

export function changeLogSection(table: string | null | undefined): ChangeSection {
  const t = String(table ?? '');
  const owned = SECTIONS.get(t);
  if (owned) return owned;
  for (const [pre, sec] of PREFIXES) if (t.startsWith(pre)) return sec;
  // The retired carrier logins and anything older that no part owns.
  return 'insurance';
}

/**
 * The database's private.change_log_section, word for word, from the same rules. Immutable and a plain
 * CASE, so the change log's read rule stays as fast as before (2027-01-16-change-log-fast.sql).
 */
export function changeLogSectionSql(): string {
  const order: ChangeSection[] = ['admin', 'payroll', 'collections', 'compliance', 'leasing', 'inventory', 'insurance'];
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const lines = order.map((sec) => {
    const ts = [...SECTIONS].filter(([, s]) => s === sec).map(([t]) => t).sort();
    return ts.length ? `    when t in (${ts.map(q).join(', ')}) then '${sec}'` : null;
  }).filter(Boolean);
  const pre = PREFIXES.map(([p, sec]) => `    when t like '${p.replace('_', '\\_')}%' then '${sec}'`);
  return `create or replace function private.change_log_section(t text) returns text
language sql immutable set search_path = public as $$
  select case
${[...lines, ...pre].join('\n')}
    else 'insurance'
  end;
$$;`;
}

/** Each section's part on the page, its label, and the module whose pages it also needs. */
export const CHANGE_SECTIONS: readonly { key: ChangeSection; part: string; label: string }[] = [
  { key: 'insurance', part: 'admin.changelog.insurance', label: 'Insurance' },
  { key: 'payroll', part: 'admin.changelog.payroll', label: 'Payroll' },
  { key: 'collections', part: 'admin.changelog.collections', label: 'Collections' },
  { key: 'compliance', part: 'admin.changelog.compliance', label: 'Compliance' },
  { key: 'leasing', part: 'admin.changelog.leasing', label: 'Leasing' },
  { key: 'inventory', part: 'admin.changelog.inventory', label: 'Inventory' },
  { key: 'admin', part: 'admin.changelog.admin', label: 'Administration' },
];
