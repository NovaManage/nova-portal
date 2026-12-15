/**
 * "Ready for the next payroll?" — the setup a run leans on, checked in one
 * place. The run's first step and the Setup page both read this, so a gap
 * shows in both and is fixed once.
 */

import { DEAD_LOCATIONS } from '@/lib/payroll-exceptions';
import { personName } from '@/lib/payroll-words';
import { reviewerRecipient } from '@/lib/payroll-jobs';

export type SetupItem = { key: string; ok: boolean; title: string; detail: string; href: string;
  /** For gas: the people to set, so it can be done in place. */
  people?: { id: string; name: string }[] };

const is1099 = (t: unknown) => String(t ?? '').toUpperCase().startsWith('NEC');

export async function setupChecks(db: any): Promise<SetupItem[]> {
  const [{ data: groups }, { data: maps }, reviewer, { data: reviewers }, { data: people },
    { data: snap }, { count: rosterCount }] = await Promise.all([
    db.from('payroll_bill_groups').select('key, kind, run_type, location_key, active').eq('active', true),
    db.from('payroll_rm_mappings').select('location_id, location_name, kind, portal_key, confirmed_at'),
    // The exception reviewer on Permissions › Jobs, else the old setting (lib/payroll-jobs.ts).
    reviewerRecipient(db),
    // Any account with that address: what it may do is set on People & permissions, not by a role.
    db.from('profiles').select('email, active'),
    db.from('payroll_employee_settings').select('employee_id, employee_name, bill_as_position, gas_eligible, tax_type'),
    db.from('payroll_fc_snapshots').select('employees:data->employees, paid:data->paid_hours')
      .order('pulled_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('payroll_ctsavings_roster').select('id', { count: 'exact', head: true }),
  ]);
  const items: SetupItem[] = [];

  /* Rent Manager: every location a contractors & payroll run bills is confirmed. */
  const billed = [...new Set((groups ?? []).filter((g: any) => g.run_type === 'regular'
    && ['payroll', 'contractor'].includes(g.kind) && !DEAD_LOCATIONS.has(g.location_key)).map((g: any) => g.location_key))];
  const confirmed = new Set((maps ?? []).filter((m: any) => m.kind === 'location' && m.confirmed_at).map((m: any) => m.portal_key));
  const missing = billed.filter((l) => !confirmed.has(l));
  items.push({ key: 'rm_mapping', ok: missing.length === 0, title: 'Rent Manager mapping',
    detail: missing.length ? `Not confirmed for ${missing.join(', ')}: those bills cannot post.`
      : `Confirmed for every location the run bills (${billed.join(', ')}).`,
    href: '/payroll/setup#rent-manager' });

  /* The reviewer: an address to send to, and an account to review with. */
  /* The exception reviewer: whoever holds the job on Permissions › Jobs (the old address only while
     nobody does), with an account to review with. */
  const review = reviewer.email;
  const hasAccount = review && (reviewers ?? []).some((r: any) => r.active
    && String(r.email).toLowerCase() === String(review).toLowerCase());
  const old = reviewer.from === 'setting' ? ' Nobody holds the Exception reviewer job, so the old address on Payroll setup is used until someone does.' : '';
  items.push({ key: 'reviewer', ok: Boolean(review && hasAccount), title: 'Exception reviewer',
    detail: !review ? 'Nobody holds the Exception reviewer job on Permissions › Jobs.'
      : !hasAccount ? `${review} has no account yet: invite them on People as a Payroll reviewer.${old}`
      : `${review}, with an account. What it can do is set on Permissions.${old}`,
    href: !review || reviewer.from === 'setting' ? '/users/permissions?tab=jobs' : '/users' });

  /* Gas: everyone paid gas lately has an eligibility set (1099s never get gas). */
  const employees: any[] = (snap as any)?.employees ?? [];
  const byId = new Map(employees.map((e) => [String(e.EmployeeID), e]));
  const setFor = new Map<string, any>((people ?? []).map((p: any) => [String(p.employee_id), p]));
  const gasPeople: string[] = [...new Set<string>(((snap as any)?.paid ?? []).filter((p: any) => String(p.EarningCode).toLowerCase() === 'gas')
    .map((p: any) => String(p.EmployeeID)))];
  const notSet = gasPeople.filter((id) => !is1099(byId.get(id)?.EETaxType) && !setFor.get(id)?.gas_eligible);
  items.push({ key: 'gas', ok: notSet.length === 0, title: 'Gas eligibility',
    people: notSet.map((id) => ({ id, name: personName(byId.get(id)?.LastFirst ?? id) })),
    detail: notSet.length
      ? `${notSet.length} paid gas with eligibility "Not set": ${notSet.slice(0, 6).map((id) =>
          String(byId.get(id)?.LastFirst ?? id).trim()).join('; ')}${notSet.length > 6 ? '…' : ''}`
      : 'Set for everyone paid gas in the latest pull.',
    href: '/payroll/setup#employees' });

  /* Always bill as: still pointing at the person's own position. */
  const stale = (people ?? []).filter((p: any) => p.bill_as_position && byId.has(String(p.employee_id))
    && String(byId.get(String(p.employee_id))?.CostCenter2 ?? '').trim() !== p.bill_as_position);
  items.push({ key: 'bill_as', ok: stale.length === 0, title: '"Always bill as" settings',
    detail: stale.length
      ? stale.map((p: any) => `${p.employee_name}: set to ${p.bill_as_position}, but their position in Fingercheck is `
          + `${String(byId.get(String(p.employee_id))?.CostCenter2 ?? '—').trim()}`).join('; ')
      : 'Each matches the person’s position in Fingercheck.',
    href: '/payroll/setup#employees' });

  /* MyCTSavings: the roster the deduction checks read. */
  items.push({ key: 'ctsavings', ok: (rosterCount ?? 0) > 0, title: 'MyCTSavings roster',
    detail: (rosterCount ?? 0) > 0 ? `${rosterCount} entries.`
      : 'Empty, so the MyCTSavings checks cannot run. (The employer-portal export can load it once a sample is in hand.)',
    href: '/payroll/setup#myctsavings' });

  return items;
}
