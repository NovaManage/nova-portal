/**
 * Who reads a table that carries a hidden field for a person, and what they hold.
 *
 * Row level security hides rows, not columns. So a table that mixes ordinary columns with
 * a sensitive one is readable with the person's own session only by someone who holds its
 * sensitive fields, and the tables that are mostly pay (payroll_fc_snapshots,
 * payroll_run_inputs, payroll_gl, payroll_ctsavings_uploads, payroll_run_adjustments) only
 * by someone who holds every pay figure. Anyone else reading them with their own session
 * gets no rows at all. So for anyone else the rows are read for them with the service
 * client — which bypasses row level security, so the area is checked here first, every
 * time — and what is handed on is stripped by lib/permissions/redact.
 *
 * The figures a computation needs (a setup rate in a bill, say) are read whole this way
 * and worked out in full; only what reaches the person is stripped.
 *
 * Server only.
 */
import { supabaseAdmin } from '@/lib/supabase/admin';
import { myPermissions, refusal, isLimited } from '@/lib/permissions/server';
import { rank } from '@/lib/permissions/resolve';
import { F, PAYROLL_SENSITIVE, GATED_TABLES, fieldsSetBy, type GatedTable, type Perms } from '@/lib/permissions/redact';

export type PayReader = {
  /** Null when they may see the area; otherwise why not, and `db` is their own session. */
  refused: string | null;
  perms: Perms;
  /** Holds every field asked about: reads with their own session and needs nothing stripped. */
  full: boolean;
  /** The client to read with. */
  db: any;
};

/**
 * The client to read a table with for this person: their own session when they hold every
 * one of `fieldKeys` (or may not see `area` at all, which the database refuses as before),
 * otherwise the service client, after the area check. Whatever is read through the service
 * client must be stripped before it reaches them.
 */
export async function fieldReader(sb: any, area: string, fieldKeys: readonly string[]): Promise<PayReader> {
  const [refused, perms] = await Promise.all([refusal(sb, area, 'view'), myPermissions(sb)]);
  const full = fieldKeys.every((k) => rank(perms?.[k] ?? 'none') >= 1);
  if (refused || full) return { refused, perms, full, db: sb };
  // The service client ignores a person's property limit, so a limited person never gets
  // it: they read with their own session, which shows only their properties (and, without
  // the fields, nothing of these tables at all). Fails closed.
  if (await isLimited(sb)) return { refused, perms, full, db: sb };
  return { refused, perms, full, db: supabaseAdmin() ?? sb };
}

/** For the pay snapshots and everything read with them: every pay figure there is. */
export async function payReader(sb: any, area = 'payroll.runs'): Promise<PayReader> {
  return fieldReader(sb, area, PAYROLL_SENSITIVE);
}

/**
 * One of the tables with a sensitive column (redact's GATED_TABLES), gated on its own area and
 * fields — or, with `via`, as the page part reading it shows it (owner's rule 2, Nov 2026: no page
 * is restricted by another page's permission). Through `via` the part's check replaces the area's,
 * and the table's ordinary sensitive fields (call transcripts, the adjuster's contact) come with it
 * at the part's level, in the perms handed back for stripping. Pay never does: a table of pay or
 * typed payroll notes stays behind Pay and rates whoever reads it.
 */
export async function tableReader(sb: any, table: GatedTable, via?: string): Promise<PayReader> {
  const g = GATED_TABLES[table];
  if (!via || g.fields === 'allPay') return fieldReader(sb, via ?? g.area, g.fields === 'allPay' ? PAYROLL_SENSITIVE : g.fields);
  const [refused, perms] = await Promise.all([refusal(sb, via, 'view'), myPermissions(sb)]);
  if (refused) return { refused, perms, full: false, db: sb };
  const seen: Perms = { ...perms, ...Object.fromEntries(g.fields.map((f) => [f, perms[via] ?? 'none'])) };
  // The database still asks for the table's own fields, so these rows are read for them on the
  // server — never for a limited person, whose own session shows only their properties. Fails closed.
  const full = g.fields.every((k) => rank(perms?.[k] ?? 'none') >= 1);
  if (full || await isLimited(sb)) return { refused, perms: seen, full, db: sb };
  return { refused, perms: seen, full: true, db: supabaseAdmin() ?? sb };
}

/**
 * An uploaded file sets the pay figures its source carries (a contractor file the rates, the
 * Preview register everyone's gross and net): uploading it is changing them. Null when the
 * person may change every one; otherwise a plain sentence saying why not. The upload itself is
 * written with the service client, so this check is the gate.
 */
export async function fileEditRefusal(sb: any, source: string): Promise<string | null> {
  for (const f of fieldsSetBy(source)) {
    const why = await refusal(sb, F[f], 'edit');
    if (why) return `${why} This file sets those figures, so someone who can change them has to upload it.`;
  }
  return null;
}
