/**
 * Leasing: a showing of several units (owner, Dec 14 2026: "the option to add more units to the showing, for when a
 * lead wants to see more than one unit, and the time should be adjusted to match the amount of units, and it should
 * flag if the user is trying to add two units that are far from each other as not recommended ... it should suggest a
 * different agent that is in that area or a different date").
 *
 * The units are seen in the order they are listed. The showing lasts the time at each unit times the number of units,
 * plus the time between units, which the person chooses, from none to an hour (owner, Dec 14 2026: "I don't want so
 * much time in between showings, give the user the option to choose the time between"). The drive is still estimated,
 * to flag units too far apart and to say when the time chosen is shorter than the drive. The drive is estimated from where each building is (leasing_places, located from
 * Rent Manager's addresses): straight-line miles times 1.3 for the roads, at 25 mph in town, plus 5 minutes to park.
 * Units in one building, or in buildings a short walk apart, add a few minutes' walk instead. Pure, so it is tested
 * (scripts/test-leasing-route.mts).
 */
import { milesBetween } from '@/lib/leasing-places-core';

export type Stop = { id: string; name: string; property_id: string; property_name?: string | null; place_id?: string | null; lat?: number | null; lng?: number | null };
export type Leg = { from: Stop; to: Stop; miles: number | null; minutes: number; far: boolean };
export type Plan = { units: number; perUnit: number; gap: number | null; travel: number; drive: number; minutes: number; legs: Leg[]; far: Leg[];
  short: Leg[]; unknown: number };

/** The choices for the time between one unit and the next, in minutes. */
export const GAPS = [0, 5, 10, 15, 20, 30, 45, 60];

/** "None", "5 minutes", "1 hour". */
export const gapLabel = (m: number) => (m === 0 ? 'None' : m === 60 ? '1 hour' : `${m} minutes`);

/** The time between units as sent: a whole number of minutes from 0 to 60, else null. */
export function cleanGap(v: unknown): number | null {
  const n = Number(v);
  return v !== null && v !== '' && v !== undefined && Number.isInteger(n) && n >= 0 && n <= 60 ? n : null;
}

/** Most units one showing can hold: an afternoon of looking, not a tour of every building. */
export const MAX_UNITS = 6;
/** A drive longer than this between two units is not recommended in one showing. */
export const FAR_MINUTES = 15;
/** Buildings this close are walked between. */
const WALK_MILES = 0.15;
/** When a building's place isn't known yet: assume a short drive, and say so. */
const UNKNOWN_MINUTES = 10;

const up5 = (n: number) => Math.ceil(n / 5) * 5;

/** Minutes to get from one unit to the next. */
export function legMinutes(miles: number | null, samePlace: boolean): number {
  if (samePlace) return 0;
  if (miles == null) return UNKNOWN_MINUTES;
  if (miles <= WALK_MILES) return 5;
  return up5((miles * 1.3 / 25) * 60 + 5);
}

/**
 * The showing's legs, its length, and the legs too far to drive within one showing. `gap` is the time chosen between
 * units; without one (a showing booked before the choice existed) the estimated drive is used.
 */
export function planShowing(stops: Stop[], perUnit: number, gap: number | null = null): Plan {
  const legs: Leg[] = [];
  let unknown = 0;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1], b = stops[i];
    const same = !!a.place_id && a.place_id === b.place_id;
    const known = a.lat != null && a.lng != null && b.lat != null && b.lng != null;
    const miles = same ? 0 : known ? Math.round(milesBetween({ lat: Number(a.lat), lng: Number(a.lng) }, { lat: Number(b.lat), lng: Number(b.lng) }) * 10) / 10 : null;
    if (!same && miles == null) unknown++;
    const minutes = legMinutes(miles, same);
    legs.push({ from: a, to: b, miles, minutes, far: minutes > FAR_MINUTES });
  }
  const drive = legs.reduce((s, l) => s + l.minutes, 0);
  const travel = gap == null ? drive : gap * legs.length;
  const units = stops.length;
  const short = gap == null ? [] : legs.filter((l) => !l.far && l.minutes > gap);
  return { units, perUnit, gap, travel, drive, minutes: Math.max(perUnit, perUnit * units + travel), legs, far: legs.filter((l) => l.far), short, unknown };
}

/** "1 h 45 min", "40 min", "2 h". */
export function fmtMinutes(m: number): string {
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} h${r ? ` ${r} min` : ''}` : `${r} min`;
}

/** "3 units, 30 min each, and 15 min driving: 1 h 45 min." */
export function planLine(p: Plan): string {
  const each = `${p.units === 1 ? '1 unit' : `${p.units} units`}, ${fmtMinutes(p.perUnit)}${p.units > 1 ? ' each' : ''}`;
  if (p.gap != null && p.units > 1) {
    const between = p.gap ? ` and ${fmtMinutes(p.gap)} between units` : ', back to back';
    return `${each}${between}: ${fmtMinutes(p.minutes)}.`;
  }
  const drive = p.travel ? ` and ${fmtMinutes(p.travel)} ${p.legs.every((l) => l.minutes <= 5) ? 'walking' : 'between them'}` : '';
  return `${each}${drive}: ${fmtMinutes(p.minutes)}.`;
}

/** "Getting from #1 to #4 takes about 15 min." when the time chosen between units is less than that. */
export function shortLine(p: Plan): string | null {
  const l = p.short.reduce<Leg | null>((a, b) => (!a || b.minutes > a.minutes ? b : a), null);
  return l ? `Getting from ${l.from.name} to ${l.to.name} takes about ${fmtMinutes(l.minutes)}.` : null;
}

/** "Not recommended: 12 Example St and 40 Sample Ave are about 9 miles apart, about 30 min driving." */
export function farLine(l: Leg): string {
  const where = (s: Stop) => `${s.name}${s.property_name ? ` (${s.property_name})` : ''}`;
  return `${where(l.from)} and ${where(l.to)} are about ${l.miles} miles apart, about ${fmtMinutes(l.minutes)} driving.`;
}

export type AgentLite = { id: string; name: string; property_ids: string[] };

/**
 * Agents who cover the far unit's property, other than the one chosen: who could show it on their own showing
 * instead. Those covering every far unit come first.
 */
export function agentsNear(agents: AgentLite[], chosen: string | null, far: Stop[]): AgentLite[] {
  const props = [...new Set(far.map((s) => s.property_id))];
  return agents
    .filter((a) => a.id !== chosen && props.some((p) => a.property_ids.includes(p)))
    .map((a) => ({ a, n: props.filter((p) => a.property_ids.includes(p)).length }))
    .sort((x, y) => y.n - x.n || x.a.name.localeCompare(y.a.name))
    .map((x) => x.a);
}

/** The unit ids a showing is for, first one first, without repeats or blanks, at most MAX_UNITS. */
export function cleanUnitIds(ids: unknown): string[] {
  const out: string[] = [];
  for (const v of Array.isArray(ids) ? ids : []) {
    if (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) && !out.includes(v)) out.push(v);
  }
  return out.slice(0, MAX_UNITS);
}
