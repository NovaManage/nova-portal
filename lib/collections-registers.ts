/**
 * The rows of the NTQ register, built the same way for the NTQ cases page and for the list beside a
 * case (owner, Dec 14 2026: the list beside a case has the register's own filters), so the two
 * always show the same cases with the same stage, portfolio, group and property.
 * Server-only: `groupingOf` reads the portal's property groups with the person's own session.
 */
import { STAGES, stageOf, nextStep, OUTCOMES, type StageKey, type CollectionsSettings } from '@/lib/collections';
import { dayWords } from '@/lib/dates';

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
 * The portfolios and other property groups a case's property is in, by their full names (owner, Nov 30
 * 2026), from the portal's own property groups (Lists › Property groups). A case names its property as
 * Rent Manager does; the portal's property is the one in the same location with the same name (every
 * property in the portal is a Rent Manager property, and locations are never mixed).
 */
export type Grouping = { portfolios: string[]; groups: string[] };
export async function groupingOf(sb: any): Promise<(c: any) => Grouping> {
  const [{ data: props }, { data: groups }, { data: members }] = await Promise.all([
    sb.from('properties').select('id, name, rm_location_id'),
    sb.from('property_groups').select('id, name, kind, active'),
    sb.from('property_group_members').select('group_id, property_id'),
  ]);
  const byKey = new Map<string, string>();
  for (const p of props ?? []) if (p.rm_location_id != null && p.name) byKey.set(`${p.rm_location_id}|${String(p.name).trim().toLowerCase()}`, p.id);
  const group = new Map<string, any>((groups ?? []).filter((g: any) => g.active !== false).map((g: any) => [g.id, g]));
  const of = new Map<string, Grouping>();
  for (const m of members ?? []) {
    const g = group.get(m.group_id); if (!g) continue;
    const x = of.get(m.property_id) ?? { portfolios: [], groups: [] };
    (g.kind === 'portfolio' ? x.portfolios : x.groups).push(g.name);
    of.set(m.property_id, x);
  }
  return (c: any) => of.get(byKey.get(`${c.location_id}|${String(c.property_name ?? '').trim().toLowerCase()}`) ?? '') ?? { portfolios: [], groups: [] };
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
    next: st === 'closed' ? (OUTCOMES[c.outcome] ?? c.outcome ?? '') : n.text, due: st === 'closed' ? c.closed_on : n.due, late: st !== 'closed' && n.late,
    ...callsOf(c, st),
  };
}
export type NtqRow = ReturnType<typeof ntqRowOf>;

/** The columns the Legal cases register reads (app/collections/court/page.tsx), and the list beside a legal case. */
export const LEGAL_COLUMNS = 'id, status, name, location_id, tenant_id, tenant_display_id, location_name, property_short, property_name, unit, sent_attorney_on, docket_no, court, stip, closed_on, owed_now, auto, is_test, hold_until';
