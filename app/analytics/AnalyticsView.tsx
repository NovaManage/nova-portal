'use client';

import { useMemo } from 'react';
import { monthLabel, CATEGORY_SHORT, PAY_TYPE_LABEL } from '@/lib/format';
import { cashByMonth } from '@/lib/insurance-months';
import {
  Badge, BarChart, Button, Card, CardBody, CardHead, DataTable, Empty, Figures, Footnote, Kpi, Money, RankList, Section, ShareList, Toolbar,
  fmtMoney, fmtPct, type Column,
} from '@/components/ui';
import type { Foundation } from '@/lib/property-foundation';
import { ReportPickBar, useReportPick } from './useReportPick';

/** Each policy's properties (and parts) by id, and its entities, for the cash figures. */
type Scope = Record<string, { properties: string[]; entities: string[] }>;

/**
 * Everything on this page narrows with the shared property filter (location, portfolio, group, property)
 * and an entity, the same pick as every Reports tab.
 *
 * The aggregates are computed here rather than read from a view, because a view
 * cannot be filtered after the fact — and the whole point is to ask "what does
 * Carriage cost" without leaving the page.
 */
export default function AnalyticsView({
  history, cash, renewalCash, financing, mix, renewalChange, live, scope, months, foundation,
}: {
  history: any[]; cash: any[]; renewalCash: any[]; financing: any[]; months: string[];
  mix: any[]; renewalChange: any[]; live: any[]; scope: Scope; foundation: Foundation;
}) {
  const rp = useReportPick(foundation);
  /** The pick in words, or empty when nothing is picked. */
  const pick = rp.active ? rp.words : '';

  /** Does a policy fall inside the current filter? A policy is in when any of its lines is. */
  const inScope = (policyId: string) => {
    if (!rp.active) return true;
    const s = scope[policyId];
    if (!s) return false;
    const ids: Array<string | null> = s.properties.length ? s.properties : [null];
    return ids.some((id) => (s.entities.length ? s.entities : [null]).some((e) => rp.inPick(id, e)));
  };

  /* The view has one row per allocation and group; each allocation counts once (by its id: two lines of one
     policy on two parts of one property are two allocations, which the old key by property name merged). */
  const uniq = useMemo(() => {
    const seen = new Set<string>();
    return history.filter((r) => {
      if (!rp.inPick(r.property_id, r.entity)) return false;
      const k = r.allocation_id ?? `${r.policy_id}|${r.property ?? r.entity}|${r.policy_type}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, rp.place, rp.entity, foundation]);
  const entities = useMemo(() => [...new Set(history.map((r) => r.entity).filter(Boolean))].sort() as string[], [history]);
  const placeIds = useMemo(() => {
    const seen = new Set<string>();
    return history.filter((r) => (!rp.entity || r.entity === rp.entity) && !seen.has(r.allocation_id) && seen.add(r.allocation_id)).map((r) => r.property_id);
  }, [history, rp.entity]);

  const years = useMemo(
    () => [...new Set(uniq.map((r) => r.policy_year))].sort() as number[], [uniq]);
  const latest = years[years.length - 1];

  const sum = (rs: any[]) => rs.reduce((s, r) => s + Number(r.premium), 0);
  const premiumByYear = years.map((y) => ({
    label: String(y), value: sum(uniq.filter((r) => r.policy_year === y)),
  }));

  const byCategory = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of uniq.filter((r) => r.policy_year === latest)) {
      m.set(r.category, (m.get(r.category) ?? 0) + Number(r.premium));
    }
    return [...m.entries()]
      .map(([k, v]) => ({ label: CATEGORY_SHORT[k] ?? k, value: v }))
      .sort((a, b) => b.value - a.value);
  }, [uniq, latest]);

  const byCarrier = useMemo(() => {
    const m = new Map<string, { premium: number; policies: Set<string> }>();
    for (const r of uniq.filter((r) => r.policy_year === latest)) {
      const k = r.carrier ?? 'No carrier';
      if (!m.has(k)) m.set(k, { premium: 0, policies: new Set() });
      m.get(k)!.premium += Number(r.premium);
      m.get(k)!.policies.add(r.policy_id);
    }
    return [...m.entries()]
      .map(([k, v]) => ({ label: k, value: v.premium,
        note: `${v.policies.size} ${v.policies.size === 1 ? 'policy' : 'policies'}` }))
      .sort((a, b) => b.value - a.value);
  }, [uniq, latest]);

  const byBroker = useMemo(() => {
    const m = new Map<string, { premium: number; policies: Set<string>;
                                contacts: Set<string> }>();
    for (const r of uniq.filter((r) => r.policy_year === latest)) {
      const k = r.brokerage ?? 'No brokerage';
      if (!m.has(k)) m.set(k, { premium: 0, policies: new Set(), contacts: new Set() });
      const e = m.get(k)!;
      e.premium += Number(r.premium);
      e.policies.add(r.policy_id);
      if (r.broker_contact) e.contacts.add(r.broker_contact);
    }
    return [...m.entries()]
      .map(([k, v]) => ({
        label: k, value: v.premium,
        note: `${v.policies.size} ${v.policies.size === 1 ? 'policy' : 'policies'}`
          + (v.contacts.size ? `\u00a0· ${v.contacts.size} contact${v.contacts.size === 1 ? '' : 's'}` : ''),
      }))
      .sort((a, b) => b.value - a.value);
  }, [uniq, latest]);

  const byContact = useMemo(() => {
    const m = new Map<string, { premium: number; policies: Set<string>;
                                brokerage: string | null }>();
    for (const r of uniq.filter((r) => r.policy_year === latest && r.broker_contact)) {
      const k = r.broker_contact;
      if (!m.has(k)) m.set(k, { premium: 0, policies: new Set(), brokerage: r.brokerage });
      m.get(k)!.premium += Number(r.premium);
      m.get(k)!.policies.add(r.policy_id);
    }
    return [...m.entries()]
      .map(([k, v]) => ({ label: k, value: v.premium,
        note: `${v.brokerage ?? '—'}\u00a0· ${v.policies.size} ${v.policies.size === 1 ? 'policy' : 'policies'}` }))
      .sort((a, b) => b.value - a.value);
  }, [uniq, latest]);

  const perUnit = useMemo(() => {
    const m = new Map<string, { premium: number; units: number }>();
    for (const r of uniq.filter((r) => r.policy_year === latest && r.unit_count)) {
      if (!m.has(r.property)) m.set(r.property, { premium: 0, units: r.unit_count });
      m.get(r.property)!.premium += Number(r.premium);
    }
    return [...m.entries()]
      .map(([k, v]) => ({ label: k, value: v.premium / v.units, note: `${v.units} units` }))
      .sort((a, b) => b.value - a.value);
  }, [uniq, latest]);

  /* The Overview's twelve months (lib/insurance-months), never every month the views return: the
     renewals view reaches 18 months ahead, which once drew a 13th month here under "12 months". */
  const cashRows = useMemo(() => cashByMonth(months,
    cash.filter((r) => inScope(r.policy_id)), renewalCash.filter((r) => inScope(r.policy_id)))
    .map((c) => [c.period_month, { total: c.total, renewal: c.renewal }] as const),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [cash, renewalCash, months, rp.place, rp.entity, scope]);

  const cashTotal = cashRows.reduce((s, [, v]) => s + v.total, 0);


  const renewalTotal = cashRows.reduce((s, [, v]) => s + v.renewal, 0);

  const inForce = pick
    ? [...new Set(uniq.filter((r) => r.status === 'active').map((r) => r.policy_id))]
    : live.filter((p: any) => p.effective_status === 'in force').map((p: any) => p.id);
  const inForcePremium = pick
    ? sum(uniq.filter((r) => r.status === 'active'))
    : live.filter((p: any) => p.effective_status === 'in force')
        .reduce((s: number, p: any) => s + Number(p.total_premium), 0);

  // Renewals are by property (no entity on them): narrowed by the property filter only.
  const movers = useMemo(() => (renewalChange ?? [])
    .filter((r: any) => r.change_pct !== null && (!rp.placed || rp.inPick(r.property_id)))
    .sort((a: any, b: any) =>
      Math.abs(Number(b.change_amount)) - Math.abs(Number(a.change_amount))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [renewalChange, rp.place, foundation]);

  const fin = financing[0];
  const latestTotal = sum(uniq.filter((r) => r.policy_year === latest));

  /* What the figures say, in words and one line per card (owner, Nov 26 2026: a report people want to
     read and understand). Each is worked out from the same rows the cards draw. */
  const prior = years.length > 1 ? years[years.length - 2] : null;
  const priorTotal = prior == null ? null : sum(uniq.filter((r) => r.policy_year === prior));
  const yoy = priorTotal ? (latestTotal - priorTotal) / priorTotal * 100 : null;
  const propertiesNow = new Set(uniq.filter((r) => r.policy_year === latest && r.property).map((r) => r.property)).size;
  const topKind = byCategory[0];
  const peak = cashRows.reduce<null | readonly [string, { total: number; renewal: number }]>((m, r) => (!m || r[1].total > m[1].total ? r : m), null);
  const unitsNow = useMemo(() => {
    const u = new Map<string, number>();
    for (const r of uniq.filter((r) => r.policy_year === latest && r.unit_count)) u.set(r.property, r.unit_count);
    return [...u.values()].reduce((t, n) => t + n, 0);
  }, [uniq, latest]);
  const premiumWithUnits = perUnit.reduce((t, r) => t + r.value * Number(String(r.note).split(' ')[0]), 0);
  const avgPerUnit = unitsNow ? premiumWithUnits / unitsNow : null;
  const byProperty = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of uniq.filter((r) => r.policy_year === latest && r.property)) m.set(r.property, (m.get(r.property) ?? 0) + Number(r.premium));
    return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  }, [uniq, latest]);
  const shareOf = (v: number) => fmtPct((v / (latestTotal || 1)) * 100, 0);
  const whole = (n: number) => fmtMoney(n, { whole: true });
  const month = (m: string) => monthLabel(m).replace(/\s+\d{2,4}$/, '');

  if (!history.length) {
    return <Card><Empty title="Nothing has gone live yet">Complete a policy on the worklist and every figure here fills in.</Empty></Card>;
  }

  const moverCols: Column<any>[] = [
    { key: 'property', label: 'Property' },
    { key: 'policy_type', label: 'Type', render: (r) => <Badge>{r.policy_type}</Badge> },
    { key: 'current_carrier', label: 'Carrier', render: (r) => <>{r.current_carrier ?? '—'}{r.carrier_changed && <div><Badge tone="info">changed</Badge></div>}</> },
    { key: 'prior_premium', label: 'Was', kind: 'money', sortValue: (r) => Number(r.prior_premium), total: 'sum' },
    { key: 'current_premium', label: 'Now', kind: 'money', sortValue: (r) => Number(r.current_premium), total: 'sum' },
    { key: 'change_amount', label: 'Change', kind: 'money', sortValue: (r) => Number(r.change_amount), total: 'sum',
      render: (r) => <>{fmtMoney(Number(r.change_amount), { sign: true })}<div className="n-sub">{fmtPct(Number(r.change_pct))}</div></> },
  ];
  const mixCols: Column<any>[] = [
    // A year names the row, so it is a word in the body font (as is "All years" under it), not a mono figure.
    { key: 'policy_year', label: 'Year', sortValue: (r) => Number(r.policy_year), render: (r) => String(r.policy_year) },
    { key: 'pay_type', label: 'Pay type', render: (r) => PAY_TYPE_LABEL[r.pay_type] ?? String(r.pay_type).replace('_', ' ') },
    { key: 'policy_count', label: 'Policies', kind: 'num', total: 'sum', sortValue: (r) => Number(r.policy_count ?? 0), render: (r) => String(r.policy_count ?? 0) },
    { key: 'premium', label: 'Premium', kind: 'money', sortValue: (r) => Number(r.premium), total: 'sum' },
    { key: 'pct_of_year', label: 'Share', kind: 'num', sortValue: (r) => Number(r.pct_of_year), render: (r) => fmtPct(Number(r.pct_of_year)) },
  ];

  return (
    <>
      <Card clip>
        <Toolbar end={pick ? <Button size="sm" onClick={rp.clear}>Show the whole programme</Button> : undefined}>
          <ReportPickBar foundation={foundation} pick={rp} propertyIds={placeIds} entities={entities} />
        </Toolbar>
      </Card>

      {pick && uniq.length === 0 ? (
        <Card><Empty title={`Nothing live on ${pick} yet`} /></Card>
      ) : (
        <>
          {/* The page in a sentence or two, before any figure: what Nova pays, how that moved, what most of it is. */}
          <Card aria-label="In short"><CardBody>
            <p className="n-summary">
              In {latest} {pick ? <>{pick} costs</> : <>Nova pays</>} <strong>{whole(latestTotal)}</strong> for insurance
              {!pick && propertiesNow ? <> on <strong>{propertiesNow} properties</strong></> : null}
              {yoy != null ? <>, <strong>{fmtPct(Math.abs(yoy), 1)} {yoy >= 0 ? 'more' : 'less'}</strong> than in {prior}</> : null}.
              {topKind ? <> {topKind.label} is the largest part, <strong>{shareOf(topKind.value)}</strong> of it.</> : null}
              {cashTotal && peak ? <> Over the next twelve months <strong>{whole(cashTotal)}</strong> goes out, the most in <strong>{month(peak[0])}</strong> ({whole(peak[1].total)}).</> : null}
            </p>
          </CardBody></Card>

          <Figures label="Key figures" items={[
            { label: 'Premium in force', value: <Money value={inForcePremium} whole />, sub: `${inForce.length} live ${inForce.length === 1 ? 'policy' : 'policies'}${pick ? ` on ${pick}` : ''}` },
            { label: `Premium, ${latest}`, value: <Money value={latestTotal} whole />,
              tone: yoy != null && yoy > 10 ? 'warn' : undefined,
              sub: yoy != null ? `${yoy >= 0 ? 'up' : 'down'} ${fmtPct(Math.abs(yoy), 1)} on ${prior}` : 'the first year recorded' },
            { label: 'Cash, next 12 months', value: <Money value={cashTotal} whole />, sub: peak && cashTotal ? `most in ${month(peak[0])}` : 'scheduled plus renewals due' },
            { label: 'Per unit, a year', value: avgPerUnit != null ? <Money value={avgPerUnit} whole /> : <Money value={0} whole />,
              sub: avgPerUnit != null ? `across ${unitsNow.toLocaleString('en-US')} units` : 'no unit counts yet (see footnote)' },
            // Financing is read for the whole programme; narrowed, it says so rather than showing a blank.
            { label: 'Cost of financing', value: <Money value={fin ? fin.total_finance_fees : 0} whole />,
              sub: pick ? 'the whole programme (see footnote)' : fin ? `${fmtPct(Number(fin.fee_pct_of_amount_financed))} of the amount financed` : 'nothing financed yet' },
          ]} />

          <Section title="How much, and what it buys" id="an-s-what">
            <div className="n-dash">
              <div>
                <Card aria-labelledby="an-years">
                  <CardHead id="an-years" title="Premium by policy year"
                    sub={yoy != null ? `${latest} is ${fmtPct(Math.abs(yoy), 1)} ${yoy >= 0 ? 'above' : 'below'} ${prior}` : `${years.length} ${years.length === 1 ? 'year' : 'years'} recorded`} />
                  <CardBody>
                    {premiumByYear.length > 1 ? <BarChart title="Premium by policy year" data={premiumByYear} gold /> : (
                      <Kpi label={`${latest}`} value={<Money value={premiumByYear[0]?.value ?? 0} whole />} sub="A second live year gives you a trend." />
                    )}
                  </CardBody>
                </Card>
                {/* How it is paid sits with what it costs (owner, Nov 27 2026: alone at the foot of the page it
                    looked lost). */}
                {!pick && mix.length > 0 && (
                  <Card clip aria-labelledby="an-mix">
                    <CardHead id="an-mix" title="How the programme is funded" />
                    <DataTable columns={mixCols} rows={mix} rowKey={(r) => `${r.policy_year}|${r.pay_type}`} stickyKey="ins.analytics.mix" caption="How the programme is funded"
                      totalsLabel={() => 'All years'} compact />
                  </Card>
                )}
              </div>
              <aside className="n-stack" aria-label="What we are buying">
                <Card aria-labelledby="an-cat">
                  <CardHead id="an-cat" title="What we are buying" sub={topKind ? `${topKind.label} is ${shareOf(topKind.value)} of ${latest}` : String(latest)} />
                  <CardBody>
                    {byCategory.length ? <ShareList title={`Premium by coverage, ${latest}`} data={byCategory} />
                      : <Empty title={`No completed policies in ${latest}`} />}
                  </CardBody>
                </Card>
                {!pick && financing.length > 0 && (
                  <Card aria-labelledby="an-fin">
                    <CardHead id="an-fin" title="What financing costs" sub="Fees post to 6003, not to insurance expense" />
                    <CardBody>
                      <RankList title="Finance fees by policy year" kind="money"
                        data={financing.map((r: any) => ({ label: String(r.policy_year), value: Number(r.total_finance_fees),
                          note: `${fmtPct(Number(r.fee_pct_of_amount_financed))} of ${fmtMoney(Number(r.financed_premium), { whole: true })} financed` }))} />
                    </CardBody>
                  </Card>
                )}
              </aside>
            </div>
          </Section>

          <Section title="Who we buy from" id="an-s-who">
            <div className="n-grid c2">
              <Card aria-labelledby="an-carrier">
                <CardHead id="an-carrier" title="By carrier" sub={byCarrier[0] ? `${byCarrier.length} carriers; ${byCarrier[0].label} holds the most, ${shareOf(byCarrier[0].value)}` : String(latest)} />
                <CardBody>{byCarrier.length ? <RankList title="Premium by carrier" data={byCarrier} /> : <Empty title="No live policies with a carrier recorded" />}</CardBody>
              </Card>
              {/* The brokerage and the person at it, one under the other beside the carriers. */}
              <div className="n-stack">
              <Card aria-labelledby="an-brokerage">
                <CardHead id="an-brokerage" title="By brokerage" sub={byBroker[0] ? `${byBroker[0].label} places ${shareOf(byBroker[0].value)}` : String(latest)} />
                <CardBody>{byBroker.length ? <RankList title="Premium by brokerage" data={byBroker} /> : <Empty title="No live policies with a brokerage recorded" />}</CardBody>
              </Card>
              {byContact.length > 0 && (
                <Card aria-labelledby="an-contact">
                  <CardHead id="an-contact" title="By broker" sub="The person on the account" />
                  <CardBody><RankList title="Premium by broker contact" data={byContact} /></CardBody>
                </Card>
              )}
              </div>
            </div>
          </Section>

          <Section title="Which properties cost the most" id="an-s-where">
            <div className="n-grid c2">
              <Card aria-labelledby="an-prop">
                <CardHead id="an-prop" title="Premium by property" sub={byProperty[0] ? `${byProperty[0].label} is the largest, ${shareOf(byProperty[0].value)} of ${latest}` : String(latest)} />
                <CardBody>{byProperty.length ? <RankList title="Premium by property" data={byProperty} />
                  : <Empty title="No property-level premium yet" />}</CardBody>
              </Card>
              <Card aria-labelledby="an-unit">
                <CardHead id="an-unit" title="Per unit" sub={avgPerUnit != null ? `Highest first; the average is ${whole(avgPerUnit)} a unit` : `${latest}`} />
                <CardBody>{perUnit.length ? <RankList title="Premium per unit" data={perUnit} />
                  : <Empty title="No unit counts yet">Unit counts come from Rent Manager, on Setup.</Empty>}</CardBody>
              </Card>
            </div>
          </Section>

          {movers.length > 0 && (
            <Section title="What changed at renewal" id="an-s-renewal">
              <Card clip aria-labelledby="an-movers">
                <CardHead id="an-movers" title="Renewal movement" sub="Largest changes in money terms first" />
                <DataTable columns={moverCols} rows={movers} rowKey={(r) => `${r.property}|${r.policy_type}|${r.current_premium}`} stickyKey="ins.analytics.movers"
                  caption="Renewal movement" totalsLabel={(rs) => `Total, ${rs.length}`} />
              </Card>
            </Section>
          )}

          <Footnote>
            {[movers.length ? '' : 'Renewal movement appears once a policy has been renewed and both terms are live.',
              !pick && !mix.length ? 'How the programme is funded appears once live policies carry a pay type.' : '',
              avgPerUnit == null ? 'Per unit needs unit counts, which come from Rent Manager (Setup).' : '',
              pick ? `The cost of financing is read for the whole programme: a note can cover several properties, so it is not split by property or entity.` : '',
            ].filter(Boolean).join(' ') || 'Drafts are left out; figures appear as policies go live.'}
          </Footnote>
        </>
      )}
    </>
  );
}
