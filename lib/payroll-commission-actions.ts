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
import { AGENT_SETTING, codeKey, parseAgentList, readAgentSetting, unitsFor, type AgentUnit } from '@/lib/payroll-commission-agent';

// The portal's one action answer (lib/actions.ts), passed on for the pages that import it from here.
import type { Result } from '@/lib/actions';
export type { Result };

/**
 * Where each payroll property is in Rent Manager, and every Nova location (for transfers between them).
 * Only after an Edit check on Pay runs: it reads with the service client.
 */
async function rmPlaces(db: any) {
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
  const locations = [...new Map(((rmLocs ?? []) as any[]).map((l) => [Number(l.location_id), String(l.location_name)])).entries()]
    .map(([id, name]) => ({ id, name })).sort((a, b) => a.id - b.id);
  return { rmOf, portfolio, shortAt, locations };
}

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

  const { rmOf, portfolio, shortAt, locations } = await rmPlaces(db);

  const targets: LineTarget[] = review.map((r) => ({
    key: `${r.code}|${r.typeCode}`, code: r.code, typeCode: r.typeCode, unitName: r.unit ?? null,
    shortName: r.shortName ?? null, portfolio: r.shortName ? portfolio.get(r.shortName) ?? null : null,
    rm: r.shortName ? rmOf.get(r.shortName) ?? null : null,
    why: !r.shortName ? `Job code ${r.code} is not a unit on the listing, so it has no Rent Manager unit.`
      : !rmOf.has(r.shortName) ? `${r.shortName} is not tied to a Rent Manager property yet (Administration › Properties).` : null,
  }));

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

/* ----------------------------------------------- the agent paid by check (their list) */

/** What the run keeps of the agent's step, on its guide row. */
async function changeAgent(sb: any, runId: string, change: (a: any) => any): Promise<string | null> {
  const { changeGuideState } = await import('@/lib/payroll-guide-state');
  const { tableReader } = await import('@/lib/permissions/pay-reader');
  return changeGuideState((await tableReader(sb, 'payroll_run_guide')).db, runId, (s) => {
    s.commission = { ...(s.commission ?? {}), agent: change(s.commission?.agent ?? {}) };
  });
}
async function agentUnits(db: any): Promise<Map<string, AgentUnit>> {
  const { loadReference } = await import('@/lib/payroll-load');
  const { todayNY } = await import('@/lib/dates');
  return (await loadReference(todayNY(), db)).units as Map<string, AgentUnit>;
}
const agentLogged = async (sb: any, runId: string, userId: string | null, text: string) => {
  const { logEvent } = await import('@/lib/payroll-notify');
  await logEvent(sb, runId, userId, 'agent', 'agent', text);
};
const NOT_KEPT = (why: string): Result => ({ ok: false, error: `The run could not record it (${why}). Try again.` });
/** The list says what the agent is paid, so it needs Edit on commission amounts, as the commission file does. */
async function agentEditor(runId: string) {
  const c = await commissionEditor(runId);
  if ('error' in c) return c;
  const { fileEditRefusal } = await import('@/lib/permissions/pay-reader');
  const locked = await fileEditRefusal(c.sb, 'commission');
  return locked ? { error: locked } as const : c;
}

/**
 * The agent's list for this run: pasted, or a PDF or photo of it. A new list starts the step again: what
 * Rent Manager said, and what was decided, was about the old one.
 */
export async function loadAgentList(runId: string, from: { text?: string; base64?: string; name?: string }): Promise<Result> {
  const c = await agentEditor(runId);
  if ('error' in c) return { ok: false, error: c.error as string };
  let text = String(from?.text ?? '').slice(0, 20_000);
  if (from?.base64) {
    const { readAgentFile } = await import('@/lib/payroll-commission-agent-read');
    try { text = await readAgentFile(c.sb, new Uint8Array(Buffer.from(from.base64, 'base64')), runId); }
    catch (e: any) { return { ok: false, error: `${e?.message ?? 'That file could not be read.'} You can paste the list instead.` }; }
  }
  const list = parseAgentList(text, await agentUnits(c.db));
  if (!list.lines.length) return { ok: false, error: 'No unit was found on that list. Each line should have a unit on it, like 50-N415.' };
  if (list.lines.length > 200) return { ok: false, error: 'That is over 200 units, which is not one month’s list.' };
  const lost = await changeAgent(c.sb, runId, () => ({ list: { ...list, at: new Date().toISOString(), by: c.userId,
    fileName: from?.base64 ? String(from.name ?? 'The list').slice(0, 200) : null } }));
  if (lost) return NOT_KEPT(lost);
  await agentLogged(c.sb, runId, c.userId, `Loaded the list from the agent paid by check: ${list.lines.length} unit${list.lines.length === 1 ? '' : 's'}`);
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: `Read ${list.lines.length} unit${list.lines.length === 1 ? '' : 's'} from the list.` };
}

/** Corrects one line's unit: a slip on the list, or a character read wrong. The line itself is kept as it was sent. */
export async function fixAgentUnit(runId: string, i: number, was: string, code: string): Promise<Result> {
  const c = await agentEditor(runId);
  if ('error' in c) return { ok: false, error: c.error as string };
  const unit = (await agentUnits(c.db)).get(codeKey(code));
  if (!unit) return { ok: false, error: `There is no unit ${String(code).trim().slice(0, 40) || '(nothing typed)'} on the listing.` };
  let took = false;
  const lost = await changeAgent(c.sb, runId, (a) => {
    const line = a.list?.lines?.[i];
    took = Boolean(line && line.code === was);
    if (!took) return a;
    const lines = a.list.lines.map((l: any, j: number) => (j === i ? { ...l, code: unit.code, sure: true } : l));
    // Rent Manager was not asked about this unit, so the list is checked again.
    return { ...a, list: { ...a.list, lines, at: new Date().toISOString() } };
  });
  if (lost) return NOT_KEPT(lost);
  if (!took) return { ok: false, error: 'The list changed since this page was opened. Look at it again.' };
  await agentLogged(c.sb, runId, c.userId, `Read ${was} on the agent’s list as ${unit.code}`);
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: `Read as ${unit.code}. Check the list in Rent Manager again.` };
}

/** Checks every unit on the list in Rent Manager: the move-in, what its owner was charged, and what the agent was already paid. */
export async function checkAgentList(runId: string): Promise<Result> {
  const c = await agentEditor(runId);
  if ('error' in c) return { ok: false, error: c.error as string };
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not set up on this portal, so nothing could be checked.' };
  const [{ data: g }, { data: setting }] = await Promise.all([
    c.db.from('payroll_run_guide').select('state').eq('run_id', runId).maybeSingle(),
    c.db.from('payroll_settings').select('value').eq('key', AGENT_SETTING).maybeSingle(),
  ]);
  const who = readAgentSetting((setting as any)?.value);
  if (!who) return { ok: false, error: 'Say who is paid by check first.' };
  const list = (g as any)?.state?.commission?.agent?.list;
  if (!list?.lines?.length) return { ok: false, error: 'Load the agent’s list first.' };

  const per = (c.run as any).payroll_periods;
  const period = { startsOn: per.starts_on as string, endsOn: per.ends_on as string };
  const units = await agentUnits(c.db);
  const { rmOf, portfolio, shortAt, locations } = await rmPlaces(c.db);
  const mine = [...new Map((list.lines as any[]).flatMap((l) => unitsFor(l.code, units))
    .map((u) => [codeKey(u.code), u] as const)).values()];
  const targets: LineTarget[] = mine.map((u) => ({ key: codeKey(u.code), code: u.code, typeCode: 'MI', unitName: u.rmUnit ?? null,
    shortName: u.shortName, portfolio: u.shortName ? portfolio.get(u.shortName) ?? null : null,
    rm: u.shortName ? rmOf.get(u.shortName) ?? null : null,
    why: u.shortName ? `${u.shortName} is not tied to a Rent Manager property yet (Administration › Properties).` : 'The unit has no property on the listing.' }));

  const at = new Date().toISOString();
  let findings, payments, errors: string[];
  try {
    const { readCommissionRm } = await import('@/lib/payroll-commission-rm-read');
    const { readAgentPayments } = await import('@/lib/payroll-commission-agent-rm');
    const read = await readCommissionRm(targets, period, locations);
    const needed = new Set(targets.filter((t) => t.rm).map((t) => locations.find((l) => l.id === t.rm!.locationId)?.name));
    const failed = read.errors.filter((e) => [...needed].some((n) => e.startsWith(`${n}:`)));
    if (failed.length) return { ok: false, error: `Rent Manager could not be read for ${failed.join('; ')}. The last check stands.` };
    errors = read.errors;
    findings = Object.fromEntries(analyseCommission(targets, read.reads, period,
      (loc, prop) => { const s = shortAt.get(`${loc}|${prop}`); return s ? portfolio.get(s) ?? null : null; }).map((f) => [f.key, f]));
    payments = await readAgentPayments(who, period);
  } catch (e: any) {
    return { ok: false, error: `Rent Manager could not be read: ${e?.message ?? String(e)}. The last check stands.` };
  }
  // Read about the list as it was: one changed meanwhile shows as not checked (its time is later).
  const lost = await changeAgent(c.sb, runId, (a) => ({ ...a, rm: { at, by: c.userId, findings, payments, errors } }));
  if (lost) return NOT_KEPT(lost);
  // Counted as the list has them: a unit name two buildings share is looked up in both, but is one unit on the list.
  const n = list.lines.length;
  await agentLogged(c.sb, runId, c.userId, `Checked the agent’s list in Rent Manager: ${n} unit${n === 1 ? '' : 's'}`);
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: `Checked ${n} unit${n === 1 ? '' : 's'} and what the agent was already paid in Rent Manager.` };
}

/** Pay a unit the check would not, with the reason, or leave one off. Null takes the decision back. */
export async function decideAgentUnit(runId: string, code: string, pay: boolean | null, reason: string | null): Promise<Result> {
  const c = await agentEditor(runId);
  if ('error' in c) return { ok: false, error: c.error as string };
  const why = String(reason ?? '').trim();
  const { isHiddenText, noteTooLong } = await import('@/lib/permissions/redact');
  if (pay && (!why || isHiddenText(why))) return { ok: false, error: 'Say why it is paid. The reason is kept with the run.' };
  const long = noteTooLong(why);
  if (long) return { ok: false, error: long };
  const key = codeKey(code);
  const units = await agentUnits(c.db);
  let took = false;
  const lost = await changeAgent(c.sb, runId, (a) => {
    took = (a.list?.lines ?? []).some((l: any) => codeKey(l.code) === key || unitsFor(l.code, units).some((u) => codeKey(u.code) === key));
    if (!took) return a;
    const decisions = { ...(a.decisions ?? {}) };
    if (pay === null) delete decisions[key];
    else decisions[key] = { pay, reason: why || null, at: new Date().toISOString(), by: c.userId };
    return { ...a, decisions };
  });
  if (lost) return NOT_KEPT(lost);
  if (!took) return { ok: false, error: 'That unit is not on the list any more. Look at it again.' };
  await agentLogged(c.sb, runId, c.userId, pay === null ? `Took back the decision on ${key.toUpperCase()} on the agent’s list`
    : pay ? `Decided to pay the agent for ${key.toUpperCase()}` : `Left ${key.toUpperCase()} off the agent’s check`);
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: pay === null ? 'Taken back.' : pay ? 'It goes on the check.' : 'Left off the check.' };
}

/** They sent no list this month (or did after all). */
export async function noAgentList(runId: string, none: boolean): Promise<Result> {
  const c = await agentEditor(runId);
  if ('error' in c) return { ok: false, error: c.error as string };
  let has = false;
  const lost = await changeAgent(c.sb, runId, (a) => {
    has = Boolean(a.list);
    if (has) return a;
    return none ? { none: { at: new Date().toISOString(), by: c.userId } } : {};
  });
  if (lost) return NOT_KEPT(lost);
  if (has) return { ok: false, error: 'This run has the list already.' };
  await agentLogged(c.sb, runId, c.userId, none ? 'Nothing for the agent paid by check this month' : 'Waiting for the agent’s list again');
  revalidatePath(`/payroll/runs/${runId}`);
  return { ok: true, message: none ? 'Nothing to pay the agent this month.' : 'Waiting for the list.' };
}

/** Who is paid by check, for every run from now on: a vendor in one Rent Manager location, and what a move-in pays. */
export async function setCommissionAgent(v: { locationId: number; vendorId: number; amount: string }): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['payroll.setup.emails', 'edit'], ['payroll.runs', 'edit']]);
  if (refused) return { ok: false, error: refused };
  const vendorId = Number(v?.vendorId); const locationId = Number(v?.locationId);
  const amountCents = Math.round(Number(String(v?.amount ?? '').replace(/[$,\s]/g, '')) * 100);
  if (!Number.isInteger(vendorId) || vendorId <= 0) return { ok: false, error: 'Give the agent’s vendor number in Rent Manager.' };
  if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > 100_000) return { ok: false, error: 'Give what one move-in pays, in dollars.' };
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not set up on this portal, so the vendor could not be looked up.' };
  const { db } = await payReader(sb);
  const loc = (await rmPlaces(db)).locations.find((l) => l.id === locationId);
  if (!loc) return { ok: false, error: 'Choose the Rent Manager location the vendor record is in.' };
  const { readAgentVendor } = await import('@/lib/payroll-commission-agent-rm');
  let vendorName: string | null;
  try { vendorName = await readAgentVendor(locationId, vendorId); }
  catch (e: any) { return { ok: false, error: `Rent Manager could not be read: ${e?.message ?? String(e)}. Nothing was saved.` }; }
  if (!vendorName) return { ok: false, error: `${loc.name} has no vendor ${vendorId}.` };
  const { data: { user } } = await sb.auth.getUser();
  const { error } = await sb.from('payroll_settings').upsert({ key: AGENT_SETTING,
    value: JSON.stringify({ locationId, locationName: loc.name, vendorId, vendorName, amountCents }),
    updated_by: user?.id ?? null, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) return { ok: false, error: error.message };
  revalidatePath('/payroll/setup');
  revalidatePath('/payroll/runs', 'layout');
  return { ok: true, message: `Saved: ${vendorName}, ${loc.name}.` };
}
