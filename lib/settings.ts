/**
 * One way to read and save a module's one-row settings table (portal consistency sweep B6, Dec 15 2026;
 * docs/portal-consistency-plan.md). Each of these tables holds exactly one row, but they were made at
 * different times: half are keyed `id = true`, half `id = 1`, and some reads named no row at all
 * (lib/inventory-rm.ts, lib/inventory-run.ts, the inventory-weekly job), which works only while the
 * table really has one row. Here the key is written once per table, a missing row reads as the
 * defaults, and a save that row level security refused (no error, nothing changed) says so.
 *
 * The caller still checks the permission first (refusal) and uses the client that fits: the person's
 * own for a page or action, the service client for a scheduled job.
 */

/** Each one-row settings table and the value of its single row's id. */
export const SETTINGS_TABLES = {
  ai_settings: true,
  rec_settings: true,
  renewal_settings: true,
  collections_settings: true,
  compliance_settings: true,
  compliance_vio_settings: 1,
  leasing_settings: 1,
  inventory_settings: 1,
} as const;
export type SettingsTable = keyof typeof SETTINGS_TABLES;

/** The id of a settings table's one row. */
export const settingsId = (table: SettingsTable): boolean | number => SETTINGS_TABLES[table];

/**
 * The settings, with every field the defaults name filled in: a column the row leaves null, or a row
 * not made yet, reads as its default. Zero and false are values, not absences.
 */
export async function readSettings<T extends Record<string, unknown>>(sb: any, table: SettingsTable, defaults: T, columns = '*'):
  Promise<{ settings: T; error: string | null }> {
  const { data, error } = await sb.from(table).select(columns).eq('id', settingsId(table)).maybeSingle();
  if (error) return { settings: { ...defaults }, error: `The settings could not be read: ${error.message}` };
  return { settings: withDefaults(defaults, data), error: null };
}

/** Pure: the row over the defaults, null and missing fields taking the default. */
export function withDefaults<T extends Record<string, unknown>>(defaults: T, row: Record<string, unknown> | null | undefined): T {
  const out: Record<string, unknown> = { ...defaults };
  for (const [k, v] of Object.entries(row ?? {})) if (v !== null && v !== undefined) out[k] = v;
  return out as T;
}

/**
 * Saves the fields given on the one row. Answers in the shape of `Result` (lib/actions.ts). Row level
 * security refuses an update without an error, so the row is read back from the update itself: no row
 * back means it did not take.
 */
export async function saveSettings(sb: any, table: SettingsTable, patch: Record<string, unknown>):
  Promise<{ ok: true } | { ok: false; error: string }> {
  if (!Object.keys(patch).length) return { ok: false, error: 'Nothing to save.' };
  if ('id' in patch) return { ok: false, error: 'The settings row’s id is not a setting.' };
  const { data, error } = await sb.from(table).update(patch).eq('id', settingsId(table)).select('id');
  if (error) return { ok: false, error: `The settings were not saved: ${error.message}` };
  if (!data?.length) return { ok: false, error: 'The settings were not saved: you may not be able to change them. Reload and check.' };
  return { ok: true };
}
