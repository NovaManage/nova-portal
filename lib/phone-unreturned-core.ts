/**
 * Callers nobody has got back to, for the daily email to whoever holds the "Unreturned callers" job (owner,
 * Jan 1 2027: portal code, not a Claude session). Sent only when somebody is waiting, so it is read when it
 * comes. Pure, tested in scripts/test-phone-unreturned.mts.
 */

/** One caller's time in one queue, and one call we made, as Telebroad lists them. */
export type QueueVisit = { callId: string; time: string; from: string; fromName?: string | null; groupId: number | string; groupType?: string; status: string; waitSec?: number | null; inGroupSec?: number | null };
export type OutCall = { time: string; to?: string | null; dialled?: string | null; status: string };
export type Waiting = { phone: string; name: string; calls: string[]; tried: string[]; queues: string[]; reached: string | null; lastCallId: string };

/** Hanging up sooner than this is not waiting for an answer. */
export const WAITED_SEC = 15;
export const digits10 = (v: unknown) => { const d = String(v ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? d : ''; };
const at = (t: string) => Date.parse(t);

/**
 * Who is waiting: two or more unanswered calls in the window, at least one of them today, and the newest after
 * the last time they reached a person (a queue someone picked up, or a call of ours they answered).
 */
export function waitingCallers(visits: QueueVisit[], outgoing: OutCall[], o: { today: string; own: string[]; day: (t: string) => string; queues: Record<string, string> }): Waiting[] {
  const own = new Set(o.own.map(digits10));
  const byCall = new Map<string, QueueVisit[]>();
  for (const v of visits) {
    if (v.groupType && v.groupType !== 'queue') continue;
    const p = digits10(v.from);
    if (!p || own.has(p)) continue;
    byCall.set(v.callId, [...(byCall.get(v.callId) ?? []), v]);
  }
  type Person = { name: string; missed: Array<{ id: string; time: string; queues: string[] }>; reached: string | null };
  const people = new Map<string, Person>();
  const person = (p: string) => { const x = people.get(p) ?? { name: '', missed: [], reached: null }; people.set(p, x); return x; };
  const later = (a: string | null, b: string) => (a && at(a) >= at(b) ? a : b);
  for (const [id, legs] of byCall) {
    const first = [...legs].sort((a, b) => at(a.time) - at(b.time));
    const who = person(digits10(first[0].from));
    const name = first.map((l) => String(l.fromName ?? '').trim()).find((n) => n && !/wireless|unknown|unavailable|anonymous/i.test(n) && !/^\+?\d+$/.test(n));
    if (name) who.name = name;
    const answered = legs.find((l) => /^answered/i.test(l.status));
    if (answered) { who.reached = later(who.reached, answered.time); continue; }
    if (Math.max(...legs.map((l) => Number(l.waitSec ?? l.inGroupSec ?? 0))) < WAITED_SEC) continue;
    who.missed.push({ id, time: first[0].time, queues: first.map((l) => o.queues[String(l.groupId)] ?? '').filter(Boolean) });
  }
  for (const c of outgoing) {
    const p = digits10(c.to) || digits10(c.dialled);
    if (p && /^answered/i.test(c.status) && people.has(p)) { const who = person(p); who.reached = later(who.reached, c.time); }
  }
  const out: Waiting[] = [];
  for (const [phone, x] of people) {
    const missed = x.missed.sort((a, b) => at(a.time) - at(b.time)), last = missed[missed.length - 1];
    if (missed.length < 2 || !missed.some((m) => o.day(m.time) === o.today)) continue;
    if (x.reached && at(x.reached) >= at(last.time)) continue;
    const tried = outgoing.filter((c) => (digits10(c.to) || digits10(c.dialled)) === phone && !/^answered/i.test(c.status)).map((c) => c.time);
    out.push({ phone, name: x.name, calls: missed.map((m) => m.time), tried, queues: [...new Set(missed.flatMap((m) => m.queues))], reached: x.reached, lastCallId: last.id });
  }
  return out.sort((a, b) => b.calls.length - a.calls.length || at(b.calls[b.calls.length - 1]) - at(a.calls[a.calls.length - 1]));
}

/** Told once for their newest call: listed again only after another unanswered one. */
export const callerKey = (w: Waiting) => `unreturned-caller:${w.phone}:${w.lastCallId}`;

/** A queue that answered fewer than half of 8 or more calls today: the numbers only, no judgment. */
export function slowQueues(visits: QueueVisit[], o: { today: string; day: (t: string) => string; queues: Record<string, string>; shown: string[] }) {
  return o.shown.map((id) => {
    const mine = visits.filter((v) => String(v.groupId) === id && o.day(v.time) === o.today);
    const answered = mine.filter((v) => /^answered/i.test(v.status)).length;
    const total = answered + mine.filter((v) => !/^answered/i.test(v.status) && Number(v.waitSec ?? v.inGroupSec ?? 0) >= WAITED_SEC).length;
    return { queue: o.queues[id] ?? id, answered, total };
  }).filter((q) => q.total >= 8 && q.answered * 2 < q.total);
}

const utc = (d: string) => new Date(`${d}T12:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Days the office is closed: the weekend and the holidays kept in phone_settings. */
export const isClosed = (day: string, holidays: string[]) => [0, 6].includes(utc(day).getUTCDay()) || holidays.includes(day);
export function businessDayBefore(day: string, holidays: string[]): string {
  const d = utc(day);
  do d.setUTCDate(d.getUTCDate() - 1); while (isClosed(iso(d), holidays));
  return iso(d);
}
