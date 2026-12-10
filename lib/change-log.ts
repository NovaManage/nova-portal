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
 * The section a change belongs to, by the table it was made in (owner, Nov 26 2026: the change log
 * records every section, and each section's changes are a part of Administration › Change log).
 * The database decides the same way (private.change_log_section,
 * scripts/sql/2026-11-26-change-log-sections.sql); npm run test:permissions keeps the two and the
 * catalog's table owners in step.
 */
export type ChangeSection = 'insurance' | 'payroll' | 'collections' | 'compliance' | 'leasing' | 'inventory' | 'admin';

/** Administration's tables: people, invitations, permissions and the module list. */
export const ADMIN_LOG_TABLES = ['profiles', 'module_access', 'signup_invites', 'modules', 'job_assignments', 'property_links'];

export function changeLogSection(table: string | null | undefined): ChangeSection {
  const t = String(table ?? '');
  if (t.startsWith('payroll_')) return 'payroll';
  if (t.startsWith('collections_')) return 'collections';
  if (t.startsWith('compliance_')) return 'compliance';
  if (t.startsWith('leasing_')) return 'leasing';
  if (t.startsWith('inventory_')) return 'inventory';
  if (t.startsWith('perm_') || ADMIN_LOG_TABLES.includes(t)) return 'admin';
  // Policies, renewals, claims, recommendations, the lists (properties, carriers, accounts) and the
  // retired carrier logins.
  return 'insurance';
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
