/**
 * FIXTURE (Nov 2026): the seven templates as they were before pages and parts, on the older keys.
 * scripts/test-permissions.mts checks the new roles give the same, except the owner's listed changes.
 * Do not use in the app.
 *
 * The seven standard templates. A person starts from one and can then differ from
 * it in any area, field or action (perm_overrides); the People page shows where.
 *
 * A template lists only what it grants. Everything it leaves out is None, and a
 * field it leaves out follows its area. Templates are seeded into perm_templates /
 * perm_template_grants by scripts/permissions-seed.mts, which reads this file.
 *
 * The first four match the old roles exactly, so moving everyone over changes
 * nobody's access (admin → Administrator, editor → Office editor, viewer →
 * Read-only, reviewer → Time-card reviewer). The old per-module switch becomes
 * overrides: a module someone did not have is set to None for them.
 */
import { ACTIONS, AREAS, FIELDS, type ModuleKey } from '@/lib/permissions/catalog';

export type Grants = Record<string, 'none' | 'view' | 'edit' | 'allow'>;

export type Template = {
  key: string;
  label: string;
  description: string;
  allAccess?: boolean;
  grants: Grants;
};

const MODULES: ModuleKey[] = ['insurance', 'payroll', 'collections', 'compliance'];

const areasIn = (mods: ModuleKey[], level: 'view' | 'edit', except: string[] = []): Grants =>
  Object.fromEntries(AREAS.filter((a) => mods.includes(a.module) && !except.includes(a.key)).map((a) => [a.key, level]));

const allow = (keys: string[]): Grants => Object.fromEntries(keys.map((k) => [k, 'allow']));

/** Every pay figure: rates, gross and net pay, gas, taxes, 401(k), commissions. */
const PAY_FIELDS = FIELDS.filter((f) => f.sensitive && f.key.startsWith('payroll.')).map((f) => f.key);
const hidePay: Grants = Object.fromEntries(PAY_FIELDS.map((k) => [k, 'none']));

/**
 * Who holds each action today, from the inventory of every role check
 * (admin holds them all). Anything not listed here was admin-only.
 */
const EDITOR_ACTIONS = [
  'insurance.go_live', 'insurance.end_policy', 'insurance.undo', 'insurance.email_brokers',
  'insurance.read_documents_ai', 'insurance.send_test_reminder',
  'payroll.close_run', 'payroll.delete_run', 'payroll.send_for_approval', 'payroll.mark_bill_paid',
  'payroll.decide_tubs',
  'collections.write_rm', 'collections.send_attorney', 'collections.fix_payments', 'collections.send_email',
  'collections.refresh',
  'compliance.refresh', 'compliance.mark_move_out', 'compliance.change_tasks', // #96: the make-ready board's own action
];
// Read-only changes nothing. Refreshing only reads Rent Manager and AppWork again, so it
// stays; marking a move-out writes, so it moved to Office editor (owner's decision, Nov 2026).
const VIEWER_ACTIONS = ['compliance.refresh'];

export const TEMPLATES: Template[] = [
  {
    key: 'administrator', label: 'Administrator', allAccess: true, grants: {},
    description: 'Everything, including people and their permissions.',
  },
  {
    key: 'office_editor', label: 'Office editor',
    description: 'Sees and changes everything in the modules they are given. Does not manage people.',
    grants: {
      ...areasIn(MODULES, 'edit', ['insurance.credentials', 'collections.settings', 'compliance.settings']),
      'collections.settings': 'view', 'compliance.settings': 'view',
      'admin.properties': 'edit', 'admin.ai': 'view', ...allow(EDITOR_ACTIONS),
    },
  },
  {
    key: 'read_only', label: 'Read-only',
    description: 'Sees everything in the modules they are given and changes nothing.',
    grants: {
      ...areasIn(MODULES, 'view', ['insurance.credentials']), 'admin.properties': 'view', 'admin.ai': 'view',
      ...allow(VIEWER_ACTIONS),
    },
  },
  {
    key: 'time_card_reviewer', label: 'Time-card reviewer',
    description: 'Answers time-card exceptions and signs off the run. Never sees pay, rates or amounts.',
    grants: { 'payroll.exceptions': 'edit', ...allow(['payroll.answer_exceptions']), ...hidePay },
  },
  {
    key: 'insurance_data_entry', label: 'Insurance data entry',
    description: 'Enters policies, notices, renewals, claims and recommendations. Posting, cancelling and deleting stay with an editor.',
    grants: {
      'insurance.policies': 'edit', 'insurance.notices': 'edit', 'insurance.renewals': 'edit',
      'insurance.claims': 'edit', 'insurance.recommendations': 'edit',
      'insurance.lists': 'view', 'insurance.reports': 'view', 'admin.properties': 'view',
    },
  },
  {
    key: 'back_charges', label: 'Back-charges',
    description: 'Works the pay run up to the owner bills: pulls Fingercheck and calculates back-charges. Does not see individual pay or post to Rent Manager.',
    grants: {
      'payroll.runs': 'edit', 'payroll.exceptions': 'view', 'payroll.tubs': 'edit',
      'payroll.people': 'view', 'payroll.setup': 'view', 'admin.properties': 'view',
      ...allow(['payroll.pull_fingercheck']), ...hidePay,
    },
  },
  {
    key: 'collections_staff', label: 'Collections staff',
    description: 'Works the monthly review and NTQ and legal cases. Setup, payment fixes and sharing stay with an editor.',
    grants: {
      'collections.cases': 'edit', 'collections.review': 'edit', 'collections.payments': 'view',
      'collections.performance': 'view', 'collections.settings': 'view', 'admin.properties': 'view',
      ...allow(['collections.send_attorney', 'collections.refresh']),
    },
  },
];

export const ROLE_TO_TEMPLATE: Record<string, string> = {
  admin: 'administrator', editor: 'office_editor', viewer: 'read_only', reviewer: 'time_card_reviewer',
};

/** What a person who lacked a module gets set to None, so moving over changes nothing. */
export const keysOfModule = (m: ModuleKey) => [
  ...AREAS.filter((a) => a.module === m).map((a) => a.key),
  ...ACTIONS.filter((a) => a.module === m).map((a) => a.key),
];
