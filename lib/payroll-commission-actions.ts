'use server';

/**
 * Checking a commission run against Rent Manager: reads (GET only) what Rent Manager says about
 * each line's unit and keeps it with the run, beside the Fingercheck file, as the source
 * `commission_rm`. The run's calculation reads it from there (lib/payroll-load): a suggested
 * rent where none was typed, and flags until a person has looked.
 */

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll } from '@/lib/permissions/server';
import { payReader } from '@/lib/permissions/pay-reader';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { rmConfigured } from '@/lib/rm-client';
import { analyseCommission, type LineTarget } from '@/lib/payroll-commission-rm';

// The portal's one action answer (lib/actions.ts), passed on for the pages that import it from here.
import type { Result } from '@/lib/actions';
export type { Result };

export async function checkCommissionInRm(runId: string): Promise<Result> {
  const sb = await supabaseServer();
  const may = await refusalAll(sb, [['payroll.runs', 'edit']]);
  if (may) return { ok: false, error: may };
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not set up on this portal, so nothing could be checked.' };

  // Run inputs carry pay: read and written through the reader after the Edit check above.
  const { db } = await payReader(sb);
  const { data: run } = await db.from('payroll_runs').select('status, run_type').eq('id', runId).maybeSingle();
  if (!run) return { ok: false, error: 'No such run.' };
  if (run.run_type !== 'commission') return { ok: false, error: 'Only a commission run is checked this way.' };
  if (run.status === 'closed') return { ok: false, error: 'This run is closed. Re-open it before checking it again.' };

  const { computeRunFull } = await import('@/lib/payroll-run-compute');
  const full = await computeRunFull(db, runId);
  if (!full) return { ok: false, error: 'No such run.' };
  const review: any[] = full.result?.review ?? [];
  if (!review.length) return { ok: false, error: 'Load the commission file first: there are no lines to check.' };

  /* Where each payroll property is in Rent Manager: its confirmed link to a portal property, which
     is one Rent Manager location and property (Administration › Properties). Never by name alone. */
  /* The links and Rent Manager's property list are readable with one's own session only by
     whoever looks after properties. Only which Rent Manager location and property each payroll
     name is, is read here, with the service client, after the Edit check above — which already
     refuses anyone limited to certain properties (Pay runs is a "part" area for them). */
  const admin = supabaseAdmin();
  const [{ data: links }, { data: props }, { data: rmLocs }] = await Promise.all([
    admin.from('property_links').select('ext_code, status, properties(rm_location_id, rm_property_id)')
      .eq('system', 'payroll').eq('status', 'confirmed'),
    db.from('v_payroll_properties').select('short_name, portfolio, listing_location'),
    admin.from('rm_properties').select('location_id, location_name').is('gone_at', null),
  ]);
  const rmOf = new Map<string, { locationId: number; propertyId: number }>();
  for (const l of (links ?? []) as any[]) {
    const p = l.properties;
    if (p?.rm_location_id != null && p?.rm_property_id != null) {
      rmOf.set(String(l.ext_code), { locationId: Number(p.rm_location_id), propertyId: Number(p.rm_property_id) });
    }
  }
  const portfolio = new Map<string, string | null>(((props ?? []) as any[])
    .map((p) => [p.short_name, p.portfolio ?? p.listing_location ?? null]));
  const shortAt = new Map<string, string>();
  for (const [short, at] of rmOf) shortAt.set(`${at.locationId}|${at.propertyId}`, short);

  const targets: LineTarget[] = review.map((r) => ({
    key: `${r.code}|${r.typeCode}`, code: r.code, typeCode: r.typeCode, unitName: r.unit ?? null,
    shortName: r.shortName ?? null, portfolio: r.shortName ? portfolio.get(r.shortName) ?? null : null,
    rm: r.shortName ? rmOf.get(r.shortName) ?? null : null,
    why: !r.shortName ? `Job code ${r.code} is not a unit on the listing, so it has no Rent Manager unit.`
      : !rmOf.has(r.shortName) ? `${r.shortName} is not tied to a Rent Manager property yet (Administration › Properties).` : null,
  }));

  const locations = [...new Map(((rmLocs ?? []) as any[]).map((l) => [Number(l.location_id), String(l.location_name)])).entries()]
    .map(([id, name]) => ({ id, name })).sort((a, b) => a.id - b.id);
  const { readCommissionRm } = await import('@/lib/payroll-commission-rm-read');
  let read;
  try {
    read = await readCommissionRm(targets, full.period, locations);
  } catch (e: any) {
    return { ok: false, error: `Rent Manager could not be read: ${e?.message ?? String(e)}. The last check stands.` };
  }
  const needed = new Set(targets.filter((t) => t.rm).map((t) => t.rm!.locationId));
  const failedNeeded = read.errors.filter((e) => [...needed].some((id) => e.startsWith(`${locations.find((l) => l.id === id)?.name}:`)));
  if (failedNeeded.length) {
    return { ok: false, error: `Rent Manager could not be read for ${failedNeeded.join('; ')}. The last check stands.` };
  }

  const findings = analyseCommission(targets, read.reads, full.period,
    (loc, prop) => { const s = shortAt.get(`${loc}|${prop}`); return s ? portfolio.get(s) ?? null : null; });

  const { data: { user } } = await sb.auth.getUser();
  const flagged = findings.filter((f) => f.flags.length).length;
  const { error } = await db.from('payroll_run_inputs').upsert({
    run_id: runId, source: 'commission_rm', rows: findings, row_count: findings.length,
    file_name: 'Rent Manager', excluded: [],
    control: { locations: read.locations.map((l) => l.name), errors: read.errors, flagged, period: full.period },
    grid_rows: null, file_bytes: null, file_sha256: null,
    imported_at: new Date().toISOString(), imported_by: user?.id ?? null,
  }, { onConflict: 'run_id,source' });
  if (error) return { ok: false, error: error.message };

  revalidatePath(`/payroll/runs/${runId}`);
  const others = read.errors.length ? ` (${read.errors.length} other location${read.errors.length === 1 ? '' : 's'} could not be read for transfers.)` : '';
  return { ok: true, message: flagged
    ? `Checked ${findings.length} lines in Rent Manager: ${flagged} need a look.${others}`
    : `Checked ${findings.length} lines in Rent Manager: nothing to flag.${others}` };
}

/* ------------------------------------------------ after the review: Fingercheck, the approver */

/** Edit on Pay runs (and any action of its own) on an open commission run. */
async function commissionEditor(runId: string, also: Array<[string, 'view' | 'edit' | 'allow']> = []) {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['payroll.runs', 'edit'], ...also]);
  if (refused) return { error: refused } as const;
  const { data: { user } } = await sb.auth.getUser();
  const { db } = await payReader(sb);
  const { data: run } = await db.from('payroll_runs').select('status, run_type, payroll_periods(starts_on, ends_on, process_on)')
    .eq('id', runId).maybeSingle();
  if (!run) return { error: 'No such run.' } as const;
  if (run.run_type !== 'commission') return { error: 'This is not a commission run.' } as const;
  if (run.status === 'closed') return { error: 'This run is closed.' } as const;
  return { sb, db, userId: (user?.id as string) ?? null, run } as const;
}

/**
 * Step 5: look in Fingercheck for the commission payroll's checks (read only). Found, they are
 * kept on the run with when they were found; the bills then wait only on their gross tying to
 * the file. The watcher looks by itself every half hour too.
 */
export async function lookForCommissionChecks(runId: string): Promise<Result> {
  const c = await commissionEditor(runId);
  if ('error' in c) return { ok: false, error: c.error as string };
  const per = (c.run as any).payroll_periods;
  const { readCommissionChecks } = await import('@/lib/payroll-commission-fc');
  const r = await readCommissionChecks({ startsOn: per.starts_on, endsOn: per.ends_on });
  if ('error' in r) return { ok: false, error: r.error };
  if (!r.found) {
    return { ok: true, message: 'Fingercheck has no commission checks for this period yet. Process the special payroll there; '
      + 'the portal looks again every half hour.' };
  }
  const saved = await saveProcessed(c.sb, runId, r.found, c.userId);
  if (saved) return { ok: false, error: saved };
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: `Found ${r.found.count} commission check${r.found.count === 1 ? '' : 's'} dated ${r.found.checkDate ?? '—'}.` };
}

/** Keeps what Fingercheck processed on the run's guide row, and says so in its history. */
async function saveProcessed(sb: any, runId: string, checks: any, userId: string | null): Promise<string | null> {
  const { changeGuideState } = await import('@/lib/payroll-guide-state');
  const { tableReader } = await import('@/lib/permissions/pay-reader');
  const { logEvent } = await import('@/lib/payroll-notify');
  const db = (await tableReader(sb, 'payroll_run_guide')).db;
  const lost = await changeGuideState(db, runId, (s) => {
    s.commission = { ...(s.commission ?? {}), processed: { at: new Date().toISOString(), by: userId, checks } };
  });
  if (lost) return `The checks were found, but the run could not record them (${lost}). Try again.`;
  await logEvent(sb, runId, userId, 'process', 'checks',
    `Fingercheck processed the commission payroll: ${checks.count} check${checks.count === 1 ? '' : 's'} dated ${checks.checkDate ?? '—'}`);
  return null;
}

/**
 * The summary to the approver: no approval on a commission run (owner, Nov 2026), just what it came to,
 * sent to whoever holds the Approver job (Permissions › Jobs). Sent again on request; each sending is kept.
 */
export async function sendCommissionSummary(runId: string): Promise<Result> {
  const c = await commissionEditor(runId, [['payroll.send_for_approval', 'allow']]);
  if ('error' in c) return { ok: false, error: c.error as string };
  // The Approver job on Permissions › Jobs, else the old setting (lib/payroll-jobs.ts).
  const { approverRecipient } = await import('@/lib/payroll-jobs');
  const approver = await approverRecipient(c.db);
  const email = approver.email ?? '';
  if (!email) return { ok: false, error: 'Nobody holds the Approver job. Choose one on Permissions › Jobs and send it again.' };
  const { mailerConfigured, sendMail, emails } = await import('@/lib/mailer');
  if (!mailerConfigured) return { ok: false, error: 'This portal has no mail server configured, so it cannot send the summary.' };

  const { computeRunFull } = await import('@/lib/payroll-run-compute');
  const full: any = await computeRunFull(c.db, runId);
  if (!full) return { ok: false, error: 'No such run.' };
  if ((full.result.problems ?? []).length) {
    return { ok: false, error: 'Lines on the run still need a decision. Settle them first, so the summary is the final figures.' };
  }
  const { commissionSummary } = await import('@/lib/payroll-commission-summary');
  const { periodLabel } = await import('@/lib/payroll');
  const groups = (full.ref.groups as any[]).filter((g) => g.run_type === 'commission' && g.active !== false)
    .map((g) => ({ key: g.key, label: g.label, location: g.location_key }));
  const s = commissionSummary({ review: full.result.review ?? [], bills: full.result.bills ?? [], groups,
    checks: full.commissionChecks?.checks ?? null });
  const period = periodLabel(full.run.payroll_periods);
  const { subject, html } = emails.commissionSummary({ name: approver.name, period,
    checkDate: full.commissionChecks?.checks?.checkDate ?? null, ...s });
  try { await sendMail(email, subject, html); }
  catch (e: any) { return { ok: false, error: `The email would not send: ${e?.message ?? 'the mail server refused it'}. Nothing was sent.` }; }

  const { changeGuideState } = await import('@/lib/payroll-guide-state');
  const { tableReader } = await import('@/lib/permissions/pay-reader');
  const { logEvent } = await import('@/lib/payroll-notify');
  const lost = await changeGuideState((await tableReader(c.sb, 'payroll_run_guide')).db, runId, (st) => {
    st.commission = { ...(st.commission ?? {}), summary: { at: new Date().toISOString(), by: c.userId, to: email,
      final: Boolean(full.commissionChecks?.checks) } };
  });
  await logEvent(c.sb, runId, c.userId, 'tovi', 'summary', `Sent the approver the commission summary (${email})`);
  revalidatePath(`/payroll/runs/${runId}`);
  return lost ? { ok: true, message: `Sent to ${email}, but the run could not record it (${lost}).` }
    : { ok: true, message: `Sent to ${email}.` };
}
