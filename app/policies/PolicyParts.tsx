/*
 * Insurance pages for someone limited to certain properties (owner, Nov 2026): their part of
 * each policy, read only, from lib/insurance-part. Every amount here is worked out from their
 * own rows (their allocations and accruals), in cents, so no figure says anything about a
 * property that isn't theirs. Figures that exist only for a whole policy — the payment schedule,
 * financing, quotes, documents, refunds — are left out and the page says so in a footnote.
 *
 * Server components; the tables are in ./PartTables.
 */
import { cashMonths } from '@/lib/insurance-months';
import Link from 'next/link';
import { todayNY } from '@/lib/dates';
import { PAY_TYPE_LABEL } from '@/lib/format';
import { STAGE_LABEL } from '@/lib/renewal';
import { NOTICE_LABEL, noticeDeadline, noticeUrgency } from '@/lib/notices';
import type { InsurancePart, PartPolicy } from '@/lib/insurance-part';
import { centsBy, fromCents, hasProperty, sumCents } from '@/lib/permissions/scope-part';
import {
  Alert, Badge, Card, CardHead, Empty, Figures, Footnote, Kpi, Money, Page, PageHead, QueueRow, fmtDate, plural,
} from '@/components/ui';
import { Hidden } from '@/components/Hidden';
import { PartAllocations, PartCost, PartMonths, PartRenewals, type CostRow, type MonthRow, type RenewalRow } from './PartTables';

// The list's colours, repeated here: a server component can't read a constant from a client file.
const STATUS_TONE: Record<string, 'ok' | 'outline' | 'warn' | 'neutral' | 'stop'> = {
  'in force': 'ok', upcoming: 'outline', draft: 'warn', expired: 'neutral', cancelled: 'stop', rewritten: 'neutral', past: 'neutral',
};

const LIMIT_LINE = 'You are limited to certain properties: this shows only your properties’ part of each policy.';

const daysTo = (iso: string) => Math.round((Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${todayNY()}T12:00:00Z`)) / 86_400_000);

/** Their accruals by month, split premium / everything else, for the months asked. */
export function monthRows(part: InsurancePart, months: string[]): MonthRow[] {
  const live = new Set(part.policies.filter((p) => !p.is_draft).map((p) => p.id));
  const rows = part.accruals.filter((a) => live.has(a.policy_id));
  const prem = centsBy(rows.filter((a) => a.category === 'premium'), (a) => String(a.period_month).slice(0, 10), (a) => a.amount);
  const other = centsBy(rows.filter((a) => a.category !== 'premium'), (a) => String(a.period_month).slice(0, 10), (a) => a.amount);
  return months.map((m) => {
    const p = prem.get(m) ?? 0, o = other.get(m) ?? 0;
    return { month: m, premium: fromCents(p), other: fromCents(o), total: fromCents(p + o) };
  });
}

const propertiesOf = (p: PartPolicy) => [...new Set(p.policy_allocations.map((a) => a.properties?.name).filter(Boolean))].join(', ');
const live = (p: PartPolicy) => ['in force', 'upcoming'].includes(p.effective_status);

/* ------------------------------------------------------------ one policy */

export function PolicyPartDetail({ policy, part }: { policy: PartPolicy; part: InsurancePart }) {
  const months = [...new Set(part.accruals.filter((a) => a.policy_id === policy.id).map((a) => String(a.period_month).slice(0, 10)))].sort();
  const accrued = monthRows({ ...part, accruals: part.accruals.filter((a) => a.policy_id === policy.id) }, months);
  const d = daysTo(policy.expiration_date);
  return (
    <Page template="detail">
      <PageHead crumbs={[{ label: 'Policies', href: '/policies' }, { label: policy.policy_number }]}
        title={policy.policy_number} badge={<Badge tone={STATUS_TONE[policy.effective_status] ?? 'neutral'}>{String(policy.effective_status).replace(/^./, (c) => c.toUpperCase())}</Badge>}
        lede={[policy.policy_type, policy.carrier, policy.brokerage].filter(Boolean).join('\u00a0· ')}
        value={part.money ? <Money value={Number(policy.total_premium)} /> : <Hidden />} term="Your properties’ premium" />
      <Alert tone="info" title={LIMIT_LINE}>The premium is the share allocated to your properties. The policy’s other properties, and figures that exist only for the whole policy, aren’t shown.</Alert>
      <Figures label="This policy" items={[
        { label: 'Effective', value: fmtDate(policy.effective_date), word: true },
        { label: 'Expires', value: fmtDate(policy.expiration_date), word: true, sub: live(policy) && d >= 0 ? `in ${plural(d, 'day')}` : undefined },
        { label: 'Pay type', value: policy.pay_type ? PAY_TYPE_LABEL[policy.pay_type] ?? policy.pay_type : 'Not set', word: true },
        { label: 'Your properties', value: String(policy.policy_allocations.length) },
      ]} />
      {part.money && policy.premium_missing && (
        <Alert tone="warn" title="A premium isn’t recorded yet">At least one of your properties has no premium on this policy’s breakdown, so it counts as $0.00 here until it is filled in.</Alert>
      )}
      <div className="n-stack">
        <Card clip aria-labelledby="alloc-h">
          <CardHead id="alloc-h" title="Your properties on this policy" sub="The premium allocated to each, as recorded on the policy’s breakdown." />
          <PartAllocations rows={policy.policy_allocations.map((a) => ({ id: a.id, property: a.properties?.name ?? 'A property',
            units: a.properties?.unit_count ?? null, premium: !part.money || a.premium == null ? null : fromCents(sumCents([a], (x) => x.premium)), ended: a.ended_date }))} />
        </Card>
        <Card clip aria-labelledby="journal-h">
          <CardHead id="journal-h" title="Expense at your properties, by month"
            sub={policy.is_draft ? 'A draft posts nothing until it is completed.' : 'The accruals posted for your properties’ lines of this policy.'} />
          <PartMonths rows={accrued} caption="Accrued expense at your properties by month" />
        </Card>
      </div>
      <Footnote>The payment schedule, financing, taxes and fees over the whole policy, its documents, quotes and history cover every property on it, so they
        aren’t shown to people limited to certain properties. Ask whoever manages Insurance if you need them.</Footnote>
    </Page>
  );
}

/* --------------------------------------------------------------- renewals */

export function RenewalsPart({ part, stages }: { part: InsurancePart; stages: Record<string, string> }) {
  const rows: RenewalRow[] = part.policies.filter((p) => !p.is_draft && live(p)).map((p) => ({
    id: p.id, policy_number: p.policy_number, policy_type: p.policy_type, category: p.category, carrier: p.carrier,
    properties: propertiesOf(p), expiration_date: p.expiration_date, days: daysTo(p.expiration_date),
    stage: stages[p.id] ? STAGE_LABEL[stages[p.id]] ?? stages[p.id] : null,
    effective_status: p.effective_status, has_successor: p.has_successor, premium: part.money ? Number(p.total_premium) : null,
  }));
  const soon = rows.filter((r) => r.days >= 0 && r.days <= 60 && !r.has_successor).length;
  return (
    <Page template="list">
      <PageHead title="Renewals" lede={<>{LIMIT_LINE} {soon ? `${plural(soon, 'policy expires', 'policies expire')} in the next 60 days.` : 'Nothing expires in the next 60 days.'}</>} />
      <Card clip><PartRenewals rows={rows} /></Card>
      <Footnote>Your premium is the share allocated to your properties. Quotes, broker emails and the side-by-side comparison are for every property
        on a policy, so they aren’t shown to people limited to certain properties; the renewal’s stage is.</Footnote>
    </Page>
  );
}

/* --------------------------------------------------------------- overview */

export function OverviewPart({ part, notices }: { part: InsurancePart; notices: any[] }) {
  const months = cashMonths();
  const mrows = monthRows(part, months);
  const inForce = part.policies.filter((p) => !p.is_draft && p.effective_status === 'in force');
  const activeCents = sumCents(inForce, (p) => p.total_premium);
  // A past policy, for the record, is a draft that never goes live: not one to finish (lib/past-policy).
  const drafts = part.policies.filter((p) => p.is_draft && !p.record_only);
  const renewals = part.policies.filter((p) => !p.is_draft && live(p) && !p.has_successor)
    .map((p) => ({ p, d: daysTo(p.expiration_date) })).filter((x) => x.d >= 0 && x.d <= 60).sort((a, b) => a.d - b.d);
  const open = notices.map((n) => ({ ...n, u: noticeUrgency(noticeDeadline(n)) }))
    .filter((n) => ['overdue', 'final', 'soon'].includes(n.u.level)).sort((a, b) => (a.u.days ?? 9999) - (b.u.days ?? 9999));
  const queue = open.length + (renewals.length ? 1 : 0) + (drafts.length ? 1 : 0);
  return (
    <Page template="dashboard">
      <PageHead title="Insurance today" lede={<>{LIMIT_LINE} {queue ? `${plural(queue, 'thing needs', 'things need')} attention.` : 'Nothing needs attention.'}</>} />
      <div className="n-dash">
        <div>
          <Card clip aria-labelledby="queue-h">
            <CardHead id="queue-h" title="Needs attention" plain={queue === 0} sub="At your properties, most urgent first." />
            {queue === 0 ? <Empty ok title="Nothing needs attention">No notices to answer and no renewals in the next 60 days at your properties.</Empty> : <>
              {open.map((n) => (
                <QueueRow key={n.id} state={n.u.level === 'overdue' ? 'blocked' : 'attention'}
                  title={`${NOTICE_LABEL[n.kind] ?? 'A notice'} to answer`}
                  line={[n.properties?.name, noticeDeadline(n) && `answer by ${fmtDate(noticeDeadline(n))}`].filter(Boolean).join('\u00a0· ')}
                  badge={<Badge tone={n.u.level === 'soon' ? 'warn' : 'stop'}>{n.u.phrase}</Badge>}
                  href={`/policies/${n.policy_id}`} go="Open the policy" />
              ))}
              {renewals.length > 0 && <QueueRow state="attention" count={renewals.length}
                title={`${plural(renewals.length, 'renewal')} due in the next 60 days`}
                line={`Next: ${renewals[0].p.policy_number}, expires ${fmtDate(renewals[0].p.expiration_date)}`}
                href="/renewals" go="See renewals" />}
              {drafts.length > 0 && <QueueRow state="todo" count={drafts.length}
                title={`${plural(drafts.length, 'draft policy', 'draft policies')} at your properties`}
                line="Drafts post no accruals until whoever manages Insurance completes them." href="/policies?show=draft" go="See them" />}
            </>}
          </Card>
        </div>
        <aside aria-labelledby="fig-h" className="n-stack">
          <h2 id="fig-h" className="n-h3">Your properties</h2>
          <Kpi label="Premium in force" value={part.money ? <Money value={fromCents(activeCents)} whole /> : <Hidden />} sub={`${plural(inForce.length, 'policy', 'policies')} in force\u00a0· your share`} />
          <Kpi label="Expense, next twelve months" value={part.money ? <Money value={fromCents(sumCents(mrows, (r) => r.total))} whole /> : <Hidden />} sub="Accrued at your properties" />
          <Kpi label="Live policies" value={String(part.policies.filter((p) => !p.is_draft).length)} sub={`${plural(drafts.length, 'draft')}\u00a0· ${plural(part.policies.filter((p) => !p.record_only).length, 'policy', 'policies')} in all`} />
        </aside>
      </div>
      <Card clip aria-labelledby="months-h">
        <CardHead id="months-h" title="Insurance expense at your properties, next twelve months" />
        <PartMonths rows={mrows} caption="Accrued insurance expense at your properties by month" />
      </Card>
      <Footnote>Cash paid out, payment schedules, financing, refunds and the coverage check are kept per policy for every property on it, so they
        aren’t shown to people limited to certain properties. <Link className="n-link" href="/policies">Your policies</Link>.</Footnote>
    </Page>
  );
}

/* ---------------------------------------------------------------- reports */

/** Premium by policy year, by property and year, and by coverage: their rows only. */
export function ReportPart({ part, title, lede }: { part: InsurancePart; title: string; lede: string }) {
  // Every figure here is a premium: Policies › Money and accruals (review H2).
  if (!part.money) {
    return (
      <Page template="list">
        <PageHead title={title} lede={lede} />
        <Empty title="Hidden">These figures are premiums, which are part of Policies › Money and accruals.</Empty>
      </Page>
    );
  }
  const done = part.policies.filter((p) => !p.is_draft);
  const year = (p: PartPolicy) => String(p.effective_date ?? '').slice(0, 4) || 'No date';
  const tally = (key: (p: PartPolicy, a: PartPolicy['policy_allocations'][number]) => [string, string, string | undefined]) => {
    const m = new Map<string, CostRow & { ids: Set<string>; cents: number }>();
    for (const p of done) for (const a of p.policy_allocations) {
      if (!hasProperty(part.scope, a.property_id)) continue;
      const [k, label, y] = key(p, a);
      const cur = m.get(k) ?? { key: k, label, year: y, policies: 0, premium: 0, ids: new Set<string>(), cents: 0 };
      cur.ids.add(p.id); cur.cents += sumCents([a], (x) => x.premium);
      m.set(k, cur);
    }
    return [...m.values()].map(({ ids, cents, ...r }) => ({ ...r, policies: ids.size, premium: fromCents(cents) }));
  };
  const byYear = tally((p) => [year(p), year(p), undefined]);
  const byProperty = tally((p, a) => [`${a.property_id}|${year(p)}`, a.properties?.name ?? 'A property', year(p)]);
  const byCoverage = tally((p) => [p.policy_type, p.policy_type, undefined]);
  return (
    <Page template="list">
      <PageHead title={title} lede={<>{lede} {LIMIT_LINE}</>} />
      <div className="n-grid c2">
        <Card clip aria-labelledby="y-h"><CardHead id="y-h" title="Premium by policy year" />
          <PartCost rows={byYear} first="Policy year" caption="Premium at your properties by policy year" /></Card>
        <Card clip aria-labelledby="c-h"><CardHead id="c-h" title="Premium by coverage" />
          <PartCost rows={byCoverage} first="Coverage" caption="Premium at your properties by coverage" /></Card>
      </div>
      <Card clip aria-labelledby="p-h"><CardHead id="p-h" title="Premium by property and policy year" sub="Expired terms included, so the picture reads across renewals." />
        <PartCost rows={byProperty} first="Property" withYear caption="Premium by property and policy year" /></Card>
      <Footnote>Drafts are left out. Each figure is the premium allocated to your properties, worked out from those allocations alone. Financing
        cost, the cash forecast and the funding mix are kept per policy or for the whole programme and can’t be split by property, so they aren’t
        shown to people limited to certain properties.</Footnote>
    </Page>
  );
}

/* ---------------------------------------------- a view that stays whole */

/** For a page that can't show only their part (a renewal's quotes, the change log). */
export function WholeOnly({ title, what, back }: { title: string; what: string; back: { href: string; label: string } }) {
  return (
    <Page template="reading">
      <PageHead title={title} />
      <Alert tone="info" title={`${what} covers every property on a policy, so it isn’t shown to people limited to certain properties.`}>
        Your properties’ part is on <Link className="n-link" href={back.href}>{back.label}</Link>.
      </Alert>
    </Page>
  );
}
