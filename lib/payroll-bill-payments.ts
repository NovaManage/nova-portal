/**
 * Whether a run's bills are paid, read from Rent Manager (Step 11, a commission run's Step 8).
 *
 * The payroll watcher reads it every few hours while any bill is unpaid; "Read Rent Manager now" on the
 * step reads it at once (owner, Nov 24 2026: "to speed up the run close and not have to wait for the
 * scheduled read"). Both go through here, so they read, record and say the same thing. Read only: each
 * bill is looked up in its own Rent Manager location, by the ID it was posted under. Server only.
 */

import { changeGuideState } from '@/lib/payroll-guide-state';
import { logEvent } from '@/lib/payroll-notify';
import { RmError, withRm } from '@/lib/rm-client';

export type PaymentsRead = { read: number; newlyPaid: string[]; unpaid: number; skipped?: string };

/**
 * Reads the run's posted, unpaid bills and records what Rent Manager says. `state` is the run's guide
 * state as the caller has it (for what is already paid or ticked by hand); `userId` is who asked, or
 * null for the watcher. `waitMs` is how long to wait for the Rent Manager login if a post is using it.
 */
export async function readBillPayments(db: any, runId: string, state: any, opts: { userId?: string | null; waitMs?: number } = {}): Promise<PaymentsRead> {
  const { data: bills } = await db.from('payroll_rm_postings').select('rm_id, location_id')
    .eq('run_id', runId).eq('doc_kind', 'bill').eq('status', 'posted').not('rm_id', 'is', null);
  const unpaid = ((bills ?? []) as any[]).filter((b) => !(state?.payments?.[b.rm_id]?.paid || state?.payments?.[b.rm_id]?.manual));
  if (!unpaid.length) return { read: 0, newlyPaid: [], unpaid: 0 };
  const byLoc = new Map<number, string[]>();
  for (const b of unpaid) byLoc.set(Number(b.location_id), [...(byLoc.get(Number(b.location_id)) ?? []), String(b.rm_id)]);
  const found: Record<string, { paid: boolean; allocated: number }> = {};
  try {
    await withRm(async (rm) => {
      for (const [loc, list] of byLoc) {
        const rows = await rm.getAll('Bills', loc, { fields: 'ID,Amount,IsFullyAllocated,AmountAllocated', filters: `ID,in,(${list.join(',')})` });
        for (const x of rows) found[String(x.ID)] = { paid: Boolean(x.IsFullyAllocated), allocated: Number(x.AmountAllocated ?? 0) };
      }
    }, { waitMs: opts.waitMs ?? 10_000 });
  } catch (e: any) {
    // A busy Rent Manager login is no reason to fail: said, and read again next time.
    return { read: 0, newlyPaid: [], unpaid: unpaid.length, skipped: e instanceof RmError ? e.message : String(e?.message ?? e) };
  }
  const at = new Date().toISOString();
  const newlyPaid = Object.entries(found).filter(([id, v]) => v.paid && !state?.payments?.[id]?.paid).map(([id]) => id);
  await changeGuideState(db, runId, (s) => {
    s.payments = s.payments ?? {};
    for (const [id, v] of Object.entries(found)) s.payments[id] = { ...(s.payments[id] ?? {}), ...v, checked_at: at };
    s.paymentsCheckedAt = at;
  });
  if (newlyPaid.length) await logEvent(db, runId, opts.userId ?? null, 'pay', 'paid', `Rent Manager shows paid: Bill #${newlyPaid.join(', #')}`);
  return { read: Object.keys(found).length, newlyPaid, unpaid: unpaid.length - newlyPaid.length };
}
