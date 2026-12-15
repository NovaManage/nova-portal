/**
 * Who Payroll emails: whoever holds the job on Permissions › Jobs (lib/permissions/jobs.ts).
 *
 * Payroll used to send the exception reviewer's email to payroll_settings.review_email and the approver's
 * link to tovi_email / tovi_name, so changing a job's holder changed nothing (consistency plan B2). The
 * job is now the answer; the old setting is used only while nobody holds the job, and Payroll setup says
 * so. The stored `tovi_*` keys are data and keep their names.
 *
 * The holders come from public.payroll_job_holders() (scripts/sql/2027-01-26-payroll-job-holders.sql):
 * job_assignments and people's emails are not every payroll user's to read, so the database hands back
 * only the payroll jobs, and only to someone who can see a payroll page or the server's own client.
 */

export type PayrollJob = 'exception_reviewer' | 'run_preparer' | 'approver' | 'overseer';

/** Who a payroll email goes to, and where that came from: the job, the old setting, or nobody. */
export type Recipient = { email: string | null; name: string | null; from: 'job' | 'setting' | 'none' };

type Holder = { job_key: string; email: string | null; name: string | null };

/** The job's holder when there is one; else the old setting; else nobody. Pure, so it is tested. */
export function pickRecipient(holder: { email?: string | null; name?: string | null } | null | undefined,
  settingEmail: unknown, settingName: unknown = null): Recipient {
  const email = String(holder?.email ?? '').trim();
  if (email) return { email, name: String(holder?.name ?? '').trim() || null, from: 'job' };
  const old = String(settingEmail ?? '').trim();
  if (old) return { email: old, name: String(settingName ?? '').trim() || null, from: 'setting' };
  return { email: null, name: null, from: 'none' };
}

/** Every payroll job's holder, by job. An error reads as nobody, so the old setting still answers. */
export async function payrollJobHolders(db: any): Promise<Map<string, Holder>> {
  try {
    const { data, error } = await db.rpc('payroll_job_holders');
    if (error) return new Map();
    return new Map(((data ?? []) as Holder[]).map((h) => [h.job_key, h]));
  } catch {
    return new Map();
  }
}

const settingsOf = async (db: any, keys: string[]) => {
  const { data } = await db.from('payroll_settings').select('key, value').in('key', keys);
  return (k: string) => ((data ?? []) as any[]).find((x) => x.key === k)?.value ?? null;
};

/** The exception reviewer: the job, else payroll_settings.review_email. */
export async function reviewerRecipient(db: any): Promise<Recipient> {
  const [holders, setting] = await Promise.all([payrollJobHolders(db), settingsOf(db, ['review_email'])]);
  return pickRecipient(holders.get('exception_reviewer'), setting('review_email'));
}

/** The approver: the job, else payroll_settings.tovi_email / tovi_name. */
export async function approverRecipient(db: any): Promise<Recipient> {
  const [holders, setting] = await Promise.all([payrollJobHolders(db), settingsOf(db, ['tovi_email', 'tovi_name'])]);
  return pickRecipient(holders.get('approver'), setting('tovi_email'), setting('tovi_name'));
}
