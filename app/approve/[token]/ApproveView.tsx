'use client';

/**
 * This payroll as the office sees it, and one button.
 *
 * Every figure here is the run's own, read from the same working the bills are made
 * from, so nothing on this page can disagree with what the office is looking at. The
 * button never simply refuses: where it will not take an answer it says why instead.
 *
 * Laid out as the owner asked (Nov 2026): the bottom line first, then what looks different
 * from usual, then the answer, then sections that summarise themselves and open on a tap.
 * It is opened from an email, often on a phone, so it is Nova's own standalone page.
 */

import { plainError } from '@/lib/plain-error';
import { useMemo, useState } from 'react';
import type { Approval, ApprovalView } from '@/lib/payroll-approval';
import type { Breakdown, ContractLine, Tie } from '@/lib/payroll-approval-breakdown';
import { notOnCardName, type PersonPayTypes } from '@/lib/payroll-approval-paytypes';
import { answerApproval } from '@/lib/payroll-approval-actions';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, DataTable, Empty, Field, Figures, Fold, Mark, Page, PageHead, RowToggle, Seg, Standalone, fmtDate, fmtDateTime, fmtMoney,
  useSticky, type Column,
} from '@/components/ui';

const money = (n: number | null) => fmtMoney(n);
const longDay = (d: string | null) => (d ? fmtDate(d.slice(0, 10), { weekday: true }) : null);
/* The breakdowns are carried in cents; they become dollars only here, at the edge, to be shown. */
const usd = (c: number) => c / 100;
const hrs = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function ApproveView({ token, approval, view }:
  { token: string; approval: Approval; view: ApprovalView }) {
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<'approved' | 'question' | null>(null);
  const [done, setDone] = useState<string | null>(
    approval.answer === 'approved' ? 'You approved this payroll.'
      : approval.answer === 'question' ? 'You sent a question back on this payroll.' : null);
  const [error, setError] = useState<string | null>(null);
  /* The bottom line: what payroll cost, what comes back from owners, and what Nova carries. */
  const rowAmt = (re: RegExp) => view.rows.find((r) => re.test(r.label))?.amount ?? null;
  /* The total is said on the button, so what is approved is never a guess at what was read. */
  const total = rowAmt(/^Total payroll/i);
  const charged = rowAmt(/^Total back-charged/i);
  const remainder = rowAmt(/remainder/i);

  const answer = async (a: 'approved' | 'question') => {
    setBusy(a); setError(null);
    const r = await answerApproval(token, a, note || null);
    setBusy(null);
    if (r.ok) setDone(r.message ?? 'Thank you.');
    else setError((r as { error: string }).error);
  };

  const source = view.source === 'checks' ? 'Final: read from the checks Fingercheck processed.'
    : view.source === 'register' ? 'Exact, from Fingercheck’s Preview register. The payroll has not been processed yet.'
    : 'Estimated from the time cards: Fingercheck has not priced the payroll yet.';
  const reviewClear = view.review && view.review.open === 0 && view.review.rowsLeft === 0;
  const b = view.breakdown;
  const contractMade = b.contracting.reduce((t, l) => t + l.billed - l.paid, 0);
  const regularCost = b.payroll.reduce((t, p) => t + p.cost, 0);

  return (
    <Standalone label="Payroll for approval" reading>
      <Page template="reading">
        {/* The period leads the line under the title: what is being approved, then how exact the figures are. */}
        <PageHead title={done ?? 'Ready for your approval'}
          lede={<>Payroll for {longDay(view.periodStart)} to {longDay(view.periodEnd)}{view.checkDate ? `, checks dated ${longDay(view.checkDate)}` : ''}. {source}</>} />

        <Figures label="The bottom line" items={[
          { label: 'Total payroll', value: money(total) },
          { label: 'Recouped from owners', value: money(charged) },
          { label: 'Nova’s net cost', value: money(remainder) },
        ]} />

        <ul className="n-marks" aria-label="How it was checked">
          {view.register && (
            <li><Mark state={view.register.ties ? 'done' : 'blocked'} />
              <span>{view.register.ties ? 'The Preview register adds up to its own totals, to the cent.' : 'The register’s rows do not add up to its own totals.'}</span><span /></li>
          )}
          {view.review && (
            <li><Mark state={reviewClear ? 'done' : 'attention'} />
              <span>{reviewClear ? 'Every time-card exception answered, and every employee confirmed.'
                : `${view.review.open} exception${view.review.open === 1 ? '' : 's'} open\u00a0· ${view.review.rowsLeft} employee${view.review.rowsLeft === 1 ? '' : 's'} not confirmed.`}</span><span /></li>
          )}
          {b.contractingTie && b.contracting.length > 0 && (
            <TieLine tie={b.contractingTie} ok="Contracting, line by line, adds up to the contractor back-charge, to the cent."
              off="Contracting, line by line, does not add up to the contractor back-charge" />
          )}
          {b.payrollTie && (
            <TieLine tie={b.payrollTie} ok="Payroll, person by person, adds up to the total payroll, to the cent."
              off="Payroll, person by person, does not add up to the total payroll" />
          )}
        </ul>

        {view.highlights.length > 0 && (
          <Alert tone="warn" title={`${view.highlights.length} thing${view.highlights.length === 1 ? ' looks' : 's look'} different from usual`}>
            The office has already been through these. They are here so nothing is approved unseen.
            <ul className="n-bullets n-mt-4">
              {view.highlights.map((h, i) => <li key={i}>{h.text} <span className="n-sub">— {h.why}</span></li>)}
            </ul>
          </Alert>
        )}

        {done ? (
          /* The title above already says what was answered; this says it is safely recorded. */
          <Alert tone="ok" title="Nothing more is needed from you">
            {approval.answeredAt && `Recorded ${fmtDateTime(approval.answeredAt)}. `}The office has it.
          </Alert>
        ) : (
          <Card aria-label="Your answer">
            <CardHead title="Your answer" />
            <CardBody>
              {view.stale ? (
                <Alert tone="warn" title="These figures have changed since this link was sent.">
                  Nothing can be approved from here any more: the office will send a fresh link with the new amounts.
                </Alert>
              ) : approval.expired ? (
                <Alert tone="warn" title="This link is too old to use.">
                  Nothing can be approved from it any more. Ask the office to send a fresh link.
                </Alert>
              ) : approval.revokedAt ? (
                <Alert tone="warn" title="A newer link has replaced this one.">
                  Look for the most recent email from the portal and approve it there.
                </Alert>
              ) : (
                <div className="n-stack">
                  <p className="n-m0">
                    Approving records it here and tells the office at once; the payroll is then processed
                    in Fingercheck. If something looks wrong, send it back instead and say what: nothing
                    is recorded as approved.
                  </p>
                  <Field label={asking ? 'What should the office look at?' : 'A note for the record'} htmlFor="approve-note" optional={!asking}
                    hint={asking && !note.trim() ? 'Write what to look at, then press Send the question.' : undefined}>
                    <textarea id="approve-note" className="n-textarea" value={note} onChange={(e) => setNote(e.target.value)} rows={asking ? 4 : 2} />
                  </Field>
                  {error && <Alert tone="stop">{plainError(error)}</Alert>}
                  <div className="n-row">
                    <Button variant="primary" size="lg" disabled={busy !== null} busy={busy === 'approved'} onClick={() => answer('approved')}>
                      {busy === 'approved' ? 'Recording…' : total != null ? `Approve ${money(total)}` : 'Approve this payroll'}
                    </Button>
                    <Button size="lg" disabled={busy !== null} busy={busy === 'question'}
                      onClick={() => { if (!asking) { setAsking(true); return; } answer('question'); }}>
                      {busy === 'question' ? 'Sending…' : asking ? 'Send the question' : 'Something looks wrong'}
                    </Button>
                  </div>
                </div>
              )}
            </CardBody>
          </Card>
        )}

        <Fold title="Contracting" summary={b.contracting.length ? `Nova made ${money(usd(contractMade))}` : 'None this run'}>
          <ContractBreakdown lines={b.contracting} />
        </Fold>

        <Fold title="Regular payroll" summary={b.payroll.length ? `${b.payroll.length} ${b.payroll.length === 1 ? 'person' : 'people'}\u00a0· ${money(usd(regularCost))}` : 'No list by person'}>
          <PayrollBreakdown b={b} total={total} payTypes={view.payTypes} />
        </Fold>

        <Fold title="What each location is billed" summary={`Back-charged ${money(charged)}`}>
          <DataTable caption="What each location is billed" cards={false} compact stickyKey="approve.rows"
            rows={view.rows.map((r, i) => ({ ...r, i }))} rowKey={(r) => String(r.i)}
            columns={[
              { key: 'label', label: 'Line', sortValue: (r) => r.i, render: (r) => (r.indent ? <span className="n-muted">{r.label}</span> : <strong className="n-strong">{r.label}</strong>) },
              { key: 'amount', label: 'Amount', kind: 'money' },
            ]} />
        </Fold>

        {view.properties.length > 0 && (
          <Fold title="Property by property" summary={`${view.properties.length} lines`}>
            <DataTable caption="Property by property" stickyKey="approve.properties" rowKey={(r: any) => String(r.i)}
              rows={view.properties.map((p, i) => ({ ...p, i }))} totalsLabel={(rs) => `Total, ${rs.length} lines`}
              columns={[
                { key: 'property', label: 'Property', render: (p) => <strong className="n-strong">{p.property}</strong> },
                { key: 'what', label: 'What' },
                { key: 'amount', label: 'Amount', kind: 'money', total: 'sum' },
              ]} />
          </Fold>
        )}

        <Fold title="How it was checked" summary={view.register ? `${view.register.checks} checks in the register` : 'From the time cards'}>
          <ul className="n-stack tight n-bullets">
            {view.register && (
              <li>The Preview register{view.register.fileName ? ` (${view.register.fileName})` : ''}: {view.register.checks} checks,
                gross {money(view.register.gross)}, employer tax {money(view.register.erTax)}
                {view.register.ties ? ' — its rows add up to its own totals, to the cent' : ' — its rows do not add up to its totals'}.</li>
            )}
            {view.review && (
              <li>Time cards: {view.review.status.replace(/^Done: /, '')}
                {view.review.open > 0 && `\u00a0· ${view.review.open} still open`}
                {view.review.rowsLeft > 0 && `\u00a0· ${view.review.rowsLeft} employees not yet confirmed`}.</li>
            )}
            <li>Contractors are billed from their own punches at their own rate; department pay is
              spread over each property by its unit count. Whatever is not billed out stays with Nova.</li>
          </ul>
        </Fold>

        {view.deeper.length > 0 && (
          <Fold title="The whole breakdown" summary="Opens with your own Nova login">
            <ul className="n-stack tight n-bullets">
              {view.deeper.map((d) => <li key={d.href}><a href={d.href}>{d.label}</a> <span className="n-sub">— {d.blurb}</span></li>)}
            </ul>
          </Fold>
        )}

        <p className="n-footnote">
          Sent to {approval.forEmail} on {fmtDateTime(approval.sentAt)} by the Nova portal. This link is yours
          alone; it stops working once the payroll is approved or the figures change.
        </p>
      </Page>
    </Standalone>
  );
}

/** A breakdown held to the page's own figure: a tick when it ties to the cent, and by how much when not. */
function TieLine({ tie, ok, off }: { tie: Tie; ok: string; off: string }) {
  return (
    <li><Mark state={tie.ok ? 'done' : 'blocked'} />
      <span>{tie.ok ? ok : `${off}: it comes to ${money(usd(tie.breakdown))} against ${money(usd(tie.page))}.`}</span><span /></li>
  );
}

type Agg = { key: string; name: string; where: string; group: string; hours: number; paid: number; billed: number; made: number };
type ViewKey = 'portfolio' | 'property' | 'unit' | 'employee' | 'line';
/* How each "View by" groups the lines: the row's name, where (on every line), and the band it sits under. */
const VIEWS: Record<ViewKey, { label: string; head: string; name: (l: ContractLine) => string;
  where?: (l: ContractLine) => string; group?: (l: ContractLine) => string }> = {
  portfolio: { label: 'Portfolio', head: 'Portfolio', name: (l) => l.portfolio },
  property: { label: 'Property', head: 'Property', name: (l) => l.property, group: (l) => l.portfolio },
  unit: { label: 'Unit', head: 'Unit', name: (l) => `${l.property}\u00a0· ${l.unit}`, group: (l) => l.property },
  employee: { label: 'Employee', head: 'Employee', name: (l) => l.employee },
  line: { label: 'Every line', head: 'Employee', name: (l) => l.employee, where: (l) => `${l.property}\u00a0· ${l.unit}`,
    group: (l) => l.portfolio },
};

/** Contracting by portfolio, property, unit or employee: Hours, Paid, Billed and Made (billed minus paid). */
function ContractBreakdown({ lines }: { lines: ContractLine[] }) {
  const [by, setBy] = useSticky<ViewKey>('approve.contract.by', 'portfolio');
  const v = VIEWS[by] ?? VIEWS.portfolio;
  const rows = useMemo(() => {
    const m = new Map<string, { key: string; name: string; where: string; group: string; hours: number; paid: number; billed: number }>();
    for (const l of lines) {
      const group = v.group?.(l) ?? '';
      const where = v.where?.(l) ?? '';
      const key = `${group}|${v.name(l)}|${where}`;
      const cur = m.get(key) ?? { key, name: v.name(l), where, group, hours: 0, paid: 0, billed: 0 };
      cur.paid += l.paid; cur.billed += l.billed; cur.hours += Math.round(l.hours * 100);
      m.set(key, cur);
    }
    /* Summed in cents, turned into dollars once: the totals row then ties to the rows shown. */
    return [...m.values()].map((r): Agg => ({ ...r, hours: r.hours / 100, paid: usd(r.paid), billed: usd(r.billed), made: usd(r.billed - r.paid) }))
      .sort((a, c) => a.group.localeCompare(c.group) || a.name.localeCompare(c.name) || a.where.localeCompare(c.where));
  }, [lines, v]);
  if (!lines.length) return <Empty title="No contractor hours this run" />;

  const hoursTotal = lines.reduce((t, l) => t + Math.round(l.hours * 100), 0) / 100;
  const columns: Column<Agg>[] = [
    { key: 'name', label: v.head, render: (r) => <strong className="n-strong">{r.name}</strong> },
    ...(v.where ? [{ key: 'where', label: 'Property\u00a0· unit' } as Column<Agg>] : []),
    { key: 'hours', label: 'Hours', kind: 'num', render: (r) => hrs(r.hours), total: hrs(hoursTotal) },
    { key: 'paid', label: 'Paid', kind: 'money', total: 'sum' },
    { key: 'billed', label: 'Billed', kind: 'money', total: 'sum' },
    { key: 'made', label: 'Made', kind: 'money', total: 'sum' },
  ];
  return (
    <>
      <Seg label="View by" value={by} onChange={setBy}
        items={(Object.keys(VIEWS) as ViewKey[]).map((k) => ({ key: k, label: VIEWS[k].label }))} />
      <DataTable caption={`Contracting by ${v.label.toLowerCase()}`} stickyKey={`approve.contract.${by}`}
        rows={rows} rowKey={(r) => r.key} groupBy={v.group ? (r) => r.group : undefined} pageSize={100}
        totalsLabel={(rs) => `Total, ${rs.length} ${rs.length === 1 ? 'row' : 'rows'}`} columns={columns} />
      <p className="n-footnote n-m0">
        Paid is what Nova actually paid the contractor: the hours at their rate, any overtime premium on weeks
        over 40 hours, and gas. Billed is what the owner is charged, with the load. Made is billed minus paid.
      </p>
    </>
  );
}

/** Regular payroll, by department or person by person, and how it adds up to the total payroll. */
function PayrollBreakdown({ b, total, payTypes }: { b: Breakdown; total: number | null; payTypes: ApprovalView['payTypes'] }) {
  /* Time cards first: what the approver read in Fingercheck before approving (owner, Nov 24 2026). */
  const [by, setBy] = useSticky<'paytype' | 'department' | 'person'>('approve.payroll.view', payTypes ? 'paytype' : 'department');
  const people = b.payroll;
  const depts = useMemo(() => {
    const m = new Map<string, { key: string; portfolio: string; department: string; people: number; c: number }>();
    for (const p of people) {
      const key = `${p.portfolio}|${p.department}`;
      const cur = m.get(key) ?? { key, portfolio: p.portfolio, department: p.department, people: 0, c: 0 };
      cur.people += 1; cur.c += p.cost; m.set(key, cur);
    }
    return [...m.values()].map((d) => ({ ...d, cost: usd(d.c) }))
      .sort((a, c) => a.portfolio.localeCompare(c.portfolio) || a.department.localeCompare(c.department));
  }, [people]);
  const rows = useMemo(() => people.map((p, i) => ({ ...p, i, dollars: usd(p.cost) }))
    .sort((a, c) => a.portfolio.localeCompare(c.portfolio) || a.department.localeCompare(c.department) || c.cost - a.cost), [people]);

  if (!b.payrollTie) {
    return <Empty title="No list by person for this run">The person-by-person figures come from Fingercheck. This run was worked from files, so only the totals above are available.</Empty>;
  }
  const regular = people.reduce((t, p) => t + p.cost, 0);
  const adds = [
    { key: 'regular', what: 'Regular payroll, as listed above', amount: usd(regular) },
    { key: 'contractors', what: 'Contractors’ own pay through Fingercheck (see Contracting)', amount: usd(b.contractorsPayroll) },
    { key: 'rounding', what: 'Rounding: Fingercheck rounds each department’s total once', amount: usd(b.rounding) },
  ];
  return (
    <>
      <Seg label="Show" value={by} onChange={setBy}
        items={[...(payTypes ? [{ key: 'paytype' as const, label: 'Time cards & pay types' }] : []),
          { key: 'department', label: 'By department' }, { key: 'person', label: 'Person by person' }]} />
      {by === 'paytype' && payTypes ? (
        <PayTypes p={payTypes} />
      ) : by === 'department' ? (
        <DataTable caption="Regular payroll by department" stickyKey="approve.payroll.dept" rows={depts} rowKey={(d) => d.key}
          groupBy={(d) => d.portfolio} totalsLabel={() => `Total, ${people.length} ${people.length === 1 ? 'person' : 'people'}`}
          empty={<Empty title="No regular payroll this run" />}
          columns={[
            { key: 'department', label: 'Department', render: (d) => <strong className="n-strong">{d.department}</strong> },
            { key: 'portfolio', label: 'Portfolio' },
            { key: 'people', label: 'People', kind: 'num', total: String(people.length) },
            { key: 'cost', label: 'Cost', kind: 'money', total: 'sum' },
          ]} />
      ) : (
        <DataTable caption="Regular payroll, person by person" stickyKey="approve.payroll.people" rows={rows} rowKey={(p) => String(p.i)}
          groupBy={(p) => `${p.portfolio}\u00a0· ${p.department}`} pageSize={100}
          totalsLabel={(rs) => `Total, ${rs.length} ${rs.length === 1 ? 'person' : 'people'}`}
          empty={<Empty title="No regular payroll this run" />}
          columns={[
            { key: 'employee', label: 'Person', render: (p) => <strong className="n-strong">{p.employee}</strong> },
            { key: 'role', label: 'Role' },
            { key: 'department', label: 'Department' },
            { key: 'dollars', label: 'Cost', kind: 'money', total: 'sum' },
          ]} />
      )}
      <p className="n-footnote n-m0">Cost is gross pay plus the employer’s tax. Contractors are left out here; their pay is under Contracting.</p>
      <DataTable caption="How it adds up to the total payroll" stickyKey="approve.payroll.adds" cards={false} compact
        rows={adds} rowKey={(r) => r.key} totalsLabel={() => 'Total payroll'}
        columns={[
          { key: 'what', label: 'How it adds up', sortValue: (r) => adds.indexOf(r) },
          { key: 'amount', label: 'Amount', kind: 'money', total: 'sum' },
        ]} />
      {!b.payrollTie.ok && total != null && (
        <Alert tone="warn" title="This list does not add up to the total payroll">
          It comes to {money(usd(b.payrollTie.breakdown))}; the total payroll above is {money(total)}. The office can say why.
        </Alert>
      )}
    </>
  );
}

/* -------------------------------------------------- time cards and pay types */

type PayTypesData = NonNullable<ApprovalView['payTypes']>;

/** What is different about a person's pay from their time card, in a line, or null when nothing is. */
function differences(x: PersonPayTypes): string | null {
  if (x.compare) {
    const d = x.compare.filter((c) => c.differs && c.note);
    return d.length ? d.map((c) => `${c.name}: ${c.note}${c.extra ? ` (${money(usd(c.extra))})` : ''}`).join('; ') : null;
  }
  if (!x.notOnCard) return null;
  return x.notOnCard.kind === 'on_call' ? `On-call: ${onCallWords(x)}` : `${notOnCardName(x.notOnCard)}: ${money(usd(x.notOnCard.amount))}`;
}

/** Everyone's pay by pay type, then each person: open a row for their pay types and their time card. */
function PayTypes({ p }: { p: PayTypesData }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const exact = p.fromChecks || p.registerLines;
  const differ = p.people.map((x) => ({ x, why: differences(x) })).filter((d) => d.why);
  const rows = p.people.map((x) => ({ ...x, extraD: usd(x.extra), grossD: usd(x.gross), erTaxD: usd(x.erTax), costD: usd(x.cost) }));
  type Row = (typeof rows)[number];
  const columns: Column<Row>[] = [
    { key: 'employee', label: 'Person', render: (x) => (
      <RowToggle open={open.has(x.key)} onClick={(e) => { e.stopPropagation(); toggle(x.key); }}>
        <strong className="n-strong">{x.employee}</strong>
      </RowToggle>) },
    { key: 'department', label: 'Department', phoneHide: true },
    { key: 'hours', label: 'Hours', kind: 'num', render: (x) => hrs(x.hours), total: hrs(p.totals.hours) },
    { key: 'extraD', label: 'Not on the time card', kind: 'money', total: 'sum', render: (x) => (x.extra ? money(usd(x.extra)) : '—') },
    { key: 'grossD', label: 'Gross', kind: 'money', total: 'sum' },
    { key: 'erTaxD', label: 'Employer tax', kind: 'money', total: 'sum', phoneHide: true },
    { key: 'costD', label: 'Cost', kind: 'money', total: 'sum' },
  ];
  const totalsRows = p.totals.lines.map((l) => ({ ...l, card: p.totals.cardHours[l.name] ?? 0, dollars: usd(l.amount) }));
  return (
    <div className="n-stack">
      {!exact && (
        <Alert tone="info" title="Pay types worked out from the time card">
          The office has not loaded the Payroll Preview Register’s line items for this payroll, so each person’s pay types are
          their time card at their rate, and what their gross has beyond it is read from the amount (on-call when it is whole
          hours at 1.5 × their rate). Once the register PDF is loaded on the run, this shows Fingercheck’s own lines.
        </Alert>
      )}
      {differ.length > 0 && (
        <Alert tone="warn" title={`${differ.length} ${differ.length === 1 ? 'person is' : 'people are'} paid differently from their time card`}>
          {exact ? (p.fromChecks ? 'From the processed checks, pay type by pay type.' : 'From the register’s own line items, pay type by pay type.')
            : 'Read from each person’s gross against their time card.'}
          <ul className="n-bullets n-mt-4">
            {differ.map(({ x, why }) => <li key={x.key}>{x.employee}: {why}</li>)}
          </ul>
        </Alert>
      )}
      <DataTable caption="Pay by pay type, everyone" stickyKey="approve.paytypes.totals" cards={false} compact
        rows={totalsRows} rowKey={(l) => l.name} totalsLabel={() => 'Gross pay'}
        columns={[
          { key: 'name', label: 'Pay type', sortValue: (l) => p.totals.lines.findIndex((x) => x.name === l.name) },
          ...(exact ? [{ key: 'card', label: 'Time card hours', kind: 'num', render: (l: any) => (l.card ? hrs(l.card) : '—') } as Column<(typeof totalsRows)[number]>] : []),
          { key: 'hours', label: exact ? 'Hours paid' : 'Hours', kind: 'num', render: (l) => (l.hours ? hrs(l.hours) : '—') },
          { key: 'dollars', label: 'Amount', kind: 'money', total: 'sum' },
        ]} />
      <p className="n-footnote n-m0">
        Gross pay {money(usd(p.totals.gross))}, plus employer tax {money(usd(p.totals.erTax))}, costs {money(usd(p.totals.cost))}.
        {p.registerLines ? ' Every person’s lines add up to their gross, and every pay type to the register’s own total, to the cent.' : ''}
        {' '}Gas is paid on the hours worked, so its hours are not added to anyone’s hours.
      </p>
      <div className="n-row">
        <Button size="sm" onClick={() => setOpen(new Set(p.people.map((x) => x.key)))} disabled={open.size === p.people.length}>Expand all</Button>
        <Button size="sm" onClick={() => setOpen(new Set())} disabled={open.size === 0}>Collapse all</Button>
      </div>
      <DataTable caption="Each person’s pay and time card" stickyKey="approve.paytypes.people" rows={rows} rowKey={(x) => x.key}
        groupBy={(x) => x.portfolio} pageSize={100} onRowClick={(x) => toggle(x.key)}
        attention={(x) => Boolean(differences(x))}
        totalsLabel={(rs) => `Total, ${rs.length} ${rs.length === 1 ? 'person' : 'people'}`}
        expanded={(x) => (open.has(x.key) ? <PersonCard x={x} /> : null)}
        empty={<Empty title="No regular payroll this run" />} columns={columns} />
      <p className="n-footnote n-m0">
        Open a person to see their pay by pay type beside their time card, and their time card day by day.
        {p.fromChecks ? ' Pay types are the processed checks’ own lines.'
          : p.registerLines ? ' Pay types are the Payroll Preview Register’s own lines.'
          : ' Pay types are priced from the time card at each person’s rate, as Fingercheck pays them.'}
        {p.readAt ? ` Punches as Fingercheck had them at ${fmtDateTime(p.readAt)}.` : ''}
      </p>
    </div>
  );
}

/** "42.00 h × $36.75 = $1,543.50" — what the on-call comes to. */
function onCallWords(x: PersonPayTypes) {
  if (x.onCall.length) {
    const h = x.onCall.reduce((t, c) => t + c.hours, 0);
    const a = x.onCall.reduce((t, c) => t + c.amount, 0);
    return `${hrs(h)} h on ${x.onCall.length} ${x.onCall.length === 1 ? 'request' : 'requests'}, ${money(usd(a))}`;
  }
  const n = x.notOnCard!;
  return `${hrs(n.hours ?? 0)} h × ${money(n.rate)} = ${money(usd(n.amount))}, worked out from their pay`;
}

type Line = { k: string; name: string; card?: number | null; hours: number; amount: number; note?: string | null; strong?: boolean; differs?: boolean };

/** One person opened: their pay by pay type beside the time card, how it adds up to their cost, and their time card. */
function PersonCard({ x }: { x: PersonPayTypes }) {
  const lines: Line[] = x.compare
    ? x.compare.map((c) => ({ k: c.name, name: c.name, card: c.cardHours, hours: c.hours, amount: c.amount, note: c.note, differs: c.differs }))
    : [
      ...x.lines.map((l) => ({ k: l.name, name: l.name, hours: l.hours, amount: l.amount })),
      ...(x.notOnCard ? [{ k: 'extra', name: notOnCardName(x.notOnCard), hours: x.notOnCard.hours ?? 0, amount: x.notOnCard.amount, differs: true,
        note: x.notOnCard.kind === 'on_call' ? `${hrs(x.notOnCard.hours ?? 0)} h at ${money(x.notOnCard.rate)}, 1.5 × their rate: from expense requests`
          : x.notOnCard.kind === 'at_rate' ? `${hrs(x.notOnCard.hours ?? 0)} h at their ${money(x.notOnCard.rate)} rate, typed in at Payroll Entry`
          : x.notOnCard.kind === 'held' ? 'Taken off, or held for a later payroll: look in Fingercheck › Payroll Entry'
          : 'A flat amount typed in at Payroll Entry (a bonus, reimbursement or on-call): look in Fingercheck › Payroll Entry' }] : []),
    ];
  const all: Line[] = [
    ...lines,
    ...(x.rounding ? [{ k: 'rounding', name: 'Rounding', hours: 0, amount: x.rounding, note: 'Fingercheck rounds each line to the cent' }] : []),
    { k: 'gross', name: 'Gross pay', hours: 0, amount: x.gross, strong: true },
    { k: 'er', name: 'Employer tax', hours: 0, amount: x.erTax, strong: true },
    { k: 'cost', name: 'Cost', hours: 0, amount: x.cost, strong: true },
  ];
  const dayRows = x.days.flatMap((d) => {
    const n = Math.max(d.punches.length, d.paid.length, 1);
    return Array.from({ length: n }, (_, i) => ({ k: `${d.date}-${i}`, date: i === 0 ? d.date : '', punch: d.punches[i] ?? null, paid: d.paid[i] ?? null }));
  });
  const where = x.source === 'register' ? 'the register’s line items' : x.source === 'checks' ? 'the processed checks' : 'the time card';
  return (
    <div className="n-stack">
      <DataTable caption={`${x.employee}: pay by pay type, from ${where}`} cards={false} compact rows={all}
        rowKey={(l) => l.k} rowClass={(l) => (l.strong ? 'strong' : undefined)} attention={(l) => Boolean(l.differs)}
        columns={[
          { key: 'name', label: 'Pay type', noSort: true, render: (l) => (<>{l.name}{l.note ? <span className="n-sub"> — {l.note}</span> : null}</>) },
          ...(x.compare ? [{ key: 'card', label: 'Time card hours', kind: 'num', noSort: true,
            render: (l: Line) => (l.strong || l.k === 'rounding' ? '' : l.card ? hrs(l.card) : '—') } as Column<Line>] : []),
          { key: 'hours', label: x.compare ? 'Hours paid' : 'Hours', kind: 'num', noSort: true, render: (l) => (l.hours ? hrs(l.hours) : '') },
          { key: 'amount', label: 'Amount', kind: 'money', noSort: true, render: (l) => money(usd(l.amount)) },
        ]} />
      {x.onCall.length > 0 && (
        <DataTable caption={`${x.employee}: on-call on the checks`} cards={false} compact rows={x.onCall.map((c, i) => ({ ...c, i, dollars: usd(c.amount) }))}
          rowKey={(c) => String(c.i)} totalsLabel={() => 'On-call'}
          columns={[
            { key: 'date', label: 'Day', kind: 'date', render: (c) => fmtDate(c.date, { year: false, weekday: true }) },
            { key: 'job', label: 'Job', render: (c) => c.job ?? '—' },
            { key: 'hours', label: 'Hours', kind: 'num', render: (c) => hrs(c.hours) },
            { key: 'dollars', label: 'Amount', kind: 'money', total: 'sum' },
          ]} />
      )}
      {dayRows.length ? (
        <DataTable caption={`${x.employee}: time card`} cards={false} compact rows={dayRows} rowKey={(r) => r.k}
          columns={[
            { key: 'date', label: 'Day', noSort: true, render: (r) => (r.date ? fmtDate(r.date, { year: false, weekday: true }) : '') },
            { key: 'in', label: 'In', noSort: true, render: (r) => r.punch ? (r.punch.in ?? <Badge tone="warn">missing</Badge>) : '' },
            { key: 'out', label: 'Out', noSort: true, render: (r) => r.punch ? (r.punch.out ?? <Badge tone="warn">missing</Badge>) : '' },
            { key: 'job', label: 'Job', noSort: true, render: (r) => r.punch ? [r.punch.department, r.punch.job].filter(Boolean).join(' · ') || '—' : '' },
            { key: 'worked', label: 'Hours', kind: 'num', noSort: true, render: (r) => (r.punch?.hours != null ? hrs(r.punch.hours) : '') },
            { key: 'paytype', label: 'Pay type', noSort: true, render: (r) => r.paid?.name ?? '' },
            { key: 'paidHours', label: 'Paid hours', kind: 'num', noSort: true, render: (r) => (r.paid?.hours ? hrs(r.paid.hours) : '') },
            { key: 'amount', label: 'Amount', kind: 'money', noSort: true, render: (r) => (r.paid ? money(usd(r.paid.amount)) : '') },
          ]} />
      ) : <p className="n-sub n-m0">No punches or paid hours on the time card this period.</p>}
    </div>
  );
}
