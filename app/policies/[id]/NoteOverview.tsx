'use client';

import { DataTable, Empty, fmtMoney, fmtDate, fmtPct } from '@/components/ui';

import { useState } from 'react';
import Link from 'next/link';
import { noteSchedule, splitByWeight, type NoteMember } from '@/lib/accrual';

const PAY_KINDS = ['down_payment', 'installment', 'full_payment'];
const cents = (v: any) => Math.round(Number(v ?? 0) * 100);
const nameOf = (a: any) => a.properties?.name ?? a.entities?.name ?? 'entity level';

/**
 * The whole finance agreement, read from any policy on it: the note's own
 * figures, what each policy carries of them, and every payment across all of
 * them by due date — so the note can be audited against the lender's statement
 * without opening each policy in turn.
 */
export default function NoteOverview({ agreement, policyId, eventsFor, memberTerms = [] }: {
  agreement: any;
  policyId: string;
  /** The payments saved on this agreement for one policy on it. */
  eventsFor: (policyId: string) => any[];
  /** Active agreements on the policies this note covers, to know what each one was written for. */
  memberTerms?: { id: string; policy_id: string; allocation_id: string | null }[];
}) {
  const rows: any[] = agreement.finance_agreement_policies ?? [];
  const members: NoteMember[] = rows
    .map((m) => ({ policyId: m.policy_id, premium: Number(m.premium ?? 0) }));
  const terms = {
    downPayment: Number(agreement.down_payment ?? 0),
    installmentCount: Number(agreement.installment_count ?? 1),
    firstInstallmentDate: agreement.first_installment_date,
    downPaymentDate: agreement.down_payment_date,
    financeFee: Number(agreement.finance_fee ?? 0),
    coversPremium: agreement.covers_premium != null ? Number(agreement.covers_premium) : null,
  };

  // What each policy should carry, from the terms, beside what is saved on it.
  const lines = rows.map((m) => {
    const plan = noteSchedule(terms, members, m.policy_id, Number(m.premium ?? 0));
    const down = plan.filter((p) => p.kind === 'down_payment')
      .reduce((t, p) => t + p.premiumCents, 0);
    const premium = plan.reduce((t, p) => t + p.premiumCents, 0);
    const charge = plan.reduce((t, p) => t + p.chargeCents, 0);
    const saved = eventsFor(m.policy_id);
    const savedTotal = saved.reduce((t, e) => t + cents(e.amount), 0);
    const savedPrem = saved.filter((e) => PAY_KINDS.includes(e.kind))
      .reduce((t, e) => t + cents(e.amount), 0);
    const savedCharge = saved.filter((e) => e.kind === 'fee')
      .reduce((t, e) => t + cents(e.amount), 0);

    // The property lines this policy's share splits across. A payment is split the
    // same way the premium is, which is how the charge accrues in the ledger.
    // The lines this note covers on that policy: the one it was written for, or
    // everything except the lines other notes on that policy were written for.
    const scopedElsewhere = new Set(memberTerms
      .filter((t) => t.policy_id === m.policy_id && t.id !== agreement.id)
      .map((t) => t.allocation_id).filter(Boolean));
    const allocs = (m.policies?.policy_allocations ?? [])
      .filter((a: any) => !a.ended_date)
      .filter((a: any) => (agreement.allocation_id
        ? a.id === agreement.allocation_id
        : !scopedElsewhere.has(a.id)));
    const weights = allocs.map((a: any) => cents(a.premium));
    const allocTotal = weights.reduce((t: number, w: number) => t + w, 0);
    const properties = allocs.map((a: any, i: number) => ({
      name: nameOf(a), weight: weights[i],
    }));

    return {
      m, down, premium, charge, saved, savedTotal, properties, weights,
      // A breakdown that does not add up to what the note finances is what stops
      // go-live, and it is easier to fix here than to discover there.
      allocDrift: allocs.length ? allocTotal - premium : 0,
      state: !saved.length ? 'none'
        : savedPrem === premium && savedCharge === charge ? 'ties' : 'off',
    };
  });

  type Line = typeof lines[number];
  type SplitRow = { key: string; head: boolean; name: string; policies?: number; policyId?: string; number?: string; code?: string;
    premiumCents: number; chargeCents: number };
  const sum = (f: (l: typeof lines[number]) => number) => lines.reduce((t, l) => t + f(l), 0);

  const noteFinancedCents = cents(agreement.covers_premium) - cents(agreement.down_payment);
  const noteTotalPayments = noteFinancedCents + cents(agreement.finance_fee);

  // Every saved payment across the note, one row per due date, a column per policy.
  const dates = [...new Set(lines.flatMap((l) => l.saved.map((e) => e.due_date)))].sort();
  const stated = agreement.stated_installment != null ? cents(agreement.stated_installment) : null;
  const downDate = agreement.down_payment_date ?? null;
  const [openDate, setOpenDate] = useState<string | null>(null);

  /**
   * One payment across the note, split down to the properties it covers. Each
   * policy's amount on the day is divided across its own property lines in
   * proportion to premium, so a property on two policies shows twice, once per
   * policy and coverage, and then as its own total.
   */
  function splitOfDay(d: string) {
    const parts: { property: string; policyId: string; number: string; code: string;
      premiumCents: number; chargeCents: number }[] = [];
    for (const l of lines) {
      const on = (kinds: string[]) => l.saved
        .filter((e) => e.due_date === d && kinds.includes(e.kind))
        .reduce((t, e) => t + cents(e.amount), 0);
      const premiumCents = on(PAY_KINDS);
      const chargeCents = on(['fee', 'billing_fee']);
      if (!premiumCents && !chargeCents) continue;
      const premiumSplit = splitByWeight(premiumCents, l.weights);
      const chargeSplit = splitByWeight(chargeCents, l.weights);
      l.properties.forEach((p: any, i: number) => parts.push({
        property: p.name,
        policyId: l.m.policy_id,
        number: l.m.policies?.policy_number ?? '—',
        code: l.m.policies?.policy_types?.code ?? '',
        premiumCents: premiumSplit[i] ?? 0,
        chargeCents: chargeSplit[i] ?? 0,
      }));
    }
    // Grouped by property, biggest first, each with the policies that make it up.
    return Object.values(parts.reduce((acc, p) => {
      const at = acc[p.property] ??= { name: p.property, premiumCents: 0, chargeCents: 0,
        parts: [] as typeof parts };
      at.premiumCents += p.premiumCents;
      at.chargeCents += p.chargeCents;
      at.parts.push(p);
      return acc;
    }, {} as Record<string, { name: string; premiumCents: number; chargeCents: number;
      parts: typeof parts }>)).sort((a, b) => b.premiumCents - a.premiumCents);
  }

  return (
    <>
      <dl className="n-dl n-cols-5 n-card-body">
        <div><dt>Premium financed</dt>
          <dd className="n-fig">{fmtMoney(Number(agreement.covers_premium ?? 0))}</dd></div>
        <div><dt>Down payment</dt>
          <dd className="n-fig">{fmtMoney(Number(agreement.down_payment ?? 0))}</dd></div>
        <div><dt>Finance charge</dt>
          <dd className="n-fig">{fmtMoney(Number(agreement.finance_fee ?? 0))}</dd></div>
        <div><dt>Total of payments</dt>
          <dd className="n-fig">{fmtMoney(noteTotalPayments / 100)}
            <small>after the down payment</small></dd></div>
        <div><dt>{agreement.installment_count} installments of</dt>
          <dd className="n-fig">{stated != null ? fmtMoney(stated / 100) : '—'}</dd></div>
      </dl>

      <div className="n-card-body">
        <div className="n-label">By policy</div>
        <DataTable<Line> cards={false} caption="The note by policy" stickyKey="ins.policy.note"
          rows={lines} rowKey={(l) => l.m.policy_id}
          rowClass={(l) => (l.m.policy_id === policyId ? 'strong' : undefined)}
          empty={<Empty title="No policies on this note" />}
          totalsLabel={() => <span className="n-strong">Note</span>}
          columns={[
            { key: 'policy', label: 'Policy', className: 'n-small n-nowrap', sortValue: (l) => l.m.policies?.policy_number ?? null, render: (l) => {
              const p = l.m.policies ?? {};
              const here = l.m.policy_id === policyId;
              return <>
                {here ? (p.policy_number ?? '—') : (
                  <Link href={`/policies/${l.m.policy_id}`}>{p.policy_number ?? '—'}</Link>
                )}
                {p.policy_types?.code && (
                  <span className="n-badge">
                    {p.policy_types.code}</span>
                )}
                <div className="n-footnote n-regular">
                  {p.carriers?.name ?? ''}
                  {here ? ' · this one' : ''}
                  {p.is_draft === false ? ' · live' : p.is_draft ? ' · draft' : ''}
                </div>
              </>;
            } },
            { key: 'premium', label: 'Premium', kind: 'money', sortValue: (l) => cents(l.m.premium),
              render: (l) => fmtMoney(Number(l.m.premium ?? 0)), total: fmtMoney(sum((l) => cents(l.m.premium)) / 100) },
            { key: 'share', label: 'Share', kind: 'num', sortValue: (l) => cents(l.m.premium), total: '100%', render: (l) => {
              const base = members.reduce((t, x) => t + x.premium, 0);
              return fmtPct(base > 0 ? (Number(l.m.premium) / base) * 100 : 0);
            } },
            { key: 'down', label: 'Down payment', kind: 'money', sortValue: (l) => l.down,
              render: (l) => fmtMoney(l.down / 100), total: fmtMoney(sum((l) => l.down) / 100) },
            // What is left to pay in installments after the down payment.
            { key: 'financed', label: 'Financed', kind: 'money', sortValue: (l) => l.premium - l.down,
              render: (l) => fmtMoney((l.premium - l.down) / 100), total: fmtMoney(sum((l) => l.premium - l.down) / 100) },
            { key: 'charge', label: 'Finance charge', kind: 'money', sortValue: (l) => l.charge,
              render: (l) => fmtMoney(l.charge / 100), total: fmtMoney(sum((l) => l.charge) / 100) },
            // Every payment on the note, the down payment included.
            { key: 'both', label: 'Premium and charge', kind: 'money', sortValue: (l) => l.premium + l.charge,
              render: (l) => fmtMoney((l.premium + l.charge) / 100), total: fmtMoney(sum((l) => l.premium + l.charge) / 100) },
            { key: 'state', label: 'Scheduled', kind: 'num', sortValue: (l) => l.state, render: (l) => <>
              {l.state === 'none'
                ? <span className="n-badge">Not built</span>
                : l.state === 'ties'
                  ? <span className="n-badge ok">Matches</span>
                  : <span className="n-badge warn"
                      title="The saved payments differ from what the terms give this policy">
                      {fmtMoney(l.savedTotal / 100)}</span>}
              {l.allocDrift !== 0 && (
                <div className="n-badge stop"
                  title="Go-live refuses until the property breakdown adds up to the premium">
                  breakdown {l.allocDrift > 0 ? 'over' : 'short'}{' '}
                  {fmtMoney(Math.abs(l.allocDrift) / 100)}
                </div>
              )}
            </> },
          ]} />

        <div className="n-label">
          Every payment on the note
        </div>
        <div className="n-sub">
          Take a date to see how that payment splits across the properties and the cover
          each policy provides. A property on more than one policy is totalled first.
        </div>
        {dates.length === 0 ? (
          <Empty title="No schedules saved on this note yet" />
        ) : (
          <DataTable<{ d: string; amounts: number[]; total: number }> cards={false}
            caption="Every payment on the note" stickyKey="ins.policy.note.dates"
            rows={dates.map((d) => {
              const amounts = lines.map((l) => l.saved
                .filter((e) => e.due_date === d).reduce((t, e) => t + cents(e.amount), 0));
              return { d, amounts, total: amounts.reduce((t, a) => t + a, 0) };
            })}
            rowKey={(x) => x.d}
            onRowClick={(x) => setOpenDate(openDate === x.d ? null : x.d)}
            empty={<Empty title="No schedules saved on this note yet" />}
            totalsLabel={() => <span className="n-strong">Total</span>}
            expanded={(x) => openDate !== x.d ? null : (
              <>
                <div className="n-label">
                  How this payment splits by property
                </div>
                <div className="n-maxw">
                  <DataTable<SplitRow> cards={false} caption="How this payment splits by property"
                    stickyKey="ins.policy.note.split"
                    rows={splitOfDay(x.d).flatMap((p) => [
                      ...(p.parts.length > 1 ? [{ key: p.name, head: true, name: p.name, policies: p.parts.length,
                        premiumCents: p.premiumCents, chargeCents: p.chargeCents } as SplitRow] : []),
                      ...p.parts.map((part) => ({ key: `${p.name}-${part.policyId}`, head: false,
                        name: p.parts.length > 1 ? '' : p.name, policyId: part.policyId, number: part.number, code: part.code,
                        premiumCents: part.premiumCents, chargeCents: part.chargeCents } as SplitRow)),
                    ])}
                    rowKey={(s) => s.key}
                    rowClass={(s) => (s.head ? 'strong' : undefined)}
                    empty={<Empty title="Nothing to split on this day" />}
                    totalsLabel={() => <span className="n-strong">This payment</span>}
                    columns={[
                      // Grouped by property, biggest first: the order is the meaning, so these don't re-sort.
                      { key: 'name', label: 'Property', noSort: true, className: 'n-small' },
                      { key: 'policy', label: 'Policy', noSort: true, render: (s) => s.head
                        ? <span className="n-footnote n-regular">{s.policies} policies</span>
                        : <span className="n-bullets">{s.policyId === policyId ? s.number : (
                          <Link href={`/policies/${s.policyId}`}>{s.number}</Link>
                        )}</span> },
                      { key: 'code', label: 'Cover', noSort: true, render: (s) => (s.code ? <span className="n-badge">{s.code}</span> : null) },
                      { key: 'premiumCents', label: 'Premium', kind: 'money', noSort: true, render: (s) => fmtMoney(s.premiumCents / 100),
                        total: fmtMoney(splitOfDay(x.d).reduce((t, p) => t + p.premiumCents, 0) / 100) },
                      { key: 'chargeCents', label: 'Charge', kind: 'money', noSort: true, render: (s) => fmtMoney(s.chargeCents / 100),
                        total: fmtMoney(splitOfDay(x.d).reduce((t, p) => t + p.chargeCents, 0) / 100) },
                      { key: 'payment', label: 'Payment', kind: 'money', noSort: true, render: (s) => fmtMoney((s.premiumCents + s.chargeCents) / 100),
                        total: fmtMoney(x.total / 100) },
                    ]} />
                </div>
              </>
            )}
            columns={[
              { key: 'd', label: 'Due', className: 'n-col-date n-nowrap', render: (x) => <>
                {fmtDate(x.d)}
                {x.d === downDate && (
                  <span className="n-badge">down</span>
                )}
              </> },
              ...lines.map((l, i) => ({
                key: `p${i}`, label: l.m.policies?.policy_number ?? '—', kind: 'money' as const, className: 'n-nowrap',
                sortValue: (x: { amounts: number[] }) => x.amounts[i],
                render: (x: { amounts: number[] }) => fmtMoney(x.amounts[i] / 100),
                total: fmtMoney(l.savedTotal / 100),
              })),
              { key: 'total', label: 'Total', kind: 'money', render: (x) => {
                // An installment that doesn't come to the note's stated figure is
                // what would show up as a short or over draft.
                const expected = x.d === downDate ? cents(agreement.down_payment) : stated;
                const off = expected != null && x.total !== expected;
                return <>
                  {fmtMoney(x.total / 100)}
                  {off && (
                    <div className="n-tone-warn n-note n-nowrap">
                      {fmtMoney(Math.abs(x.total - (expected ?? 0)) / 100)}
                      {x.total > (expected ?? 0) ? ' more' : ' less'} than the{' '}
                      {fmtMoney((expected ?? 0) / 100)} the lender takes
                    </div>
                  )}
                </>;
              }, total: <>
                {fmtMoney(sum((l) => l.savedTotal) / 100)}
                {sum((l) => l.savedTotal) !== cents(agreement.down_payment) + noteTotalPayments
                  && lines.every((l) => l.state !== 'none') && (
                  <div className="n-tone-warn n-note n-nowrap">
                    the note comes to{' '}
                    {fmtMoney((cents(agreement.down_payment) + noteTotalPayments) / 100)}
                  </div>
                )}
              </> },
            ]} />
        )}
      </div>
    </>
  );
}
