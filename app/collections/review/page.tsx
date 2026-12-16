import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { Alert, Page, PageHead, fmtDate, fmtDateTime } from '@/components/ui';
import { loadSettings } from '@/lib/collections-run';
import ReviewTable from './ReviewTable';
import NtqTabs from '@/components/collections/NtqTabs';
import { addDays, monthStart, reviewDateFor, section8DateFor, todayNY, isManaged, type ReviewKind } from '@/lib/collections';
import { readAll } from '@/lib/supabase/read-all';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { stripCalls } from '@/lib/permissions/redact';
import { tableReader } from '@/lib/permissions/pay-reader';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * The monthly review: once a month, the start of the NTQ process. The 15th's review, or the
 * Section 8 run the weekday after it (?run=section8), where every tenant goes to the attorney.
 */
export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ month?: string; run?: string }> }) {
  const sb = await supabaseServer();
  const { month, run } = await searchParams;
  const kind: ReviewKind = run === 'section8' ? 'section8' : 'regular';
  // What doesn't depend on another read is read together: one after another, each one waited on the last.
  const [s, { data: all }, foundation, p, callReader] = await Promise.all([
    loadSettings(sb),
    sb.from('collections_cycles').select('*').order('month', { ascending: false }).limit(24),
    loadPropertyFoundation(sb),
    myPermissions(),
    /* The calls are Monthly review › Tenant details' own (owner's rule 2: not Cases'): read as that part
       shows them (tableReader via), and none at all when it is None. */
    tableReader(sb, 'collections_calls', 'collections.review.tenant'),
  ]);
  const cycles = (all ?? []).filter((c: any) => (c.kind ?? 'regular') === kind);
  const cycle = cycles.find((c: any) => c.month === month) ?? cycles[0] ?? null;
  // To decide this month, per run, for the tabs.
  const now = monthStart(todayNY());
  const thisMonth = (all ?? []).filter((c: any) => c.month === now);
  const [{ data: undecided }, list] = await Promise.all([
    thisMonth.length ? sb.from('collections_reviews').select('cycle_id').in('cycle_id', thisMonth.map((c: any) => c.id))
      .is('decision', null).is('left_on', null).eq('in_case', false) : Promise.resolve({ data: [] as any[] }),
    // Every row of the run (Supabase stops at 1,000).
    cycle ? readAll(() => sb.from('collections_reviews').select('*').eq('cycle_id', cycle.id).order('owed', { ascending: false }).order('id')) : Promise.resolve(null),
  ]);
  const count = (k: ReviewKind) => (undecided ?? []).filter((r: any) => thisMonth.find((c: any) => c.id === r.cycle_id && (c.kind ?? 'regular') === k)).length;
  const next = todayNY() <= reviewDateFor(now, s) ? now : monthStart(addDays(now, 32));
  // Without a property no longer managed (owner, Dec 15 2026).
  const rows = list ? list.data.filter((r: any) => isManaged(foundation, r.property_id)) : [];
  const ids = [...new Set((rows ?? []).map((r: any) => r.tenant_id))];
  const { data: found } = ids.length && !callReader.refused ? await callReader.db.from('collections_calls').select('*').in('tenant_id', ids)
    .gte('at', new Date(Date.now() - 92 * 86400000).toISOString()).order('at', { ascending: false }) : { data: [] as any[] };
  /* A tenant id is only unique inside its Rent Manager location: the same number is a
     different tenant in another location. Keep only the calls of a tenant on this list,
     in that tenant's own location. */
  const pairs = new Set((rows ?? []).map((r: any) => `${r.location_id}|${r.tenant_id}`));
  const calls = (found ?? []).filter((c: any) => pairs.has(`${c.location_id}|${c.tenant_id}`));

  const monthName = cycle ? new Date(cycle.month + 'T12:00:00Z').toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : null;
  const what = kind === 'section8' ? 'Section 8 run' : 'Monthly review';
  const read = cycle?.pulled_at ? `Read from Rent Manager ${fmtDateTime(cycle.pulled_at)}.` : 'Not read from Rent Manager yet.';
  return (
    <Page template="list">
      <PageHead title={monthName ? `${what}, ${monthName}` : what}
        lede={kind === 'section8'
          ? <>Section 8 tenants owing more than a month of their own rent; each goes to the attorney as an intake. Next run {fmtDate(section8DateFor(next, s), { weekday: true })}. {read}</>
          : <>Tenants owing more than a month’s rent (no Section 8), decided once a month: NTQ, attorney intake, wait or skip. Next review {fmtDate(reviewDateFor(next, s), { weekday: true })}. {read}</>} />
      <NtqTabs current={kind === 'section8' ? 'section8' : 'review'} review cases={holds(p, 'collections.cases')}
        toDecide={{ regular: count('regular'), section8: count('section8') }} />
      {/* The note is each failed location and what Rent Manager said (lib/collections-run): say what
          that means for this list and what to do, not just the bare note. */}
      {cycle?.note && <Alert tone="warn" title="Rent Manager could not be read for every location on this list.">
        Tenants there keep the figures from the last good read, and anyone new there is not listed yet. Read Rent Manager again to try once more. What Rent Manager said: {cycle.note}
      </Alert>}
      <ReviewTable rows={rows} foundation={foundation} calls={stripCalls(calls ?? [], callReader.perms)} canEdit={holds(p, 'collections.review', 'edit')} rmUrl={s.rm_tenant_url}
        months={cycles.map((c: any) => c.month)} month={cycle?.month ?? null} kind={kind} ntqFee={Number(s.ntq_fee)} />
    </Page>
  );
}
