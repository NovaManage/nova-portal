/**
 * The level one person holds for every key, worked out the same way as private.perm_levels_raw
 * in the database (scripts/sql/2026-11-25-permissions-pages.sql). The screen uses this to say why a
 * level is what it is; the database is what enforces it; scripts/test-permissions.mts keeps the two
 * in step.
 *
 * Owner's model (docs/permissions-plan.md):
 *   page    own setting, else the role's ("everything" roles give Edit), else None.
 *   part    own setting, else the role's, else it follows its page — except a `defaultOff` part,
 *           which is None unless set ("everything" roles give Edit). Never above its page. A
 *           sensitive part is None without Pay and rates. A `withModule` part (Money and accruals, claim Amounts) is
 *           at least View for anyone who sees any page of its module (owner, Dec 10 2026).
 *   action  own setting, else the role's ("everything" roles allow), else Not allowed; and None
 *           unless the page is at the level the action needs.
 *   Pay and rates: own setting, else the role's ("everything" roles allow), else Not allowed.
 *   older keys (lib/permissions/legacy.ts): worked out from the new ones; never set on their own.
 * The property limit is applied after this, in the database (perm_levels_for); `capFor` mirrors it.
 */
import { ACTION_BY_KEY, AREA_BY_KEY, FIELD_BY_KEY, LIMITED_CAP } from '@/lib/permissions/catalog';
import { PAGES, PAGE_BY_KEY, PART_BY_KEY, PARTS, PAY, type Page } from '@/lib/permissions/pages';
import { LEGACY, LEGACY_BY_KEY, type Legacy } from '@/lib/permissions/legacy';

export type From = 'own' | 'role' | 'page' | 'module' | 'derived' | 'property_limit';
/** Kept for older callers: 'template' is the role, 'area' is following the page. */
export type LegacyFrom = 'own' | 'template' | 'area';

export const rank = (l: string | null | undefined) => (l === 'edit' || l === 'allow' ? 2 : l === 'view' ? 1 : 0);
const lower = (a: string, b: string) => (rank(a) <= rank(b) ? a : b);

export type Role = { all_access: boolean };
export type Resolved = Record<string, { level: string; from: From }>;

/** Every key the person holds, new and older, from their role and own settings. */
export function resolveAll(role: Role | undefined, roleGrants: Map<string, string>, own: Map<string, { level: string }>,
  opts: { active?: boolean; limited?: boolean; pages?: readonly Page[]; legacy?: readonly Legacy[] } = {}): Resolved {
  const out: Resolved = {};
  const all = !!role?.all_access;
  const set = (k: string, level: string, from: From) => { out[k] = { level: opts.active === false ? 'none' : level, from }; };
  const mineOr = (k: string): [string, From] | null => {
    const o = own.get(k)?.level;
    if (o) return [o, 'own'];
    const g = roleGrants.get(k);
    if (g) return [g, 'role'];
    return null;
  };

  const pay = mineOr(PAY) ?? [all ? 'allow' : 'none', 'role'];
  set(PAY, pay[0], pay[1]);

  // `pages` and `legacy`: another catalog, for the generator of an applied migration (the catalog as it was then).
  for (const p of opts.pages ?? PAGES) {
    const m = mineOr(p.key) ?? [all ? 'edit' : 'none', 'role'];
    set(p.key, m[0], m[1]);
    const pageL = out[p.key].level;
    for (const x of p.parts) {
      if (x.kind === 'action') {
        const a = mineOr(x.key) ?? [all ? 'allow' : 'none', 'role'];
        set(x.key, rank(pageL) >= rank(x.needs ?? 'view') ? a[0] : 'none', a[1]);
        continue;
      }
      const v = mineOr(x.key) ?? (x.defaultOff ? [all ? 'edit' : 'none', 'role'] as [string, From] : [pageL, 'page'] as [string, From]);
      let level = lower(v[0], pageL);
      if (x.sensitive && out[PAY].level !== 'allow') level = 'none';
      set(x.key, level, v[1]);
    }
  }

  // Seen with its module: at least View for anyone who sees any page of the module (before the property limit).
  const pages = opts.pages ?? PAGES;
  for (const p of pages) {
    for (const x of p.parts) {
      if (!x.withModule || rank(out[x.key]?.level) >= 1) continue;
      if (pages.some((q) => q.module === p.module && rank(out[q.key]?.level) >= 1)) set(x.key, 'view', 'module');
    }
  }

  if (opts.limited) {
    for (const k of Object.keys(out)) {
      const cap = capFor(k);
      if (!cap || cap === 'open') continue;
      const kind = PART_BY_KEY.get(k)?.kind === 'action' ? 'action' : 'level';
      const capped = cap === 'none' || kind === 'action' ? 'none' : out[k].level === 'edit' ? 'view' : out[k].level;
      if (capped !== out[k].level) out[k] = { level: capped, from: 'property_limit' };
    }
  }

  for (const l of opts.legacy ?? LEGACY) {
    if (!l.source) { out[l.key] = { level: 'none', from: 'derived' }; continue; }
    const src = out[l.source]?.level ?? 'none';
    let level: string;
    if (l.kind === 'action') level = l.need ? (rank(src) >= rank(l.need) ? 'allow' : 'none') : src;
    else level = l.sensitive && out[PAY].level !== 'allow' ? 'none' : src;
    // An older key keeps the cap its area had, so older checks mean what they meant for a limited person.
    const oldCap = opts.limited ? LIMITED_CAP[legacyArea(l.key)] : undefined;
    if (oldCap) level = oldCap === 'none' || l.kind === 'action' ? 'none' : level === 'edit' ? 'view' : level;
    out[l.key] = { level, from: 'derived' };
  }
  return out;
}

/** The area an older key sat in (itself for an area). */
const legacyArea = (key: string) => AREA_BY_KEY.has(key) ? key : FIELD_BY_KEY.get(key)?.area ?? ACTION_BY_KEY.get(key)?.area ?? key;

/** The property-limit cap on a new key: its part's own, else its page's ('open': none). */
export function capFor(key: string): 'none' | 'view' | 'part' | 'open' | null {
  const x = PART_BY_KEY.get(key);
  if (x) return x.limitedCap ?? PAGE_BY_KEY.get(x.page)?.limitedCap ?? null;
  return PAGE_BY_KEY.get(key)?.limitedCap ?? null;
}

/**
 * One key's level, for older callers (the Permissions screen's "why", a few tests). `from` is said
 * in the older words: 'template' for the role, 'area' for following the page.
 */
export function resolveLevel(key: string, tpl: Role | undefined,
  tplGrants: Map<string, string>, own: Map<string, { level: string }>): { level: string; from: LegacyFrom } {
  const r = resolveAll(tpl, tplGrants, own)[key];
  if (!r) return { level: 'none', from: 'template' };
  return { level: r.level, from: r.from === 'own' ? 'own' : r.from === 'page' ? 'area' : 'template' };
}

/** What a key is: a page, a part, an action, Pay and rates, or an older (derived) key. */
export function kindOf(key: string): 'page' | 'part' | 'action' | 'sensitive' | 'legacy' | null {
  if (key === PAY) return 'sensitive';
  if (PAGE_BY_KEY.has(key)) return 'page';
  const x = PART_BY_KEY.get(key);
  if (x) return x.kind;
  if (LEGACY_BY_KEY.has(key) || AREA_BY_KEY.has(key) || FIELD_BY_KEY.has(key) || ACTION_BY_KEY.has(key)) return 'legacy';
  return null;
}

/**
 * Whether a level can be set on a key, or why not. A page or part is None, View or Edit; an action
 * and Pay and rates are None or Allowed; an older key can't be set (it is worked out).
 */
export function levelProblem(key: string, level: string): string | null {
  const k = kindOf(key);
  if (k === 'legacy' || k === null) return 'that isn’t something you can set any more. Set the page or part instead.';
  const ok = k === 'action' || k === 'sensitive' ? level === 'none' || level === 'allow'
    : level === 'none' || level === 'view' || level === 'edit';
  return ok ? null : k === 'action' || k === 'sensitive' ? 'it is either allowed or not.' : 'use None, View or Edit.';
}

/** Every key a person can be given (pages, parts, actions, Pay and rates), in screen order. */
export const SETTABLE_KEYS: readonly string[] = [PAY, ...PAGES.flatMap((p) => [p.key, ...p.parts.map((x) => x.key)])];
export { PARTS };
