/**
 * Reads Telebroad for the callers nobody has got back to and emails them, once a working day (owner, Jan 1 2027;
 * the rules are in lib/phone-unreturned-core). Who gets it is the "Unreturned callers" job on Permissions › Jobs;
 * which queues count, our own numbers and the closed days are the phone_settings row. Server only: `db` is the
 * service-role client, which the route has guarded with the scheduler's secret.
 */
import { tb } from '@/lib/telebroad';
import { dtf, todayNY } from '@/lib/dates';
import { recipients, sendOnce } from '@/lib/notify/send';
import { businessDayBefore, callerKey, isClosed, slowQueues, waitingCallers, type OutCall, type QueueVisit, type Waiting } from '@/lib/phone-unreturned-core';

const TZ = 'America/New_York';
const dayOf = (t: string) => todayNY(new Date(t));

/** Every row of a Telebroad list. One that comes back short is an error, never a shorter list of people waiting. */
async function allRows<T>(args: Record<string, unknown>, field: 'groupSessions' | 'calls'): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; offset < 5000;) {
    const r = await tb<any>('query_calls', { ...args, limit: 100, offset, timeZone: TZ, sort: 'time', sortDirection: 'asc' });
    const rows = (r?.[field] ?? []) as T[];
    out.push(...rows);
    offset += rows.length;
    if (!rows.length || offset >= Number(r?.total ?? 0)) {
      if (out.length < Number(r?.total ?? 0)) break;
      return out;
    }
  }
  throw new Error('Telebroad’s list of calls came back incomplete, so nobody was emailed.');
}

export type Unreturned = { skipped?: string; waiting: number; sent: string[]; failed: string[]; people?: Waiting[] };

export async function emailUnreturned(db: any, o: { send: boolean; day?: string; mail: (to: string, people: Waiting[], slow: ReturnType<typeof slowQueues>, today: string) => Promise<void> }): Promise<Unreturned> {
  const out: Unreturned = { waiting: 0, sent: [], failed: [] };
  const today = o.day ?? todayNY();
  const { data: s, error } = await db.from('phone_settings').select('queue_names, watched_queues, own_numbers, holidays').eq('id', true).maybeSingle();
  if (error || !s) throw new Error(`The phone settings could not be read: ${error?.message ?? 'there is no row'}`);
  const holidays = (s.holidays ?? []) as string[], queues = (s.queue_names ?? {}) as Record<string, string>;
  if (isClosed(today, holidays)) return { ...out, skipped: 'The office is closed today.' };
  const range = { start: businessDayBefore(today, holidays), end: today };
  const [visits, outgoing] = await Promise.all([
    allRows<QueueVisit>({ ...range, listType: 'groups' }, 'groupSessions'),
    allRows<OutCall>({ ...range, direction: 'outgoing' }, 'calls'),
  ]);
  let people = waitingCallers(visits, outgoing, { today, own: s.own_numbers ?? [], day: dayOf, queues });
  if (people.length) {
    const { data: told, error: e } = await db.from('notify_sent').select('key').in('key', people.map(callerKey));
    if (e) throw new Error(`Who was listed already could not be read: ${e.message}`);
    const had = new Set((told ?? []).map((x: any) => x.key));
    people = people.filter((p) => !had.has(callerKey(p)));
  }
  out.waiting = people.length;
  if (!o.send) return { ...out, people };
  if (!people.length) return out;
  const who = await recipients(db, 'unreturned_callers');
  if (who.error || !who.to.length) throw new Error(who.error ?? 'Nobody holds the “Unreturned callers” job (Permissions › Jobs), so nobody was emailed.');
  const slow = slowQueues(visits, { today, day: dayOf, queues, shown: s.watched_queues ?? [] });
  const r = await sendOnce(db, `unreturned:${today}`, who.to, (to) => o.mail(to, people, slow, today));
  out.sent = r.sent;
  out.failed = r.failed.map((f) => f.error);
  if (r.sent.length) {
    const { error: e } = await db.from('notify_sent').upsert(people.map((p) => ({ key: callerKey(p), address: 'listed' })), { onConflict: 'key,address', ignoreDuplicates: true });
    if (e) out.failed.push(`Who was listed could not be kept: ${e.message}`);
  }
  return out;
}

/** The hour in New York, 0 to 23. */
export const hourNY = () => Number(dtf('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
