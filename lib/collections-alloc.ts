/**
 * Online payments, checked the way Rent Manager's "Online Payment Allocation
 * Check" report checks them — and fixed.
 *
 * The report's four problems, per tenant, over the payments in the window:
 *  1. Current month rent still open, but payment went to older/other charges.
 *  2. Older rent still open, but payment went to non-rent or future charges.
 *  3. Tenant payment applied to Section 8.
 *  4. Payment left unapplied while rent is open.
 *
 * The fix: the tenant's online payments in the window pay this month's rent
 * first, then older rent oldest first, then other charges oldest first — never
 * Section 8 — and nothing is left unapplied while a charge is open.
 *
 * Writing a fix is two steps in Rent Manager, both proven on the test tenant:
 * re-sending the payment releases its allocations back to an unapplied prepay,
 * then POST Payments/{id}/Allocations applies the prepay to the charges named.
 * Every payment in the group is released before any is re-applied, so money
 * moved off one charge is free for the next. Then it is read back.
 */

import { withRm, type RmClient, RmError, OUT_OF_TIME, rmPostingEnabled } from '@/lib/rm-client';
import { monthStart, todayNY, fmtDay, money, addDays } from '@/lib/collections';
import { managersFor } from '@/lib/collections-rm';

type Db = any;
const d10 = (s: any) => (s ? String(s).slice(0, 10) : '');
const cents = (n: number) => Math.round(n * 100) / 100;

export type Kind = 'current' | 'older' | 'future' | 'other' | 's8';
/** prealloc_id: the tenant chose this when paying online (an ePay pre-allocation); it stays where it is. */
export type Line = { charge_id: number; amount: number; type: string; date: string; kind: Kind; prealloc_id?: number };
export type PoolCharge = { id: number; type: string; date: string; left: number; kind: Kind };

export function kindOf(type: string, date: string, month: string, s8: Set<string>): Kind {
  if (s8.has(type)) return 's8';
  const next = monthStart(addDays(month, 32));
  if (['RC', 'U&O'].includes(type)) return date >= next ? 'future' : date >= month ? 'current' : 'older';
  return date >= next ? 'future' : 'other';
}

const ORDER: Record<Kind, number> = { current: 0, older: 1, other: 2, future: 3, s8: 9 };

/** Pure: spend one payment over the pool in the office's order. Section 8 is never paid. */
export function allocate(amount: number, pool: PoolCharge[]): Line[] {
  const order = pool.filter((c) => c.kind !== 's8')
    .sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.date.localeCompare(b.date) || a.id - b.id);
  const out: Line[] = [];
  let left = cents(amount);
  for (const c of order) {
    if (left <= 0) break;
    const take = cents(Math.min(left, c.left));
    if (take <= 0) continue;
    out.push({ charge_id: c.id, amount: take, type: c.type, date: c.date, kind: c.kind });
    c.left = cents(c.left - take);
    left = cents(left - take);
  }
  return out;
}

export type Summary = { to_current: number; to_older: number; to_future: number; to_other: number; to_s8: number;
  unapplied: number; open_current: number; open_older: number };

/** Pure: the report's four problems, from what the payments did and what is still open. */
export function issuesOf(s: Summary): string[] {
  const out: string[] = [];
  if (s.open_current > 0.004 && (s.to_older + s.to_other + s.to_future + s.to_s8) > 0.004)
    out.push('Current month rent still open, but payment went to older/other charges.');
  if (s.open_older > 0.004 && (s.to_other + s.to_future + s.to_s8) > 0.004)
    out.push('Older rent still open, but payment went to non-rent or future charges.');
  if (s.to_s8 > 0.004) out.push('Tenant payment applied to Section 8.');
  if (s.unapplied > 0.004 && (s.open_current + s.open_older) > 0.004) out.push('Payment left unapplied while rent is open.');
  return out;
}

/** Rows whose payments the portal does not move by itself: what they pay is not free for another month. */
const STAYS = ['written', 'dismissed', 'excluded', 'failed'];

export type GroupPayment = { payment_id: number; date: string; amount: number; type: string;
  current: Line[]; proposed: Line[]; unapplied: number; chosen?: number; free?: number };

const sameLines = (a: Line[], b: Line[]) => {
  const k = (x: Line[]) => x.filter((l) => l.amount > 0).map((l) => `${l.charge_id}:${l.amount.toFixed(2)}`).sort().join('|');
  return k(a) === k(b);
};

/**
 * One location's online payments in the window, grouped by tenant and by the
 * month each payment was made in: a payment is judged against its own month's
 * rent, so a payment on October 29 is checked against October, not November.
 * Months are worked oldest first over one pool of the tenant's charges.
 */
export async function scanLocation(rm: RmClient, db: Db, loc: number, locName: string,
  opts: { refs: string[]; s8: string[]; lookback: number; only?: number[]; from?: string }, today = todayNY()) {
  const thisMonth = monthStart(today);
  const from = opts.from && opts.from < addDays(thisMonth, -opts.lookback) ? opts.from : addDays(thisMonth, -opts.lookback);
  const online = new RegExp(opts.refs.map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');
  const s8 = new Set(opts.s8.map((x) => x.toUpperCase()));
  const types = new Map((await rm.getAll('ChargeTypes', loc, { fields: 'ChargeTypeID,Name' }))
    .map((t) => [Number(t.ChargeTypeID), String(t.Name).trim().toUpperCase()]));

  const filters = `TransactionDate,ge,${from}` + (opts.only?.length ? `;AccountID,in,(${opts.only.join(',')})` : '');
  const pays = (await rm.getAll('Payments', loc, { filters,
    fields: 'PaymentID,AccountID,AccountType,Amount,TransactionDate,Reference,ReversalDate,Allocations', embeds: 'Allocations' }))
    .filter((p) => p.AccountType === 'Customer' && !p.ReversalDate && online.test(String(p.Reference ?? '')));
  if (!pays.length) return { checked: 0, flagged: 0 };

  const ids = [...new Set(pays.map((p) => Number(p.AccountID)))];
  const tenants: any[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    tenants.push(...await rm.getAll('Tenants', loc, { fields: 'TenantID,Name,PropertyID,OpenReceivables,Leases',
      embeds: 'OpenReceivables,Leases', filters: `TenantID,in,(${ids.slice(i, i + 100).join(',')})` }));
  }
  const allocated = [...new Set(pays.flatMap((p) => (p.Allocations ?? []).map((a: any) => Number(a.ChargeID))).filter((x) => x > 0))];
  const charges = new Map<number, any>();
  for (let i = 0; i < allocated.length; i += 150) {
    for (const c of await rm.getAll('Charges', loc, { fields: 'ID,ChargeTypeID,Amount,TransactionDate',
      filters: `ID,in,(${allocated.slice(i, i + 150).join(',')})` })) charges.set(Number(c.ID), c);
  }
  const props = new Map((await rm.getAll('Properties', loc, { fields: 'PropertyID,Name,ShortName' }))
    .map((p) => [Number(p.PropertyID), { short: String(p.ShortName ?? ''), name: String(p.Name ?? '') }]));
  const leaseOf = (t: any) => ((t.Leases ?? []) as any[]).filter((l) => !l.MoveOutDate || d10(l.MoveOutDate) >= today)
    .sort((a, b) => String(b.MoveInDate).localeCompare(String(a.MoveInDate)))[0];
  const unitIds = [...new Set(tenants.map((t) => Number(leaseOf(t)?.UnitID)).filter((x) => x > 0))];
  const units = new Map<number, string>();
  for (let i = 0; i < unitIds.length; i += 150) {
    for (const u of await rm.getAll('Units', loc, { fields: 'UnitID,Name', filters: `UnitID,in,(${unitIds.slice(i, i + 150).join(',')})` }))
      units.set(Number(u.UnitID), String(u.Name));
  }
  // The PM from Rent Manager only: the unit's Property Manager field, else the property's manager.
  const pmOf = await managersFor(rm, loc, unitIds);

  let flagged = 0;
  for (const t of tenants) {
    const tid = Number(t.TenantID);
    const lease = leaseOf(t);
    const prop = props.get(Number(t.PropertyID ?? lease?.PropertyID)) ?? { short: '', name: '' };
    const open = (t.OpenReceivables ?? []) as any[];
    const base = { location_id: loc, location_name: locName, tenant_id: tid, name: t.Name,
      property_short: prop.short || null, property_name: prop.name || null,
      unit: (lease ? units.get(Number(lease.UnitID)) : null) ?? open[0]?.UnitName ?? null,
      manager_name: pmOf(lease ? Number(lease.UnitID) : null, Number(t.PropertyID ?? lease?.PropertyID) || null) };

    // One pool of what the tenant's payments can go to: what is open, plus what these payments took.
    const pool = new Map<number, { id: number; type: string; date: string; left: number }>();
    const add = (id: number, type: string, date: string, amt: number) => {
      const c = pool.get(id) ?? { id, type, date, left: 0 };
      c.left = cents(c.left + amt); pool.set(id, c);
    };
    for (const r of open) add(Number(r.ChargeID), types.get(Number(r.ChargeTypeID)) ?? '', d10(r.TransactionDate ?? r.Date), Number(r.AmountDue ?? 0));
    const mine = pays.filter((p) => Number(p.AccountID) === tid)
      .sort((a, b) => d10(a.TransactionDate).localeCompare(d10(b.TransactionDate)) || a.PaymentID - b.PaymentID);
    const read = mine.map((p) => {
      const lines: Omit<Line, 'kind'>[] = [];
      let unapplied = 0; let pendingChosen = 0;
      for (const a of p.Allocations ?? []) {
        const amt = Number(a.Amount ?? 0);
        const pre = Number(a.PreallocationID) > 0 ? Number(a.PreallocationID) : undefined;
        const c = Number(a.ChargeID) > 0 ? charges.get(Number(a.ChargeID)) : null;
        if (!c) {
          // A pre-allocation not yet applied belongs to the tenant's choice; the rest is plain unapplied money.
          if (pre || a.AllocationType === 'PAPrepay') pendingChosen = cents(pendingChosen + amt);
          unapplied = cents(unapplied + amt); continue;
        }
        const type = types.get(Number(c.ChargeTypeID)) ?? '';
        lines.push({ charge_id: Number(a.ChargeID), amount: cents(amt), type, date: d10(c.TransactionDate), ...(pre ? { prealloc_id: pre } : {}) });
        // Only the money the portal may move goes back into the pool.
        if (!pre) add(Number(a.ChargeID), type, d10(c.TransactionDate), amt);
      }
      const leftOver = cents(Number(p.Amount) - lines.reduce((x, l) => x + l.amount, 0));
      const chosen = cents(lines.filter((l) => l.prealloc_id).reduce((x, l) => x + l.amount, 0) + pendingChosen);
      return { p, lines, unapplied: Math.max(unapplied, leftOver), chosen, free: cents(Number(p.Amount) - chosen),
        month: monthStart(d10(p.TransactionDate)) };
    });

    // What is already recorded for these months: it says whose payments the portal will not move.
    const months = [...new Set(read.map((r) => r.month))].sort();
    const { data: rows, error: rowsError } = await db.from('collections_alloc_groups')
      .select('month, status, note, manager_name, unit, property_short').eq('location_id', loc).eq('tenant_id', tid).in('month', months);
    if (rowsError) throw new Error(`The recorded payment checks could not be read (${rowsError.message}).`);
    const hadOf = new Map<string, any>((rows ?? []).map((x: any) => [d10(x.month), x]));

    const seen = months.map((month) => {
      const inMonth = read.filter((r) => r.month === month);
      const kindIn = (type: string, date: string) => kindOf(type, date, month, s8);
      const sum: Summary = { to_current: 0, to_older: 0, to_future: 0, to_other: 0, to_s8: 0, unapplied: 0, open_current: 0, open_older: 0 };
      // Open rent as Rent Manager shows it now, judged against this payment month.
      for (const r of open) {
        const k = kindIn(types.get(Number(r.ChargeTypeID)) ?? '', d10(r.TransactionDate ?? r.Date));
        if (k === 'current') sum.open_current = cents(sum.open_current + Number(r.AmountDue ?? 0));
        if (k === 'older') sum.open_older = cents(sum.open_older + Number(r.AmountDue ?? 0));
      }
      const group: GroupPayment[] = inMonth.map((r) => {
        const current = r.lines.map((l) => ({ ...l, kind: kindIn(l.type, l.date) }));
        for (const l of current) (sum as any)[`to_${l.kind}`] = cents((sum as any)[`to_${l.kind}`] + l.amount);
        sum.unapplied = cents(sum.unapplied + r.unapplied);
        return { payment_id: Number(r.p.PaymentID), date: d10(r.p.TransactionDate), amount: Number(r.p.Amount),
          type: String(r.p.Reference ?? ''), current, proposed: [], unapplied: r.unapplied, chosen: r.chosen, free: r.free };
      });
      return { month, kindIn, sum, group, issues: issuesOf(sum), had: hadOf.get(month) };
    });

    // Each month on its own, oldest first, spending from the shared pool. Money that will stay where it is
    // (nothing wrong, already fixed, left, or locked in Rent Manager) is taken out first, so no other month
    // is given a charge it already pays: Rent Manager refuses that ("No open charge found", Nov 26 2026).
    const spend = [...pool.values()].map((c) => ({ ...c }));
    const hold = (group: GroupPayment[], sign: 1 | -1) => {
      for (const g of group) for (const l of g.current) {
        const c = l.prealloc_id ? null : spend.find((x) => x.id === l.charge_id);
        if (c) c.left = cents(c.left - sign * l.amount);
      }
    };
    for (const m of seen) if (!m.issues.length || STAYS.includes(m.had?.status)) hold(m.group, 1);
    for (const { month, kindIn, sum, group, issues, had } of seen) {
      const key = { month, location_id: loc, tenant_id: tid };
      // Names follow Rent Manager even on a row that is already fixed or left (e.g. a unit's PM changed).
      if (had && (had.manager_name !== base.manager_name || had.unit !== base.unit || had.property_short !== base.property_short)) {
        await db.from('collections_alloc_groups').update({ manager_name: base.manager_name, unit: base.unit,
          property_short: base.property_short, property_name: base.property_name }).match(key);
      }
      if (!issues.length) {
        if (had && ['proposed', 'failed', 'stale', 'manual', 'excluded'].includes(had.status)) await db.from('collections_alloc_groups').update({ status: 'resolved', note: null }).match(key);
        continue;
      }
      if (['written', 'dismissed', 'excluded'].includes(had?.status)) continue;
      // A failed fix waits for a person: its proposal may use its own money, and nobody else's plan counts on it.
      const failed = had?.status === 'failed';
      if (failed) hold(group, -1);
      const pool2 = spend.map((c) => ({ ...c, kind: kindIn(c.type, c.date) }));
      // The tenant's own choices stay; only the rest of each payment is spent by the rule.
      for (const g of group) g.proposed = [...g.current.filter((l) => l.prealloc_id), ...allocate(g.free ?? g.amount, pool2)];
      if (failed) hold(group, 1);
      else for (const c of spend) c.left = pool2.find((x) => x.id === c.id)!.left;
      // Nothing the portal may move: the tenant chose where all of it goes.
      const allChosen = group.every((g) => (g.free ?? g.amount) < 0.01);
      if (group.every((g) => sameLines(g.current, g.proposed))) {
        // The rule would leave it exactly as it is: an open row is closed, not left stuck.
        if (had && ['proposed', 'failed', 'stale', 'manual'].includes(had.status)) {
          await db.from('collections_alloc_groups').update(allChosen
            ? { status: 'excluded', note: 'The tenant chose where all of this payment goes when paying online (an ePay pre-allocation). The portal does not change a tenant’s own choice.' }
            : { status: 'resolved', note: 'Read again: already allocated as the rule would put it.' }).match(key);
        }
        continue;
      }
      await db.from('collections_alloc_groups').upsert({ ...key, ...base, payments: group, summary: sum, issues,
        status: allChosen ? 'excluded' : failed ? 'failed' : 'proposed',
        note: allChosen ? 'The tenant chose where all of this payment goes when paying online (an ePay pre-allocation). The portal does not change a tenant’s own choice.' : failed ? had.note ?? null : null,
        found_at: new Date().toISOString() }, { onConflict: 'month,location_id,tenant_id' });
      flagged++;
    }
  }
  return { checked: pays.length, flagged };
}

export async function scanAll(db: Db, locs: { id: number; name: string }[],
  opts: { refs: string[]; s8: string[]; lookback: number; only?: number[]; from?: string; until?: number }) {
  let checked = 0; let flagged = 0; const failed: string[] = [];
  await withRm(async (rm) => {
    for (const l of locs) {
      try { const r = await scanLocation(rm, db, l.id, l.name, opts); checked += r.checked; flagged += r.flagged; }
      catch (e: any) {
        // Out of time is not a location that failed: the morning's next call scans again.
        if (e?.message === OUT_OF_TIME) throw e;
        failed.push(`${l.name}: ${e?.message ?? e}`);
      }
    }
  }, { patient: true, until: opts.until });
  return { checked, flagged, failed };
}

/* -------------------------------------------------------------- the fix */

const key = (ls: { charge_id: number; amount: number }[]) =>
  ls.filter((l) => l.amount > 0).map((l) => `${l.charge_id}:${Number(l.amount).toFixed(2)}`).sort().join('|');

async function rawAllocs(rm: RmClient, loc: number, id: number): Promise<any[]> {
  const r = await rm.request('GET', `Payments/${id}/Allocations`, { locationId: loc });
  return Array.isArray(r.data) ? r.data : [];
}
async function readAllocs(rm: RmClient, loc: number, id: number) {
  return (await rawAllocs(rm, loc, id)).filter((a: any) => Number(a.ChargeID) > 0)
    .map((a: any) => ({ charge_id: Number(a.ChargeID), amount: Number(a.Amount) }));
}
/** What a released payment has free to apply: its plain prepay, not what the tenant pre-allocated. */
const freeOf = (as: any[]) => cents(as.filter((a) => a.AllocationType === 'Prepay' && !(Number(a.PreallocationID) > 0))
  .reduce((x, a) => x + Number(a.Amount ?? 0), 0));

/** Releases and re-applies every payment in a tenant's group, then reads them back. */
export async function writeGroup(db: Db, row: any, by: string | null): Promise<string> {
  if (!rmPostingEnabled()) throw new RmError('Writing to Rent Manager is switched off (RM_ENABLE_POSTING is not "true" in Vercel).');
  const loc = Number(row.location_id);
  const group = row.payments as GroupPayment[];
  return withRm(async (rm) => {
    const log = async (step: string, method: string, path: string, body: any, ok: boolean, response: any, error?: string) =>
      db.from('collections_rm_writes').insert({ by, location_id: loc, step, method, path, body, ok, response: response ?? null,
        error: error ?? null, note: `Allocation fix · ${row.name}` });
    const send = async (step: string, path: string, body: any) => {
      try {
        const r = await rm.request('POST', path, { locationId: loc, body, scope: 'collections' });
        await log(step, 'POST', path, body, true, r.data);
      } catch (e: any) { await log(step, 'POST', path, body, false, e?.body, String(e?.message ?? e).slice(0, 800)); throw e; }
    };

    const body = (g: GroupPayment, ls: Line[]) => ls.map((l) => ({ PaymentID: g.payment_id, ChargeID: l.charge_id, Amount: l.amount,
      AllocationType: 'DirectAllocation', ...(l.prealloc_id ? { PreallocationID: l.prealloc_id } : {}) }));
    /** Applies lines: the tenant's own choices first (through their pre-allocation), then the rest. */
    const apply = async (step: string, g: GroupPayment, ls: Line[]) => {
      const chosen = ls.filter((l) => l.prealloc_id); const rest = ls.filter((l) => !l.prealloc_id);
      if (chosen.length) await send(step, `Payments/${g.payment_id}/Allocations`, body(g, chosen));
      if (rest.length) await send(step, `Payments/${g.payment_id}/Allocations`, body(g, rest));
    };
    /** Puts a payment's original allocation back, as far as the freed money reaches. */
    const restoreWhatFits = async (g: GroupPayment, free: number) => {
      const chosen = g.current.filter((l) => l.prealloc_id);
      let left = free;
      const rest = g.current.filter((l) => !l.prealloc_id).map((l) => { const a = cents(Math.min(l.amount, left)); left = cents(left - a); return { ...l, amount: a }; })
        .filter((l) => l.amount > 0);
      await apply('restore', g, [...chosen, ...rest]).catch(() => null);
    };

    // Nothing may have moved since the check: otherwise the proposal is stale.
    const payments = new Map<number, any>();
    for (const g of group) {
      const r = await rm.request('GET', `Payments/${g.payment_id}`, { locationId: loc });
      const p = (Array.isArray(r.data) ? r.data[0] : r.data) ?? null;
      if (!p) throw new RmError(`Payment ${g.payment_id} is no longer in Rent Manager.`);
      const raw = await rawAllocs(rm, loc, g.payment_id);
      if (key(raw.filter((a) => Number(a.ChargeID) > 0).map((a) => ({ charge_id: Number(a.ChargeID), amount: Number(a.Amount) }))) !== key(g.current)) {
        await db.from('collections_alloc_groups').update({ status: 'stale' }).eq('id', row.id);
        throw new RmError('A payment changed in Rent Manager since it was checked. Press “Check again”. Nothing was changed.');
      }
      payments.set(g.payment_id, p);
    }

    // 1. Release every payment back to unapplied. If Rent Manager refuses the first, nothing has
    //    changed; if it refuses a later one, the ones already released are put back before saying so.
    const released: typeof group = [];
    const putBack = async () => {
      const failed: number[] = [];
      for (const r of released) {
        try { await restoreWhatFits(r, freeOf(await rawAllocs(rm, loc, r.payment_id))); }
        catch { failed.push(r.payment_id); }
      }
      return !released.length ? 'Nothing was changed.'
        : failed.length ? `Payment ${failed.join(', ')} was released and could NOT be put back — check it in Rent Manager now.`
        : `Payment ${released.map((r) => r.payment_id).join(', ')} had been released and was put back as it was; check it in Rent Manager.`;
    };
    for (const g of group) {
      const p = payments.get(g.payment_id);
      try {
        await send('release', 'Payments', [{ PaymentID: p.PaymentID, AccountID: p.AccountID, AccountType: p.AccountType,
          Reference: p.Reference ?? '', Comment: p.Comment ?? '', Amount: p.Amount, TransactionDate: p.TransactionDate }]);
      } catch (e: any) {
        const why = String(e?.body?.DeveloperMessage ?? e?.body?.UserMessage ?? e?.message ?? e);
        if (/management fee/i.test(why)) {
          await db.from('collections_alloc_groups').update({ status: 'excluded',
            note: `Rent Manager will not change this payment: ${why} Payments dated before that are locked.` }).eq('id', row.id);
          throw new RmError(`Rent Manager will not change it — ${why} ${await putBack()} It is in Excluded.`);
        }
        throw new RmError(`Rent Manager refused to release payment ${g.payment_id}: ${why} ${await putBack()}`);
      }
      released.push(g);
    }
    // 1b. The money the portal moves must all have come back free before anything is re-applied.
    for (const g of group) {
      const need = cents(g.proposed.filter((l) => !l.prealloc_id).reduce((x, l) => x + l.amount, 0));
      const free = freeOf(await rawAllocs(rm, loc, g.payment_id));
      if (free + 0.004 < need) {
        await restoreWhatFits(g, free);
        throw new RmError(`Rent Manager freed only ${money(free)} of payment ${g.payment_id} (${money(g.amount)}). `
          + 'The original allocation was put back as far as it fits; check the payment in RM.');
      }
    }
    // 2. Apply each as proposed. If one fails, put the rest back as they were.
    const done: number[] = [];
    try {
      for (const g of group) {
        await apply('allocate', g, g.proposed);
        done.push(g.payment_id);
      }
    } catch (e: any) {
      const notBack: number[] = [];
      for (const g of group.filter((x) => !done.includes(x.payment_id))) {
        try { await restoreWhatFits(g, freeOf(await rawAllocs(rm, loc, g.payment_id))); }
        catch { notBack.push(g.payment_id); }
      }
      const why = e?.body?.DeveloperMessage ?? e?.message ?? e;
      throw new RmError(`Rent Manager refused the new allocation: ${why} `
        + (done.length ? `Payment ${done.join(', ')} was already re-applied as proposed and stays that way. ` : '')
        + (notBack.length ? `Payment ${notBack.join(', ')} could NOT be put back — check it in Rent Manager now.`
          : 'The rest were put back as they were; check them in Rent Manager.'));
    }
    // 3. Read back.
    for (const g of group) {
      if (key(await readAllocs(rm, loc, g.payment_id)) !== key(g.proposed)) {
        throw new RmError(`Rent Manager took the change but payment ${g.payment_id} does not read back as proposed. Check it in RM.`);
      }
    }
    const total = group.reduce((x, g) => x + g.amount, 0);
    return `${row.name}: ${group.length} payment${group.length === 1 ? '' : 's'} (${money(total)}) now pay this month’s rent first.`;
  });
}

export type FixOutcome = { id: string; name: string; ok: boolean; text: string;
  /** Not tried: it was planned on an earlier month that failed, and is planned again by the next check. */
  waits?: boolean };

/**
 * Writes each proposed row to Rent Manager, one tenant at a time, recording what happened. Past `until` no
 * further tenant is started; one under way is always finished, never left half re-applied. A tenant's months
 * go oldest first, and one that fails leaves the later ones as they are: they were planned on its money.
 */
export async function fixRows(db: Db, rows: any[], by: string | null, until = Infinity): Promise<FixOutcome[]> {
  const results: FixOutcome[] = [];
  const stopped = new Set<string>();
  for (const row of [...rows].sort((a, b) => String(a.month).localeCompare(String(b.month)))) {
    if (Date.now() >= until) break;
    const tenant = `${row.location_id}:${row.tenant_id}`;
    if (stopped.has(tenant)) {
      results.push({ id: row.id, name: row.name, ok: false, waits: true,
        text: 'Not started: an earlier month of this tenant could not be changed. Check again to plan this one without it.' });
      continue;
    }
    try {
      const text = await writeGroup(db, row, by);
      await db.from('collections_alloc_groups').update({ status: 'written', decided_by: by, decided_at: new Date().toISOString(),
        note: by ? null : 'Fixed automatically by the daily run.' }).eq('id', row.id);
      results.push({ id: row.id, name: row.name, ok: true, text });
    } catch (e: any) {
      stopped.add(tenant);
      const msg = String(e?.message ?? e).slice(0, 400);
      const { data: now } = await db.from('collections_alloc_groups').select('status').eq('id', row.id).single();
      if (now?.status === 'proposed') await db.from('collections_alloc_groups').update({ status: 'failed', note: msg }).eq('id', row.id);
      else await db.from('collections_alloc_groups').update({ note: msg }).eq('id', row.id);
      results.push({ id: row.id, name: row.name, ok: false, text: msg });
    }
  }
  return results;
}

/* ------------------------------------------------------------ the ledger */

export type LedgerRow = { date: string; kind: 'charge' | 'payment'; id: number; code: string; text: string;
  charge: number | null; payment: number | null; balance: number;
  allocations?: { charge_id: number; code: string; date: string; amount: number }[]; unapplied?: number };

/** Six months of a tenant's ledger, with each payment's allocation. Read only. */
export async function tenantLedger(loc: number, tenantId: number, months = 6) {
  return withRm(async (rm) => {
    const since = monthStart(addDays(monthStart(todayNY()), -31 * (months - 1)));
    const [types, charges, pays, t] = await Promise.all([
      rm.getAll('ChargeTypes', loc, { fields: 'ChargeTypeID,Name,Description' }),
      rm.getAll('Charges', loc, { filters: `AccountID,eq,${tenantId};TransactionDate,ge,${since}`,
        fields: 'ID,ChargeTypeID,Amount,TransactionDate,Comment' }),
      rm.getAll('Payments', loc, { filters: `AccountID,eq,${tenantId};TransactionDate,ge,${since}`,
        fields: 'PaymentID,Amount,TransactionDate,Reference,Comment,ReversalDate,Allocations', embeds: 'Allocations' }),
      rm.request('GET', `Tenants/${tenantId}`, { locationId: loc, query: { fields: 'TenantID,Name,Balance', embeds: 'Balance' } }),
    ]);
    const code = new Map(types.map((x) => [Number(x.ChargeTypeID), String(x.Name)]));
    const desc = new Map(types.map((x) => [Number(x.ChargeTypeID), String(x.Description ?? x.Name)]));
    const chargeInfo = new Map(charges.map((c) => [Number(c.ID), c]));
    const rows: Omit<LedgerRow, 'balance'>[] = [
      ...charges.map((c) => ({ date: d10(c.TransactionDate), kind: 'charge' as const, id: Number(c.ID),
        code: code.get(Number(c.ChargeTypeID)) ?? '', text: c.Comment || desc.get(Number(c.ChargeTypeID)) || '',
        charge: Number(c.Amount), payment: null })),
      ...pays.filter((p) => !p.ReversalDate).map((p) => {
        const al = (p.Allocations ?? []).filter((a: any) => Number(a.ChargeID) > 0).map((a: any) => {
          const c = chargeInfo.get(Number(a.ChargeID));
          return { charge_id: Number(a.ChargeID), code: c ? code.get(Number(c.ChargeTypeID)) ?? '' : '(older charge)',
            date: c ? d10(c.TransactionDate) : '', amount: Number(a.Amount) };
        });
        return { date: d10(p.TransactionDate), kind: 'payment' as const, id: Number(p.PaymentID), code: 'PMT',
          text: p.Reference || p.Comment || 'Payment', charge: null, payment: Number(p.Amount), allocations: al,
          unapplied: cents(Number(p.Amount) - al.reduce((x: number, a: any) => x + a.amount, 0)) };
      }),
    ].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'charge' ? -1 : 1) || a.id - b.id);
    const bal = Number(((Array.isArray(t.data) ? t.data[0] : t.data) ?? {}).Balance ?? 0);
    const net = rows.reduce((x, r) => x + (r.charge ?? 0) - (r.payment ?? 0), 0);
    let run = cents(bal - net);
    const opening = run;
    const out: LedgerRow[] = rows.map((r) => { run = cents(run + (r.charge ?? 0) - (r.payment ?? 0)); return { ...r, balance: run }; });
    return { since, opening, balance: bal, rows: out };
  });
}

/**
 * The tenant's whole ledger as Rent Manager keeps it: every charge, payment and credit
 * (Tenants/{id}/Transactions, the rows of Rent Manager's own Transactions print), with the
 * running balance, checked against the balance Rent Manager holds. Read only.
 */
export async function tenantTransactions(loc: number, tenantId: number) {
  const { rmLedger } = await import('@/lib/collections-ledger');
  return withRm(async (rm) => {
    const [rows, t] = await Promise.all([
      rm.getAll(`Tenants/${tenantId}/Transactions`, loc, { fields: 'ID,TransactionType,TransactionDate,CreateDate,Reference,Description,Comment,Amount' }),
      rm.request('GET', `Tenants/${tenantId}`, { locationId: loc, query: { fields: 'TenantID,Name,Balance', embeds: 'Balance' } }),
    ]);
    return rmLedger(rows, ((Array.isArray(t.data) ? t.data[0] : t.data) ?? {}).Balance ?? null);
  });
}
