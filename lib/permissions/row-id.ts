/**
 * Which imported row a correction is for, said without the row's own words.
 *
 * A correction kept on a run records what the row read when it was made (`was`), so it stops
 * applying if the file is loaded again and the rows move. That record used to come from the
 * browser — the row as the person saw it. For someone who does not see every pay figure the row
 * reaches them stripped (a commission row's note has its amounts masked, a rate is Hidden), so
 * what they saw is not what the row says, and a correction recorded against it never applied.
 *
 * Instead each row the server sends carries `__id`: a keyed hash (HMAC) of the row as the server
 * has it, unredacted. The browser sends the id back; the server finds the row at that place,
 * checks the id still matches, and records `was` from its own copy. The hash is keyed with a
 * server secret so the id cannot be used to guess a hidden value (a rate has few likely values).
 *
 * Server only (node:crypto). The pure parts take the secret as an argument, for the tests.
 */
import { createHmac } from 'node:crypto';

const serverSecret = () => `nova-row-id:${process.env.ROW_ID_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''}`;

/** The row's own fields in a fixed order, without what the portal adds for the screen. */
function stable(row: any): string {
  const r = row ?? {};
  return JSON.stringify(Object.keys(r).filter((k) => !k.startsWith('__')).sort().map((k) => [k, r[k] ?? null]));
}

/** The id of one row as the server has it. */
export function rowId(row: any, secret: string = serverSecret()): string {
  return createHmac('sha256', secret).update(stable(row)).digest('hex').slice(0, 24);
}

/** The run's imported rows (forView), each with its id, before they are stripped for a person. */
export function withRowIds<T extends { rows?: any[] }>(forView: T[] | null | undefined, secret?: string): T[] {
  return (forView ?? []).map((i) => ({ ...i,
    rows: (i.rows ?? []).map((r: any) => (r && typeof r === 'object' ? { ...r, __id: rowId(r, secret) } : r)) }));
}

/** The row at a place in a source's rows: Fingercheck's own id, else its position. */
export const rowAt = (rows: any[], index: number | string) =>
  rows.find((r: any) => r?.rowKey != null && String(r.rowKey) === String(index)) ?? rows[Number(index)] ?? null;

/**
 * The correction to keep, from the server's own copy of the row: what it sets, and what each of
 * those fields read when it was made. Refused when the row is not the one the person was shown.
 */
export function rowEditValue(serverRow: any, givenId: string | null | undefined, set: Record<string, any>,
  secret?: string): { value: string } | { error: string } {
  if (!serverRow) return { error: 'That row is not in the file any more. Reload the page and try again.' };
  if (givenId != null && rowId(serverRow, secret) !== givenId) {
    return { error: 'The rows changed since this page was opened. Reload it and make the change again.' };
  }
  const was = Object.fromEntries(Object.keys(set).map((k) => [k, serverRow[k] ?? null]));
  return { value: JSON.stringify({ set, was }) };
}
