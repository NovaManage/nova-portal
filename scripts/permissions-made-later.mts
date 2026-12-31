import type { ModuleKey } from '@/lib/permissions/catalog';
import type { Page, Part } from '@/lib/permissions/pages';

/**
 * Tables made after the pages-and-parts migrations were applied (Nov 25 2026). Those migrations are
 * generated from lib/permissions and checked against the files already applied, so a later table is
 * left out of them: it is born with its own read and Edit-only write rules in the migration named
 * here, and check-security.sql holds it to the same rules (4, 10, 11) as every other table.
 */
export const MADE_LATER: Record<string, string> = {
  payroll_reminders: '2026-12-02-payroll-reminders-and-settings-log.sql',
  payroll_punch_edits: '2026-12-04-payroll-punch-edits.sql',
  quote_review_answers: '2026-12-20-insurance-renewal-end-to-end.sql',
  policy_coverage_terms: '2026-12-20-insurance-renewal-end-to-end.sql',
  renewal_learnings: '2026-12-20-insurance-renewal-end-to-end.sql',
  compliance_mr_week_units: '2026-12-22-compliance-make-ready-week-units.sql',
  compliance_accepted_time: '2026-12-24-compliance-accepted-time.sql',
  compliance_order_assignments: '2027-02-07-compliance-order-history.sql',
  compliance_tech_activity: '2027-02-20-compliance-tech-activity.sql',
  leasing_settings: '2026-12-25-leasing.sql',
  leasing_listings: '2026-12-25-leasing.sql',
  leasing_agents: '2026-12-25-leasing.sql',
  leasing_agent_properties: '2026-12-25-leasing.sql',
  leasing_leads: '2026-12-25-leasing.sql',
  leasing_events: '2026-12-25-leasing.sql',
  leasing_inbox_runs: '2026-12-25-leasing.sql',
  leasing_inbox_skipped: '2026-12-25-leasing.sql',
  leasing_units: '2026-12-26-leasing-units.sql',
  leasing_unit_facts: '2026-12-26-leasing-units.sql',
  leasing_unit_reads: '2026-12-26-leasing-units.sql',
  leasing_lead_rm: '2026-12-28-leasing-outcomes-phone-calendar.sql',
  leasing_calls: '2026-12-28-leasing-outcomes-phone-calendar.sql',
  leasing_showings: '2026-12-28-leasing-outcomes-phone-calendar.sql',
  leasing_job_runs: '2026-12-28-leasing-outcomes-phone-calendar.sql',
  leasing_unit_types: '2026-12-29-leasing-unit-types-links.sql',
  module_exclusions: '2027-01-27-shared-module-exclusions.sql',
  property_streets: '2027-01-28-shared-property-structure.sql',
  appwork_paint_jobs: '2027-01-04-payroll-unit-paint.sql',
  compliance_vio_settings: '2027-01-10-compliance-violations.sql',
  compliance_vio_issuers: '2027-01-10-compliance-violations.sql',
  compliance_vio_cases: '2027-01-10-compliance-violations.sql',
  compliance_vio_items: '2027-01-10-compliance-violations.sql',
  compliance_vio_docs: '2027-01-10-compliance-violations.sql',
  compliance_vio_orders: '2027-01-10-compliance-violations.sql',
  compliance_vio_events: '2027-01-10-compliance-violations.sql',
  compliance_vio_writes: '2027-01-10-compliance-violations.sql',
  inventory_settings: '2027-01-10-inventory.sql',
  inventory_items: '2027-01-10-inventory.sql',
  inventory_rm_map: '2027-01-10-inventory.sql',
  inventory_rm_customers: '2027-01-10-inventory.sql',
  inventory_units: '2027-01-10-inventory.sql',
  inventory_documents: '2027-01-10-inventory.sql',
  inventory_purchases: '2027-01-10-inventory.sql',
  inventory_purchase_lines: '2027-01-10-inventory.sql',
  inventory_vendor_lines: '2027-01-10-inventory.sql',
  inventory_lots: '2027-01-10-inventory.sql',
  inventory_pieces: '2027-01-10-inventory.sql',
  inventory_piece_costs: '2027-01-10-inventory.sql',
  inventory_moves: '2027-01-10-inventory.sql',
  inventory_move_costs: '2027-01-10-inventory.sql',
  inventory_counts: '2027-01-10-inventory.sql',
  inventory_count_lines: '2027-01-10-inventory.sql',
  inventory_runs: '2027-01-10-inventory.sql',
  inventory_run_bills: '2027-01-10-inventory.sql',
  inventory_run_lines: '2027-01-10-inventory.sql',
  inventory_rm_postings: '2027-01-10-inventory.sql',
  inventory_flags: '2027-01-10-inventory.sql',
};

/**
 * Catalog keys (a part or an action) added after the same migrations, for the same reason: the generated
 * Nov 25 catalog leaves them out, and the migration named here adds each one to the catalog itself.
 */
export const KEYS_MADE_LATER: Record<string, string> = {
  'payroll.edit_punches': '2026-12-04-payroll-punch-edits.sql',
  'admin.changelog.collections': '2026-11-26-change-log-administration.sql',
  'admin.changelog.compliance': '2026-11-26-change-log-administration.sql',
  'admin.changelog.admin': '2026-11-26-change-log-administration.sql',
  'admin.changelog.leasing': '2026-12-25-leasing.sql',
  'compliance.today.violations': '2027-01-10-compliance-violations.sql',
  'compliance.settings.violations': '2027-01-10-compliance-violations.sql',
  'admin.changelog.inventory': '2027-01-10-inventory.sql',
  'compliance.list_units_mr': '2027-02-15-leasing-reserve-list-brokers.sql',
  'compliance.list_units_mo': '2027-02-15-leasing-reserve-list-brokers.sql',
};

/**
 * Whole pages added after the same migrations, with every part and action on them (a module made
 * later: Leasing). The Nov 25 files leave them out; the migration named here adds them to the catalog.
 */
export const PAGES_MADE_LATER: Record<string, string> = {
  'leasing.today': '2026-12-25-leasing.sql',
  'leasing.leads': '2026-12-25-leasing.sql',
  'leasing.settings': '2026-12-25-leasing.sql',
  'leasing.units': '2026-12-26-leasing-units.sql',
  'leasing.reports': '2026-12-28-leasing-outcomes-phone-calendar.sql',
  'leasing.calendar': '2026-12-30-leasing-calendar.sql',
  'leasing.brokers': '2027-02-15-leasing-reserve-list-brokers.sql',
  'compliance.violations': '2027-01-10-compliance-violations.sql',
  'inventory.today': '2027-01-10-inventory.sql',
  'inventory.purchases': '2027-01-10-inventory.sql',
  'inventory.stock': '2027-01-10-inventory.sql',
  'inventory.appliances': '2027-01-10-inventory.sql',
  'inventory.activity': '2027-01-10-inventory.sql',
  'inventory.billing': '2027-01-10-inventory.sql',
  'inventory.setup': '2027-01-10-inventory.sql',
  'inventory.field': '2027-01-10-inventory.sql',
};

/**
 * Pages moved to another module after the same migrations, under a new key. The Nov 25 files are
 * generated from the catalog as it was then: the page under its old key, in its old place, with the
 * parts it had. The migration named here moves everyone's settings to the new keys and keeps the old
 * ones as derived (lib/permissions/legacy.ts MOVED_KEYS).
 */
type Moved = { file: string; key: string; module: ModuleKey; what: string; after: string; parts: Record<string, string> };
export const PAGES_MOVED_LATER: Record<string, Moved> = {
  'admin.changelog': {
    file: '2026-11-26-change-log-administration.sql', key: 'insurance.changelog', module: 'insurance',
    what: 'Every change, who made it and when.', after: 'insurance.lists',
    parts: { 'admin.changelog.insurance': 'insurance.changelog.insurance', 'admin.changelog.payroll': 'insurance.changelog.payroll' },
  },
};
/**
 * Pages renamed or reworded after the same migrations, as they read on Nov 25. A page's label and
 * description are only words on screen (and in the catalog), so no migration changed them.
 */
export const PAGE_WORDS_CHANGED_LATER: Record<string, { by: string; label: string; what: string }> = {
  'insurance.overview': { by: 'PR #142', label: 'Insurance overview', what: 'What needs someone now, what insurance costs, and where coverage falls short.' },
  'insurance.analytics': { by: 'PR #142', label: 'Analytics and history', what: 'What insurance cost over the years, and why.' },
  'insurance.lists': { by: 'PR #142', label: 'Lists and settings', what: 'Properties, groups, carriers, brokers, policy types and accounts.' },
  'collections.performance': { by: 'PR #152', label: 'Collections performance', what: 'The daily collections figures and who they are shared with.' },
};

/** Parts reworded after the same migrations, as they read on Nov 25: words on screen only, like the pages above. */
export const PART_WORDS_CHANGED_LATER: Record<string, { by: string; label: string; what: string }> = {
  'payroll.runs.tubs': { by: 'unit paints, Dec 8 2026', label: 'Tubs', what: 'Tub jobs from AppWork and what is billed for them.' },
};

/**
 * Parts and actions removed after the same migrations, as they were on Nov 25, with the tables they owned.
 * The migration named here drops them (and their tables) on the database.
 */
export const KEYS_REMOVED_LATER: Record<string, { file: string; page: string; after: string; part: Part }> = {
  'collections.share': {
    file: '2026-11-30-remove-performance-sharing.sql', page: 'collections.performance', after: 'collections.performance.issues',
    part: { key: 'collections.share', label: 'Share outside Nova', what: 'Invites or removes outside viewers, by email.', kind: 'action',
      needs: 'view', tables: ['collections_share_invites', 'collections_share_sessions'] } as Part,
  },
};

/** Tables taken out of an area after the same migrations (their own were dropped), as the area had them on Nov 25. */
export const AREA_TABLES_REMOVED_LATER: Record<string, string[]> = {
  'collections.performance': ['collections_share_invites', 'collections_share_sessions'],
};

/** Older keys (hidden-column settings) whose table was dropped later, as the Nov 25 catalog listed them, after the key named. */
export const LEGACY_REMOVED_LATER: { file: string; after: string; rows: { key: string; source: string; need?: string }[] }[] = [
  { file: '2026-11-30-remove-performance-sharing.sql', after: 'collections.performance.collections_dashboard_runs.error',
    rows: ['email', 'name', 'invited_at', 'revoked_at', 'last_seen_at', 'views']
      .map((c) => ({ key: `collections.performance.collections_share_invites.${c}`, source: 'collections.performance' })) },
];

/**
 * Tables a part began to read after the same migrations. Each is a reference list anyone with a page
 * may read already (lib/permissions/pages.ts REFERENCE), so no rule changed with it.
 */
export const READS_ADDED_LATER: Record<string, { by: string; tables: string[] }> = {
  'collections.cases.details': { by: 'PR #155', tables: ['properties', 'property_groups', 'property_group_members'] },
  'compliance.make_ready.board': { by: 'PR #150', tables: ['properties', 'property_groups', 'property_group_members',
    // Each unit's listing for leasing and its move-in (2027-02-15-leasing-reserve-list-brokers.sql).
    'leasing_units', 'leasing_unit_facts', 'leasing_unit_brokers', 'leasing_brokers'] },
  'compliance.move_outs.inspections': { by: '2027-02-15-leasing-reserve-list-brokers.sql', tables: ['leasing_units', 'leasing_unit_facts', 'leasing_unit_brokers', 'leasing_brokers'] },
};

const OLD_OF = new Map(Object.entries(PAGES_MOVED_LATER).flatMap(([k, m]) => [[k, m.key] as [string, string], ...Object.entries(m.parts)]));
const NEW_OF = new Map([...OLD_OF].map(([a, b]) => [b, a] as [string, string]));
/** A key as it was named on Nov 25, and back. */
export const asOfNov25 = (k: string) => OLD_OF.get(k) ?? k;
export const fromNov25 = (k: string) => NEW_OF.get(k) ?? k;

/** The catalog's pages as they were on Nov 25: moved pages back in their old place, later parts left out. */
export function pagesAsOfNov25(pages: readonly Page[]): Page[] {
  const out = pages.filter((p) => !(p.key in PAGES_MOVED_LATER) && !(p.key in PAGES_MADE_LATER)).map((p) => {
    const words = PAGE_WORDS_CHANGED_LATER[p.key];
    // A part made later is not in the Nov 25 files at all: its reads (properties, for one) would add
    // it to the read rules those files prove (compliance.today.violations, Jan 2027).
    const parts = p.parts.filter((x) => !(x.key in KEYS_MADE_LATER)).map((x0) => {
      const pw = PART_WORDS_CHANGED_LATER[x0.key];
      const x = pw ? { ...x0, label: pw.label, what: pw.what } : x0;
      const later = READS_ADDED_LATER[x.key];
      if (!later) return x;
      const reads = (x.reads ?? []).filter((t) => !later.tables.includes(t));
      const { reads: _, ...rest } = x;
      return reads.length ? { ...rest, reads } : rest;
    });
    for (const r of Object.values(KEYS_REMOVED_LATER).filter((r) => r.page === p.key)) {
      if (parts.some((x) => x.key === r.part.key)) throw new Error(`${r.part.key} is in the catalog again: take it out of KEYS_REMOVED_LATER`);
      const at = parts.findIndex((x) => x.key === r.after);
      if (at < 0) throw new Error(`${r.part.key}: no ${r.after} to put it after`);
      parts.splice(at + 1, 0, r.part);
    }
    return { ...p, ...(words ? { label: words.label, what: words.what } : {}), parts };
  });
  for (const p of pages.filter((x) => x.key in PAGES_MOVED_LATER)) {
    const m = PAGES_MOVED_LATER[p.key];
    const at = out.findIndex((x) => x.key === m.after);
    if (at < 0) throw new Error(`${p.key}: no ${m.after} to put it after`);
    out.splice(at + 1, 0, { ...p, key: m.key, module: m.module, what: m.what,
      parts: p.parts.filter((x) => !(x.key in KEYS_MADE_LATER)).map((x) => ({ ...x, key: asOfNov25(x.key) })) });
  }
  return out;
}
