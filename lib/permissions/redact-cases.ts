/**
 * A Collections case's rows in the change log, for someone who may see Collections changes but not
 * every column of a case (owner, Nov 26 2026). Kept apart from lib/permissions/redact.ts, whose hash
 * stamps the payroll stored copies: nothing here touches payroll. Pure; tested in
 * scripts/test-column-parts.mts.
 */
import { HIDDEN, type Perms } from '@/lib/permissions/redact';
import { rank } from '@/lib/permissions/resolve';

/** The change log's tables that hold a case's Balances and ledger and Tenant identity columns. */
export const CASE_LOG_TABLES = ['collections_cases'];
/** Balances and ledger's columns of a case (lib/permissions/columns.ts); `auto` also holds Tenant identity. */
export const CASE_BALANCE_COLUMNS = ['balance_at_ntq', 'owed_now', 'rent', 'auto'];

/**
 * One case row of v_change_log, for someone who may see Collections changes (owner, Nov 26 2026). A case's
 * balance at the NTQ, owed now and rent are Balances and ledger, and its `auto` record (what Rent Manager
 * said, including whether it has the tenant's SSN and date of birth) also needs Tenant identity, which is off
 * by default: the same rule as private.hidden_change_log. Each one they may not see is Hidden before and
 * after, and inside a whole row written on an insert or delete. The database refuses these rows to anyone
 * without both parts (scripts/sql/2026-11-26-change-log-sections.sql), so they are read for them on the
 * server and stripped here.
 */
export function redactCaseChangeRow<T extends { table_name?: string; detail?: any[] | null }>(row: T, perms: Perms): T {
  if (!row || !CASE_LOG_TABLES.includes(String(row.table_name ?? ''))) return row;
  const balances = rank(perms?.['collections.cases.balances'] ?? 'none') >= 1;
  const identity = rank(perms?.['collections.cases.identity'] ?? 'none') >= 1;
  const hide = new Set(balances ? (identity ? [] : ['auto']) : CASE_BALANCE_COLUMNS);
  if (!hide.size) return row;
  const value = (v: any) => {
    if (v == null) return v;
    try {
      const o = JSON.parse(String(v));
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        for (const k of Object.keys(o)) if (hide.has(k) && o[k] != null) o[k] = HIDDEN;
        return JSON.stringify(o);
      }
    } catch { /* not a whole row */ }
    return v;
  };
  return { ...row, detail: (row.detail ?? []).map((d: any) => (d?.field && hide.has(d.field)
    ? { ...d, old: d.old == null ? d.old : HIDDEN, new: d.new == null ? d.new : HIDDEN }
    : { ...d, old: value(d.old), new: value(d.new) })) };
}
