/**
 * Shared by People, Permissions and Roles: the screens' own types, how a level is said, and how a
 * person's or a role's levels are worked out on screen. The database is what enforces access; this
 * only says it (lib/permissions/resolve keeps the two in step, test:permissions checks it).
 *
 * The screens show and set only pages, their parts and actions, and Pay and rates (owner, Nov 2026).
 * The older areas, fields and actions are worked out from these and are never shown.
 */
import { MODULE_LABEL, type ModuleKey } from '@/lib/permissions/catalog';
import { PAGES, PAGE_BY_KEY, PART_BY_KEY, PAY, PAY_LABEL } from '@/lib/permissions/pages';
import { rank, resolveAll, SETTABLE_KEYS, type Resolved } from '@/lib/permissions/resolve';
import type { LevelOption } from '@/components/ui';
import type { ScopeItem } from '@/lib/permission-actions';

export type Person = { id: string; full_name: string; email: string; active: boolean;
  perm_template: string | null; last_sign_in_at: string | null; time_card_reviewer: boolean | null };
export type Template = { key: string; label: string; description: string | null; all_access: boolean; is_system?: boolean };
export type Grant = { template_key: string; perm_key: string; level: string };
export type Override = { profile_id: string; perm_key: string; level: string; note: string | null };
export type Job = { job_key: string; profile_id: string | null; external_name: string | null; external_email: string | null };
export type Audit = { id: number; at: string; actor: string | null; what: string; perm_key: string | null;
  before: string | null; after: string | null };
export type ScopeRow = { profile_id: string; kind: ScopeItem['kind']; ref: string };

export const MODULES: ModuleKey[] = ['insurance', 'payroll', 'collections', 'compliance', 'leasing', 'inventory', 'admin'];
export { MODULE_LABEL };
/* The jobs on the Jobs tab come from the one list the server action also checks against. */
export { JOBS, JOB_LABEL } from '@/lib/permissions/jobs';

/** Keys a screen may show or set: pages, parts, actions and Pay and rates, never the older keys. */
export const SHOWN = new Set(SETTABLE_KEYS);

/** Whether a key is an action or Pay and rates (None / Allowed) rather than None / View / Edit. */
export const isSwitchKey = (key: string) => key === PAY || PART_BY_KEY.get(key)?.kind === 'action';

/** A level in words, for the kind of thing it is set on. */
export const levelWord = (key: string, level: string | null | undefined) => {
  if (isSwitchKey(key)) return level === 'allow' ? 'Allowed' : 'Not allowed';
  return level === 'edit' ? 'Edit' : level === 'view' ? 'View' : 'None';
};

/** "Policies › Documents", "Pay and rates", "Policies". */
export const keyLabel = (key: string) => {
  if (key === PAY) return PAY_LABEL;
  const pg = PAGE_BY_KEY.get(key);
  if (pg) return pg.label;
  const x = PART_BY_KEY.get(key);
  return x ? `${PAGE_BY_KEY.get(x.page)?.label ?? ''} › ${x.label}` : key;
};

/**
 * Every key's level for a role and a set of own settings, as the database works it out. A role
 * missing from the list (deleted under the person) gives nothing.
 */
export function levelsFor(templates: Template[], grants: Grant[], roleKey: string | null,
  own: Map<string, string>, limited = false): Resolved {
  const role = templates.find((t) => t.key === roleKey);
  const g = new Map(grants.filter((x) => x.template_key === role?.key).map((x) => [x.perm_key, x.level]));
  return resolveAll(role ?? { all_access: false }, g, new Map([...own].map(([k, l]) => [k, { level: l }])), { limited });
}

/** What a role gives on its own: its grants as a map, for the Roles editor. */
export const grantsOf = (grants: Grant[], roleKey: string) =>
  Object.fromEntries(grants.filter((g) => g.template_key === roleKey && SHOWN.has(g.perm_key)).map((g) => [g.perm_key, g.level]));

/**
 * The options for one key, each higher level saying why it can't be picked where it can't:
 *   - a part is never above its page;
 *   - an action needs its page at the level it names;
 *   - a part that needs Pay and rates is None without it.
 */
export function optionsFor(key: string, levels: Resolved): LevelOption[] {
  if (key === PAY) return [{ key: 'none', label: 'Not allowed', tone: 'none' }, { key: 'allow', label: 'Allowed', tone: 'edit' }];
  const x = PART_BY_KEY.get(key);
  const page = x ? PAGE_BY_KEY.get(x.page)! : null;
  const pageLevel = page ? levels[page.key]?.level ?? 'none' : 'edit';
  if (x?.kind === 'action') {
    const need = x.needs ?? 'view';
    const blocked = rank(pageLevel) < rank(need)
      ? `Needs ${need === 'edit' ? 'Edit' : 'View'} on ${page!.label}. Raise the page first.` : undefined;
    return [{ key: 'none', label: 'None', tone: 'none' }, { key: 'allow', label: 'Allowed', tone: 'edit', blocked }];
  }
  const payOff = x?.sensitive && levels[PAY]?.level !== 'allow';
  // Seen with its module (Money and accruals, claim Amounts): anyone with a page of the module sees it, so None and
  // View can't be told apart and only Edit is a choice (owner, Dec 10 2026).
  const withModule = !!x?.withModule && PAGES.some((q) => q.module === page!.module && rank(levels[q.key]?.level) >= 1);
  const blocked = (r: number) => payOff ? `Needs ${PAY_LABEL}. Allow it first.`
    : withModule && r === 1 ? undefined
    : page && rank(pageLevel) < r ? `${page.label} is ${levelWord(page.key, pageLevel)}. Raise the page first.` : undefined;
  return [{ key: 'none', label: 'None', tone: 'none',
      blocked: withModule ? `Anyone with a ${MODULE_LABEL[page!.module as ModuleKey]} page sees it. Use View to stop them changing it.` : undefined },
    { key: 'view', label: 'View', tone: 'view', blocked: blocked(1) },
    { key: 'edit', label: 'Edit', tone: 'edit', blocked: blocked(2) }];
}

/** Changes between two sets of levels, over what the screens show, in screen order. */
export type Delta = { key: string; from: string; to: string; up: boolean };
export function deltaOf(before: Resolved, after: Resolved): Delta[] {
  const out: Delta[] = [];
  for (const k of SETTABLE_KEYS) {
    const a = before[k]?.level ?? 'none', b = after[k]?.level ?? 'none';
    if (a !== b) out.push({ key: k, from: a, to: b, up: rank(b) > rank(a) });
  }
  return out;
}

/** "Gains Edit on Claims and 2 more; loses Policies › Documents and 1 more". */
export function summarise(delta: Delta[]) {
  if (!delta.length) return 'No change in what they can see or do.';
  const say = (xs: Delta[], verb: string) => !xs.length ? '' :
    `${verb} ${xs[0].to === 'none' ? '' : `${levelWord(xs[0].key, xs[0].to)} on `}${keyLabel(xs[0].key)}${xs.length > 1 ? ` and ${xs.length - 1} more` : ''}`;
  return [say(delta.filter((d) => d.up), 'Gains'), say(delta.filter((d) => !d.up), 'Loses')].filter(Boolean).join('; ');
}

/** How many pages a set of levels opens in a module. */
export const openIn = (levels: Resolved, m: ModuleKey) =>
  PAGES.filter((p) => p.module === m && rank(levels[p.key]?.level) >= 1).length;
export const pagesIn = (m: ModuleKey) => PAGES.filter((p) => p.module === m).length;

/** "Insurance 3 of 8 · Payroll none": what a set of levels opens, in a few words. */
export function opensLine(levels: Resolved) {
  const parts = MODULES.map((m) => {
    const n = openIn(levels, m);
    return n ? `${MODULE_LABEL[m]} ${n} of ${pagesIn(m)}` : null;
  }).filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Opens no page';
}

export function groupBy<T>(xs: T[], key: (x: T) => string): Array<[string, T[]]> {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return [...m.entries()];
}
