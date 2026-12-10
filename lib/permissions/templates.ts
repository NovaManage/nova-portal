/**
 * The built-in roles (owner, Nov 2026). A role is a saved set of page, part and action settings and
 * Pay and rates; choosing one fills them in, and the person can then differ from it (perm_overrides).
 * Editing a role changes everyone on it; their own differences stay. Built-in roles can be edited
 * and renamed on Roles but not deleted; anyone who manages permissions can add more.
 *
 * A role lists only what it gives. A page it leaves out is None; a part it leaves out follows its
 * page (a `defaultOff` part stays None); an action it leaves out is not allowed.
 *
 * Each gives what the matching role gave before pages and parts (scripts/fixtures/templates-before.mts),
 * so nobody loses an action they use (owner, answer 1); scripts/test-permissions.mts proves it and
 * names the few owner-approved differences. The time-card reviewer is not a role any more: it is a
 * switch on the person (profiles.time_card_reviewer), so "Time-card reviewer" became No access.
 */
import { PAGES, PAY, type Page } from '@/lib/permissions/pages';
import type { ModuleKey } from '@/lib/permissions/catalog';

export type Grants = Record<string, 'none' | 'view' | 'edit' | 'allow'>;

export type Template = {
  key: string;
  label: string;
  description: string;
  allAccess?: boolean;
  grants: Grants;
};

const MODULES: ModuleKey[] = ['insurance', 'payroll', 'collections', 'compliance', 'leasing', 'inventory'];

const pagesIn = (mods: ModuleKey[], level: 'view' | 'edit', except: string[] = []): Grants =>
  Object.fromEntries(PAGES.filter((p: Page) => mods.includes(p.module) && !except.includes(p.key)).map((p) => [p.key, level]));
const allow = (keys: string[]): Grants => Object.fromEntries(keys.map((k) => [k, 'allow']));

/** Refreshing Compliance only reads Rent Manager and AppWork again, so Read-only keeps it. */
const COMPLIANCE_REFRESH = ['compliance.today_refresh', 'compliance.refresh', 'compliance.tech_refresh'];

export const TEMPLATES: Template[] = [
  {
    key: 'administrator', label: 'Administrator', allAccess: true, grants: {},
    description: 'Everything, including pages added later, people and their permissions.',
  },
  {
    key: 'office_editor', label: 'Office editor',
    description: 'Sees and changes everything in the modules they are given. Does not manage people.',
    grants: {
      ...pagesIn(MODULES, 'edit', ['collections.settings', 'compliance.settings']),
      // The change log moved to Administration (Nov 26 2026); an editor keeps it as they had it in Insurance.
      'admin.changelog': 'edit',
      'compliance.settings': 'view',
      /* Collections setup: every section seen, not changed, except Testing, so an editor keeps starting a
         test case in Rent Manager, which needs Edit (owner, Nov 18: Carmen keeps it, nothing else changes).
         2026-11-25-permissions-office-editor-testing.sql. */
      'collections.settings': 'edit', 'collections.settings.timeline': 'view', 'collections.settings.people': 'view',
      'collections.settings.letters': 'view', 'collections.settings.payments': 'view', 'collections.settings.automation': 'view',
      [PAY]: 'allow',
      // What an editor could not change before: reminder settings, confirming MyCTSavings matches,
      // employees' payroll settings and the payroll emails ("Change payroll settings" was admin-only).
      'insurance.renewals.reminders': 'view', 'payroll.people.ctsavings': 'view',
      'payroll.people.settings': 'view', 'payroll.setup.emails': 'view',
      // They file with the attorney (owner, answer 12).
      'collections.cases.identity': 'edit',
      ...allow([
        'insurance.go_live', 'insurance.end_policy', 'insurance.email_brokers', 'insurance.read_documents_ai',
        'insurance.renewals_ai', 'insurance.send_test_reminder',
        'payroll.close_run', 'payroll.send_for_approval', 'payroll.mark_bill_paid',
        'collections.write_rm', 'collections.send_attorney', 'collections.fix_payments', 'collections.send_email',
        'collections.refresh', 'collections.review_rm', 'collections.review_read', 'collections.setup_test_case',
        'collections.setup_test_email',
        ...COMPLIANCE_REFRESH, 'compliance.change_tasks', 'compliance.create_orders', 'compliance.read_letters',
        'leasing.read_inbox', 'leasing.read_units',
        // Posting Inventory to Rent Manager is given to the Inventory lead by name (owner, Dec 9 2026).
        'inventory.read_now',
      ]),
    },
  },
  {
    key: 'read_only', label: 'Read-only',
    description: 'Sees everything in the modules they are given and changes nothing.',
    grants: { ...pagesIn(MODULES, 'view'), 'admin.changelog': 'view', [PAY]: 'allow', ...allow(COMPLIANCE_REFRESH) },
  },
  {
    key: 'no_access', label: 'No access',
    description: 'Opens nothing. A start for someone who needs one page, or who only answers time-card exceptions (the reviewer switch).',
    grants: {},
  },
  {
    key: 'insurance_data_entry', label: 'Insurance data entry',
    description: 'Enters policies, notices, renewals, claims and recommendations. Posting, cancelling and deleting stay with an editor.',
    grants: {
      'insurance.policies': 'edit', 'insurance.renewals': 'edit', 'insurance.claims': 'edit', 'insurance.recommendations': 'edit',
      'insurance.lists': 'view', 'insurance.overview': 'view', 'insurance.analytics': 'view', 'admin.changelog': 'view',
      'admin.changelog.payroll': 'none',
      // The lists they could see but not change before, now parts of the pages that show them.
      'insurance.renewals.standards': 'view', 'insurance.renewals.reminders': 'view', 'insurance.recommendations.settings': 'view',
    },
  },
  {
    key: 'back_charges', label: 'Back-charges',
    description: 'Works the pay run up to the owner bills: pulls Fingercheck and calculates back-charges. Does not see individual pay or post to Rent Manager.',
    grants: {
      'payroll.overview': 'edit', 'payroll.runs': 'edit', 'payroll.runs.tubs': 'view',
      'payroll.people': 'view', 'payroll.setup': 'view',
      ...allow(['payroll.pull_fingercheck']),
    },
  },
  {
    key: 'collections_staff', label: 'Collections staff',
    description: 'Works the monthly review and NTQ and legal cases. Setup, payment fixes and sharing stay with an editor.',
    grants: {
      'collections.today': 'edit', 'collections.cases': 'edit', 'collections.cases.identity': 'edit', 'collections.review': 'edit',
      'collections.payments': 'view', 'collections.performance': 'view', 'collections.settings': 'view',
      ...allow(['collections.send_attorney', 'collections.refresh', 'collections.review_read']),
    },
  },
  {
    key: 'field_staff', label: 'Field staff',
    description: 'The Inventory phone pages only: taking and bringing back stock, appliances and the count, in English or Spanish. No money.',
    grants: { 'inventory.field': 'edit' },
  },
];

export const TEMPLATE_BY_KEY = new Map(TEMPLATES.map((t) => [t.key, t]));
