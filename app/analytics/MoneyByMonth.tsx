'use client';

/**
 * Insurance month by month, for a budget (owner, Nov 27 2026: "how much cash insurance will we spend
 * in January 2027 for BHNV CT"). Two reports with the same filter:
 *
 *   Cash by month       what goes out: every scheduled payment (financed, carrier installments, paid in
 *                       full; escrow is the servicer's) plus the renewals not yet recorded, estimated
 *                       (lib/renewal-estimate). Narrowed to a property, group or entity, each payment
 *                       counts only for the share of the policy's premium its properties carry
 *                       (lib/cash-share), the split the journals use.
 *   Expense by month    what the journals spread: each policy's premium in even twelfths, escrowed
 *                       policies included, so a policy with no cash schedule still shows its monthly cost.
 *
 * Open a month for every payment (or every line) in it.
 */

import { useMemo } from 'react';
import Link from 'next/link';
import {
  Badge, BarChart, Card, CardBody, CardHead, DataTable, Empty, Figures, Footnote, Seg, Toolbar, TextButton,
  fmtDate, fmtMoney, useSticky, type Column,
} from '@/components/ui';
import { monthLabel } from '@/lib/format';
import { shareRows, type Pick, type ShareLine } from '@/lib/cash-share';
import type { Basis } from '@/lib/renewal-estimate';
import RenewalBasis from './RenewalBasis';

export type MoneyData = {
  months: string[];
  scheduled: { policy_id: string; due_date: string; kind: string; amount: number; period_month: string }[];
  renewals: { policy_id: string; due_date: string; kind: string; amount: number; period_month: string; how: string }[];
  renewalBases: Basis[]; renewalCount: number;
  /** Journal lines; `estimated` marks a renewal's estimated premium spread as the journals will spread it. */
  accrual: { period_month: string; entity: string | null; property: string | null; rollup_property: string | null; policy_type: string | null; amount: unknown; estimated?: boolean }[];
  shareLines: ShareLine[];
  policies: Record<string, { number: string; type: string | null; carrier: string | null; pay_type: string | null }>;
  groupsOfProperty: Record<string, string[]>;
};

const DIMS = [{ key: 'property', label: 'Property' }, { key: 'group', label: 'Group' }, { key: 'entity', label: 'Entity' }] as const;
type Dim = typeof DIMS[number]['key'];
const longMonth = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const shortMonth = (iso: string) => monthLabel(iso).replace(/\s+\d{2,4}$/, '');

export default function MoneyByMonth({ data, mode }: { data: MoneyData; mode: 'cash' | 'expense' }) {
  // The same filter as the rest of Reports, so moving between tabs keeps what was picked.
  const [dim, setDim] = useSticky<Dim>('ins.analytics.dim', 'property');
  const [pickValue, setPick] = useSticky('ins.analytics.pick', '');
  const [open, setOpen] = useSticky<string | null>(`ins.reports.${mode}.month`, null);
  const pick: Pick = pickValue ? { dim, value: pickValue } : null;

  const options = useMemo(() => {
    const s = new Set<string>();
    for (const l of data.shareLines) {
      if (dim === 'property') { if (l.property) s.add(l.property); if (l.parent) s.add(l.parent); }
      else if (dim === 'entity') { if (l.entity) s.add(l.entity); }
      else l.groups.forEach((g) => s.add(g));
    }
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [data.shareLines, dim]);

  const linesOf = useMemo(() => {
    const m = new Map<string, ShareLine[]>();
    for (const l of data.shareLines) m.set(l.policy_id, [...(m.get(l.policy_id) ?? []), l]);
    return m;
  }, [data.shareLines]);

  /* Cash: each payment's part for the pick. */
  const payments = useMemo(() => mode !== 'cash' ? [] : [
    ...shareRows(data.scheduled.map((r) => ({ ...r, source: 'scheduled' as const, how: '' })), linesOf, pick),
    ...shareRows(data.renewals.map((r) => ({ ...r, source: 'renewal' as const })), linesOf, pick),
  ], [mode, data.scheduled, data.renewals, linesOf, dim, pickValue]);

  /* Expense: the journal lines for the pick (a group by its properties). */
  const expense = useMemo(() => mode !== 'expense' ? [] : data.accrual.filter((r) => !pick
    || (pick.dim === 'property' ? r.property === pick.value || r.rollup_property === pick.value
      : pick.dim === 'entity' ? r.entity === pick.value
      : [r.property, r.rollup_property].some((p) => p && (data.groupsOfProperty[p] ?? []).includes(pick.value)))),
  [mode, data.accrual, data.groupsOfProperty, dim, pickValue]);

  type Row = { period_month: string; scheduled: number; renewal: number; total: number };
  const rows: Row[] = data.months.map((m) => {
    if (mode === 'cash') {
      const inM = payments.filter((p) => p.period_month === m);
      const s = inM.filter((p) => p.source === 'scheduled').reduce((t, p) => t + p.partCents, 0);
      const r = inM.filter((p) => p.source === 'renewal').reduce((t, p) => t + p.partCents, 0);
      return { period_month: m, scheduled: s / 100, renewal: r / 100, total: (s + r) / 100 };
    }
    const inM = expense.filter((e) => e.period_month === m);
    const posted = inM.filter((e) => !e.estimated).reduce((c, e) => c + Math.round(Number(e.amount) * 100), 0);
    const est = inM.filter((e) => e.estimated).reduce((c, e) => c + Math.round(Number(e.amount) * 100), 0);
    return { period_month: m, scheduled: posted / 100, renewal: est / 100, total: (posted + est) / 100 };
  });
  const total = rows.reduce((t, r) => t + r.total, 0);
  const peak = rows.reduce<Row | null>((b, r) => (!b || r.total > b.total ? r : b), null);
  const who = pick ? pick.value : 'the whole programme';
  const anyEqual = mode === 'cash' && payments.some((p) => p.share < 1 && p.equal);

  const monthCols: Column<Row>[] = [
    // The whole row opens the month in place (owner, Nov 27 2026), so the month is plain text.
    { key: 'period_month', label: 'Month', render: (r) => longMonth(r.period_month) },
    ...(mode === 'cash' ? [
      { key: 'scheduled', label: 'Scheduled payments', kind: 'money', total: 'sum' } as Column<Row>,
      { key: 'renewal', label: 'Renewals (estimated)', kind: 'money', total: 'sum' } as Column<Row>,
      { key: 'total', label: 'Cash out', kind: 'money', total: 'sum' } as Column<Row>,
    ] : [
      { key: 'scheduled', label: 'In the journals', kind: 'money', total: 'sum' } as Column<Row>,
      { key: 'renewal', label: 'Renewals (estimated)', kind: 'money', total: 'sum' } as Column<Row>,
      { key: 'total', label: 'Expense', kind: 'money', total: 'sum' } as Column<Row>,
    ]),
  ];

  const opened = open && data.months.includes(open) ? open : null;
  /** Which properties a payment is for, on its date (and their entities), when nothing is picked. */
  const forOf = (policyId: string, date: string) => {
    const on = (linesOf.get(policyId) ?? []).filter((l) => !l.ended_date || l.ended_date > date);
    const places = [...new Set(on.map((l) => l.property ?? l.entity ?? 'Entity level'))];
    const entities = [...new Set(on.map((l) => l.entity).filter(Boolean))] as string[];
    return { places, entities };
  };
  const cashItemsOf = (m: string) => payments.filter((p) => p.period_month === m).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const expenseItemsOf = (m: string) => {
    const g = new Map<string, { key: string; place: string; entity: string | null; type: string; estimated: boolean; cents: number }>();
    for (const e of expense.filter((x) => x.period_month === m)) {
      const place = e.property ?? e.entity ?? 'Entity level';
      const k = `${place}|${e.policy_type}|${e.estimated ? 'e' : 'p'}`;
      const cur = g.get(k) ?? { key: k, place, entity: e.entity, type: e.policy_type ?? '', estimated: !!e.estimated, cents: 0 };
      cur.cents += Math.round(Number(e.amount) * 100); g.set(k, cur);
    }
    return [...g.values()].filter((x) => x.cents !== 0).sort((a, b) => b.cents - a.cents);
  };

  const cashDetail = (m: string) => (
    <DataTable caption={`Payments in ${longMonth(m)}`} rows={cashItemsOf(m)} rowKey={(p) => `${p.source}|${p.policy_id}|${p.due_date}|${p.kind}|${p.amount}`}
      defaultSort={{ key: 'due_date', dir: 'asc' }} cards={false} compact
      empty={<Empty title={`Nothing goes out in ${longMonth(m)}`} />}
      columns={[
        { key: 'due_date', label: 'Date', render: (p) => fmtDate(p.due_date) },
        { key: 'policy_id', label: 'Policy', sortValue: (p) => data.policies[p.policy_id]?.number ?? '', render: (p) => {
          const pol = data.policies[p.policy_id];
          return <><Link href={`/policies/${p.policy_id}`}>{pol?.number ?? 'A policy'}</Link>
            <div className="n-sub">{[pol?.type, pol?.carrier].filter(Boolean).join('\u00a0· ')}</div></>;
        } },
        // What the payment is for: the pick, or the policy's properties and entities on its date.
        { key: 'for', label: 'For', noSort: true, render: (p) => {
          if (pick) return pick.value;
          const f = forOf(p.policy_id, p.due_date);
          return <>{f.places.join(', ') || 'Entity level'}{f.entities.length > 0 && <div className="n-sub">{f.entities.join(', ')}</div>}</>;
        } },
        { key: 'kind', label: 'What', render: (p) => <>{p.kind.replace(/_/g, ' ')}{p.source === 'renewal' && <> <Badge>estimate</Badge></>}
          {p.how && <div className="n-sub">{p.how}</div>}</> },
        ...(pick ? [{ key: 'amount', label: 'Whole payment', kind: 'money', sortValue: (p: any) => p.amount } as Column<any>,
          { key: 'share', label: 'Share', kind: 'num', sortValue: (p: any) => p.share,
            render: (p: any) => `${(p.share * 100).toFixed(1)}%${p.equal && p.share < 1 ? ' (equal)' : ''}` } as Column<any>] : []),
        { key: 'partCents', label: pick ? `${who}’s part` : 'Amount', kind: 'money',
          sortValue: (p) => p.partCents / 100, render: (p) => fmtMoney(p.partCents / 100) },
      ]} />
  );
  const expenseDetail = (m: string) => (
    <DataTable caption={`Expense in ${longMonth(m)}`} rows={expenseItemsOf(m)} rowKey={(x) => x.key}
      defaultSort={{ key: 'cents', dir: 'desc' }} cards={false} compact
      empty={<Empty title={`Nothing accrues in ${longMonth(m)}`} />}
      columns={[
        { key: 'place', label: 'For', render: (x) => <>{x.place}{x.entity && x.entity !== x.place && <div className="n-sub">{x.entity}</div>}</> },
        { key: 'type', label: 'Kind', render: (x) => <>{x.type && <Badge>{x.type}</Badge>}{x.estimated && <> <Badge tone="info">estimate</Badge></>}</> },
        { key: 'cents', label: 'Expense', kind: 'money', sortValue: (x) => x.cents / 100, render: (x) => fmtMoney(x.cents / 100) },
      ]} />
  );

  return (
    <div className="n-stack">
      <Card clip>
        <Toolbar end={pick ? <TextButton onClick={() => setPick('')}>Show the whole programme</TextButton> : undefined}>
          <Seg label="Look at" value={dim} onChange={(k) => { setDim(k); setPick(''); }} items={DIMS.map((d) => ({ key: d.key, label: d.label }))} />
          <select className="n-select sm" value={pickValue} onChange={(e) => setPick(e.target.value)} aria-label={`Which ${dim}`}>
            <option value="">Everything: the whole programme</option>
            {options.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </Toolbar>
      </Card>

      <Figures label="The twelve months" items={[
        { label: mode === 'cash' ? 'Cash out, twelve months' : 'Expense, twelve months', value: fmtMoney(total, { whole: true }), sub: who },
        { label: 'A month on average', value: fmtMoney(total / (rows.length || 1), { whole: true }), sub: 'over the twelve' },
        { label: 'The heaviest month', value: peak ? fmtMoney(peak.total, { whole: true }) : fmtMoney(0, { whole: true }), sub: peak && peak.total ? longMonth(peak.period_month) : 'none' },
        { label: 'Of which renewals', value: fmtMoney(rows.reduce((t, r) => t + r.renewal, 0), { whole: true }), sub: 'estimated, not yet recorded' },
      ]} />

      <Card aria-labelledby={`mbm-${mode}`}>
        <CardHead id={`mbm-${mode}`} title={mode === 'cash' ? `Cash going out each month, ${who}` : `Insurance expense each month, ${who}`}
          sub={mode === 'cash'
            ? 'Scheduled payments, plus renewals not yet recorded at their estimate. Escrowed policies are paid by the servicer and are not here.'
            : 'Each policy’s premium in even twelfths, as the journals post it, escrowed policies included; renewals not yet entered at their estimate.'} />
        <CardBody>
          {total ? <BarChart title={mode === 'cash' ? 'Cash out by month' : 'Expense by month'}
            data={rows.map((r) => ({ label: shortMonth(r.period_month), value: r.total }))} gold={mode === 'expense'} />
            : <Empty title={`Nothing ${mode === 'cash' ? 'going out' : 'accruing'} for ${who} in the next twelve months`} />}
        </CardBody>
        <DataTable caption={mode === 'cash' ? 'Cash by month' : 'Expense by month'} rows={rows} rowKey={(r) => r.period_month}
          columns={monthCols} defaultSort={null} totalsLabel={() => 'Twelve months'}
          onRowClick={(r) => setOpen(open === r.period_month ? null : r.period_month)}
          expanded={(r) => (r.period_month === opened ? (mode === 'cash' ? cashDetail(r.period_month) : expenseDetail(r.period_month)) : null)} />
      </Card>

      {mode === 'cash' && <RenewalBasis bases={data.renewalBases} count={data.renewalCount} />}
      <Footnote>
        {mode === 'cash'
          ? `A month opens with every payment in it. ${pick ? 'Narrowed to one property, group or entity, a policy that covers others too counts for the share of its premium the pick carries, as the journals split it; a property taken off before a payment carries none of it.' : ''}${anyEqual ? ' Where a policy’s shares are not all entered, it is shared equally until they are.' : ''}`
          : 'The journals spread each premium evenly over the policy’s months, whoever pays it and however, so this is the monthly cost, not the cash. A policy expiring in the window carries on at its renewal’s estimated premium, spread the same way and marked as an estimate, until the renewal is entered. Cash by month shows what actually goes out.'}
      </Footnote>
    </div>
  );
}
