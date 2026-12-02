'use client';
import { Button, Seg, fmtMoney, fmtDate } from '@/components/ui';

import { useEffect, useMemo, useState } from 'react';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { saveInstallmentPlan } from '@/lib/actions';
import Link from 'next/link';
import { noteShareOf, noteGap, noteSchedule, pairCharges, type NoteMember } from '@/lib/accrual';
import NoteOverview from './NoteOverview';

type Row = { due: string; premium: string; charge: string; billing: string; kind: string };

/**
 * One agreement, with the payments it produced.
 *
 * A payment is premium plus a charge. Both are entered — the premium portion is
 * what reduces the balance, the charge is what the lender or carrier adds — and
 * the payment is their sum, never typed. Ordering the columns that way puts the
 * figure that leaves the bank on the right, where a total belongs.
 *
 * Either kind of plan can carry both charges: the finance charge is interest and
 * posts to 6003, the billing fee is a flat per-invoice charge and posts to 5010.
 */
export default function FinancePanel({
  policyId, agreement, events, payType, premium, finCos, allocations, onEditTerms,
  autoBuild, policyHasAnyEvents, noteEvents, memberTerms, breakdownDrift = 0,
}: {
  policyId: string;
  agreement: any | null;
  events: any[];
  payType: string;
  premium: number;
  finCos: { id: string; name: string }[];
  allocations: { id: string; premium: number | null; name: string }[];
  onEditTerms?: () => void;
  autoBuild?: boolean;
  /** Guards the auto-build: never generate over a schedule that already exists. */
  policyHasAnyEvents?: boolean;
  /** Payments on this agreement across every policy on it, for the whole-note view. */
  noteEvents?: any[];
  /** Active agreements on those policies, so each is split across what it financed. */
  memberTerms?: any[];
  /** The whole breakdown against the whole premium — not this agreement's share of either. */
  breakdownDrift?: number;
}) {
  const canEdit = useCan('insurance.policies', 'edit');
  const { run, busy } = useRun();
  const [editing, setEditing] = useState(false);
  const [openRow, setOpenRow] = useState<number | null>(null);
  const [built, setBuilt] = useState(false);
  // This policy's part of the note by default; the whole note on request.
  const [view, setView] = useState<'mine' | 'note'>('mine');

  // Both charges can appear on either kind of plan: a lender or a carrier can
  // charge interest to spread the premium AND add a flat fee to each invoice.
  // They post to different accounts, so they are separate columns.

  // Charge rows are stored separately but belong to the payment they arrived
  // with, so they are folded back together for display.
  const initial: Row[] = useMemo(() => {
    const pays = events.filter((e) => e.kind !== 'fee' && e.kind !== 'billing_fee')
      .sort((a, b) => a.due_date.localeCompare(b.due_date));
    // Each charge belongs to one payment. Matched by date alone, a down payment
    // due the same day as the first installment showed that installment's charge
    // too, and saving wrote it twice (pairCharges explains).
    const charges = pairCharges(pays, events.filter((e) => e.kind === 'fee'));
    const billing = pairCharges(pays, events.filter((e) => e.kind === 'billing_fee'));
    const out: Row[] = pays.map((p, i) => ({
      due: p.due_date,
      premium: String(p.amount),
      charge: String(charges.byPayment[i]?.amount ?? ''),
      billing: String(billing.byPayment[i]?.amount ?? ''),
      kind: p.kind,
    }));
    // A charge with no payment on its date still shows, on a row of its own with
    // no premium, so a save keeps it rather than quietly dropping it.
    for (const c of charges.unmatched) {
      out.push({ due: c.due_date, premium: '', charge: String(c.amount), billing: '', kind: 'installment' });
    }
    for (const b of billing.unmatched) {
      out.push({ due: b.due_date, premium: '', charge: '', billing: String(b.amount), kind: 'installment' });
    }
    return out.sort((a, b) => a.due.localeCompare(b.due));
  }, [events]);

  const [rows, setRows] = useState<Row[]>(initial);
  useEffect(() => { setRows(initial); }, [initial]);

  const n = (v: string) => parseFloat(v) || 0;
  const premiumTotal = rows.reduce((s, r) => s + n(r.premium), 0);
  const chargeTotal = rows.reduce((s, r) => s + n(r.charge), 0);
  const billingTotal = rows.reduce((s, r) => s + n(r.billing), 0);
  const paidTotal = premiumTotal + chargeTotal + billingTotal;

  // A note can finance several policies at once. Everything this panel shows is
  // this policy's share of it, in proportion to its premium inside the note.
  // The split is the one go-live posts: whole cents, by the premiums on the note's
  // Schedule of Policies, adding back to the note's figures exactly.
  const members: any[] = agreement?.finance_agreement_policies ?? [];
  const noteMembers: NoteMember[] = members
    .map((m) => ({ policyId: m.policy_id, premium: Number(m.premium ?? 0) }));
  const shared = noteMembers.length > 1;
  const noteTotal = Number(agreement?.covers_premium ?? 0);
  const memberBase = noteMembers.reduce((t, m) => t + m.premium, 0);
  const myPremium = shared
    ? noteMembers.find((m) => m.policyId === policyId)?.premium ?? 0
    : agreement?.myPremium != null ? Number(agreement.myPremium) : noteTotal;
  const share = shared && memberBase > 0 ? myPremium / memberBase : 1;
  const gap = agreement ? noteGap(noteTotal || null, noteMembers) : 0;

  const covered = agreement ? myPremium : premium;
  const chargeOf = (policy: string) =>
    noteShareOf(Number(agreement?.finance_fee ?? 0), noteMembers, policy);
  const agreementCharge = agreement ? chargeOf(policyId) : 0;

  const premiumDrift = Math.round((premiumTotal - covered) * 100) / 100;
  const chargeDrift = Math.round((chargeTotal - agreementCharge) * 100) / 100;
  const ties = Math.abs(premiumDrift) < 0.01 && Math.abs(chargeDrift) < 0.01;

  /** Rebuilds the payments from the agreement rather than typing them out. */
  function generate() {
    if (!agreement) return;
    // The builder the server uses when terms are saved and at go-live, so what is
    // shown here is what would be saved there.
    const plan = noteSchedule({
      downPayment: Number(agreement.down_payment ?? 0),
      installmentCount: Number(agreement.installment_count) || 1,
      firstInstallmentDate: agreement.first_installment_date,
      downPaymentDate: agreement.down_payment_date,
      financeFee: Number(agreement.finance_fee ?? 0),
      coversPremium: agreement.covers_premium != null ? Number(agreement.covers_premium) : null,
    }, noteMembers, policyId, premium);
    // A carrier's own plan can add a flat fee to every installment invoice.
    const fee = shared ? 0 : Number(agreement.installment_fee ?? 0);
    setRows(plan.map((p) => ({
      due: p.dueDate, kind: p.kind,
      premium: String(p.premiumCents / 100),
      charge: p.chargeCents ? String(p.chargeCents / 100) : '',
      billing: fee > 0 && p.kind === 'installment' ? String(fee) : '',
    })));
  }

  useEffect(() => {
    // Only ever generate into an empty policy — never over an existing schedule.
    if (!autoBuild || built || !agreement || policyHasAnyEvents || initial.length) return;
    setBuilt(true);
    setEditing(true);
    generate();
  }, [autoBuild, built, agreement, policyHasAnyEvents, initial.length]);

  const allocBase = allocations.reduce((s, a) => s + Number(a.premium ?? 0), 0);
  // The breakdown has to add up to the premium before anything can go live, and
  // that is worth saying while the schedule is being built, not at the gate. It is
  // the policy's whole breakdown, not the lines this one agreement financed.
  const allocDrift = breakdownDrift;
  /** Splits a figure the way the premium is split, so it reconciles per property. */
  const splitOf = (amount: number) => {
    if (!allocations.length || !amount) return [];
    const cents = Math.round(amount * 100);
    let used = 0;
    return allocations.map((a, i) => {
      const share = i === allocations.length - 1
        ? cents - used
        : allocBase > 0
          ? Math.floor((cents * Number(a.premium ?? 0)) / allocBase)
          : Math.floor(cents / allocations.length);
      used += share;
      return { name: a.name, amount: share / 100 };
    });
  };

  const lender = finCos.find((f) => f.id === agreement?.finance_company_id)?.name;

  const cols = editing ? 7 : 6;

  return (
    <div className="n-card">
      <div className="n-card-head">
        <div>
          {/* Says what the plan is, and names its number as the Terms window does: a bare
              "35550959" as the title didn't say what it was. */}
          <h2>
            {agreement
              ? (payType === 'carrier_installment' ? 'Carrier installment plan' : 'Finance agreement')
              : 'Payment schedule'}
          </h2>
          {agreement && (
            <div className="n-sub">
              {agreement.agreement_number && <>
                {payType === 'carrier_installment' ? 'Plan or account no.' : 'Agreement no.'}{' '}
                <span className="n-strong">{agreement.agreement_number}</span>{'\u00a0· '}
              </>}
              {lender ?? (payType === 'carrier_installment'
                ? 'billed by the carrier' : 'no lender recorded')}
              {'\u00a0· '}{fmtMoney(covered)} financed
              {agreementCharge > 0 && <>&nbsp;· {fmtMoney(agreementCharge)} finance charge</>}
              {!shared && Number(agreement.installment_fee ?? 0) > 0 && (
                <>&nbsp;· {fmtMoney(Number(agreement.installment_fee))} fee on each installment</>
              )}
              {shared && (
                <>&nbsp;· this policy&rsquo;s {Math.round(share * 1000) / 10}% of a{' '}
                  {fmtMoney(noteTotal)} note</>
              )}
            </div>
          )}
        </div>
        <div className="n-row">
          <span className={`n-badge ${ties ? 'ok' : 'warn'}`}>{fmtMoney(paidTotal)} scheduled</span>
          {canEdit && agreement && onEditTerms && (
            <Button size="sm" onClick={onEditTerms}>Terms</Button>
          )}
          {canEdit && !editing && (
            <Button size="sm"
              onClick={() => { setView('mine'); setEditing(true); }}>Edit</Button>
          )}
        </div>
      </div>

      {shared && (
        <div className="n-card-body n-band-row n-row between">
          <div className="n-row n-small">
            <span className="n-label">
              One note across {members.length} policies</span>
            {members.map((m) => m.policy_id === policyId ? (
              <span key={m.policy_id} className="n-badge info">
                {m.policies?.policy_number ?? 'this policy'}&nbsp;· this one</span>
            ) : (
              <Link key={m.policy_id} href={`/policies/${m.policy_id}`} className="n-badge"
                title={`Open ${m.policies?.policy_number ?? 'policy'} — ${fmtMoney(Number(m.premium))} on the note`}>
                {m.policies?.policy_number ?? m.policy_id.slice(0, 8)} →
              </Link>
            ))}
          </div>
          <Seg label="Show" value={view} onChange={(k) => { setView(k); if (k === 'note') setEditing(false); }}
            items={[{ key: 'mine', label: 'This policy' }, { key: 'note', label: 'Whole note' }]} />
          {gap !== 0 && (
            <div className="n-tone-stop n-footnote n-full">
              The note covers {fmtMoney(noteTotal)} but these premiums total{' '}
              {fmtMoney(noteTotal - gap)}. Assign the {fmtMoney(gap)} difference (usually taxes
              and fees) to a policy on the note — go-live will refuse until it ties.
            </div>
          )}
        </div>
      )}

      {/* What go-live will refuse, said here rather than only when it refuses. */}
      {(allocDrift !== 0 || (agreement && !ties)) && (
        <div className="n-card-body n-band-row warn">
          <strong>Not ready to go live.</strong>
          {allocDrift !== 0 && (
            <div>
              The property breakdown totals {fmtMoney(premium + allocDrift)} against a policy
              premium of {fmtMoney(premium)} — {fmtMoney(Math.abs(allocDrift))}{' '}
              {allocDrift > 0 ? 'over' : 'short'}. Fix it on the Record tab.
            </div>
          )}
          {agreement && Math.abs(premiumDrift) >= 0.01 && (
            <div>
              The payments below come to {fmtMoney(premiumTotal)} of premium against{' '}
              {fmtMoney(covered)} financed{shared ? ' by this policy' : ''} —
              {' '}{fmtMoney(Math.abs(premiumDrift))} {premiumDrift > 0 ? 'over' : 'short'}.
              {canEdit && ' Edit, then Rebuild from the terms.'}
            </div>
          )}
          {agreement && Math.abs(chargeDrift) >= 0.01 && (
            <div>
              The finance charge below comes to {fmtMoney(chargeTotal)} against{' '}
              {fmtMoney(agreementCharge)} on the agreement —
              {' '}{fmtMoney(Math.abs(chargeDrift))} {chargeDrift > 0 ? 'over' : 'short'}.
              {canEdit && ' Edit, then Rebuild from the terms.'}
            </div>
          )}
        </div>
      )}

      {shared && view === 'note' ? (
        <NoteOverview agreement={agreement} policyId={policyId} memberTerms={memberTerms}
          eventsFor={(pid) => pid === policyId
            ? events
            : (noteEvents ?? []).filter((e) => e.policy_id === pid)} />
      ) : (<>
      {/* The plan's own figures (down payment, payments, first due, charge) are on its
          card beside this one, so the schedule starts with its payments. */}
      <div className="n-card-body">
        {editing && (
          <div className="n-row">
            {agreement && (
              <div >
                <Button onClick={generate}>
                  Rebuild from the terms
                </Button>
              </div>
            )}
            <div >
              <Button
                onClick={() => setRows([...rows, {
                  due: rows[rows.length - 1]?.due ?? '', premium: '', charge: '',
                  billing: '', kind: 'installment',
                }])}>Add a row</Button>
            </div>
          </div>
        )}

        {rows.length === 0 ? (
          <div className="n-empty">
            {canEdit ? 'No payments yet. Press Edit to build the schedule.'
              : 'No payments recorded.'}
          </div>
        ) : (
          <div className="n-table-wrap">
            <table className="n-table">
              <thead>
                <tr>
                  <th className="n-col-date">Due</th>
                  <th className="n-col-date">Kind</th>
                  <th className="num">Premium</th>
                  <th className="num" title="The lender's or carrier's interest — posts to 6003">
                    Finance charge</th>
                  <th className="num" title="A flat per-invoice fee — posts to 5010">
                    Billing fee</th>
                  <th className="num">Payment</th>
                  {editing && <th className="n-col-xs"></th>}
                </tr>
              </thead>
              <tbody>
                {rows.flatMap((r, i) => {
                  const total = n(r.premium) + n(r.charge) + n(r.billing);
                  // The whole row opens the property split, not just the figure.
                  const canOpen = !editing && allocations.length > 1;
                  const out = [
                    <tr key={i} className={canOpen ? 'link' : undefined}
                      onClick={canOpen ? () => setOpenRow(openRow === i ? null : i) : undefined}>
                      <td>
                        {editing ? (
                          <input type="date" value={r.due} onChange={(e) => {
                            const x = [...rows]; x[i] = { ...x[i], due: e.target.value };
                            setRows(x);
                          }} />
                        ) : fmtDate(r.due)}
                      </td>
                      <td>
                        {editing ? (
                          <select className="n-select" value={r.kind} onChange={(e) => {
                            const x = [...rows]; x[i] = { ...x[i], kind: e.target.value };
                            setRows(x);
                          }}>
                            <option value="installment">Installment</option>
                            <option value="down_payment">Down payment</option>
                            <option value="full_payment">Full payment</option>
                            <option value="refund">Refund</option>
                          </select>
                        ) : <span className="n-badge">{r.kind.replace('_', ' ')}</span>}
                      </td>
                      <td>
                        {editing ? (
                          <input className="n-input money" inputMode="decimal" value={r.premium}
                            onChange={(e) => {
                              const x = [...rows]; x[i] = { ...x[i], premium: e.target.value };
                              setRows(x);
                            }} />
                        ) : <div className="num n-mono">{fmtMoney(n(r.premium))}</div>}
                      </td>
                      <td>
                        {editing ? (
                          <input className="n-input money" inputMode="decimal" value={r.charge}
                            placeholder="0.00" onChange={(e) => {
                              const x = [...rows]; x[i] = { ...x[i], charge: e.target.value };
                              setRows(x);
                            }} />
                        ) : (
                          <div className="num n-mono" >
                            {r.charge ? fmtMoney(n(r.charge)) : '—'}
                          </div>
                        )}
                      </td>
                      <td>
                        {editing ? (
                          <input className="n-input money" inputMode="decimal" value={r.billing}
                            placeholder="0.00" onChange={(e) => {
                              const x = [...rows]; x[i] = { ...x[i], billing: e.target.value };
                              setRows(x);
                            }} />
                        ) : (
                          <div className="num n-mono" >
                            {r.billing ? fmtMoney(n(r.billing)) : '—'}
                          </div>
                        )}
                      </td>
                      <td className="num n-mono" >
                        {fmtMoney(total)}
                      </td>
                      {editing && (
                        <td className="num">
                          <Button size="sm"
                            onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                            Remove
                          </Button>
                        </td>
                      )}
                    </tr>,
                  ];

                  if (openRow === i && !editing && allocations.length > 1) {
                    const pSplit = splitOf(n(r.premium));
                    const cSplit = splitOf(n(r.charge));
                    const bSplit = splitOf(n(r.billing));
                    out.push(
                      <tr key={`${i}-split`}>
                        <td colSpan={cols} className="n-expanded">
                          <div className="n-label">
                            How this payment splits by property
                          </div>
                          <table className="n-table n-maxw">
                            <thead>
                              <tr><th>Property</th><th className="num">Premium</th>
                                <th className="num">Finance charge</th>
                                <th className="num">Billing fee</th>
                                <th className="num">Payment</th></tr>
                            </thead>
                            <tbody>
                              {pSplit.map((sp, k) => (
                                <tr key={sp.name}>
                                  <td className="n-small">{sp.name}</td>
                                  <td className="num n-mono">{fmtMoney(sp.amount)}</td>
                                  <td className="num n-mono" >
                                    {cSplit[k] ? fmtMoney(cSplit[k].amount) : '—'}
                                  </td>
                                  <td className="num n-mono" >
                                    {bSplit[k] ? fmtMoney(bSplit[k].amount) : '—'}
                                  </td>
                                  <td className="num n-mono" >
                                    {fmtMoney(sp.amount + (cSplit[k]?.amount ?? 0)
                                      + (bSplit[k]?.amount ?? 0))}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>,
                    );
                  }
                  return out;
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2} className="n-strong">Total</td>
                  <td className="num n-mono" >{fmtMoney(premiumTotal)}</td>
                  <td className="num n-mono" >
                    {chargeTotal ? fmtMoney(chargeTotal) : '—'}
                  </td>
                  <td className="num n-mono" >
                    {billingTotal ? fmtMoney(billingTotal) : '—'}
                  </td>
                  <td className="num n-mono" >{fmtMoney(paidTotal)}</td>
                  {editing && <td />}
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {editing && (
          <div className="n-row">
            <div >
              <Button variant="primary" disabled={busy} onClick={async () => {
                const fd = new FormData();
                rows.forEach((r, i) => {
                  fd.append(`due_${i}`, r.due);
                  fd.append(`amt_${i}`, r.premium);
                  fd.append(`kind_${i}`, r.kind);
                  fd.append(`fee_${i}`, r.charge);
                  fd.append(`billing_${i}`, r.billing);
                });
                const res = await run(() =>
                  saveInstallmentPlan(policyId, fd, agreement?.id ?? null));
                if (res.ok) setEditing(false);
              }}>{busy ? 'Saving…' : 'Save schedule'}</Button>
            </div>
            <div >
              <Button
                onClick={() => { setRows(initial); setEditing(false); }}>Cancel</Button>
            </div>
          </div>
        )}

        {editing && (
          <div className="n-sub">
            Premium reduces the balance. The <strong>finance charge</strong> is the cost of
            spreading it — interest on the note, or what the carrier charges to bill in
            installments — and posts to 6003. The <strong>billing fee</strong> is a flat
            charge added to one invoice and posts to 5010. The payment is all three added
            together.
          </div>
        )}

      </div>
      </>)}
    </div>
  );
}
