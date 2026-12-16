import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { loadSettings } from '@/lib/collections-run';
import { stageOf, todayNY, isManaged, letterRemoval, brokenSinceKept } from '@/lib/collections';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { readAll } from '@/lib/supabase/read-all';
import LettersView from './LettersView';
import { Page, PageHead } from '@/components/ui';

export const dynamic = 'force-dynamic';

/** Every NTQ and reinstatement letter Rent Manager printed, in one place to print or download. */
export default async function LettersPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const sb = await supabaseServer();
  const { kind } = await searchParams;
  const today = todayNY();
  // All read together: one after another, each waited on the last.
  const [s, p, { data }, foundation] = await Promise.all([
    loadSettings(sb),
    myPermissions(),
    readAll(() => sb.from('collections_cases_seen').select('*').eq('status', 'open').order('id')),
    loadPropertyFoundation(sb),
  ]);
  const open = (data ?? []).filter((c: any) => isManaged(foundation, c.property_id))
    .map((c: any) => ({ c, stage: stageOf(c, s, today) }));
  const suggest = (c: any, stage: string, broken = 0) =>
    ['approved', 'issued'].includes(stage) && c.letters?.ntq ? letterRemoval(c, s, today, broken) : null;
  /* A new promise earns a wait only from someone who kept the last ones (as at the review): the
     review's promise checks are read only for the few letters a promise would take out. */
  const promised = open.filter(({ c, stage }) => suggest(c, stage)?.kind === 'promise').map(({ c }) => c.review_id).filter(Boolean);
  const { data: rv } = promised.length
    ? await sb.from('collections_reviews').select('id, promise_checks').in('id', promised)
    : { data: [] as any[] };
  const brokenOf = new Map((rv ?? []).map((r: any) => [r.id, brokenSinceKept((r.promise_checks ?? []) as any[])]));
  const rows = open.map(({ c, stage }) => {
    const remove = suggest(c, stage, brokenOf.get(c.review_id) ?? 0);
    // The page needs the letters, not the notes and ledger figures behind them: they stay on the server.
    const { auto: _a, audit: _b, court: _c, stip: _d, signed_ntq: _e, ...rest } = c;
    return { ...rest, stage, remove };
  });
  return (
    <Page template="list">
      <PageHead title="Letters" lede="The NTQs the portal made and the reinstatement letters from Rent Manager, to print, download or change together." />
      <LettersView rows={rows} kind={kind === 'reinstatement' ? 'reinstatement' : 'ntq'} foundation={foundation}
        ntqName={s.ntq_template_name} reName={s.reinstatement_template_name} canEdit={holds(p, 'collections.cases', 'edit')} />
    </Page>
  );
}
