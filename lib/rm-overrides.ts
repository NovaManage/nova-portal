/**
 * The expense-account overrides on bill lines.
 *
 * An override changes one thing: the GL account a bill line posts to. Never an
 * amount — the run, its totals and its bills stay as they are. The same
 * override is applied to the bill posted to Rent Manager and to the import
 * file, so the two paths always agree.
 *
 * A line is known by what it says — property, account, unit, comment and
 * amount — plus its place among identical lines. If a later pull changes a
 * line, its override no longer matches and is shown as such, never moved onto
 * a different line.
 */

const clean = (s: unknown) => String(s ?? '').trim();
const cents = (n: unknown) => Math.round(Number(n) * 100);

export type LineLike = { shortName?: string | null; gl?: string | null; unit?: string | null;
  comment?: string | null; amount: number };

/** One key per line of a bill, stable for as long as the line itself is. */
export function lineKeys(lines: LineLike[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const sig = [clean(l.shortName).toLowerCase(), clean(l.gl), clean(l.unit).toLowerCase(),
      clean(l.comment), cents(l.amount)].join('|');
    const n = (seen.get(sig) ?? 0) + 1;
    seen.set(sig, n);
    return `${sig}#${n}`;
  });
}

export type GlOverride = {
  doc_key: string; line_key: string; location_id: number;
  old_gl_id: number | null; old_gl_ref: string | null;
  new_gl_id: number; new_gl_ref: string | null; new_gl_label: string | null;
  set_by?: string | null; set_at?: string | null; cleared_at?: string | null;
};

/** The overrides in force for one bill, by line key. */
export function activeOverrides(rows: GlOverride[] | null | undefined, docKey: string) {
  const m = new Map<string, GlOverride>();
  for (const r of rows ?? []) if (r.doc_key === docKey && !r.cleared_at) m.set(r.line_key, r);
  return m;
}

/**
 * The import file's bill lines with the overridden account numbers in place.
 * Only the account changes; every amount is the run's own.
 */
export function withOverriddenAccounts<T extends LineLike & { kind?: string }>(
  rows: T[], overrides: Map<string, GlOverride>): T[] {
  const details = rows.filter((r) => r.kind !== 'H');
  const keys = lineKeys(details);
  const byRow = new Map<T, string>(details.map((r, i) => [r, keys[i]]));
  return rows.map((r) => {
    const o = byRow.has(r) ? overrides.get(byRow.get(r)!) : undefined;
    return o && o.new_gl_ref ? { ...r, gl: o.new_gl_ref } : r;
  });
}
