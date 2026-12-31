/**
 * The pure parts of the portal's AppWork board sign-in (lib/appwork-board.ts), kept apart so the
 * tests can run them without AppWork: the cookie jar, the sign-in form's token, and how a
 * signed-out answer looks.
 *
 * Why a sign-in at all: AppWork's public API (docs/appwork/public_api.json) can read the make-ready
 * board but cannot add, schedule, complete or mark N/A an item on a card. AppWork's own board does all
 * of that through its admin site, signed in as a person. The portal signs in the same way as its own
 * AppWork admin user ("Nova Portal"), recorded from the board itself on Nov 18 2026, until AppWork adds
 * those calls to its public API (asked for on Nov 18 2026).
 */

import { ts } from '@/lib/compliance-core';

/** Cookies by name. AppWork's are `_app_count_web_key` (the session) and `admin_token`, which it re-signs on almost every answer. */
export type Jar = Record<string, string>;

/** Take the cookies an answer sets into the jar ("name=value; path=/; ..."). A cookie set empty or expired is dropped. */
export function takeCookies(jar: Jar, setCookies: string[]): Jar {
  const out = { ...jar };
  for (const line of setCookies) {
    const first = line.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim(), value = first.slice(eq + 1).trim();
    const gone = /;\s*max-age=0\b/i.test(line) || /;\s*expires=Thu, 01 Jan 1970/i.test(line);
    if (!value || gone) delete out[name]; else out[name] = value;
  }
  return out;
}

export const cookieHeader = (jar: Jar) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

/**
 * The sign-in form's token. The form carries it as a hidden `_csrf_token` field; a page also
 * carries it in `<meta name="csrf-token">`. Attribute order is not assumed.
 */
export function csrfFrom(html: string): string | null {
  for (const tag of html.match(/<input\b[^>]*>/gi) ?? []) {
    if (/\bname=["']_csrf_token["']/i.test(tag)) {
      const v = tag.match(/\bvalue=["']([^"']+)["']/i);
      if (v) return decodeEntities(v[1]);
    }
  }
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (/\bname=["']csrf-token["']/i.test(tag)) {
      const v = tag.match(/\bcontent=["']([^"']+)["']/i);
      if (v) return decodeEntities(v[1]);
    }
  }
  return null;
}
const decodeEntities = (s: string) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/**
 * Whether an answer means the session has lapsed: refused, sent to the sign-in page, or a web page
 * where data was expected. A lapsed session is signed in again once; anything else is an error.
 */
export function signedOut(status: number, location: string | null, contentType: string | null): boolean {
  if (status === 401 || status === 403) return true;
  if (status >= 300 && status < 400 && /\/sessions|\/login|sign_in/i.test(location ?? '')) return true;
  return status === 200 && /text\/html/i.test(contentType ?? '');
}

/**
 * The ids of the properties AppWork has active, from its board page: the page script is given every
 * property as `window.properties = [...]`, each with `active`. Null when the page holds no such list.
 */
export function activePropertiesFrom(html: string): number[] | null {
  const m = html.match(/window\.properties\s*=\s*(\[[\s\S]*?\]);/);
  if (!m) return null;
  let list: any[];
  try { list = JSON.parse(m[1]); } catch { return null; }
  if (!Array.isArray(list)) return null;
  return list.filter((p) => p && p.id != null && p.active !== false).map((p) => Number(p.id)).filter(Number.isFinite);
}

/** A technician as AppWork's Technicians page has them: when they last used the AppWork app, null when never. */
export type TechActivity = { tech_id: number; name: string; active: boolean; last_activity_at: string | null };

/** AppWork sends some times with no zone; they are UTC. */
const utc = (v: unknown) => (typeof v === 'string' && /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v) ? `${v}Z` : v);

/**
 * AppWork's technicians with their last activity in the app. AppWork leaves it empty for one who has never used
 * the app; an answer where no technician even has the field means AppWork changed it, and must not read as
 * nobody ever having used the app.
 */
export function techActivityFrom(rows: any[]): TechActivity[] {
  const techs = rows.filter((t) => t?.id != null && String(t?.name ?? '').trim());
  if (!techs.length) throw new Error('AppWork gave no technicians.');
  if (!techs.some((t) => 'last_activity_at' in t)) throw new Error('AppWork’s technicians no longer carry their last activity.');
  return [...new Map(techs.map((t) => [Number(t.id), {
    tech_id: Number(t.id), name: String(t.name).trim(), active: t.active !== false, last_activity_at: ts(utc(t.last_activity_at)),
  }])).values()];
}
