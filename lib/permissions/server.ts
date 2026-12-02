/**
 * Server-side permission checks. The database enforces every rule on its own; these
 * exist so an action can refuse before it starts (and say why), and so code that
 * uses the service-role client, which bypasses the database rules, checks first.
 *
 * Anything read or written with the service-role client MUST call one of these.
 */
import { signedIn } from '@/lib/supabase/who';
import { cache } from 'react';
import { AREA_BY_KEY, ACTION_BY_KEY, FIELD_BY_KEY, LIMITED_CAP } from '@/lib/permissions/catalog';
import { supabaseServer } from '@/lib/supabase/server';
import { capFor, rank } from '@/lib/permissions/resolve';
import { PAGE_BY_KEY, PART_BY_KEY, PAY, PAY_LABEL, pageOf } from '@/lib/permissions/pages';

export type Need = 'view' | 'edit' | 'allow';

async function load(sb: any): Promise<Record<string, string>> {
  const { data, error } = await sb.rpc('my_permissions');
  if (error || !data) return {};
  return Object.fromEntries((data as Array<{ key: string; level: string }>).map((r) => [r.key, r.level]));
}

/* Read once per page render: the root layout, a module layout and the page all ask, and
   without this each would go to the database. React's cache() lasts one request only, so
   a change to someone's access shows on their next page. */
const perRequest = cache(async () => load(await supabaseServer()));

/**
 * Everything the signed-in person holds, keyed by permission. Empty when signed out.
 * Server components share one read per request; server actions read fresh each time,
 * because the client they pass may act for a different moment than the page did.
 */
export async function myPermissions(sb?: any): Promise<Record<string, string>> {
  try { return sb ? await load(sb) : await perRequest(); } catch { return sb ? {} : load(await supabaseServer()); }
}

/** For layouts and pages: the one read shared across the render. */
export const myPermissionsThisRequest = () => myPermissions();

export const holds = (perms: Record<string, string>, key: string, need: Need = 'view') =>
  rank(perms[key] ?? 'none') >= rank(need);

/** What a key is called on screen, for a refusal: "Pay and rates on Pay runs", "Policies". */
function nameOf(key: string): { label: string; page?: string } | null {
  if (key === PAY) return { label: PAY_LABEL };
  const pg = PAGE_BY_KEY.get(key);
  if (pg) return { label: pg.label };
  const x = PART_BY_KEY.get(key);
  if (x) return { label: x.label, page: PAGE_BY_KEY.get(x.page)?.label };
  return null;
}

/**
 * null when the signed-in, active person may; otherwise a plain sentence saying why not.
 * Takes a page, a part, an action, Pay and rates, the reviewer switch ('time_card_reviewer'), or an
 * older key (worked out from the new ones). An unknown key refuses: a typo must never open something up.
 */
export async function refusal(sb: any, key: string, need: Need = 'view', opts: { part?: boolean } = {}): Promise<string | null> {
  // From the signed token, as the database reads it (lib/supabase/who); the permission itself is decided there.
  if (!await signedIn(sb)) return 'Not signed in.';
  if (key === REVIEWER) {
    const perms = await load(sb);
    return holds(perms, REVIEWER, 'allow') ? null : 'Only a time-card reviewer can do that.';
  }
  const named = nameOf(key);
  const area = AREA_BY_KEY.get(key);
  const action = ACTION_BY_KEY.get(key);
  const field = FIELD_BY_KEY.get(key);
  /* A page (or its part) a limited person may see only their part of (cap 'part'): the database lets
     them View it, but whoever asks here goes on to read it whole — usually with the service client,
     which ignores their limit. So they are refused, unless the caller says it shows only their
     properties' part (`part`), having cut what it read down to myScope(). Fails closed. */
  const partRefusal = async (k: string) => (!opts.part && capOf(k) === 'part' && await isLimited(sb)
    ? PART_REFUSAL(pageLabelOf(k)) : null);
  if (field && !named) {
    const perms = await load(sb);
    if (holds(perms, key, need)) return partRefusal(field.area);
    const what = `${field.label.charAt(0).toLowerCase()}${field.label.slice(1)}`;
    return need === 'view' || !holds(perms, key, 'view')
      ? `You don’t have access to ${what} (${field.record}).`
      : `You can see ${what} (${field.record}) but not change it.`;
  }
  if (!named && !area && !action) return 'That isn’t a permission the portal knows.';
  const { data: ok, error } = await sb.rpc('i_can', { k: key, need });
  if (error) return 'Could not check your access. Please try again.';
  if (ok) return partRefusal(key);
  // Said plainly when the reason is the person's property limit, not their settings.
  const cap = capOf(key);
  if (cap && cap !== 'open' && await isLimited(sb)) {
    const label = pageLabelOf(key);
    return cap === 'none' ? WHOLE_RECORDS_REFUSAL(label)
      : cap === 'part' ? `${label} shows people limited to certain properties only their properties’ part, and they can’t change it.`
      : `${label} applies to every property, so people limited to certain properties can see it but not change it.`;
  }
  const x = PART_BY_KEY.get(key);
  if (x?.kind === 'action' || (!named && action)) {
    const label = x?.label ?? action!.label;
    return `You don’t have permission to ${label.charAt(0).toLowerCase()}${label.slice(1)}.`;
  }
  if (key === PAY) return 'You don’t have access to pay and rates.';
  const label = named ? (named.page ? `${named.label} on ${named.page}` : named.label) : area!.label;
  return need === 'view' ? `You don’t have access to ${label}.` : `You can see ${label} but not change it.`;
}

/** The property-limit cap that applies to a key: a new key's own or its page's; an older key's area's. */
function capOf(key: string): 'none' | 'view' | 'part' | 'open' | null {
  if (PAGE_BY_KEY.has(key) || PART_BY_KEY.has(key)) return capFor(key);
  const areaKey = AREA_BY_KEY.has(key) ? key : ACTION_BY_KEY.get(key)?.area ?? FIELD_BY_KEY.get(key)?.area ?? key;
  return LIMITED_CAP[areaKey] ?? null;
}
const pageLabelOf = (key: string) => {
  const pg = pageOf(key);
  if (pg) return pg.label;
  const areaKey = AREA_BY_KEY.has(key) ? key : ACTION_BY_KEY.get(key)?.area ?? FIELD_BY_KEY.get(key)?.area ?? key;
  return AREA_BY_KEY.get(areaKey)?.label ?? 'This';
};

/** The time-card reviewer switch, as my_permissions reports it (scripts/sql/2026-11-25-permissions-reviewer-key.sql). */
export const REVIEWER = 'time_card_reviewer';

/**
 * What a person's property limit resolves to (permissions part 4): `all` when they are not
 * limited. Anything read with the service client for a limited person must be cut down to
 * this; the readers below avoid that by never giving a limited person the service client.
 */
export type PropertyScope = {
  all: boolean;
  property_ids?: string[]; rm_locations?: number[];
  /** (location, code) and (location, name) in capitals, kept apart: one property's code never matches another's name. */
  rm_codes?: [number, string][]; rm_names?: [number, string][];
  appwork_ids?: number[]; payroll_shorts?: string[];
};

async function loadScope(sb: any): Promise<PropertyScope> {
  const { data, error } = await sb.rpc('my_property_scope');
  // Unknown is treated as limited to nothing: a failed read must never open everything up.
  if (error || !data) return { all: false, property_ids: [], rm_locations: [], rm_codes: [], rm_names: [], appwork_ids: [], payroll_shorts: [] };
  return data as PropertyScope;
}
const scopePerRequest = cache(async () => loadScope(await supabaseServer()));

export async function myScope(sb?: any): Promise<PropertyScope> {
  return sb ? loadScope(sb) : scopePerRequest();
}

// Only an explicit true means unlimited: anything else the database answers is treated as limited.
export const isLimited = async (sb?: any) => (await myScope(sb)).all !== true;

/** The refusal for an area that covers every property, said for a limited person. */
export const WHOLE_RECORDS_REFUSAL = (label: string) =>
  `${label} covers every property at once, so it isn’t open to people limited to certain properties.`;

/** The refusal for a view of an area that shows every property's part, said for a limited person. */
export const PART_REFUSAL = (label: string) =>
  `This part of ${label} covers every property at once. People limited to certain properties see their own properties’ part on the main ${label} pages.`;

/** Several at once: refuses with the first one missing. */
export async function refusalAll(sb: any, checks: Array<[string, Need]>, opts: { part?: boolean } = {}): Promise<string | null> {
  for (const [k, n] of checks) {
    const r = await refusal(sb, k, n, opts);
    if (r) return r;
  }
  return null;
}

/**
 * Any one of several will do: a page reads data another part owns when it shows it (owner's rule 2),
 * so a read shared by several pages passes for whoever can see any one of them. Refuses with the
 * first one's reason when none passes.
 */
export async function refusalAny(sb: any, checks: Array<[string, Need]>, opts: { part?: boolean } = {}): Promise<string | null> {
  let first: string | null = null;
  for (const [k, n] of checks) {
    const r = await refusal(sb, k, n, opts);
    if (!r) return null;
    first ??= r;
  }
  return first;
}
