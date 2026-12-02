/**
 * FIXTURE: who is on live and what each should hold once moved to pages and parts, exactly as
 * docs/permissions-plan.md §5 says (owner-approved, Nov 18, 2026). The main migration
 * (scripts/sql/2026-11-25-permissions-pages.sql) refuses to finish unless every person on live is
 * here and holds, on every page, part and action and Pay and rates, what this works out to
 * (security review M1: the proof covers the new keys too, not only the older ones).
 *
 * Each person is their role after the move plus their own differences, set at page level as §5
 * says them. Two are switched off on live and stay off; they are proven like everyone else.
 */
import { PAGES as PAGES_NOW } from '@/lib/permissions/pages';
import { pagesAsOfNov25 } from '../permissions-made-later.mts';

// The pages as they were then: the change log still in Insurance (moved Nov 26 2026).
const PAGES = pagesAsOfNov25(PAGES_NOW);

const pagesOf = (...modules: string[]) => PAGES.filter((p) => modules.includes(p.module)).map((p) => p.key);
const all = (keys: string[], level: string) => Object.fromEntries(keys.map((k) => [k, level]));

export type LivePerson = { name: string; role: string; own: Record<string, string>; reviewer?: boolean; off?: boolean };

export const LIVE_PEOPLE: LivePerson[] = [
  // 5.1
  { name: 'Avery Ostrom', role: 'administrator', own: {} },
  // 5.2 Collections and Compliance set to None, as today.
  { name: 'Bella', role: 'administrator', own: all(pagesOf('collections', 'compliance'), 'none') },
  // 5.3 Collections only.
  // No Pay and rates: she has no Payroll page (§5 says not allowed; the role's Pay and rates goes only to those who saw pay before).
  { name: 'Carmen Holt', role: 'office_editor', own: { ...all(pagesOf('insurance', 'payroll', 'compliance'), 'none'), 'sensitive.pay': 'none' } },
  // 5.4 Insurance only: the change log's Insurance changes, not its Payroll changes (he has no Pay runs).
  { name: 'Instinct', role: 'office_editor',
    own: { ...all(pagesOf('payroll', 'collections', 'compliance'), 'none'), 'insurance.changelog.payroll': 'none', 'sensitive.pay': 'none' } },
  // 5.5 Compliance only.
  // Compliance setup set to None on live on Nov 18, 2026 (perm_audit), after §5 was first written.
  { name: 'Ivan Varga', role: 'read_only', own: { ...all(pagesOf('insurance', 'payroll', 'collections'), 'none'), 'compliance.settings': 'none', 'sensitive.pay': 'none' } },
  // 5.6 No access, the reviewer switch, and Technicians View as her own difference.
  { name: 'Sofia Penhale', role: 'no_access', own: { 'compliance.technicians': 'view' }, reviewer: true },
  // 5.7 Read-only, Compliance at Edit and marking move-outs; Pay and rates kept (answer 4).
  { name: 'Dana Marsh', role: 'read_only',
    own: { ...all(pagesOf('compliance'), 'edit'), 'compliance.mark_move_out': 'allow', 'compliance.change_tasks': 'allow' } },
  // 5.8 Switched off; moved like any other Administrator.
  { name: 'Claude Portal Test', role: 'administrator', own: {}, off: true },
  // 5.9 Switched off; read-only Insurance, as its settings are today.
  { name: 'Nova Realty Management', role: 'read_only',
    own: { ...all(pagesOf('payroll', 'collections', 'compliance'), 'none'), 'insurance.changelog.payroll': 'none', 'sensitive.pay': 'none' }, off: true },
];
