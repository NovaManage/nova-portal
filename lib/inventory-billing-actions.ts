'use server';

/**
 * Inventory › Billing: what a person presses (docs/inventory-plan.md 3.4, 3.5). Each checks the person
 * first; the run and the postings are then written with the service-role client, as the Monday job writes
 * them (field staff may read none of it).
 */
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { signedIn } from '@/lib/supabase/who';
import { refusalAll, type Need } from '@/lib/permissions/server';
import { prepareRun } from '@/lib/inventory-run';
import { checkPosting, postPurchase, postRun } from '@/lib/inventory-rm';
import type { Result as Done } from '@/lib/actions';
import { plural } from '@/components/ui/format';

// The shared answer (lib/actions.ts), with what each action hands back.
type Result<T = {}> = (Extract<Done, { ok: true }> & { error?: undefined } & T) | Extract<Done, { ok: false }>;
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const POST: Array<[string, Need]> = [['inventory.billing.runs', 'edit'], ['inventory.post_rm', 'allow']];

async function who(checks: Array<[string, Need]>): Promise<{ db: any; id: string } | { error: string }> {
  const sb = await supabaseServer();
  const me = await signedIn(sb);
  if (!me) return { error: 'Not signed in.' };
  const refused = await refusalAll(sb, checks);
  if (refused) return { error: refused };
  const db = supabaseAdmin();
  return db ? { db, id: me.id } : { error: 'The server can’t write the run (no service key).' };
}
const touch = () => revalidatePath('/inventory', 'layout');
const said = (r: { posted: number; waiting: number; stopped: string[] }) =>
  [r.posted ? `${r.posted} posted.` : '', r.waiting ? `${r.waiting} waiting for the first one to be checked.` : '', ...r.stopped].filter(Boolean).join(' ') || 'Nothing to post.';

/** Prepares last week's run now, instead of waiting for Monday's job. A week is prepared once. */
export async function prepareNow(): Promise<Result<{ runId: string }>> {
  const me = await who([['inventory.billing.runs', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  try {
    const r = await prepareRun(me.db);
    touch();
    return { ok: true, runId: r.runId };
  } catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; }
}

/**
 * Bills now (owner, Dec 23 2026): everything not yet billed up to today, as a run of its own, so an appliance
 * billed early to its planned unit, or anything else this week, needn't wait for Monday.
 */
export async function billNow(): Promise<Result<{ runId: string; empty: string | null }>> {
  const me = await who([['inventory.billing.runs', 'edit']]);
  if ('error' in me) return { ok: false, error: me.error };
  try {
    const r = await prepareRun(me.db, undefined, { now: true });
    touch();
    if (r.runId) return { ok: true, runId: r.runId, empty: null };
    // Nothing billed: say why, when something was held back, so it can be fixed in Setup.
    if (r.blocked) return { ok: false, error: `Nothing could be billed: ${plural(r.blocked, 'entry was', 'entries were')} held back. ${(r.held ?? []).join(' ')} Fix it in Setup, then press Bill now again.` };
    return { ok: true, runId: '', empty: 'Nothing was waiting to be billed.' };
  } catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; }
}

/** The Inventory lead's one click: the run's invoices and bills go to Rent Manager. */
export async function postRunNow(runId: string): Promise<Result<{ message: string }>> {
  const me = await who(POST);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(runId)) return { ok: false, error: 'That run isn’t here.' };
  try {
    const r = await postRun(me.db, runId);
    await me.db.from('inventory_runs').update({ posted_by: me.id }).eq('id', runId);
    touch();
    return { ok: true, message: said(r) };
  } catch (e: any) { touch(); return { ok: false, error: String(e?.message ?? e) }; }
}

export async function postPurchaseNow(purchaseId: string): Promise<Result<{ message: string }>> {
  const me = await who([['inventory.purchases.purchases', 'edit'], ['inventory.post_rm', 'allow']]);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(purchaseId)) return { ok: false, error: 'That purchase isn’t here.' };
  try {
    const r = await postPurchase(me.db, purchaseId);
    touch();
    return { ok: true, message: said(r) };
  } catch (e: any) { touch(); return { ok: false, error: String(e?.message ?? e) }; }
}

/** A posting whose answer was lost: looked for in Rent Manager, adopted if it's there. */
export async function checkPostingNow(postingId: string): Promise<Result<{ found: boolean }>> {
  const me = await who(POST);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(postingId)) return { ok: false, error: 'That posting isn’t here.' };
  try {
    const r = await checkPosting(me.db, postingId);
    touch();
    return r.error ? { ok: false, error: r.error } : { ok: true, found: r.found };
  } catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; }
}

/** The first document of a kind in a location, opened in Rent Manager and found right: that kind posts freely now. */
export async function confirmFirst(postingId: string): Promise<Result> {
  const me = await who(POST);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(postingId)) return { ok: false, error: 'That posting isn’t here.' };
  const { data, error } = await me.db.from('inventory_rm_postings').update({ state: 'posted', checked_by: me.id, checked_at: new Date().toISOString() })
    .eq('id', postingId).eq('state', 'waiting_check').select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'It isn’t waiting to be checked.' };
  touch();
  return { ok: true };
}

/** A credit, refund or over-the-cap line done by hand in Rent Manager: its reference kept. */
export async function markDone(billId: string, ref: string): Promise<Result> {
  const me = await who(POST);
  if ('error' in me) return { ok: false, error: me.error };
  if (!isId(billId)) return { ok: false, error: 'That isn’t here.' };
  const r = String(ref ?? '').trim().slice(0, 80);
  if (!r) return { ok: false, error: 'Type the Rent Manager reference.' };
  const { data, error } = await me.db.from('inventory_run_bills').update({ done_ref: r, done_by: me.id, done_at: new Date().toISOString() })
    .eq('id', billId).neq('kind', 'bill').is('done_at', null).select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'It was done already.' };
  touch();
  return { ok: true };
}

/** Setup's "Read Rent Manager now": the units and the locations, read now rather than at the next morning's read. */
export async function readRentManagerNow(): Promise<Result<{ message: string }>> {
  const me = await who([['inventory.read_now', 'allow']]);
  if ('error' in me) return { ok: false, error: me.error };
  try {
    const { readUnits } = await import('@/lib/inventory-watch');
    const r = await readUnits(me.db);
    touch();
    return { ok: true, message: `${r.units} units read from ${r.locations} location${r.locations === 1 ? '' : 's'}${r.gone ? `; ${r.gone} no longer in Rent Manager` : ''}.` };
  } catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; }
}
