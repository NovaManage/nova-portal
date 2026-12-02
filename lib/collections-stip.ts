/**
 * Stipulations, checked against Rent Manager.
 *
 * The day after each payment was due, the tenant's payments in Rent Manager
 * since the stipulation are applied to the payments oldest first
 * (`matchStipPayments`). Covered → the payment is marked paid (by Rent Manager,
 * with the day it was covered; "paid late" when that was after its grace day).
 * Not covered → it is flagged as missed at once: on the case, in the activity,
 * in the to-do email, until the tenant catches up. A person can still mark a
 * payment paid by hand, with a reason.
 */
import type { Db } from '@/lib/ai';
import { withRm } from '@/lib/rm-client';
import { event } from '@/lib/collections-run';
import { addDays, fmtDay, matchStipPayments, money, stipMoneyFrom, todayNY, type Stip, type StipPayment } from '@/lib/collections';

const d10 = (x: any) => (x ? String(x).slice(0, 10) : null);

/** Checks the payments that came due before today on open stipulation cases (or on one case). */
export async function checkStipPayments(db: Db, opts: { today?: string; caseId?: string } = {}) {
  const today = opts.today ?? todayNY();
  let q = db.from('collections_cases_seen').select('id, name, location_id, tenant_id, stip, court, is_test, test_days').eq('status', 'open').not('stip', 'is', null);
  if (opts.caseId) q = q.eq('id', opts.caseId);
  const { data: cases } = await q;
  const out = { checked: 0, paid: 0, missed: 0, errors: [] as string[] };
  /* Only a stipulation still in place is watched: after a non-compliance, the execution or a payoff
     the schedule is kept to read, not checked (it would flag "missed" on an agreement that ended). */
  const live = (ct: any) => String(ct?.stipulation ?? '').toLowerCase() === 'yes' && !ct?.noncompliance_on
    && !ct?.execution_filed_on && !ct?.execution_on && !ct?.paid_hold;
  /* Every stipulation with a payment already due is matched again once a day, paid ones too: money is
     applied oldest first, so a payment marked paid can turn out short (owner, Nov 26 2026: Christian
     Ambler, 34-B12, $1,150 of $1,215 on Nov 10, marked paid by the earlier rule, which counted
     October's late payment twice). Until then only a stipulation with an unpaid payment was checked,
     so a wrong "paid" was never looked at again, not even by Check Rent Manager now. */
  const due = (cases ?? []).filter((c: any) => live(c.court) && (opts.caseId || c.stip?.checked_on !== today)
    && (c.stip?.payments ?? []).some((p: StipPayment) => p.due && p.due < (c.is_test ? addDays(today, c.test_days ?? 0) : today)));
  if (!due.length) return out;
  await withRm(async (rm) => {
    for (const c of due) {
      const day = c.is_test ? addDays(today, c.test_days ?? 0) : today;
      const stip: Stip = c.stip;
      const list = [...(stip.payments ?? [])].sort((a, b) => a.due.localeCompare(b.due));
      let pays: { date: string; amount: number }[] = [];
      try {
        const rows = await rm.getAll('Payments', c.location_id, {
          filters: `AccountID,eq,${c.tenant_id};TransactionDate,ge,${stipMoneyFrom(stip.obtained_on, list[0]?.due ?? null, day)}`,
          fields: 'PaymentID,Amount,TransactionDate,ReversalDate' });
        pays = rows.filter((r: any) => !r.ReversalDate).map((r: any) => ({ date: d10(r.TransactionDate)!, amount: Number(r.Amount ?? 0) }));
      } catch (e: any) { out.errors.push(`${c.name}: ${String(e?.message ?? e).slice(0, 120)}`); continue; }
      /* Money goes to the oldest payment not yet covered, whenever it came in (matchStipPayments):
         a tenant who caught up is up to date, not in non-compliance. */
      const m = matchStipPayments(list, pays, day, stip.obtained_on);
      out.checked += m.list.filter((p) => p.due < day && !(p.paid && p.by === 'hand')).length;
      for (const x of m.changes) {
        if (x.now === 'missed') {
          out.missed++;
          await event(db, { case_id: c.id, kind: 'stip', text: `Stipulation payment${x.amount ? ` of ${money(x.amount)}` : ''} due ${fmtDay(x.due)} NOT received${x.received ? ` (only ${money(x.received)} paid toward it)` : ''} — tell the attorney (non-compliance)` });
        } else {
          out.paid++;
          await event(db, { case_id: c.id, kind: 'stip', text: x.now === 'paid_late'
            ? `Stipulation payment due ${fmtDay(x.due)} caught up ${fmtDay(x.on!)}: paid late, now up to date`
            : `Stipulation payment due ${fmtDay(x.due)} received${x.received ? ` — ${money(x.received)} in Rent Manager` : ''}` });
        }
      }
      // Kept even when nothing changed: the stipulation was checked today and is not read again until tomorrow.
      await db.from('collections_cases').update({ stip: { ...stip, payments: m.list, checked_on: today } }).eq('id', c.id);
    }
  }, { patient: true });
  return out;
}
