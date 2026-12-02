/**
 * What a draft of someone's access must be before it is saved (owner, Nov 2026):
 *   - a role that exists;
 *   - only pages, parts, actions and Pay and rates, at levels that fit them (an older key can't be
 *     set: it is worked out);
 *   - no part above its page;
 *   - a property limit made of real kinds of entry, and nobody who manages permissions limited.
 * Permissions' Apply, a role's Save and an invitation's planned access all ask this first, so a
 * refusal is said in words before the database is asked; the database holds the same rules
 * (apply_access_changes, save_role) whatever is sent.
 *
 * Server only: it reads the roles with the caller's client.
 */
import { PAGE_BY_KEY, PART_BY_KEY, PAY, PAY_LABEL, PAGES } from '@/lib/permissions/pages';
import { levelProblem, rank, resolveAll } from '@/lib/permissions/resolve';

/** One entry of a person's property limit. No entries at all means every property. */
export type ScopeItem = { kind: 'property' | 'group' | 'rm_location'; ref: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const permLabel = (key: string) => {
  if (key === PAY) return PAY_LABEL;
  const pg = PAGE_BY_KEY.get(key);
  if (pg) return pg.label;
  const x = PART_BY_KEY.get(key);
  if (x) return `${PAGE_BY_KEY.get(x.page)?.label ?? ''} › ${x.label}`;
  return key;
};

/** A role as the server knows it: "everything" or its grants. */
export async function loadRole(sb: any, key: string): Promise<{ all_access: boolean; grants: Map<string, string> } | null> {
  const [{ data: role }, { data: grants }] = await Promise.all([
    sb.from('perm_templates').select('key, all_access').eq('key', key).maybeSingle(),
    sb.from('perm_template_grants').select('perm_key, level').eq('template_key', key),
  ]);
  if (!role) return null;
  return { all_access: !!role.all_access, grants: new Map(((grants ?? []) as any[]).map((g) => [g.perm_key, g.level])) };
}

/** Each part in these settings that is above its page (a part follows its page, never more). */
export function partsAbovePage(levels: Record<string, string>): string[] {
  const out: string[] = [];
  for (const pg of PAGES) for (const x of pg.parts) {
    if (x.kind !== 'part' || !(x.key in levels)) continue;
    if (rank(levels[x.key]) > rank(levels[pg.key] ?? 'none')) out.push(`${x.label} can’t be more than ${pg.label}.`);
  }
  return out;
}

/** Null when the settings can be saved as they are; otherwise a plain sentence saying why not. */
export function settingsProblem(changes: Record<string, string | null>): string | null {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return 'The changes were not understood. Reload and try again.';
  for (const [key, level] of Object.entries(changes)) {
    if (level === null) continue;
    const bad = levelProblem(key, String(level));
    if (bad) return `${permLabel(key)}: ${bad}`;
  }
  return null;
}

/** Null when the draft can be saved; otherwise a plain sentence saying why not. */
export async function draftProblem(sb: any, template: string | null,
  changes: Record<string, string | null>, scope?: ScopeItem[] | null,
  current?: { template: string | null; own: Record<string, string> }): Promise<string | null> {
  const bad = settingsProblem(changes);
  if (bad) return bad;
  const roleKey = template ?? current?.template ?? null;
  const role = roleKey ? await loadRole(sb, roleKey) : null;
  if (template !== null && !role) return 'No such role.';

  // What they will hold, from the role and their own settings after this draft.
  const own = new Map<string, { level: string }>(Object.entries(current?.own ?? {}).map(([k, v]) => [k, { level: v }]));
  for (const [k, v] of Object.entries(changes)) { if (v === null) own.delete(k); else own.set(k, { level: v }); }
  const held = resolveAll(role ?? { all_access: false }, role?.grants ?? new Map(), own);
  // A part they set above its page.
  for (const [k, v] of own) {
    const x = PART_BY_KEY.get(k);
    if (x?.kind === 'part' && k in changes && rank(v.level) > rank(held[x.page]?.level)) {
      return `${x.label} can’t be more than ${PAGE_BY_KEY.get(x.page)!.label}.`;
    }
  }

  if (scope) {
    if (!Array.isArray(scope)) return 'The property limit was not understood. Reload and try again.';
    for (const it of scope) {
      const ok = it && (it.kind === 'rm_location' ? /^\d+$/.test(String(it.ref))
        : (it.kind === 'property' || it.kind === 'group') && UUID.test(String(it.ref)));
      if (!ok) return 'The property limit was not understood. Reload and try again.';
    }
    // Said before the database says it (apply_access_changes): a permissions manager sets everyone's limits.
    if (scope.length && rank(held['admin.permissions']?.level) >= rank('edit')) {
      return 'Someone who manages permissions sees every property. Leave them on All properties, or take Permissions and roles away first.';
    }
  }
  return null;
}

/**
 * The modules a planned access opens, for the invitation email's wording (payroll only or not).
 * Someone with only the reviewer switch hears about payroll.
 */
export async function modulesFor(sb: any, template: string, changes: Record<string, string | null>,
  reviewer = false): Promise<string[]> {
  const role = await loadRole(sb, template);
  const own = new Map(Object.entries(changes ?? {}).filter(([, v]) => v !== null).map(([k, v]) => [k, { level: v as string }]));
  const held = resolveAll(role ?? { all_access: false }, role?.grants ?? new Map(), own);
  const open = new Set(PAGES.filter((p) => p.module !== 'admin' && rank(held[p.key]?.level) >= rank('view')).map((p) => p.module));
  if (reviewer) open.add('payroll');
  return [...open];
}
