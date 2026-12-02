import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { todayNY } from '@/lib/collections';
import { loadSettings } from '@/lib/collections-run';
import { seesBalances } from '@/lib/collections-parts';
import CourtSheet from './CourtSheet';
import Link from 'next/link';
import { Page, PageHead, plural } from '@/components/ui';

export const dynamic = 'force-dynamic';

/** The Eviction Status sheet, kept by the portal: same tabs, columns, status and follow-up dates. */
export default async function CourtPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams;
  const sb = await supabaseServer();
  const s = await loadSettings(sb);
  const p = await myPermissions();
  const { data } = await sb.from('collections_cases_seen')
    .select('id, status, name, location_id, tenant_id, tenant_display_id, location_name, property_short, property_name, unit, sent_attorney_on, docket_no, court, stip, closed_on, owed_now, auto, is_test, hold_until')
    .not('sent_attorney_on', 'is', null);
  const open = (data ?? []).filter((r: any) => r.status !== 'closed').length;
  return (
    <Page template="list">
      <PageHead title={plural(open, 'legal case')} lede={<>Every case with the attorney and its next follow-up; cases still at the NTQ are on <Link href="/collections/cases">NTQ cases</Link>.</>} />
      <CourtSheet rows={data ?? []} today={todayNY()} rmUrl={s.rm_tenant_url} canEdit={holds(p, 'collections.cases', 'edit')} initialStatus={status ?? null} owedHidden={!seesBalances(p)} />
    </Page>
  );
}
