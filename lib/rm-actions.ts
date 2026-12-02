'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll, type Need } from '@/lib/permissions/server';
import { rmConfigured } from '@/lib/rm-client';
import { discoverRentManager } from '@/lib/rm-discover';
import { payReader } from '@/lib/permissions/pay-reader';
import { computeRunFull } from '@/lib/payroll-run-compute';

type Result = { ok: true; message?: string } | { ok: false; error: string };

/**
 * Who may, checked first. Reading Rent Manager uses Nova's own login, so the check is
 * made here as well as by the database rules on the mapping tables. refusal() also refuses an
 * account that has been switched off.
 */
async function may(sb: any, checks: Array<[string, Need]>): Promise<{ userId: string } | { error: string }> {
  const refused = await refusalAll(sb, checks);
  if (refused) return { error: refused };
  const { data: me } = await sb.auth.getUser();
  return { userId: me.user.id as string };
}

/**
 * Read Rent Manager — never write — and keep what was found. Needs Map Rent Manager locations.
 *
 * The last closed contractors & payroll run says what to look for: its bills
 * and its invoices were imported from files, so they are in
 * Rent Manager now, at amounts known to the cent.
 */
export async function readRentManager(): Promise<Result> {
  const sb = await supabaseServer();
  const who = await may(sb, [['payroll.setup', 'view'], ['payroll.map_rm', 'allow']]);
  if ('error' in who) return { ok: false, error: who.error };
  const userId = who.userId;
  if (!rmConfigured()) {
    const missing = ['RM_BASE_URL', 'RM_USERNAME', 'RM_PASSWORD'].filter((k) => !process.env[k]);
    return { ok: false, error: `Set ${missing.join(', ')} in Vercel first.` };
  }

  /* The run's embedded period is readable with one's own session only with all pay: read with
     the reader's client, after the checks above, as the run itself is. */
  // The last closed run, read as Rent Manager mapping needs it (owner's rule 2), not with Pay runs.
  const readDb = (await payReader(sb, 'payroll.setup.rm')).db;
  const { data: last } = await readDb.from('payroll_runs').select('id, payroll_periods(ends_on)')
    .eq('run_type', 'regular').eq('status', 'closed')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!last) return { ok: false, error: 'No closed contractors & payroll run to look for.' };

  const full = await computeRunFull(readDb, last.id);
  if (!full) return { ok: false, error: 'Could not work out the last run.' };
  const groups = (full.ref.groups as any[]).filter((g) => g.run_type === 'regular');

  const targets: any[] = [];
  for (const g of groups) {
    const h = (full.result.bills ?? []).find((b: any) => b.group === g.key && b.kind === 'H');
    if (!h || !h.amount) continue;
    // Every location's payroll and contractor back-charge is a bill, Carriage-Regency's too.
    targets.push({ kind: 'bill', label: g.label, amount: Number(h.amount),
      locationKey: g.location_key, group: g.key });
  }
  for (const i of full.result.invoices ?? []) {
    targets.push({ kind: 'invoice', label: `${i.kind} invoice to ${i.account ?? '?'}`,
      amount: Number(i.amount), locationKey: i.location ?? null });
  }

  let rows;
  try {
    rows = await discoverRentManager(targets);
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) };
  }

  const runAt = new Date().toISOString();
  const { error } = await sb.from('payroll_rm_discovery').insert(
    rows.map((r) => ({ ...r, run_at: runAt, run_by: userId })));
  if (error) return { ok: false, error: error.message };

  revalidatePath('/payroll/setup');
  const locations = rows.filter((r) => r.kind === 'locations')[0]?.summary?.count ?? 0;
  const matched = rows.filter((r) => r.kind === 'documents')
    .reduce((t, r) => t + Number((r.summary as any).matched ?? 0), 0);
  return { ok: true, message: `Read ${locations} locations; found ${matched} of the last run's `
    + `${targets.length} documents by amount. Nothing was written.` };
}

/** Confirm one location's mapping as proposed. Needs Map Rent Manager locations. */
export async function confirmRmMapping(locationId: number, locationName: string,
  rows: { kind: string; portal_key: string; rm_id: string | null; rm_label: string | null }[]): Promise<Result> {
  const sb = await supabaseServer();
  const who = await may(sb, [['payroll.setup', 'view'], ['payroll.map_rm', 'allow']]);
  if ('error' in who) return { ok: false, error: who.error };
  const userId = who.userId;
  if (rows.some((r) => !r.rm_id)) {
    return { ok: false, error: 'Every line needs a Rent Manager match before the location can be confirmed.' };
  }
  const now = new Date().toISOString();
  const { error } = await sb.from('payroll_rm_mappings').upsert(rows.map((r) => ({
    location_id: locationId, location_name: locationName, kind: r.kind, portal_key: r.portal_key,
    rm_id: r.rm_id, rm_label: r.rm_label, confirmed_by: userId, confirmed_at: now,
  })), { onConflict: 'location_id,kind,portal_key' });
  if (error) return { ok: false, error: error.message };
  revalidatePath('/payroll/setup');
  return { ok: true, message: `${locationName}: ${rows.length} mappings confirmed.` };
}
