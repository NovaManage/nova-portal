import type { SetupItem } from '@/lib/payroll-setup-checks';
/**
 * What each section of Payroll setup reads (owner, Nov 23 2026: setup as one long page in sections).
 * These were the loaders of six separate pages; each still checks its own permission first and
 * returns null when the person may not see that section, so the page shows only what they may.
 */

import { todayNY, dayWords } from '@/lib/dates';
import { readAll } from '@/lib/payroll-db';
import { personName } from '@/lib/payroll-words';
import { NOTICES } from '@/lib/payroll-notify';
import { payReader, tableReader } from '@/lib/permissions/pay-reader';
import { hideTypedRows, stripColumns, stripWorkStates, redactSetupChecks } from '@/lib/permissions/redact';
import { holds, myPermissions, refusalAll } from '@/lib/permissions/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { setupChecks } from '@/lib/payroll-setup-checks';
import { ctsavingsMatches } from '@/lib/ctsavings-actions';
import { rmConfigured, rmPostingEnabled, rmEnvironment } from '@/lib/rm-client';
import { loadReference } from '@/lib/payroll-load';
import { DEAD_LOCATIONS } from '@/lib/payroll-exceptions';
import { recentSchedulerCalls } from '@/lib/scheduler-calls';
import { fingercheckConfigured } from '@/lib/fingercheck';
import { payrollJobHolders } from '@/lib/payroll-jobs';

/** Ready for the next payroll? The checklist, said without what the person may not see. */
export async function loadReady(sb: any) {
  const reader = await payReader(sb, 'payroll.setup');
  if (reader.refused) return null;
  /* A checklist that could not be read says so, rather than "0 of 0 ready" in green (Dec 2026). */
  const items: SetupItem[] = await setupChecks(reader.db).catch(() => [{ key: 'unreadable', ok: false,
    title: 'The checklist could not be read',
    detail: 'Something went wrong reading the setup. Open this page again; if it stays, tell whoever looks after the portal.',
    href: '/payroll/setup' }]);
  return redactSetupChecks(items, reader.perms);
}

/** The people and emails, and each employee's defaults (Employees). */
export async function loadEmployees(sb: any) {
  /* The people come from the latest pull, read for someone who may not read the pay snapshots
     themselves; only names, numbers, tax types and positions are taken from it. Gas eligibility
     and the SUI code are fields of their own, stripped for anyone without them. */
  const reader = await payReader(sb, 'payroll.people');
  if (reader.refused) return null;
  const [settingsReader, stateReader] = await Promise.all([
    tableReader(sb, 'payroll_employee_settings'), tableReader(sb, 'payroll_employee_work_state', 'payroll.people.list')]);
  const [{ data: snap }, { data: settings }, { data: rawRows }, { data: rawStates }, { data: admins }, holders] = await Promise.all([
    reader.db.from('payroll_fc_snapshots').select('pulled_at, employees:data->employees, positions:data->cost_centers_2')
      .order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
    /* Only the settings shown: the rest of payroll_settings holds other things (the tub data among
       them, which is all pay's), and these rows go to the browser. */
    sb.from('payroll_settings').select('key, value').in('key', ['notify_email', 'review_email', 'tovi_email', 'tovi_name',
      ...NOTICES.map((n) => n.key)]),
    settingsReader.db.from('payroll_employee_settings').select('*'),
    stateReader.db.from('payroll_employee_work_state').select('employee_id, state, sui_code, check_date'),
    sb.rpc('permission_manager_emails'),
    // Who holds the payroll jobs on Permissions › Jobs: they get the emails, the addresses below only stand in.
    payrollJobHolders(sb),
  ]);
  // Why someone is excluded from the off-hours rule, or set to MyCTSavings by hand, is typed by a person.
  const rows = hideTypedRows(stripColumns(rawRows ?? [], 'payroll_employee_settings', reader.perms), reader.perms,
    ['offhours_reason', 'cts_reason']);
  const people = (((snap as any)?.employees ?? []) as any[])
    .map((e) => ({ id: String(e.EmployeeID), number: e.EmployeeNumber ?? '', name: String(e.LastFirst ?? '').trim(),
      tax: e.EETaxType ?? '', dept: e.CostCenter1 ?? '', position: e.CostCenter2 ?? '' }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const get = (k: string) => (settings ?? []).find((s: any) => s.key === k)?.value ?? '';
  return {
    people, positions: (((snap as any)?.positions ?? []) as any[]).map((c) => String(c.Code)).filter(Boolean),
    settings: rows, states: stripWorkStates(rawStates ?? [], reader.perms),
    reviewEmail: get('review_email'), approverEmail: get('tovi_email'), approverName: get('tovi_name'),
    reviewerJob: holders.get('exception_reviewer') ?? null, approverJob: holders.get('approver') ?? null,
    preparerJob: holders.get('run_preparer') ?? null,
    notices: NOTICES.map((n) => ({ ...n })), allSettings: settings ?? [],
    adminEmails: ((admins ?? []) as any[]).map((a: any) => (typeof a === 'string' ? a : a.permission_manager_emails)).filter(Boolean),
  };
}

/** The MyCTSavings roster and its name matches. */
export async function loadCtSavings(sb: any) {
  const reader = await payReader(sb, 'payroll.people');
  if (reader.refused || !holds(reader.perms, 'payroll.people.ctsavings', 'view')) return null;
  const [{ data: snap }, { data: settings }, { data: rawRoster }, { data: names }] = await Promise.all([
    reader.db.from('payroll_fc_snapshots').select('employees:data->employees')
      .order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('payroll_settings').select('key, value').eq('key', 'ctsavings_code'),
    // The roster is readable with one's own session only with its rates: read for them, stripped below.
    reader.db.from('payroll_ctsavings_roster').select('*').order('entered_at', { ascending: false }),
    sb.from('profiles').select('id, full_name'),
  ]);
  const roster = hideTypedRows(stripColumns(rawRoster ?? [], 'payroll_ctsavings_roster', reader.perms), reader.perms);
  const who = new Map((names ?? []).map((n: any) => [n.id, n.full_name]));
  return {
    people: (((snap as any)?.employees ?? []) as any[])
      .map((e) => ({ id: String(e.EmployeeID), number: e.EmployeeNumber ?? '', name: String(e.LastFirst ?? '').trim(), tax: e.EETaxType ?? '' }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    code: (settings ?? []).find((s: any) => s.key === 'ctsavings_code')?.value ?? '401KP',
    roster: roster.map((r: any) => ({ ...r, entered_by_name: who.get(r.entered_by) ?? null })),
    matches: await ctsavingsMatches(),
  };
}

/** The standing reminders, and the periods chosen ones name. */
export async function loadReminders(sb: any) {
  if (await refusalAll(sb, [['payroll.setup.emails', 'view']])) return null;
  const [{ data: reminders }, { data: wire }] = await Promise.all([
    sb.from('payroll_reminders').select('id, text, step_key, run_type, active, period_ids').order('sort_order').order('created_at'),
    // Whether the wire to Fingercheck is a step at all (lib/payroll-wire WIRE_SETTING; unset is off).
    sb.from('payroll_settings').select('value').eq('key', 'wire_step').maybeSingle(),
  ]);
  const ids = [...new Set(((reminders ?? []) as any[]).flatMap((r) => r.period_ids ?? []))];
  const { data: periods } = ids.length ? await sb.from('payroll_periods').select('id, run_type, starts_on, ends_on').in('id', ids) : { data: [] };
  return {
    wireOn: String((wire as any)?.value ?? '').trim() === 'on',
    reminders: reminders ?? [],
    periods: Object.fromEntries(((periods ?? []) as any[]).map((p) => [p.id, { runType: p.run_type, startsOn: p.starts_on, endsOn: p.ends_on }])),
  };
}

/** The commission agent paid by check, and Rent Manager's locations for whoever may change who that is. */
export async function loadAgent(sb: any) {
  if (await refusalAll(sb, [['payroll.setup.emails', 'view']])) return null;
  const [{ AGENT_SETTING, readAgentSetting }, { can }, perms] = await Promise.all([
    import('@/lib/payroll-commission-agent'), import('@/lib/permissions/redact'), myPermissions()]);
  const { data } = await sb.from('payroll_settings').select('value').eq('key', AGENT_SETTING).maybeSingle();
  const who = readAgentSetting((data as any)?.value);
  const canSet = holds(perms, 'payroll.setup.emails', 'edit') && holds(perms, 'payroll.runs', 'edit');
  const { data: locs } = canSet
    ? await supabaseAdmin().from('rm_properties').select('location_id, location_name').is('gone_at', null) : { data: [] };
  return { canSet, who: who && { ...who, amountCents: can(perms, 'commissions') ? who.amountCents : null },
    locations: [...new Map(((locs ?? []) as any[]).map((l) => [Number(l.location_id), String(l.location_name)])).entries()]
      .map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)) };
}

/**
 * Properties, codes and units, who covers what, locations, accounts, rates and the pay calendar:
 * the standing data a run reads, each defined once.
 */
export async function loadCodes(sb: any) {
  const reader = await payReader(sb, 'payroll.setup');
  if (reader.refused) return null;
  /* The setup tables hold typed notes, readable with one's own session only by someone who sees all
     pay: read with the reader (after its Setup check) and the notes hidden below. The periods are
     dates only; their typed notes are Pay runs' own, read on that area's check and hidden below. */
  const db = reader.db;
  const noteReader = await tableReader(sb, 'payroll_period_notes', 'payroll.setup.calendar');
  // Read a page at a time: PostgREST stops at its own row limit, and the code list is over two thousand rows.
  const [props, units, locs, listingLocs, deps, opts, assigns, kinds, rates, runTypes, periods, groups, glAccounts, targets, snap] = await Promise.all([
    readAll(() => db.from('v_payroll_properties').select('*').order('sort_order')),
    readAll(() => db.from('payroll_units')
      .select('id, code, rm_unit, short_name, building, rm_property, city, origin, note, active, is_property, is_office').order('code')),
    db.from('payroll_locations').select('*').order('sort_order'),
    sb.from('payroll_listing_locations').select('*').order('sort_order'),
    sb.from('payroll_departments').select('*').order('sort_order'),
    sb.from('payroll_options').select('*'),
    db.from('payroll_manager_assignments').select('*').eq('active', true).order('sort_order'),
    sb.from('payroll_rate_kinds').select('*').order('sort_order'),
    // Read for someone without rate values too (they see Hidden): stripped where it is passed on.
    reader.db.from('payroll_rates').select('*').order('effective_from', { ascending: false }),
    sb.from('payroll_run_types').select('*').order('sort_order'),
    readAll(() => sb.from('payroll_periods').select('*').order('starts_on', { ascending: false })),
    sb.from('payroll_bill_groups').select('*').order('sort_order'),
    sb.from('payroll_gl_accounts').select('*').order('sort_order'),
    db.from('payroll_invoice_targets').select('*').order('sort_order'),
    reader.db.from('payroll_fc_snapshots')
      .select('pulled_at, period_start, period_end, employees:data->employees, paid_hours:data->paid_hours, cost_centers_1:data->cost_centers_1')
      .order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  /* Who is on each department in the latest pull: paid hours on it, and whose usual department it is. */
  const s: any = snap.data ?? {};
  const nameOf = new Map<string, string>((s.employees ?? []).map((e: any) => [String(e.EmployeeID), personName(e.LastFirst)]));
  const onDept: Record<string, { paid: { name: string; hours: number }[]; usual: string[]; fcName: string | null }> = {};
  const at = (code: string) => (onDept[code] ??= { paid: [], usual: [], fcName: null });
  for (const c of s.cost_centers_1 ?? []) at(String(c.Code).trim()).fcName = String(c.Description ?? '').trim() || null;
  for (const e of s.employees ?? []) { const d = String(e.CostCenter1 ?? '').trim(); if (d) at(d).usual.push(personName(e.LastFirst)); }
  const hours = new Map<string, number>();
  for (const p of s.paid_hours ?? []) {
    const d = String(p.cc1Code ?? '').trim();
    if (!d) continue;
    const k = `${d}|${p.EmployeeID}`;
    hours.set(k, (hours.get(k) ?? 0) + (Number(p.Hours) || 0));
  }
  for (const [k, h] of hours) { const [d, id] = k.split('|'); at(d).paid.push({ name: nameOf.get(id) ?? id, hours: Math.round(h * 10) / 10 }); }
  /* A note is typed by a person and can say an amount: hidden whole for anyone who does not see every pay figure. */
  const notes = noteReader.refused ? [] : ((await readAll(() => noteReader.db.from('payroll_period_notes')
    .select('id, note').order('id'))).data ?? []) as { id: string; note: string }[];
  const noteOf = new Map(notes.map((n) => [n.id, n.note]));
  const typed = <T extends Record<string, any>>(rows: T[] | null | undefined) => hideTypedRows(rows, reader.perms);
  return {
    properties: typed(props.data), units: typed(units.data), locations: typed(locs.data),
    listingLocations: listingLocs.data ?? [], departments: deps.data ?? [], options: opts.data ?? [],
    assignments: typed(assigns.data), kinds: kinds.data ?? [],
    rates: typed(stripColumns(rates.data ?? [], 'payroll_rates', reader.perms)),
    runTypes: runTypes.data ?? [], periods: typed((periods.data ?? []).map((p: any) => ({ ...p, note: noteOf.get(p.id) ?? null }))),
    groups: groups.data ?? [], glAccounts: glAccounts.data ?? [], targets: typed(targets.data),
    onDept, onDeptPeriod: s.period_start ? `${dayWords(s.period_start)}–${dayWords(s.period_end)}` : null,
  };
}

/** Rent Manager before posting: the read-only pass and the IDs a run posts with, per location. */
export async function loadRentManager(sb: any) {
  const reader = await payReader(sb, 'payroll.setup');
  if (reader.refused || !holds(reader.perms, 'payroll.setup.rm', 'view')) return null;
  const { data: latest } = await sb.from('payroll_rm_discovery').select('run_at').order('run_at', { ascending: false }).limit(1).maybeSingle();
  const [{ data: rows }, { data: mappings }] = await Promise.all([
    latest ? sb.from('payroll_rm_discovery').select('*').eq('run_at', latest.run_at) : Promise.resolve({ data: [] as any[] }),
    sb.from('payroll_rm_mappings').select('*'),
  ]);
  /* Only properties, locations and GL accounts are used from the reference. */
  const ref = await loadReference(todayNY(), reader.db);
  return {
    status: { configured: rmConfigured(), environment: rmEnvironment(), posting: rmPostingEnabled(),
      missing: ['RM_BASE_URL', 'RM_USERNAME', 'RM_PASSWORD'].filter((k) => !process.env[k]) },
    readAt: latest?.run_at ?? null, rows: rows ?? [], mappings: mappings ?? [],
    properties: (ref.properties as any[]).map((p) => ({ shortName: p.shortName, payrollLocation: p.payrollLocation ?? null })),
    glRoles: [...new Map(((ref as any).glAccounts ?? []).filter((g: any) => g.code)
      .map((g: any) => [String(g.code), { role: g.role, number: String(g.code), label: g.label ?? g.role }])).values()],
    // Garden is a dead property: nothing is posted there, so it is never mapped.
    portalLocations: (ref.locations as any[]).filter((l: any) => !DEAD_LOCATIONS.has(l.key))
      .map((l: any) => ({ key: l.key, label: l.label, rmAccount: l.rm_account ?? null })),
  };
}

/** Advanced: the Fingercheck connection test and the scheduler's last calls (Test the Fingercheck connection). */
export async function loadDiagnostics(sb: any) {
  if (await refusalAll(sb, [['payroll.fingercheck_diagnostics', 'allow']])) return null;
  return { calls: await recentSchedulerCalls(sb), connected: fingercheckConfigured() };
}
