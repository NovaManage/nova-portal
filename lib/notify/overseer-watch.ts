/**
 * Anything that goes wrong is emailed to the Overseer (owner, Dec 22 2026: "as a general rule all things that
 * go wrong need an email to the main overseer"). Until then a job could fail every morning for a week and
 * nobody hear of it: the scheduler kept the failure in public.cron_calls and nothing read it.
 *
 * Every half hour /api/cron/overseer-watch looks at what went wrong since the last look:
 *   - every scheduled job that failed, in any module: its call answered with an error, was refused, or
 *     gave no answer (public.cron_calls, kept by cron_call for every job on its list);
 *   - every Compliance read that failed, every difference from AppWork its check found, and the check
 *     itself not running (compliance_runs): a read can finish and still find the portal off AppWork;
 *   - every Compliance read that took over four minutes, before one reaches the server's five-minute limit
 *     (owner, Dec 24 2026).
 * and emails the Overseer (recipients('overseer'), Permissions › Jobs; never a fixed address) one email
 * listing what is new. Each thing is told once: its key is claimed in notify_sent before the email goes,
 * and given back if the email fails, so the next look sends it. The same difference from AppWork, still
 * there at the next read, is not told again; a new one is.
 *
 * `troubleFrom` and `describeTrouble` are pure (the tests run them as they are); `lookForTrouble` reads
 * and sends.
 */
import { fmtDateTime, plural } from '@/components/ui/format';
import { recipients } from '@/lib/notify/send';

/** One thing that went wrong. `key` says what it is once and for all: told once per key. */
export type Trouble = { key: string; area: string; at: string; what: string };

export type CronCallRow = { id: number; path: string; called_at: string; status_code: number | null; error_msg: string | null; settled_at: string | null };
export type ComplianceRunRow = { id: number | string; trigger: string; status: string; started_at: string; finished_at: string | null; error: string | null; counts: any };

/** The jobs on cron_call's list, as people know them. A path not here is named by its last part. */
export const JOB_NAMES: Record<string, { area: string; name: string }> = {
  '/api/cron/renewal-reminders': { area: 'Insurance', name: 'The renewal reminders' },
  '/api/cron/fingercheck-pull': { area: 'Payroll', name: 'The Fingercheck time-card read' },
  '/api/cron/payroll-watch': { area: 'Payroll', name: 'The payroll watcher' },
  '/api/cron/collections': { area: 'Collections', name: 'The Collections morning' },
  '/api/cron/collections-import': { area: 'Collections', name: 'The Collections import' },
  '/api/cron/collections-dashboard': { area: 'Collections', name: 'The Collections Dashboard morning run' },
  '/api/cron/collections-stipulations': { area: 'Collections', name: 'The stipulations check' },
  '/api/cron/compliance': { area: 'Compliance', name: 'The Compliance morning read' },
  '/api/cron/compliance-daytime': { area: 'Compliance', name: 'The Compliance daytime read' },
  '/api/cron/move-out-report': { area: 'Compliance', name: 'The monthly move-out report' },
  '/api/cron/make-ready': { area: 'Compliance', name: 'The make-ready board read' },
  '/api/cron/rm-properties': { area: 'Administration', name: 'The Rent Manager properties read' },
  '/api/cron/security-check': { area: 'Administration', name: 'The weekly security check' },
  '/api/cron/leasing-inbox': { area: 'Leasing', name: 'The leasing inbox read' },
  '/api/cron/leasing-units': { area: 'Leasing', name: 'The leasing units read' },
  '/api/cron/leasing-sync': { area: 'Leasing', name: 'The leasing sync' },
  '/api/cron/inventory-weekly': { area: 'Inventory', name: 'The weekly Inventory run' },
  '/api/cron/inventory-watch': { area: 'Inventory', name: 'The Inventory watcher' },
  '/api/cron/phone-unreturned': { area: 'Phones', name: 'The unreturned callers email' },
  '/api/cron/phone-directory': { area: 'Phones', name: 'The accounts the phone receptionist reads' },
  '/api/cron/phone-watch': { area: 'Phones', name: 'The phone watcher (after-hours repairs, All PM voicemail)' },
  '/api/cron/overseer-watch': { area: 'Administration', name: 'This watcher' },
};

const jobOf = (path: string) => JOB_NAMES[path] ?? { area: 'Portal', name: `The scheduled job ${path.split('/').pop()}` };

/** What happened to a call, in plain words; null when it worked or has no answer yet. */
export function callFailure(c: CronCallRow): string | null {
  if (!c.settled_at) return null;   // still in flight: says nothing either way
  if (c.status_code != null && c.status_code >= 200 && c.status_code < 300) return null;
  const timeout = /Timeout of (\d+) ms/i.exec(c.error_msg ?? '');
  if (timeout) return `gave no answer within ${Math.round(Number(timeout[1]) / 1000)} seconds, so whether it finished is not known`;
  if (c.status_code === 401 || c.status_code === 403) return 'was refused: the scheduler’s key does not match the portal’s (CRON_SECRET)';
  if (c.status_code === 404) return 'was not found: the portal has no such job at that address';
  if (c.status_code != null && c.status_code >= 300 && c.status_code < 400) return 'was sent elsewhere: the portal’s address has moved';
  if (c.status_code != null && c.status_code >= 500) return 'ran and failed';
  if (c.status_code != null) return `was answered ${c.status_code}`;
  if (c.error_msg) return `could not reach the portal (${c.error_msg.slice(0, 160)})`;
  return 'got no answer';
}

const counts = (c: any) => `${c?.open ?? 0} open, ${c?.completed ?? 0} completed, ${c?.cancelled ?? 0} cancelled`;

/** A Compliance read longer than this is told: the server stops one at five minutes. */
export const SLOW_READ_SECONDS = 4 * 60;
const minSec = (s: number) => `${Math.floor(s / 60)} min ${s % 60} sec`;

/** Everything wrong in these rows, each with its key. Pure. */
export function troubleFrom(calls: CronCallRow[], runs: ComplianceRunRow[]): Trouble[] {
  const out: Trouble[] = [];
  for (const c of calls) {
    const why = callFailure(c);
    if (!why) continue;
    const job = jobOf(c.path);
    out.push({ key: `call:${c.id}`, area: job.area, at: c.called_at, what: `${job.name} (${fmtDateTime(c.called_at)}) ${why}.` });
  }
  for (const r of runs) {
    const read = r.trigger === 'schedule' ? 'The Compliance morning read' : r.trigger === 'daytime' ? 'The Compliance daytime read' : 'A Compliance refresh';
    if (r.status === 'failed') {
      out.push({ key: `compliance-run:${r.id}`, area: 'Compliance', at: r.started_at,
        what: `${read} (${fmtDateTime(r.started_at)}) failed: ${String(r.error ?? 'no reason was given').slice(0, 400)}` });
      continue;
    }
    if (r.status !== 'done') continue;
    // The whole job where it was timed (the morning's goes on to the make-ready board and Violations), else the read.
    const took = Math.max(Number(r.counts?.seconds) || 0, Number(r.counts?.job_seconds) || 0);
    if (took > SLOW_READ_SECONDS) {
      out.push({ key: `slow-read:${r.id}`, area: 'Compliance', at: r.started_at,
        what: `${read} (${fmtDateTime(r.started_at)}) finished, but took ${minSec(took)}. The server stops it at 5 minutes, so it needs to be made faster before it gets there.` });
    }
    const check = r.counts?.aw_check;
    if (!check) continue;
    if (check.error) {
      out.push({ key: `aw-check-error:${r.id}`, area: 'Compliance', at: r.started_at,
        what: `The check against AppWork could not run (${fmtDateTime(r.started_at)}): ${String(check.error).slice(0, 300)}` });
    }
    if (check.board?.error) {
      out.push({ key: `aw-board-error:${r.id}`, area: 'Compliance', at: r.started_at,
        what: `The make-ready units could not be checked against AppWork (${fmtDateTime(r.started_at)}): ${String(check.board.error).slice(0, 300)}` });
    }
    for (const d of (check.board?.differences ?? []) as any[]) {
      out.push({ key: `aw-unit:${d.property}:${d.unit}:${d.what}`, area: 'Compliance', at: r.started_at,
        what: `Make-ready ${d.unit}${d.property ? `, ${d.property}` : ''} doesn't match AppWork: ${d.what} (read ${fmtDateTime(r.started_at)}).` });
    }
    for (const l of (check.mismatches ?? []) as any[]) {
      const kind = l.kind === 'orders' ? 'work orders' : 'move-out inspections';
      // The same difference (same property, same counts on both sides) is told once, however many reads find it.
      out.push({ key: `aw-diff:${l.propertyId}:${l.kind}:${counts(l.appwork)}|${counts(l.portal)}`, area: 'Compliance', at: r.started_at,
        what: `${l.property}: ${kind} don't match AppWork. AppWork has ${counts(l.appwork)}; the portal has ${counts(l.portal)} (read ${fmtDateTime(r.started_at)}).` });
    }
  }
  /* A failed Compliance read is told once, with its reason: the scheduler's own record of the same call
     ("ran and failed", within five minutes before the read started) adds nothing. */
  const readStarts = out.filter((t) => t.key.startsWith('compliance-run:')).map((t) => Date.parse(t.at));
  const sameRead = (t: Trouble) => t.key.startsWith('call:') && t.area === 'Compliance'
    && /Compliance (morning|daytime) read/.test(t.what) && readStarts.some((r) => r - Date.parse(t.at) >= 0 && r - Date.parse(t.at) <= 5 * 60_000);
  // Oldest first, each key once.
  const seen = new Set<string>();
  return out.filter((t) => !sameRead(t)).sort((a, b) => a.at.localeCompare(b.at)).filter((t) => (seen.has(t.key) ? false : (seen.add(t.key), true)));
}

export type TroubleNotice = { subject: string; heading: string; intro: string; groups: { title: string; lines: string[] }[] };

/** The email for these things, grouped by part of the portal. Pure. */
export function describeTrouble(items: Trouble[]): TroubleNotice {
  const areas = [...new Set(items.map((t) => t.area))];
  const first = areas.length === 1 ? areas[0] : `${areas.length} parts of the portal`;
  return {
    subject: `Portal: ${plural(items.length, 'thing')} went wrong (${areas.join(', ')})`,
    heading: `${plural(items.length, 'thing')} went wrong`,
    intro: `The portal found the following since it last looked, in ${first}. Each is told once; one still wrong later is not told again unless it changes.`,
    groups: areas.map((a) => ({ title: a, lines: items.filter((t) => t.area === a).map((t) => t.what) })),
  };
}

/** How far back each look reads. Looks run every half hour; two hours leaves room for a missed one. */
export const LOOK_BACK_HOURS = 2;

export type LookResult = { found: number; told: number; to: string[]; notice: TroubleNotice | null; why?: string; failed?: string[] };

/**
 * Reads what went wrong in the last LOOK_BACK_HOURS, keeps what is not told yet, and (unless `send` is false)
 * emails it to the Overseer. Never throws: a failure to look is said in `why`.
 */
export async function lookForTrouble(db: any, opts: {
  send: boolean;
  mail: (to: string, notice: TroubleNotice) => Promise<void>;
  now?: Date;
}): Promise<LookResult> {
  try {
    const since = new Date((opts.now ?? new Date()).getTime() - LOOK_BACK_HOURS * 3600_000).toISOString();
    const [{ data: calls, error: e1 }, { data: runs, error: e2 }] = await Promise.all([
      db.from('cron_calls').select('id, path, called_at, status_code, error_msg, settled_at').gte('called_at', since).not('settled_at', 'is', null).order('called_at'),
      db.from('compliance_runs').select('id, trigger, status, started_at, finished_at, error, counts').gte('started_at', since).in('status', ['done', 'failed']).order('started_at'),
    ]);
    if (e1 || e2) return { found: 0, told: 0, to: [], notice: null, why: `What went wrong could not be read: ${(e1 ?? e2).message}` };
    const all = troubleFrom(calls ?? [], runs ?? []);
    if (!all.length) return { found: 0, told: 0, to: [], notice: null, why: 'Nothing went wrong.' };

    const who = await recipients(db, 'overseer');
    if (who.error || !who.to.length) return { found: all.length, told: 0, to: [], notice: describeTrouble(all), why: who.error ?? 'Nobody holds the Overseer job.' };

    // What each Overseer has been told already (keys claimed in notify_sent).
    const keys = all.map((t) => `overseer:${t.key}`);
    const { data: sent, error: e3 } = await db.from('notify_sent').select('key, address').in('key', keys);
    if (e3) return { found: all.length, told: 0, to: who.to, notice: null, why: `What was told already could not be read: ${e3.message}` };
    const told = new Set((sent ?? []).map((s: any) => `${s.key}|${String(s.address).toLowerCase()}`));

    let count = 0; const failed: string[] = []; let last: TroubleNotice | null = null;
    for (const address of who.to) {
      const fresh = all.filter((t) => !told.has(`overseer:${t.key}|${address.toLowerCase()}`));
      if (!fresh.length) continue;
      const notice = describeTrouble(fresh);
      last = notice;
      if (!opts.send) continue;
      // Claim first, so two looks at once can't both send; give the claims back if the email fails.
      const rows = fresh.map((t) => ({ key: `overseer:${t.key}`, address }));
      const { data: claimed, error: claimError } = await db.from('notify_sent').upsert(rows, { onConflict: 'key,address', ignoreDuplicates: true }).select('key');
      if (claimError) { failed.push(`${address}: could not record the send (${claimError.message})`); continue; }
      const mine = new Set((claimed ?? []).map((c: any) => c.key));
      const ours = fresh.filter((t) => mine.has(`overseer:${t.key}`));
      if (!ours.length) continue;
      try {
        await opts.mail(address, describeTrouble(ours));
        count++;
      } catch (e: any) {
        failed.push(`${address}: ${String(e?.message ?? e).slice(0, 200)}`);
        await db.from('notify_sent').delete().eq('address', address).in('key', ours.map((t) => `overseer:${t.key}`));
      }
    }
    return { found: all.length, told: count, to: who.to, notice: last, ...(failed.length ? { failed } : {}), ...(!last ? { why: 'All of it was told already.' } : {}) };
  } catch (e: any) {
    return { found: 0, told: 0, to: [], notice: null, why: String(e?.message ?? e) };
  }
}
