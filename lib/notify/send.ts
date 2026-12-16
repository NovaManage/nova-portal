/**
 * One way to send the portal's own notices (portal consistency sweep B6, Dec 15 2026;
 * docs/portal-consistency-plan.md):
 *
 *   - `recipients(db, jobKey)`: who holds a job on Permissions › Jobs (lib/permissions/jobs.ts), as email
 *     addresses: an active person's own address, else the outside address typed for the job. Never a
 *     fixed address, and never someone switched off.
 *   - `sendOnce(db, key, to, send)`: sends a notice to each address at most once for `key`. It claims
 *     first (notify_sent), then sends, and gives the claim back when that send fails, so the next try
 *     sends it (Payroll's payroll_notifications_sent is the model; Collections' once() sent first and
 *     recorded after, so two runs together could both send).
 *
 * Server only: `db` is the service-role client, which the caller has already guarded (the scheduler's
 * secret, or a permission check).
 */
import { isEmail } from '@/lib/notify/address';
import { JOB_KEYS } from '@/lib/permissions/jobs';

export type Recipients = { to: string[]; error: string | null };

export async function recipients(db: any, jobKey: string): Promise<Recipients> {
  if (!JOB_KEYS.includes(jobKey)) return { to: [], error: `There is no job called ${jobKey}.` };
  const { data, error } = await db.from('job_assignments').select('external_email, profiles:profile_id(email, active)').eq('job_key', jobKey);
  if (error) return { to: [], error: `Who holds the job could not be read: ${error.message}` };
  const seen = new Set<string>();
  const to: string[] = [];
  for (const r of (data ?? []) as Array<{ external_email: string | null; profiles: { email: string | null; active: boolean | null } | null }>) {
    const a = (r.profiles?.active ? r.profiles.email : null) ?? r.external_email;
    if (!a || !isEmail(a) || seen.has(a.toLowerCase())) continue;
    seen.add(a.toLowerCase());
    to.push(a.trim());
  }
  return { to, error: null };
}

export type SendOnce = { sent: string[]; already: string[]; failed: Array<{ to: string; error: string }> };

/**
 * Sends to each address once for `key` (a notice and its occasion: "security-check:2026-12-14T12:15:00Z").
 * An address already claimed for the key is skipped; a failed send gives its claim back. Never throws.
 */
export async function sendOnce(db: any, key: string, to: string[], send: (address: string) => Promise<void>): Promise<SendOnce> {
  const out: SendOnce = { sent: [], already: [], failed: [] };
  for (const address of to) {
    const { error: claimError } = await db.from('notify_sent').insert({ key, address });
    if (claimError) {
      // 23505: claimed already (sent, or being sent by another run). Anything else: not recordable, so not sent.
      if (claimError.code === '23505') out.already.push(address);
      else out.failed.push({ to: address, error: `Could not record the send: ${claimError.message}` });
      continue;
    }
    try {
      await send(address);
      out.sent.push(address);
    } catch (e: any) {
      out.failed.push({ to: address, error: String(e?.message ?? e).slice(0, 300) });
      try { await db.from('notify_sent').delete().eq('key', key).eq('address', address); } catch { /* best effort: the next run says it was claimed */ }
    }
  }
  return out;
}
