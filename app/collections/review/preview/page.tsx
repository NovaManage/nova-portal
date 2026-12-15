import Link from 'next/link';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { loadSettings } from '@/lib/collections-run';
import { todayNY, addDays, monthStart, reviewDateFor, section8DateFor } from '@/lib/collections';
import { Disclosure, Mark, Page, PageHead, fmtDate, fmtMoney } from '@/components/ui';
import PreviewView from './PreviewView';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** What the 15th will look like, run now without saving anything. */
export default async function PreviewPage() {
  const sb = await supabaseServer();
  const s = await loadSettings(sb);
  const today = todayNY();
  // This month's review day if it is still ahead, else next month's (moved off a weekend, or a Friday per Setup).
  const thisMonth = monthStart(today);
  const month = today <= reviewDateFor(thisMonth, s) ? thisMonth : monthStart(addDays(thisMonth, 32));
  const runOn = reviewDateFor(month, s);
  const s8On = section8DateFor(month, s);
  const { data: pv } = await sb.from('collections_previews').select('*').order('run_at', { ascending: false }).limit(1).maybeSingle();
  const [p, foundation] = await Promise.all([myPermissions(), loadPropertyFoundation(sb)]);
  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Collections', href: '/collections' }, { label: 'NTQ', href: '/collections/review' }, { label: 'The next review, previewed' }]}
        title="The next review, previewed"
        lede={<>The next review runs by itself on <strong>{fmtDate(runOn)}</strong> at 6:20 AM, and the Section 8 run on <strong>{fmtDate(s8On)}</strong>. This shows who they would list if they ran now. Nothing here is saved, decided or sent to Rent Manager.</>} />
      <Disclosure summary="How the monthly review works">
        <ol className="n-numbered">
          <li><Mark state="todo">1</Mark><span><b>6:20 AM on the {s.review_day}th</b>, or the Monday after when it falls on a weekend{s.review_friday_to_monday !== false ? ' or a Friday' : ''}. Rent Manager is read for every location in Setup.</span></li>
          <li><Mark state="todo">2</Mark><span><b>Who is listed.</b> Everyone owing more than a month’s rent and at least {fmtMoney(s.min_balance, { whole: true })}, leaving out Section 8 charges ({s.excluded_codes.join(', ')}). Tenants with an open case, an open eviction in Rent Manager, or an eviction closed as Evicted are left out.</span></li>
          <li><Mark state="todo">3</Mark><span><b>Section 8 tenants</b> (a Section 8 recurring charge) are not on the review. The weekday after, a run of their own lists those owing more than a month of their own rent; each goes to the attorney as an intake.</span></li>
          <li><Mark state="todo">4</Mark><span><b>A suggestion each.</b> NTQ, Attorney intake, Wait or Skip, from what they owe, what they paid this month, their last 6 months and any promise, checked against what they actually paid. On the real run AI also reads three months of history notes, their attached files and calls.</span></li>
          <li><Mark state="todo">5</Mark><span><b>You decide.</b> NTQ issues it in Rent Manager at once and makes the letter. Attorney intake starts the eviction in Rent Manager and leaves the NTQ to the attorney. Wait and Skip ask why; Wait brings them back on the date. A PM’s “Do NOT issue NTQ” note always needs your reason.</span></li>
        </ol>
        <p className="n-footnote">More tests: <Link href="/collections/setup#testing">Setup, Testing and emails</Link>.</p>
      </Disclosure>
      <PreviewView preview={pv} foundation={foundation} canEdit={holds(p, 'collections.review', 'edit')} rmUrl={s.rm_tenant_url} />
    </Page>
  );
}
