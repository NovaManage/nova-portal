import { notFound, redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { loadSettings } from '@/lib/collections-run';
import { rmPostingEnabled } from '@/lib/rm-client';
import { todayNY, caseDay, DO_NOT_NTQ, stageOf, nextStep, stepTiming, courtStatus, STAGES, type StageKey } from '@/lib/collections';
import { benchmarks } from '@/lib/collections-journey';
import CaseView, { type RegCase } from './CaseView';
import { stripCalls } from '@/lib/permissions/redact';
import { tableReader } from '@/lib/permissions/pay-reader';
import { caseAsSeen, eventsAsSeen, seesCalls, seesFilings } from '@/lib/collections-parts';

/**
 * One case: the same record whether it is still at the NTQ or with the attorney. Its
 * address follows where it is (a case with the attorney lives under Legal cases, so the
 * menu and the crumbs say so); the old address of either kind still opens it. Beside it,
 * the register of every open case, NTQ and Legal, so the next one is one click away.
 */
export async function caseScreen(id: string, where: 'ntq' | 'court') {
  const sb = await supabaseServer();
  /* The calls are readable with one's own session only with the transcript, the recording and
     the tenant's number: read for anyone else who may see Cases, and stripped (stripCalls). */
  const callReader = await tableReader(sb, 'collections_calls');
  const [{ data: c }, { data: events }, s, { data: docs }, { data: writes }, { data: calls }, { data: open }, { data: all }] = await Promise.all([
    sb.from('collections_cases_seen').select('*').eq('id', id).maybeSingle(),
    sb.from('collections_events_seen').select('id, at, kind, text, by, undo, undo_rm, undone_at').eq('case_id', id).order('at', { ascending: false }),
    loadSettings(sb),
    sb.from('collections_court_docs').select('id, title, filed_on, summary, added_at').eq('case_id', id).order('filed_on', { ascending: false, nullsFirst: false }),
    sb.from('collections_rm_writes').select('id, at, step, ok, error').eq('case_id', id).order('at', { ascending: false }).limit(40),
    sb.from('collections_cases_seen').select('location_id, tenant_id, approved_on').eq('id', id).maybeSingle().then(async ({ data: k }) => k
      ? callReader.db.from('collections_calls').select('*').eq('location_id', k.location_id).eq('tenant_id', k.tenant_id)
        .gte('at', new Date(Date.parse(k.approved_on) - 30 * 86400000).toISOString()).order('at', { ascending: false }).limit(40)
      : { data: [] }),
    // The register beside the record: every open case, read as the registers read them.
    sb.from('collections_cases_seen').select('*').eq('status', 'open'),
    /* The typical timeline, from every case: dates only. Read with the rest, from the table: through
       collections_cases_seen it waited for everything above and then worked out every case's hidden
       balances only to read dates (1.3 seconds of a 2-second page, Nov 24 2026). The view reads this
       table with the person's own rights, so the same rows come back, and these columns are ones
       everyone who may see cases may read. */
    sb.from('collections_cases_seen').select('issued_on, approved_on, sent_marshal_on, served_on, quit_on, sent_attorney_on, court, closed_on, is_test'),
  ]);
  if (!c) notFound();
  if (where === 'ntq' && c.sent_attorney_on) redirect(`/collections/court/${id}`);
  if (where === 'court' && !c.sent_attorney_on) redirect(`/collections/cases/${id}`);
  const ids = [...new Set((events ?? []).map((e: any) => e.by).filter(Boolean))];
  const [{ data: people }, p, { data: pm }, { data: prev }, { data: review }] = await Promise.all([
    ids.length ? sb.from('profiles').select('id, full_name').in('id', ids) : Promise.resolve({ data: [] as any[] }),
    myPermissions(),
    c.manager_name ? sb.from('collections_pm_contacts').select('*').eq('manager_name', c.manager_name).maybeSingle() : Promise.resolve({ data: null }),
    sb.from('collections_cases_seen').select('id, approved_on, outcome').eq('location_id', c.location_id).eq('tenant_id', c.tenant_id).neq('id', id).order('approved_on'),
    c.review_id ? sb.from('collections_reviews').select('do_not_ntq, notes').eq('id', c.review_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const bench = benchmarks(all ?? []);
  const names = Object.fromEntries((people ?? []).map((x: any) => [x.id, x.full_name]));
  const dnq = review?.do_not_ntq
    ? ((review.notes ?? []) as any[]).find((n) => DO_NOT_NTQ.test(n.text)) : null;
  const today = todayNY();
  const reg: RegCase[] = [...(open ?? []), ...(c.status === 'open' ? [] : [c])].map((x: any) => {
    const d = caseDay(x, today);
    const st = stageOf(x, s, d) as StageKey;
    const n = nextStep(x, s, d);
    const legal = Boolean(x.sent_attorney_on);
    return { id: x.id, name: x.name, owed: Number(x.owed_now ?? x.balance_at_ntq ?? 0), legal, where: `${x.property_short ?? ''} ${x.unit ?? ''}`.trim(),
      stage: legal ? courtStatus(x.sent_attorney_on, x.court ?? {}, x.closed_on) : STAGES.find((y) => y.key === st)?.label ?? st,
      due: n.due, timing: stepTiming(n, d), test: Boolean(x.is_test) };
  });
  // The head names the location only when the open cases beside it span more than one.
  const manyLocations = new Set([...(open ?? []), c].map((x: any) => x.location_name ?? '')).size > 1;
  /* Each part of the case as this person holds it, cut on the server (lib/collections-parts): a part
     at None never reaches the page. The register beside it shows the owed figure only with Balances. */
  const seen = caseAsSeen(c, p);
  const regSeen = reg.map((r) => (seen.__hidden?.balances ? { ...r, owed: null as any } : r));
  return <CaseView c={seen} settings={s} today={caseDay(c, today)} canEdit={holds(p, 'collections.cases', 'edit')} register={regSeen} manyLocations={manyLocations}
    events={eventsAsSeen(events ?? [], p).map((e: any) => ({ ...e, who: e.by ? names[e.by] ?? 'Someone' : 'Automatic' }))}
    bench={bench} pm={pm} history={prev ?? []} docs={seesFilings(p) ? docs ?? [] : []} writes={writes ?? []}
    calls={seesCalls(p) ? stripCalls(calls ?? [], p) : []} postingOn={rmPostingEnabled()}
    dnqNote={review?.do_not_ntq ? (dnq ? `${dnq.at.slice(0, 10)}: ${dnq.text}` : 'A recent history note says not to issue one.') : null} />;
}
