/**
 * The older permission keys (areas, fields and actions in lib/permissions/catalog.ts), worked out
 * from the new pages, parts and actions (lib/permissions/pages.ts). They are never stored or
 * granted: perm_catalog keeps them as derived rows (perm_legacy), so every existing database rule
 * and server check keeps meaning what it meant while code moves to the new keys
 * (docs/permissions-plan.md §4.10). The database's private.perm_level_raw and resolveAll in
 * lib/permissions/resolve.ts both read this map; test:permissions keeps the two in step.
 *
 * A legacy key's level:
 *   - area / field: the level of `source` (a page or part); a sensitive payroll field is also
 *     None without Pay and rates;
 *   - action with an action `source`: the same Allow / None;
 *   - action with a part `source` and `need`: Allow when that part is at `need` or more;
 *   - `source` null: retired, always None.
 */
import { ACTIONS, AREAS, FIELDS } from '@/lib/permissions/catalog';
import { COLUMN_PART, PAGE_BY_KEY, PART_BY_KEY, TABLE_OWNER } from '@/lib/permissions/pages';

/** A table owned by an action (the share list) gives its fields the page's level, as its area did. */
const ownerForFields = (t: string) => {
  const o = TABLE_OWNER.get(t);
  const x = o ? PART_BY_KEY.get(o) : undefined;
  return x?.kind === 'action' ? x.page : o;
};

export type Legacy = { key: string; kind: 'area' | 'field' | 'action'; source: string | null; need?: 'view' | 'edit'; sensitive?: boolean };

/** Old areas that are not pages of the same key. */
const AREA_SOURCE: Record<string, string | null> = {
  'insurance.notices': 'insurance.policies.notices',
  'insurance.reports': 'insurance.overview',
  'insurance.credentials': null,                       // retired (owner, answer 5); the stored logins are kept
  'payroll.exceptions': 'payroll.runs.hours',
  'payroll.tubs': 'payroll.runs.tubs',
  'admin.properties': 'insurance.lists.properties',
  'admin.ai': 'insurance.renewals.reminders',          // AI settings live with the reminder settings (answer 7)
};

/** Old actions that were merged into another, or became a part's Edit. */
const ACTION_SOURCE: Record<string, { source: string | null; need?: 'view' | 'edit' }> = {
  'insurance.undo': { source: 'insurance.end_policy' },
  'insurance.delete_document': { source: 'insurance.delete_policy' },
  'insurance.delete_notice': { source: 'insurance.delete_policy' },
  'insurance.renewal_settings': { source: 'insurance.renewals.reminders', need: 'edit' },
  'insurance.see_credentials': { source: null },
  'payroll.view_as_reviewer': { source: 'payroll.accept_answers' },
  'payroll.answer_exceptions': { source: 'payroll.accept_answers' },   // the office's answering; the reviewer has the switch
  'payroll.delete_run': { source: 'payroll.close_run' },
  'payroll.decide_tubs': { source: 'payroll.runs.tubs', need: 'edit' },
  'payroll.confirm_ctsavings': { source: 'payroll.people.ctsavings', need: 'edit' },
  'payroll.manage_settings': { source: 'payroll.people.settings', need: 'edit' },
  'compliance.mark_move_out': { source: 'compliance.move_outs.reasons', need: 'edit' },
};

/** Values held in snapshots, by the part that now shows them. */
const DATA_POINT_SOURCE: Record<string, string> = {
  'payroll.runs.data.gross_pay': 'payroll.runs.pay', 'payroll.runs.data.net_pay': 'payroll.runs.pay',
  'payroll.runs.data.pay_rates': 'payroll.runs.pay', 'payroll.runs.data.gas_pay': 'payroll.runs.pay',
  'payroll.runs.data.employer_tax': 'payroll.runs.pay', 'payroll.runs.data.contractor_pay': 'payroll.runs.pay',
  'payroll.runs.data.commissions': 'payroll.runs.pay', 'payroll.runs.data.deductions': 'payroll.runs.pay',
  'payroll.runs.data.bills': 'payroll.runs.billing', 'payroll.runs.data.totals': 'payroll.runs.billing',
  'payroll.runs.data.hours': 'payroll.runs.hours',
  'payroll.insights.data.cost_by_person': 'payroll.insights.person',
  'payroll.insights.data.cost_by_property': 'payroll.insights.property',
  'collections.cases.data.tenant_ssn_dob': 'collections.cases.identity',
  'collections.cases.data.ledger': 'collections.cases.balances',
  'insurance.reports.data.premium_totals': 'insurance.overview.cost',
};

/** Tables no part owns any more (retired permission, data kept). */
const RETIRED_TABLES = new Set(['portal_credentials']);
/** Tables read by a part but owned by none (written only by the database itself). */
const TABLE_FIELD_SOURCE: Record<string, string> = {
  change_log: 'admin.changelog.payroll',               // its fields sat in Pay runs: the payroll rows
  ai_usage: 'insurance.renewals.reminders',
};

function fieldSource(f: { key: string; area: string; column: { table: string; column: string } | null }): string | null {
  if (!f.column) return DATA_POINT_SOURCE[f.key] ?? null;
  const col = `${f.column.table}.${f.column.column}`;
  if (COLUMN_PART.has(col)) return COLUMN_PART.get(col)!;
  if (RETIRED_TABLES.has(f.column.table)) return null;
  return ownerForFields(f.column.table) ?? TABLE_FIELD_SOURCE[f.column.table] ?? null;
}

/**
 * Pages and parts that moved after pages and parts went live: the old key is derived from the new one,
 * so a check or a saved setting that still names it means what it meant (check-security rule 10 holds
 * policies to the new keys). The change log moved from Insurance to Administration (owner, Nov 26 2026;
 * scripts/sql/2026-11-26-change-log-administration.sql moved everyone's settings to the new keys).
 */
export const MOVED_KEYS: Readonly<Record<string, string>> = {
  'insurance.changelog': 'admin.changelog',
  'insurance.changelog.insurance': 'admin.changelog.insurance',
  'insurance.changelog.payroll': 'admin.changelog.payroll',
};

export const LEGACY: Legacy[] = [
  ...AREAS.filter((a) => !PAGE_BY_KEY.has(a.key)).map((a) => ({ key: a.key, kind: 'area' as const, source: AREA_SOURCE[a.key] ?? null })),
  ...FIELDS.map((f) => ({ key: f.key, kind: 'field' as const, source: fieldSource(f), sensitive: f.sensitive && f.key.startsWith('payroll.') })),
  ...ACTIONS.filter((a) => !PART_BY_KEY.has(a.key)).map((a) => ({ key: a.key, kind: 'action' as const, ...(ACTION_SOURCE[a.key] ?? { source: null }) })),
  // Kept as areas in the database too, so nothing counts the old page as an Insurance page.
  ...Object.entries(MOVED_KEYS).map(([key, source]) => ({ key, kind: 'area' as const, source })),
];
export const LEGACY_BY_KEY = new Map(LEGACY.map((l) => [l.key, l]));
