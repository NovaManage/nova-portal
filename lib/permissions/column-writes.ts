/**
 * Writing a column that belongs to a part other than its table's owner (a policy's premium is
 * Policies › Money and accruals; a claim's amounts are Claims › Amounts): only with Edit on that part
 * (security review H5, Nov 2026). The forms don't offer those fields to anyone without it, so a
 * save from them leaves the column as it is; one sent anyway is refused. The database refuses the
 * same (private.guard_hidden_columns, scripts/sql/2026-11-25-permissions-column-parts.sql).
 */
import { COLUMN_PART } from '@/lib/permissions/pages';
import { refusal } from '@/lib/permissions/server';

/**
 * Takes out of `patch` each column of `table` whose part the person can't edit. Returns why, if one
 * of those was sent (`sent(col)`), else null.
 */
export async function keepWritableColumns(sb: any, table: string, patch: Record<string, unknown>,
  sent: (col: string) => boolean): Promise<string | null> {
  const asked = new Map<string, string | null>();
  for (const col of Object.keys(patch)) {
    const part = COLUMN_PART.get(`${table}.${col}`);
    if (!part) continue;
    if (!asked.has(part)) asked.set(part, await refusal(sb, part, 'edit'));
    const refused = asked.get(part);
    if (!refused) continue;
    if (sent(col)) return refused;
    delete patch[col];
  }
  return null;
}

/** Whether a form sent a field at all (an empty field counts as sent). */
export const sentIn = (fd: FormData) => (col: string) => fd.has(col);
