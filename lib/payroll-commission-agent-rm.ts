/**
 * Reads, from Rent Manager, what the agent paid by check was already paid for: the lines on Commission
 * Expense (GL 5003) of every check to the agent, and of any bill not paid yet, in the one location their
 * vendor record is in. GET only, through the shared login. Server only.
 */
import { withRm } from '@/lib/rm-client';
import { addDays } from '@/lib/payroll-commission-rm';
import { agentPayments, type AgentPayment, type AgentSetting } from '@/lib/payroll-commission-agent';

/** How far back a payment is looked for: a tenancy paid before that is not one they would list now. */
const YEARS = 2;

export async function readAgentPayments(who: AgentSetting, period: { startsOn: string }): Promise<AgentPayment[]> {
  const since = addDays(period.startsOn, -365 * YEARS);
  return withRm(async (rm) => {
    const gl = (await rm.getAll('GLAccounts', who.locationId, { filters: 'Reference,eq,5003', fields: 'GLAccountID,Reference' }))[0] as any;
    if (!gl) throw new Error(`${who.locationName} has no account 5003 (Commission Expense)`);
    const filters = `AccountID,eq,${who.vendorId};AccountType,eq,Vendor;TransactionDate,ge,${since}`;
    const checks = await rm.getAll('Checks', who.locationId, { filters,
      fields: 'ID,Reference,TransactionDate,IsReversed,CheckDetails', embeds: 'CheckDetails' });
    const bills = await rm.getAll('Bills', who.locationId, { filters,
      fields: 'ID,Reference,TransactionDate,Amount,AmountAllocated,BillDetails', embeds: 'BillDetails' });
    return agentPayments(checks, bills, Number(gl.GLAccountID));
  }, { patient: true });
}

/** The vendor's name in that location, or null when it has none by that number. */
export async function readAgentVendor(locationId: number, vendorId: number): Promise<string | null> {
  return withRm(async (rm) => {
    const v = (await rm.getAll('Vendors', locationId, { filters: `VendorID,eq,${vendorId}`, fields: 'VendorID,Name' }))[0] as any;
    return v ? String(v.Name ?? '').trim() || `Vendor ${vendorId}` : null;
  }, { waitMs: 20_000 });
}
