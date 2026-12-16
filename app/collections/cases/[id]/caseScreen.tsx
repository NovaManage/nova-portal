import { readAll } from '@/lib/supabase/read-all';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { notFound, redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { loadSettings } from '@/lib/collections-run';
import { rmPostingEnabled } from '@/lib/rm-client';
import { todayNY, caseDay, DO_NOT_NTQ, STAGES, type StageKey } from '@/lib/collections';
import { groupingOf, ntqRowOf, LEGAL_COLUMNS, legalRows } from '@/lib/collections-registers';
import { benchmarks } from '@/lib/collections-journey';
import CaseView from './CaseView';
import type { Register } from './CaseRegList';
import { stripCalls } from '@/lib/permissions/redact';
import { tableReader } from '@/lib/permissions/pay-reader';
import { caseAsSeen, eventsAsSeen, seesCalls, seesFilings } from '@/lib/collections-parts';

/**
 * One case: the same record whether it is still at the NTQ or with the attorney. Its
 * address follows where it is (a case with the attorney lives under Legal cases, so the
 * menu and the crumbs say so); the old address of either kind still opens it. Beside it, the
 * register of its own kind (NTQ or Legal) with that register's filters, so the next one is one click away.
 */
export async function caseScreen(id: string, where: 'ntq' | 'court') {
  const sb = await supabaseServer();
  /* The calls are readable with one's own session only with the transcript, the recording and
     the tenant's number: read for anyone else who may see Cases, and stripped (stripCalls). */
  const callReading = tableReader(sb, 'collections_calls');
  // Read together, the permissions and the property list too: each one waited on the last (owner, Dec 16 2026: slow to open).
  const [{ data: c }, { data: events }, s, { data: docs }, { data: writes }, { data: calls }, { data: open }, { data: all }, p, foundation] = await Promise.all([
    sb.from('collections_cases_seen').select('*').eq('id', id).maybeSingle(),
    sb.from('collections_events_seen').select('id, at, kind, text, by, undo, undo_rm, undone_at').eq('case_id', id).order('at', { ascending: false }),
    loadSettings(sb),
    sb.from('collections_court_docs').select('id, title, filed_on, summary, added_at').eq('case_id', id).order('filed_on', { ascending: false, nullsFirst: false }),
    sb.from('collections_rm_writes').select('id, at, step, ok, error').eq('case_id', id).order('at', { ascending: false }).limit(40),
    Promise.all([sb.from('collections_cases_seen').select('location_id, tenant_id, approved_on').eq('id', id).maybeSingle(), callReading]).then(async ([{ data: k }, callReader]) => k
      ? callReader.db.from('collections_calls').select('*').eq('location_id', k.location_id).eq('tenant_id', k.tenant_id)
        .gte('at', new Date(Date.parse(k.approved_on) - 30 * 86400000).toISOString()).order('at', { ascending: false }).limit(40)
      : { data: [] }),
    /* The register beside the record: the cases of its own kind, read as that kind's register reads them
       (owner, Dec 14 2026: NTQ and legal are two registers, never mixed; each with its own filters). */
    where === 'court'
      ? readAll(() => sb.from('collections_cases_seen').select(LEGAL_COLUMNS).not('sent_attorney_on', 'is', null).order('id')).then((x) => ({ data: legalRows(x.data) }))
      : sb.from('collections_cases_seen').select('*').is('sent_attorney_on', null).or('status.eq.open,status.eq.closed').order('approved_on', { ascending: false }).limit(800),
    /* The typical timeline, from every case: dates only. Read with the rest, from the table: through
       collections_cases_seen it waited for everything above and then worked out every case's hidden
       balances only to read dates (1.3 seconds of a 2-second page, Nov 24 2026). The view reads this
       table with the person's own rights, so the same rows come back, and these columns are ones
       everyone who may see cases may read. */
    sb.from('collections_cases_seen').select('issued_on, approved_on, sent_marshal_on, served_on, quit_on, sent_attorney_on, court, closed_on, is_test'),
    myPermissions(),
    where === 'court' ? loadPropertyFoundation(sb) : Promise.resolve(null),
  ]);
  if (!c) notFound();
  if (where === 'ntq' && c.sent_attorney_on) redirect(`/collections/court/${id}`);
  if (where === 'court' && !c.sent_attorney_on) redirect(`/collections/cases/${id}`);
  const ids = [...new Set((events ?? []).map((e: any) => e.by).filter(Boolean))];
  const [{ data: people }, { data: pm }, { data: prev }, { data: review }] = await Promise.all([
    ids.length ? sb.from('profiles').select('id, full_name').in('id', ids) : Promise.resolve({ data: [] as any[] }),
    c.manager_name ? sb.from('collections_pm_contacts').select('*').eq('manager_name', c.manager_name).maybeSingle() : Promise.resolve({ data: null }),
    sb.from('collections_cases_seen').select('id, approved_on, outcome').eq('location_id', c.location_id).eq('tenant_id', c.tenant_id).neq('id', id).order('approved_on'),
    c.review_id ? sb.from('collections_reviews').select('do_not_ntq, notes').eq('id', c.review_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const bench = benchmarks(all ?? []);
  const names = Object.fromEntries((people ?? []).map((x: any) => [x.id, x.full_name]));
  const dnq = review?.do_not_ntq
    ? ((review.notes ?? []) as any[]).find((n) => DO_NOT_NTQ.test(n.text)) : null;
  const today = todayNY();
  // The head names the location only when the open cases beside it span more than one.
  const manyLocations = new Set([...(open ?? []).filter((x: any) => x.status === 'open'), c].map((x: any) => x.location_name ?? '')).size > 1;
  /* Each part of the case as this person holds it, cut on the server (lib/collections-parts): a part
     at None never reaches the page. The register beside it shows the owed figure only with Balances. */
  const seen = caseAsSeen(c, p);
  let register: Register;
  if (where === 'court') {
    register = { kind: 'legal', rows: open ?? [], foundation: foundation!, owedHidden: Boolean(seen.__hidden?.balances) };
  } else {
    // As the NTQ cases page builds its rows (lib/collections-registers): a case with the attorney is on Legal cases.
    const COURT: StageKey[] = ['in_court', 'stipulation'];
    const { foundation, of: groupsOf } = await groupingOf(sb);
    const rows = (open ?? []).map((raw: any) => caseAsSeen(raw, p)).map((x: any) => ntqRowOf(x, s, today, groupsOf))
      .filter((x) => !COURT.includes(x.stage))
      .sort((a, b) => (a.stageOrder - b.stageOrder) || String(a.due).localeCompare(String(b.due)));
    const stages = STAGES.filter((x) => !COURT.includes(x.key)).map((x) => ({ key: x.key, label: x.label, count: rows.filter((r) => r.stage === x.key).length }));
    register = { kind: 'ntq', rows, stages, foundation, owedHidden: Boolean(seen.__hidden?.balances) };
  }
  return <CaseView c={seen} settings={s} today={caseDay(c, today)} canEdit={holds(p, 'collections.cases', 'edit')} register={register} manyLocations={manyLocations}
    events={eventsAsSeen(events ?? [], p).map((e: any) => ({ ...e, who: e.by ? names[e.by] ?? 'Someone' : 'Automatic' }))}
    bench={bench} pm={pm} history={prev ?? []} docs={seesFilings(p) ? docs ?? [] : []} writes={writes ?? []}
    calls={seesCalls(p) ? stripCalls(calls ?? [], p) : []} postingOn={rmPostingEnabled()}
    dnqNote={review?.do_not_ntq ? (dnq ? `${dnq.at.slice(0, 10)}: ${dnq.text}` : 'A recent history note says not to issue one.') : null} />;
}
