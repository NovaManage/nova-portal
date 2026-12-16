import Link from 'next/link';
import { supabaseServer } from '@/lib/supabase/server';
import { undecidedPayments } from '@/lib/undecided-payments';
import { readRenewalEstimates, estimateRows, type Estimate } from '@/lib/renewal-estimate';
import { issuedNotChecked } from '@/lib/renewal-carry';
import { todayNY } from '@/lib/dates';
import { cashMonths, cashByMonth, readScheduledCash } from '@/lib/insurance-months';
import { NOTICE_LABEL, noticeUrgency, noticeDeadline } from '@/lib/notices';
import {
  Badge, Band, BarChart, Card, CardHead, Empty, Figures, Footnote, Kpi, Money, Page, PageHead, QueueRow,
  fmtDate, fmtMoney, plural,
} from '@/components/ui';
import { CoverageTable, RenewalsTable, RefundsTable } from './OverviewTables';
import { insurancePart } from '@/lib/insurance-part';
import { partByProperty } from '@/lib/permissions/scope-part';
import { OverviewPart } from '../policies/PolicyParts';
import { holds, myPermissions } from '@/lib/permissions/server';
import { Hidden } from '@/components/Hidden';
import WorklistView from '../worklist/WorklistView';
import { worklist } from '@/lib/insurance-worklist';
import { readAll } from '@/lib/supabase/read-all';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

export const dynamic = 'force-dynamic';

const monthName = (iso: string, year = true) => new Date(`${iso}T12:00:00Z`)
  .toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', year: year ? 'numeric' : undefined });

/**
 * Insurance today (owner, Nov 26 2026: the Overview and the Worklist as one page, like the other
 * sections' Today): what needs action now with the key figures beside it, the drafts and live
 * policies with a field still empty, then the twelve months of insurance expense, renewals and the
 * coverage check.
 */
export default async function Overview() {
  const sb = await supabaseServer();
  /* Someone limited to certain properties: the same questions about their part only. Their
     carrier notices are their own records (by property), read with their own session. */
  const part = await insurancePart(sb, 'insurance.reports', { accruals: true });
  if (part) {
    const { data: notices } = await sb.from('policy_notices').select('id, policy_id, property_id, kind, deadline_date, extended_to, properties(name)')
      .is('resolved_at', null);
    return <OverviewPart part={part} notices={partByProperty((notices ?? []) as any[], part.scope)} />;
  }

  /* The twelve months, and the cash in them, as Analytics shows them (lib/insurance-months). */
  const months = cashMonths();
  const [policies, accrual, cash, gapRows, renewalCash, coverage, renewals, gaps, refunds,
         notices, cashDetail, renewalBlocks, posted, allocs] = await Promise.all([
    sb.from('v_policy_list').select('id, policy_number, policy_type, is_draft, effective_status, total_premium, status')
      // A past policy, for the record, is no draft to finish and was never live (lib/past-policy).
      .eq('record_only', false),
    // The journals' expense by month is on Reports now (owner, Nov 27 2026: Today is cash).
    Promise.resolve({ data: [] as any[] }),
    // Scheduled payments per policy, by the rule Analytics uses too (it narrows them to a property).
    readScheduledCash(sb, months).then((data) => ({ data })),
    sb.from('v_coverage_gaps').select('*').order('days_lapsed', { ascending: false }),
    // Renewals not yet recorded: estimated from recent renewals, paid by the expiring policy's own terms.
    readRenewalEstimates(sb, months, todayNY()).catch(() => [] as Estimate[]),
    sb.from('v_core_coverage_check').select('*'),
    sb.from('v_renewal_calendar').select('*')
       .in('renewal_status', ['urgent', 'due soon', 'EXPIRED - NO RENEWAL'])
       .order('expiration_date').limit(12),
    // Every draft and every live policy with a field still empty: the Worklist, now on this page.
    sb.from('v_import_completeness').select('*').order('effective_date'),
    sb.from('v_refund_check').select('*').neq('refund_status', 'agreed'),
    // Letters with a date on them that nobody has closed out yet.
    sb.from('v_open_notices').select('*').order('due_on', { nullsFirst: false }),
    // Every payment behind a month is on Reports' Cash by month.
    Promise.resolve({ data: [] as any[] }),
    /* Renewals a carrier is refusing to quote until inspection work is done.
       This is the ONE thing from the recommendations side that belongs on this
       page: the work is Carmen's, the renewal it holds up is Bella's, and she
       can only work around it if she knows. Overdue recs and waiting-on-carrier
       stay off the Overview — this exception is for this flag alone. */
    sb.from('v_renewal_blocks').select('*'),
    /* The posted premium per policy against its property breakdown: the same test the
       policy's Journal tab makes ("These journals are out of date"), so a premium changed
       after go-live is found here and not only by opening that policy. */
    // The schedule only: write-offs lower what is posted on purpose (a property taken off, a refund).
    readAll(() => sb.from('accrual_entries').select('id, policy_id, amount').eq('category', 'premium').eq('source', 'schedule').order('id')).then((r) => r.data),
    readAll(() => sb.from('policy_allocations_seen').select('id, policy_id, premium').order('id')).then((r) => r.data),
  ]);

  const all = (policies.data ?? []) as any[];
  const live = all.filter((p) => !p.is_draft);
  /* Premiums, refunds, payments and accruals are Policies › Money and accruals: without it this page
     shows none of them, and the database gives none either (security review H2). */
  const perms = await myPermissions();
  const seesMoney = holds(perms, 'insurance.policies.money', 'view');
  /* The page's other reads, started together now rather than each waiting for the one before (owner, Dec 16 2026:
     "Make sure all pages load quick"); each is taken below where it is used. */
  const later = Promise.all([
    // An issued policy on file but not checked against the quote: the renewal waits on it (owner, Dec 2 2026).
    // Only for people who see the quotes: without them every issued policy would read as unchecked.
    holds(perms, 'insurance.renewals.quotes', 'view') ? issuedNotChecked(sb).catch(() => []) : Promise.resolve([]),
    // Read whole (one read stops at 1,000 rows whatever .limit asks); the property filter is the shared one.
    readAll(() => sb.from('policy_allocations_seen').select('id, policy_id, property_id, properties(name)').order('id')),
    sb.from('policy_types').select('code, category'),
    loadPropertyFoundation(sb, { tree: true }),
    // Payments not decided after a property came off or a policy was cancelled (owner, Nov 26 2026).
    seesMoney ? undecidedPayments(sb) : Promise.resolve([]),
  ]);
  const drafts = all.filter((p) => p.is_draft);
  const inForce = all.filter((p) => p.effective_status === 'in force');
  const activePremium = inForce.reduce((s, p) => s + Number(p.total_premium), 0);

  const accrualByMonth = new Map<string, number>();
  for (const r of accrual.data ?? []) accrualByMonth.set(r.period_month, (accrualByMonth.get(r.period_month) ?? 0) + Number(r.amount));
  // Premium falling due again when a policy expires, until the renewal is recorded (the renewals
  // view): without it a paid-in-full policy shows no cash in the month it actually has to be paid.
  const estimateCash = estimateRows(renewalCash as Estimate[], months);
  const monthRows = cashByMonth(months, cash.data ?? [], estimateCash)
    .map((c) => ({ ...c, accrual: accrualByMonth.get(c.period_month) ?? 0 }));
  const cashTotal12 = monthRows.reduce((s, r) => s + r.total, 0);

  /* Unresolved notices, loudest first. A fortnight's warning on its own is not what
     gets a cancellation answered; being told again on the last few days is. So the
     list nags: amber inside the fortnight, red from three days out, and it keeps
     saying so every day the notice stays open, late included. An agreed extension is
     the date being worked to, so it is the date counted down to here as well. */
  const openNotices = ((notices.data ?? []) as any[])
    .map((n) => ({ ...n, u: noticeUrgency(noticeDeadline(n)) }))
    .sort((a, b) => (a.u.days ?? 9999) - (b.u.days ?? 9999));
  const pressing = openNotices.filter((n) => n.u.level === 'overdue' || n.u.level === 'final');
  const soonNotices = openNotices.filter((n) => n.u.level === 'soon');

  /* A renewal held hostage to inspection work. Loudest when the work is done
     and only the carrier's word is missing — that is the one that gets lost. */
  const blocks = (renewalBlocks.data ?? []) as any[];
  const expired = (gapRows.data ?? []) as any[];
  const renewalRows = ((renewals.data ?? []) as any[]);
  const toStart = renewalRows.filter((r) => !String(r.renewal_status).startsWith('EXPIRED'));
  const [unchecked, { data: wlAllocs }, { data: wlTypes }, foundation, undecided] = await later;

  const nextMonth = months[1];
  const nextMonthCash = monthRows[1]?.total ?? 0;

  /* A package covers both, so "no liability" means no package and no GL either.
     But a property whose only liability sits in an unfinished policy is not
     uninsured — the cover exists, the record does not, and saying "None" sends
     someone hunting for a policy that is already on the desk. */
  const checked = (coverage.data ?? []) as any[];
  const noLive = checked.filter((c) => !c.has_liability);
  const draftOnly = noLive.filter((c) => c.has_liability_draft);
  const uncovered = noLive.filter((c) => !c.has_liability_draft);
  const needsCover = [...uncovered, ...draftOnly];
  const gapCount = ((gaps.data ?? []) as any[]).filter((g) => g.is_draft).reduce((s, g) => s + (g.missing?.length ?? 0), 0);
  /* One source (lib/insurance-worklist): every draft, and every live policy with a field still empty.
     The heading's drafts are the menu badge's (every policy with is_draft), the live policies are
     said apart, and the two add up to the table: a complete draft is listed under "Ready to go live". */
  const { rows: listed, drafts: draftsN, liveWithGaps: others } = worklist((gaps.data ?? []) as any[]);
  const wlProps = new Map<string, string[]>();
  const wlIds = new Map<string, string[]>();
  for (const a of wlAllocs ?? []) {
    const n = (a as any).properties?.name;
    if (!n) continue;
    if (!wlProps.has(a.policy_id)) wlProps.set(a.policy_id, []);
    wlProps.get(a.policy_id)!.push(n);
    if (a.property_id) wlIds.set(a.policy_id, [...(wlIds.get(a.policy_id) ?? []), a.property_id]);
  }
  const catOf = new Map((wlTypes ?? []).map((t: any) => [t.code, t.category]));
  const worklistRows = listed.map((r: any) => ({ ...r, properties: wlProps.get(r.policy_id) ?? [], propertyIds: wlIds.get(r.policy_id) ?? [], category: catOf.get(r.policy_type) ?? null }));

  // Journals out of date: posted premium against the breakdown, for live open policies.
  const postedBy = new Map<string, number>();
  for (const r of posted) postedBy.set(r.policy_id, (postedBy.get(r.policy_id) ?? 0) + Number(r.amount));
  const allocBy = new Map<string, number>();
  for (const r of allocs) allocBy.set(r.policy_id, (allocBy.get(r.policy_id) ?? 0) + (r.premium == null ? 0 : Number(r.premium)));
  const staleJournals = !seesMoney ? [] : live
    .filter((p) => !['cancelled', 'rewritten'].includes(p.status) && postedBy.has(p.id))
    .map((p) => ({ ...p, gap: Math.round(((allocBy.get(p.id) ?? 0) - (postedBy.get(p.id) ?? 0)) * 100) / 100 }))
    .filter((p) => Math.abs(p.gap) > 0.005);

  const refundRows = (seesMoney ? refunds.data ?? [] : []) as any[];
  const queueCount = pressing.length + soonNotices.length + blocks.length + (expired.length ? 1 : 0)
    + (toStart.length ? 1 : 0) + (drafts.length ? 1 : 0) + staleJournals.length + (uncovered.length ? 1 : 0)
    + (refundRows.length ? 1 : 0) + undecided.length;
  const lateCount = pressing.filter((n) => n.u.level === 'overdue').length + (expired.length ? 1 : 0);

  // What is due (the line), then which policy and where (its own line under it).
  const noticeLine = (n: any) => [
    noticeDeadline(n) && `Answer by ${fmtDate(noticeDeadline(n))}`,
    n.extended_to && `extended, was ${fmtDate(n.deadline_date)}`,
    Number(n.conditions) > 0 && `conditional on ${plural(Number(n.conditions), 'item')}`,
  ].filter(Boolean).join('\u00a0· ');
  const noticeWhere = (n: any) => [n.policy_number, NOTICE_LABEL[n.kind] ?? n.kind, n.property];

  return (
    <Page template="dashboard">
      <PageHead title="Insurance today"
        lede={queueCount === 0
          ? 'Nothing needs action. Premium is spread in even twelfths from the effective month; cash shows only where Nova pays it directly.'
          : <><strong>{plural(queueCount, 'thing needs', 'things need')} action</strong>{lateCount ? `; ${lateCount} past due.` : '.'} Every figure comes from the policies themselves.</>} />

      <div className="n-dash">
        <div>
          <Card clip aria-labelledby="queue-title">
            <CardHead id="queue-title" title="Needs action" plain={queueCount === 0}
              sub="Most urgent first. Each row opens the place to deal with it." />
            {queueCount === 0 ? (
              <Empty ok title="Nothing needs action">No notices to answer, no lapsed policies, no drafts, and every journal adds up.</Empty>
            ) : (
              <>
                {(pressing.length > 0 || soonNotices.length > 0) && <Band>Notices to answer</Band>}
                {pressing.map((n) => (
                  <QueueRow key={n.id} state={n.u.level === 'overdue' ? 'blocked' : 'attention'}
                    title={n.u.level === 'overdue' ? `${NOTICE_LABEL[n.kind] ?? 'A notice'} past its answer date` : `${NOTICE_LABEL[n.kind] ?? 'A notice'} to answer`}
                    line={noticeLine(n)} where={noticeWhere(n)} badge={<Badge tone="stop">{n.u.phrase}</Badge>}
                    href={`/policies/${n.policy_id}?tab=notices`} go="Open the notice" />
                ))}
                {soonNotices.map((n) => (
                  <QueueRow key={n.id} state="attention" title={`${NOTICE_LABEL[n.kind] ?? 'A notice'} to answer within 14 business days`}
                    line={noticeLine(n)} where={noticeWhere(n)} badge={<Badge tone="warn">{n.u.phrase}</Badge>}
                    href={`/policies/${n.policy_id}?tab=notices`} go="Open the notice" />
                ))}

                {(expired.length > 0 || blocks.length > 0 || toStart.length > 0 || unchecked.length > 0) && <Band>Renewals</Band>}
                {unchecked.map((u) => (
                  <QueueRow key={`chk-${u.cycleId}`} state="attention" title="Issued policy not checked against the quote"
                    line="The renewal closes once it is checked and accepted." where={[u.policyNumber]}
                    href={`/renewals/${u.cycleId}?step=finish`} go="Check it" />
                ))}
                {expired.length > 0 && (
                  <QueueRow state="blocked" count={expired.length}
                    title={`${plural(expired.length, 'expired policy has', 'expired policies have')} no renewal recorded`}
                    line={`${expired.slice(0, 3).map((g) => g.policy_number).join(', ')}${expired.length > 3 ? ' and others' : ''}. Either the renewal was placed and never linked, or the property is uninsured.`}
                    badge={<Badge tone="stop">{plural(Number(expired[0].days_lapsed ?? 0), 'day')} lapsed</Badge>}
                    href="/renewals?tab=expired" go="See them" />
                )}
                {blocks.map((b) => (
                  <QueueRow key={b.letter_id} state={Number(b.outstanding) > 0 ? 'blocked' : 'attention'}
                    title={Number(b.outstanding) > 0 ? 'Renewal held until inspection work is finished' : 'Inspection work done: ask the carrier to release the quote'}
                    line={Number(b.outstanding) > 0 ? `${plural(Number(b.outstanding), 'incomplete item')} on the ${fmtDate(b.received_date)} letter.` : undefined}
                    where={[b.policy_number ?? 'A policy', b.policy_type, b.properties]}
                    href={`/recs?letter=${b.letter_id}`} go="See what is holding it" />
                ))}
                {toStart.length > 0 && (
                  <QueueRow state="attention" count={toStart.length}
                    title={`${plural(toStart.length, 'renewal')} due in the next 60 days`}
                    line={`Next: ${toStart[0].policy_number}, expires ${fmtDate(toStart[0].expiration_date)}`}
                    badge={<Badge tone={toStart.some((r) => r.renewal_status === 'urgent') ? 'warn' : 'neutral'}>{String(toStart[0].renewal_status).replace(/^./, (c) => c.toUpperCase())}</Badge>}
                    href="/renewals?tab=coming" go="Start renewals" />
                )}

                {(drafts.length > 0 || staleJournals.length > 0 || uncovered.length > 0 || refundRows.length > 0 || undecided.length > 0) && <Band>Policies</Band>}
                {undecided.map((p) => (
                  <QueueRow key={`pay-${p.id}`} state="attention" title="Decide how the payments change"
                    line={p.why} where={[p.policy_number]} href={`/policies/${p.id}`} go="Decide it" />
                ))}
                {drafts.length > 0 && (
                  <QueueRow state="todo" count={drafts.length}
                    title={`${plural(drafts.length, 'draft policy', 'draft policies')} to finish`}
                    line={`${drafts.length} of ${all.length} policies are drafts, with ${plural(gapCount, 'field')} still to fill. Drafts post no accruals and appear in no analytics.`}
                    href="#worklist" go="See them below" />
                )}
                {staleJournals.map((p) => (
                  <QueueRow key={p.id} state="blocked"
                    title={`Journals out of date: ${fmtMoney(Math.abs(p.gap))} ${p.gap > 0 ? 'short of' : 'over'} the premium`}
                    line="The premium changed after the schedule was generated." where={[p.policy_number, p.policy_type]}
                    href={`/policies/${p.id}?tab=journal`} go="Rebuild the schedule" />
                ))}
                {uncovered.length > 0 && (
                  <QueueRow state="blocked" count={uncovered.length}
                    title={`${plural(uncovered.length, 'property has', 'properties have')} no liability cover`}
                    line={uncovered.slice(0, 3).map((c) => c.property).join(', ')}
                    href="#coverage" go="See the coverage check" />
                )}
                {refundRows.length > 0 && (
                  <QueueRow state="attention" count={refundRows.length}
                    title={`${plural(refundRows.length, 'refund')} outstanding on cancelled policies`}
                    line={refundRows.slice(0, 3).map((r) => r.policy_number).join(', ')}
                    href="#refunds" go="See the refunds" />
                )}
              </>
            )}
          </Card>
        </div>

        <aside aria-labelledby="figures-title" className="n-stack">
          <h2 id="figures-title" className="n-h3">Key figures</h2>
          <Kpi label="Active premium" value={seesMoney ? <Money value={activePremium} whole /> : <Hidden />} sub={`${plural(inForce.length, 'policy', 'policies')} in force`} />
          <Kpi label={`Cash out ${monthName(nextMonth)}`} value={seesMoney ? <Money value={nextMonthCash} whole /> : <Hidden />} sub="Scheduled plus renewals falling due" />
          <Kpi label="Live policies" value={String(live.length)} meter={all.length ? (live.length / all.length) * 100 : 0}
            sub={`${live.length} of ${all.length} live and accruing\u00a0· ${plural(drafts.length, 'draft')}\u00a0· ${plural(gapCount, 'field')} still to fill`} />
          <Kpi label="Properties without liability" value={String(uncovered.length)}
            sub={draftOnly.length > 0 ? `${draftOnly.length} more on draft cover\u00a0· of ${checked.length} checked` : `of ${checked.length} checked`} />
        </aside>
      </div>

      <section id="worklist" className="n-stack" aria-labelledby="worklist-title">
        <div className="n-section-title">
          <h2 id="worklist-title" className="n-h2">{draftsN ? `${plural(draftsN, 'draft', 'drafts')} to finish` : 'No drafts to finish'}</h2>
          <span className="n-sub">{others ? `and ${plural(others, 'live policy', 'live policies')} with a field still empty` : 'every live policy is complete'}</span>
        </div>
        <p className="n-sub n-measure n-m0">Nothing here was guessed at import: where the old sheet was silent, the field is empty and listed.
          A draft goes live only when its property shares add up to the premium; one with nothing left to fill waits under Ready to go live.</p>
        <WorklistView rows={worklistRows as any} foundation={foundation} />
      </section>

      {/* Cash first and only (owner, Nov 27 2026): what goes out each month is what this section is for.
          The month by month detail, a property's or portfolio's share, the renewal estimates' working
          and the journals' expense are on Reports, so Today stays plain. */}
      <Card aria-labelledby="months-title">
        <CardHead id="months-title" title="Cash going out, next twelve months"
          sub={seesMoney ? <><Money value={cashTotal12} whole /> in all: scheduled payments, and renewals not yet recorded at their estimate.</> : undefined}
          actions={seesMoney ? <Link href="/analytics?tab=cash" className="n-link arrow">By month, property or portfolio</Link> : undefined} />
        {!seesMoney ? (
          <Empty title="Hidden">Insurance cash is part of Policies › Money and accruals, which you don’t have.</Empty>
        ) : live.length === 0 ? (
          <Empty title="Nothing scheduled yet">Finish a draft above and it appears here.</Empty>
        ) : (
          <div className="n-card-body">
            {/* Each month's amount printed on it: the figure a budget needs, at a glance. */}
            <BarChart title="Cash going out by month" data={monthRows.map((m) => ({ label: monthName(m.period_month, false), value: m.total }))} />
          </div>
        )}
      </Card>

      {/* Renewals first, then the coverage check, each across the page: side by side the
         30-row coverage table left a hole under the 12 renewals beside it. */}
      <Card clip aria-labelledby="renewals-title">
        <CardHead id="renewals-title" title="Renewals needing attention" sub="Next 60 days, and any expired with no renewal"
          actions={<Link href="/renewals" className="n-link arrow">All renewals</Link>} />
        {renewalRows.length === 0
          ? <Empty title="Nothing due">Live policies show up here as they approach expiry.</Empty>
          : <RenewalsTable rows={renewalRows} held={blocks.map((b) => b.policy_id)} />}
      </Card>
      <Card clip id="coverage" aria-labelledby="coverage-title">
        <CardHead id="coverage-title" title="Coverage check" sub={`Liability, per property\u00a0· ${checked.length - needsCover.length} of ${checked.length} carry live cover`} />
        {checked.length === 0 ? <Empty title="No properties yet" />
          : needsCover.length === 0 ? <Empty ok title="Every property carries active liability cover" />
          : <CoverageTable rows={needsCover} showDraftLink={draftOnly.length > 0} />}
      </Card>

      {refundRows.length > 0 && (
        <Card clip id="refunds" aria-labelledby="refunds-title">
          <CardHead id="refunds-title" title="Refunds outstanding" sub="Cancelled policies still waiting on the carrier's refund" />
          <RefundsTable rows={refundRows} />
        </Card>
      )}
    </Page>
  );
}
