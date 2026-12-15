import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal } from '@/lib/permissions/server';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { loadCases, loadInbox, loadPeople, loadVioSettings } from '@/lib/compliance-violations-data';
import { todayNY } from '@/lib/dates';
import ViolationsView from './ViolationsView';

export const dynamic = 'force-dynamic';

/**
 * City violations and Section 8 failed inspections: every case, open first, with the columns the old
 * sheet kept (owner, Dec 9 2026). ?kind=section8 opens on the Section 8 tab; ?show=late|soon|order|tocall|appeal|toset|abated
 * opens on those cases (Today and the morning email link here).
 */
export default async function ViolationsPage({ searchParams }: { searchParams: Promise<{ kind?: string; show?: string }> }) {
  const [q, sb] = await Promise.all([searchParams, supabaseServer()]);
  if (await refusal(sb, 'compliance.violations.cases', 'view')) notFound();
  const today = todayNY();
  const [cases, settings, inbox, people, p] = await Promise.all([
    loadCases(sb, today), loadVioSettings(sb), loadInbox(sb), loadPeople(sb), myPermissions(),
  ]);
  const foundation = await loadPropertyFoundation(sb);
  const shows = ['open', 'late', 'soon', 'order', 'tocall', 'appeal', 'toset', 'abated', 'closed', 'all'] as const;
  return (
    <ViolationsView cases={cases} today={today} dueSoonDays={settings.due_soon_days}
      waiting={inbox.filter((d) => d.status === 'read').length} reading={inbox.filter((d) => d.status === 'uploading').length}
      people={people} foundation={foundation} canEdit={holds(p, 'compliance.violations.cases', 'edit')}
      initialKind={q.kind === 'section8' ? 'section8' : 'city'}
      initialShow={shows.includes(q.show as any) ? (q.show as (typeof shows)[number]) : 'open'} />
  );
}
