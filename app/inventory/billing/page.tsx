import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadRuns, loadRmMap } from '@/lib/inventory-data';
import { weekToBill } from '@/lib/inventory-money';
import { todayNY } from '@/lib/dates';
import BillingView from './BillingView';
import { runName } from './words';

export const dynamic = 'force-dynamic';

const nextWeek = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10);

/**
 * Inventory › Billing (plan 3.4): every weekly run, newest first, and each Rent Manager posting that needs
 * a person (its answer lost, refused, in a closed period, or the first of its kind waiting to be checked).
 */
export default async function BillingPage() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.billing', 'view')) notFound();
  const [runs, map, p, { data: open }] = await Promise.all([
    loadRuns(sb), loadRmMap(sb), myPermissions(),
    sb.from('inventory_rm_postings').select('id, kind, location_id, state, rm_ref, amount_cents, error, claimed_at, run_id, purchase_id')
      .neq('state', 'posted').order('claimed_at', { ascending: false }).limit(200),
  ]);
  const place = new Map(map.map((m) => [m.location_id, m.location_name]));
  const due = weekToBill(todayNY());
  const canPost = holds(p, 'inventory.billing.runs', 'edit') && holds(p, 'inventory.post_rm', 'allow');
  // Weeks between the first run and the one due now that were never prepared (the Monday job didn't run).
  // Nothing is lost: each run takes every earlier entry not yet billed, but the page says so.
  // Only Monday runs count here: a run made now doesn't stand for its week (owner, Dec 23 2026).
  const weekly = runs.filter((r) => r.kind !== 'now');
  const had = new Set(weekly.map((r) => r.week_start));
  const missing: string[] = [];
  const first = weekly.map((r) => r.week_start).sort()[0];
  for (let w = first; w && w < due.start; w = nextWeek(w)) if (!had.has(w)) missing.push(w);

  return <BillingView missing={missing} canPrepare={holds(p, 'inventory.billing.runs', 'edit')} canPost={canPost}
    due={weekly.some((r) => r.week_start === due.start) ? null : due}
    runs={runs.map((r) => ({
      id: r.id, name: runName(r), now: r.kind === 'now', weekStart: r.week_start, weekEnd: r.week_end, status: r.status, postedAt: r.posted_at,
      bills: r.summary?.bills ?? 0, total: (r.summary?.total_cents ?? 0) / 100, blocked: (r.summary?.blocked ?? []).reduce((s: number, b: any) => s + (b.moves ?? 0), 0),
      byHand: (r.summary?.credits ?? 0) + (r.summary?.refunds ?? 0) + (r.summary?.over_cap ?? 0),
    }))}
    open={(open ?? []).map((o: any) => ({
      id: o.id, kind: o.kind, place: place.get(o.location_id) ?? `Location ${o.location_id}`, state: o.state, ref: o.rm_ref, amount: o.amount_cents == null ? null : o.amount_cents / 100,
      error: o.error, at: o.claimed_at, href: o.run_id ? `/inventory/billing/${o.run_id}` : o.purchase_id ? `/inventory/purchases/${o.purchase_id}` : null,
    }))} />;
}
