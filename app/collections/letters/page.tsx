import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { loadSettings } from '@/lib/collections-run';
import { stageOf, todayNY } from '@/lib/collections';
import LettersView from './LettersView';
import { Page, PageHead } from '@/components/ui';

export const dynamic = 'force-dynamic';

/** Every NTQ and reinstatement letter Rent Manager printed, in one place to print or download. */
export default async function LettersPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const sb = await supabaseServer();
  const { kind } = await searchParams;
  const s = await loadSettings(sb);
  const today = todayNY();
  const { data } = await sb.from('collections_cases_seen')
    .select('*')
    .eq('status', 'open');
  const rows = (data ?? []).map((c: any) => ({ ...c, stage: stageOf(c, s, today) }));
  const p = await myPermissions();
  return (
    <Page template="list">
      <PageHead title="Letters" lede="The NTQs the portal made and the reinstatement letters from Rent Manager, to print or download together." />
      <LettersView rows={rows} kind={kind === 'reinstatement' ? 'reinstatement' : 'ntq'}
        ntqName={s.ntq_template_name} reName={s.reinstatement_template_name} canEdit={holds(p, 'collections.cases', 'edit')} />
    </Page>
  );
}
