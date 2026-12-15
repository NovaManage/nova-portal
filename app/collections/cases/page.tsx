import Link from 'next/link';
import BatchServed from './BatchServed';
import CasesTable from './CasesTable';
import { supabaseServer } from '@/lib/supabase/server';
import { loadSettings } from '@/lib/collections-run';
import { STAGES, todayNY, monthStart, type StageKey } from '@/lib/collections';
import { groupingOf, ntqRowOf } from '@/lib/collections-registers';
import NtqTabs from '@/components/collections/NtqTabs';
import { holds, myPermissions } from '@/lib/permissions/server';
import { caseAsSeen, seesBalances } from '@/lib/collections-parts';
import { Page, PageHead, plural } from '@/components/ui';

export const dynamic = 'force-dynamic';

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
  const p = await myPermissions();
  const { foundation, of: groupsOf } = await groupingOf(sb);
  // Balances and Tenant identity come off on the server when those parts are None (lib/collections-parts).
  const rows = (data ?? []).map((raw: any) => caseAsSeen(raw, p)).map((c: any) => ntqRowOf(c, s, today, groupsOf))
    .filter((x) => !COURT.includes(x.stage))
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
      <CasesTable rows={rows} foundation={foundation} stage={stage ?? ''} stages={stages} owedHidden={!seesBalances(p)} canEdit={holds(p, 'collections.cases', 'edit')} />
    </Page>
  );
}
