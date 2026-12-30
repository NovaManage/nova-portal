/**
 * The rows of the NTQ register, built the same way for the NTQ cases page and for the list beside a
 * case (owner, Dec 14 2026: the list beside a case has the register's own filters), so the two
 * always show the same cases with the same stage, portfolio, group and property.
 * Server-only: `groupingOf` reads the portal's property groups with the person's own session.
 */
import { STAGES, stageOf, nextStep, OUTCOMES, type StageKey, type CollectionsSettings } from '@/lib/collections';
import { dayWords } from '@/lib/dates';
import { groupNamesOf, propertyForRm, type Foundation } from '@/lib/property-foundation';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

/**
 * The PM calls on a case, for the call review on the register (owner, Nov 2026): before the quit
 * date, whether the call list went out; on the quit date, what the audit of the notes found. A
 * tenant who owes nothing needs no calls. Balances hidden from the person: nothing is said about owing.
 */
export function callsOf(c: any, st: StageKey): { calls: string | null; callsTone: 'ok' | 'warn' | 'stop' | 'neutral' | null; owes: boolean } {
  const owes = c.__hidden?.balances ? true : Number(c.owed_now ?? 1) > 0;
  if (!['pre_quit', 'quit_review', 'attorney_prep'].includes(st)) return { calls: null, callsTone: null, owes };
  if (!owes) return { calls: 'Not needed: nothing owed', callsTone: 'ok', owes };
  if (st === 'pre_quit') return c.prequit_sent_on ? { calls: `List sent ${dayWords(c.prequit_sent_on)}`, callsTone: 'neutral', owes } : { calls: 'List not sent', callsTone: 'warn', owes };
  const a = c.audit;
  if (!a) return { calls: 'Not audited yet', callsTone: 'neutral', owes };
  if (a.ok) return { calls: a.reached ? 'Done: tenant reached' : 'Done', callsTone: 'ok', owes };
  return { calls: `Missing: ${(a.missing ?? []).join(', ') || 'calls'}`, callsTone: 'stop', owes };
}

/**
 * Where a case's property sits, from the one property foundation (lib/property-foundation.ts): the
 * case's own `property_id` (filled by the database from its Rent Manager short code,
 * 2027-01-23-property-foundation.sql), else found the same way here for a row read before that. Its
 * portfolios and other groups are the portal's own (Lists › Property groups), a part taking every
 * group above it. Before Dec 15 2026 this matched the property by name, so a Rent Manager rename lost
 * the case its groups and a group holding a part never got its cases.
 */
export type Grouping = { propertyId: string | null; portfolios: string[]; groups: string[] };
export async function groupingOf(sb: any): Promise<{ foundation: Foundation; of: (c: any) => Grouping }> {
  const foundation = await loadPropertyFoundation(sb);
  const of = (c: any): Grouping => {
    const propertyId = c.property_id ?? propertyForRm(foundation, c.location_id, { short: c.property_short, name: c.property_name });
    return { propertyId, ...groupNamesOf(foundation, propertyId) };
  };
  return { foundation, of };
}

const ORDER = new Map(STAGES.map((x, i) => [x.key, i]));

/** One NTQ register row (app/collections/cases/CasesTable.tsx `Row`). */
export function ntqRowOf(c: any, s: CollectionsSettings, today: string, groupsOf: (c: any) => Grouping) {
  const st = stageOf(c, s, today) as StageKey;
  const n = nextStep(c, s, today);
  return {
    id: c.id, name: c.name, where: `${c.property_short ?? ''} ${c.unit ?? ''}`.trim(), location: c.location_name, pm: c.manager_name ?? null,
    property: c.property_short || c.property_name || '', propertyFull: c.property_name || c.property_short || '', ...groupsOf(c), propertySort: `${c.property_name || c.property_short || ''} ${c.unit ?? ''}`, unit: c.unit ?? '',
    intake: Boolean(c.intake),
    stage: st, stageLabel: STAGES.find((x) => x.key === st)?.label ?? st, stageOrder: ORDER.get(st) ?? 99,
    owed: Number(c.owed_now ?? c.balance_at_ntq ?? 0), test: Boolean(c.is_test), paid: Boolean(c.auto?.paid),
    noSsn: c.auto?.ssn === false, noDob: c.auto?.dob === false,
    // The one-press hand-off to the attorney, while it runs on the server or where it stopped (handOffToAttorney).
    sending: (c.checks?.handoff?.state === 'running' && Date.now() - Date.parse(c.checks.handoff.at) < 10 * 60_000) ? 'running'
      : c.checks?.handoff?.state === 'failed' && !c.sent_attorney_on ? 'failed' : null,
    next: st === 'closed' ? (OUTCOMES[c.outcome] ?? c.outcome ?? '') : n.text, due: st === 'closed' ? c.closed_on : n.due, late: st !== 'closed' && n.late,
    ...callsOf(c, st),
  };
}
export type NtqRow = ReturnType<typeof ntqRowOf>;

/**
 * The columns the Legal cases register reads (app/collections/court/page.tsx), and the list beside a legal case.
 * Of `auto` only the two flags the list shows (SSN, date of birth on file): the whole of it, with the history
 * notes read from Rent Manager, was the largest part of every Legal page (owner, Dec 16 2026: the list and each
 * case were slow to open). legalRows puts them back as `auto`.
 */
export const LEGAL_COLUMNS = 'id, status, name, location_id, tenant_id, tenant_display_id, location_name, property_short, property_name, property_id, unit, sent_attorney_on, docket_no, court, stip, closed_on, owed_now, auto_ssn:auto->ssn, auto_dob:auto->dob, is_test, hold_until';
export function legalRows<T extends Record<string, any>>(rows: T[]) {
  return rows.map(({ auto_ssn, auto_dob, ...r }) => ({ ...r, auto: { ssn: auto_ssn ?? undefined, dob: auto_dob ?? undefined } }));
}
