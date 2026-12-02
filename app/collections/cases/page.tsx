import Link from 'next/link';
import BatchServed from './BatchServed';
import CasesTable from './CasesTable';
import { supabaseServer } from '@/lib/supabase/server';
import { loadSettings } from '@/lib/collections-run';
import { STAGES, stageOf, nextStep, todayNY, OUTCOMES, monthStart, type StageKey } from '@/lib/collections';
import NtqTabs from '@/components/collections/NtqTabs';
import { holds, myPermissions } from '@/lib/permissions/server';
import { caseAsSeen, seesBalances } from '@/lib/collections-parts';
import { Page, PageHead, plural } from '@/components/ui';
import { dayWords } from '@/lib/dates';

export const dynamic = 'force-dynamic';

/**
 * The PM calls on a case, for the call review on the register (owner, Nov 2026): before the quit
 * date, whether the call list went out; on the quit date, what the audit of the notes found. A
 * tenant who owes nothing needs no calls. Balances hidden from the person: nothing is said about owing.
 */
function callsOf(c: any, st: StageKey): { calls: string | null; callsTone: 'ok' | 'warn' | 'stop' | 'neutral' | null; owes: boolean } {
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
type Grouping = { portfolios: string[]; groups: string[] };
async function groupingOf(sb: any): Promise<(c: any) => Grouping> {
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

/** Every Notice to Quit from approval until it goes to the attorney. Each row opens the one case record. */
export default async function CasesPage({ searchParams }: { searchParams: Promise<{ stage?: string }> }) {
  const sb = await supabaseServer();
  const { stage } = await searchParams;
  const s = await loadSettings(sb);
  const today = todayNY();
  const q = sb.from('collections_cases_seen').select('*').order('approved_on', { ascending: false });
  // Closed court cases (and everything imported from the sheet) are on Legal cases, under Closed.
  // Any number of stages, comma-separated (owner, Nov 2026); none is every open stage. Closed ones are read only when asked for.
  const picked = String(stage ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  /* Every open case comes to the table, whatever is chosen, so the stage list can offer only the
     stages that have cases, with how many (owner, Nov 30 2026); the table filters. Closed ones are
     read only when asked for, and counted so "Closed" is offered only when there are any. */
  const [{ data: openRows }, { data: closedRows }, { count: closedCount }] = await Promise.all([
    q.eq('status', 'open'),
    picked.includes('closed') ? sb.from('collections_cases_seen').select('*').order('approved_on', { ascending: false })
      .eq('status', 'closed').is('sent_attorney_on', null).limit(300) : Promise.resolve({ data: [] as any[] }),
    sb.from('collections_cases_seen').select('id', { count: 'exact', head: true }).eq('status', 'closed').is('sent_attorney_on', null),
  ]);
  const data = [...(openRows ?? []), ...(closedRows ?? [])];
  // A case with the attorney lives on Legal cases; this register is the NTQ up to that point.
  const COURT: StageKey[] = ['in_court', 'stipulation'];
  const order = new Map(STAGES.map((x, i) => [x.key, i]));
  const p = await myPermissions();
  const groupsOf = await groupingOf(sb);
  // Balances and Tenant identity come off on the server when those parts are None (lib/collections-parts).
  const rows = (data ?? []).map((raw: any) => caseAsSeen(raw, p)).map((c: any) => {
    const st = stageOf(c, s, today) as StageKey;
    const n = nextStep(c, s, today);
    return {
      id: c.id, name: c.name, where: `${c.property_short ?? ''} ${c.unit ?? ''}`.trim(), location: c.location_name, pm: c.manager_name ?? null,
      property: c.property_short || c.property_name || '', propertyFull: c.property_name || c.property_short || '', ...groupsOf(c), propertySort: `${c.property_name || c.property_short || ''} ${c.unit ?? ''}`, unit: c.unit ?? '',
      intake: Boolean(c.intake),
      stage: st, stageLabel: STAGES.find((x) => x.key === st)?.label ?? st, stageOrder: order.get(st) ?? 99,
      owed: Number(c.owed_now ?? c.balance_at_ntq ?? 0), test: Boolean(c.is_test), paid: Boolean(c.auto?.paid),
      noSsn: c.auto?.ssn === false, noDob: c.auto?.dob === false,
      next: st === 'closed' ? (OUTCOMES[c.outcome] ?? c.outcome ?? '') : n.text, due: st === 'closed' ? c.closed_on : n.due, late: st !== 'closed' && n.late,
      ...callsOf(c, st),
    };
  }).filter((x) => !COURT.includes(x.stage))
    .sort((a, b) => (a.stageOrder - b.stageOrder) || String(a.due).localeCompare(String(b.due)));
  // Each stage with how many cases are at it now; the table offers only those with any.
  const stages = STAGES.filter((x) => !COURT.includes(x.key)).map((x) => ({ key: x.key, label: x.label,
    count: x.key === 'closed' ? (closedCount ?? 0) : rows.filter((r) => r.stage === x.key).length }));
  const inStage = rows.filter((r) => picked.length ? picked.includes(r.stage) : r.stage !== 'closed');
  // The NTQ section's tabs: this month's review and Section 8 run still to decide.
  const canReview = holds(p, 'collections.review');
  const { data: runs } = canReview ? await sb.from('collections_cycles').select('id, kind').eq('month', monthStart(today)) : { data: [] as any[] };
  const { data: undecided } = runs?.length ? await sb.from('collections_reviews').select('cycle_id').in('cycle_id', runs.map((c: any) => c.id))
    .is('decision', null).is('left_on', null).eq('in_case', false) : { data: [] as any[] };
  const count = (k: string) => (undecided ?? []).filter((r: any) => runs!.find((c: any) => c.id === r.cycle_id && (c.kind ?? 'regular') === k)).length;

  return (
    <Page template="list">
      <PageHead title={picked.length === 1 && picked[0] === 'closed' ? plural(inStage.length, 'closed NTQ case') : plural(inStage.length, 'NTQ case')}
        lede={<>Every Notice to Quit and attorney intake, from approval until it goes to the attorney; after that it is on <Link href="/collections/court">Legal cases</Link>.</>}
        actions={<BatchServed />} />
      <NtqTabs current="cases" review={canReview} cases toDecide={{ regular: count('regular'), section8: count('section8') }} />
      <CasesTable rows={rows} stage={stage ?? ''} stages={stages} owedHidden={!seesBalances(p)} canEdit={holds(p, 'collections.cases', 'edit')} />
    </Page>
  );
}
