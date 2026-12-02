/**
 * Which Rent Manager eviction stage a case's court record belongs to, with the dates that go
 * on the eviction. Pure (no Rent Manager), so it is tested (scripts/test-collections.mts).
 *
 * Each list is tried in order, by part of the stage's name, in the case's own location. Most
 * locations have the nine stages (Notice To Quit, Summons & Complaint, Filed for Default
 * Judgement, Court, Stipulation, Filed Non Compliance, Obtained Judgement, Filed for Execution,
 * Obtained Execution); Tucker Pond and Marshall/Orange/… have only Notice, Court and Post Court
 * (read Nov 2026), so every list ends in one of those. Until Nov 2026 those two locations could
 * not be moved at all, and no location was ever moved to Filed for Execution.
 */
export function escalation(c: { sent_attorney_on?: string | null; docket_no?: string | null; court?: Record<string, any> | null }):
  { stage: string[] | null; date: string | null; fields: Record<string, unknown> } {
  const ct = c.court ?? {};
  const yes = (v: any) => String(v ?? '').toLowerCase() === 'yes';
  const fields: Record<string, unknown> = {};
  if (c.sent_attorney_on) fields.DateSentToAttorney = c.sent_attorney_on;
  if (ct.filed_on) fields.EvictionFiledDate = ct.filed_on;
  if (ct.court_on) fields.CourtDate = ct.court_on;
  if (ct.execution_on) fields.WritDate = ct.execution_on;
  if (ct.eviction_on) fields.LockoutDate = ct.eviction_on;
  if (c.docket_no) fields.CaseNumber = c.docket_no;
  if (ct.execution_on) return { stage: ['obtained execution', 'post court'], date: ct.execution_on, fields };
  if (ct.execution_filed_on) return { stage: ['filed for execution', 'post court'], date: ct.execution_filed_on, fields };
  if (ct.noncompliance_on) return { stage: ['non compliance', 'post court'], date: ct.noncompliance_on, fields };
  if (ct.judgment_on) return { stage: yes(ct.stipulation) ? ['stipulation', 'court'] : ['obtained judgement', 'judgement', 'judgment', 'court'], date: ct.judgment_on, fields };
  if (ct.court_on) return { stage: yes(ct.appeared) ? ['court'] : ['default', 'court'], date: ct.court_on, fields };
  // A default the court denied stays at the default stage until it is re-filed.
  if (ct.default_denied_on) return { stage: ['default', 'court'], date: ct.default_denied_on, fields };
  if (ct.filed_on) return { stage: ['summons', 'court'], date: ct.filed_on, fields };
  return { stage: null, date: null, fields };
}

/** The Notice To Quit stage's names, in every location (Tucker Pond and Marshall/Orange/… call it "Notice"). */
export const NTQ_STAGE = ['notice to quit', 'ntq', 'notice'];

/**
 * A late fee the tenant's payment was applied to stays (a person decides); one with nothing on
 * it, or only prepaid credit Rent Manager applied by itself, goes.
 */
export function keepsLateFee(x: { AmountAllocated?: any; Allocations?: any[] }): boolean {
  if (!(Number(x.AmountAllocated ?? 0) > 0)) return false;
  const allocs = ((x.Allocations ?? []) as any[]).filter((a) => Number(a?.Amount ?? 0) !== 0);
  if (!allocs.length) return true; // allocated, but Rent Manager did not say by what: leave it
  return allocs.some((a) => String(a.AllocationType ?? '') !== 'PrepayAllocation');
}


/** One file on the tenant's history, as the model read it for the attorney's email. */
export type LeaseReading = { id: number; date: string; name: string;
  kind: 'lease' | 'renewal' | 'other'; signed: boolean; start: string | null; end: string | null; summary: string };

/**
 * Which files go to the attorney as the lease (owner, Nov 2026). The files are gone through from
 * the newest back until a signed lease is found. A lease still running is enough on its own; one
 * that has ended goes with the renewals after it. With no lease on the history, the renewals go
 * alone; with neither, nothing does, and the email can say that Nova has no lease for the tenant.
 * Pure (tested in scripts/test-collections.mts).
 */
export function pickLeaseFiles(readings: LeaseReading[], today: string):
  { ids: number[]; status: 'lease' | 'lease_renewals' | 'renewals' | 'none'; text: string } {
  const newest = [...readings].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const leaseAt = newest.findIndex((r) => r.kind === 'lease' && r.signed);
  const renewalsOf = (list: LeaseReading[]) => list.filter((r) => r.kind === 'renewal' && r.signed);
  if (leaseAt >= 0) {
    const lease = newest[leaseAt];
    const active = !lease.end || lease.end >= today;
    const later = renewalsOf(newest.slice(0, leaseAt)).reverse();
    if (active || !later.length) {
      return { ids: [lease.id], status: 'lease', text: active ? `The signed lease (${lease.name}) is still running${lease.end ? ` to ${lease.end}` : ''}.`
        : `The signed lease (${lease.name}) ended ${lease.end}; no renewal after it was found.` };
    }
    return { ids: [lease.id, ...later.map((r) => r.id)], status: 'lease_renewals',
      text: `The signed lease (${lease.name}) ended ${lease.end}; the ${later.length} renewal${later.length === 1 ? '' : 's'} after it go with it.` };
  }
  const renewals = renewalsOf(newest).reverse();
  if (renewals.length) return { ids: renewals.map((r) => r.id), status: 'renewals', text: `No signed lease on the tenant’s history; the ${renewals.length} signed renewal${renewals.length === 1 ? '' : 's'} go instead.` };
  return { ids: [], status: 'none', text: 'No signed lease or renewal was found on the tenant’s history in Rent Manager.' };
}

/**
 * The lease files to send the attorney: the newest signed lease and every renewal since it
 * ("Latest signed lease + signed renewals"). Files are sorted likeliest first, newest first.
 */
export function leaseFilesFor<F extends { name: string; note: string; date: string }>(files: F[]): F[] {
  const isLease = (f: F) => /lease/i.test(`${f.name} ${f.note}`) && !/renew/i.test(`${f.name} ${f.note}`);
  const isRenewal = (f: F) => /renew/i.test(`${f.name} ${f.note}`);
  const lease = [...files].filter(isLease).sort((a, b) => b.date.localeCompare(a.date))[0];
  const renewals = files.filter((f) => isRenewal(f) && (!lease || f.date >= lease.date));
  return [...(lease ? [lease] : []), ...renewals].slice(0, 5);
}

