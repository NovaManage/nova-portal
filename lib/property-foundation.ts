/**
 * The one property foundation every module builds on (owner, Dec 15 2026; docs/property-foundation-plan.md).
 *
 *   - Rent Manager properties are the base: each real one is one top-level portal property
 *     (`properties.rm_location_id/rm_property_id`), never mixed across locations.
 *   - A module splits a property into parts (`parent_property_id`, any depth), always under one
 *     Rent Manager property.
 *   - A module gathers properties into groups (`property_groups`, kind `portfolio`, `location` or its
 *     own). A group that holds a property holds its parts at every level, the same rule the database
 *     uses for a person's property limit (`private.scoped_property_ids_for`), so filters and
 *     permissions agree.
 *   - Every record names its property by `property_id`; a filter that picks a property shows its parts too.
 *
 * Pure and serialisable (a page passes `Foundation` to the browser as is), so the rules are tested in
 * scripts/test-property-foundation.mts. Read it with `loadPropertyFoundation` (lib/property-foundation-load.ts);
 * show its filter with `PropertyFilter` (components/ui). Before this file, each module walked the part
 * tree, read group members and labelled parts its own way (five different rules for a part's groups).
 */

export type FoundationProperty = {
  id: string;
  name: string;
  parent_property_id: string | null;
  rm_location_id: number | null;
  rm_property_id: number | null;
  active?: boolean | null;
  /** rent_manager | part | insurance (made by Insurance, not in Rent Manager yet); absent before 2027-01-29. */
  source?: string | null;
  /** managed | insurance_only | not_managed (owner, Dec 15 2026); absent before 2027-01-30, when `active` alone says. */
  status?: string | null;
  /** A Rent Manager property that counts as another one in the same location (absent before 2027-01-30). */
  counts_under_id?: string | null;
};
/**
 * What Nova does with a Rent Manager property, chosen on Administration › Properties (owner, Dec 15 2026):
 * `managed`; `insurance_only`, insured by Nova but not managed, so only Insurance shows it (an Insurance-made
 * property is this too); `not_managed`, no longer managed. A part has its Rent Manager property's status.
 */
export const PROPERTY_STATUSES = ['managed', 'insurance_only', 'not_managed'] as const;
export type PropertyStatus = (typeof PROPERTY_STATUSES)[number];
export const STATUS_LABEL: Record<PropertyStatus, string> = { managed: 'Managed', insurance_only: 'Insurance only', not_managed: 'No longer managed' };
export type FoundationGroup = { id: string; name: string; kind: string | null; active?: boolean | null; members: string[] };
export type FoundationRm = { location_id: number; property_id: number; location_name: string | null; short_name: string | null; name: string | null };

/** One property as every module sees it. */
export type PropertyNode = {
  id: string;
  name: string;
  /** "Willard Square — under Carriage-Regency" for a part; the name for a Rent Manager property. */
  label: string;
  parentId: string | null;
  /** The Rent Manager property it belongs to (itself, for a top-level one). */
  topId: string;
  topName: string;
  /** Ids from the Rent Manager property down to this one. */
  path: string[];
  depth: number;
  isPart: boolean;
  /**
   * A part with parts under it (a condo of buildings, a block of a condo). Owner, Dec 16 2026: such a level is a
   * property only for Insurance, which insures it as one; every other module treats it as a group of the
   * buildings under it, so its pickers offer the Rent Manager property and its buildings, never the level.
   */
  isLevel: boolean;
  /** Made by Insurance from what is bound, not in Rent Manager yet (properties.source 'insurance'). */
  insuranceOnly: boolean;
  /**
   * Its status, the strictest on the way up: no longer managed above insurance only above managed. An
   * Insurance-made property is insurance only. A property that counts under another has that one's status.
   */
  status: PropertyStatus;
  /**
   * The Rent Manager property this one counts as (owner, Dec 15 2026: a basement Rent Manager keeps as its
   * own property counts under the building's), in the same location; null for most. Its records count under
   * that property: its `topId`, `path` and groups are that property's, and pickers leave it out.
   */
  countsUnder: string | null;
  /** A part's street addresses, as typed (property_streets); a unit at one of them is in this part. */
  streets: string[];
  /** Its own switch (`properties.active`). Use `managed` to decide whether it counts. */
  active: boolean;
  /**
   * Nova still manages it: its status is `managed` (owner, Dec 15 2026: "we no longer manage that property
   * so it will be dead anyways and will need the option to exclude it from everything"). A part of a property
   * no longer managed, or insurance only, is not managed.
   */
  managed: boolean;
  /** Its Rent Manager location: its own tie, else its Rent Manager property's. Never another location's. */
  locationId: number | null;
  locationName: string | null;
  /** Rent Manager's PropertyID and short code for it, when it is tied itself (a part usually is not). */
  rmPropertyId: number | null;
  shortName: string | null;
  /** Every active group that holds it or anything above it, by id; none when it is insurance only. */
  groupIds: string[];
};
/** A Rent Manager location. `managed` is false when every property in it is no longer managed. */
export type FoundationLocation = { id: number; name: string; managed: boolean };

/** The modules a property or unit can be left out of one at a time (module_exclusions). */
export const EXCLUSION_MODULES = ['insurance', 'payroll', 'collections', 'compliance', 'leasing', 'inventory'] as const;
export type ExclusionModule = (typeof EXCLUSION_MODULES)[number];
/**
 * A property (with its parts) or one Rent Manager unit of it left out of one module (owner, Dec 15 2026).
 * `rm_unit_id` is Rent Manager's UnitID in that property's own location; null is the whole property.
 */
export type ModuleExclusion = { module: ExclusionModule | 'all'; property_id: string; rm_unit_id: number | null; unit_name?: string | null };
/** The company's own (owner, Dec 15 2026): a property or unit left out of every module, set on Administration › Permissions. */
export const OUR_OWN = 'all' as const;
/** A part's street address (property_streets): a unit at it is placed in that part. */
export type FoundationStreet = { property_id: string; street: string };
export type Foundation = {
  /** In tree order: each Rent Manager property by name, its parts after it. */
  properties: PropertyNode[];
  /** Active groups, by kind then name. */
  groups: Array<{ id: string; name: string; kind: string | null }>;
  locations: FoundationLocation[];
  /** What each module leaves out (module_exclusions); empty when none, or before the table exists. */
  exclusions: ModuleExclusion[];
  /**
   * How levels (`PropertyNode.isLevel`) show: `properties` keeps the whole tree (Insurance, and the
   * administration pages that edit the structure); `groups` makes each level a group (kind `level`) holding
   * everything under it, and pickers offer only Rent Manager properties and the buildings under them.
   */
  levels: LevelsAs;
};
export type LevelsAs = 'groups' | 'properties';
/** The kind of group a level becomes outside Insurance; not a row of property_groups, so never stored as a group. */
export const LEVEL_KIND = 'level';

/** The words between a part and its Rent Manager property, everywhere in the portal. */
export const UNDER = ' — under ';
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

export function buildFoundation(props: FoundationProperty[], groups: FoundationGroup[], rm: FoundationRm[], exclusions: ModuleExclusion[] = [],
  streets: FoundationStreet[] = [], opts: { levels?: LevelsAs } = {}): Foundation {
  const levelsAs: LevelsAs = opts.levels ?? 'properties';
  const streetsOf = new Map<string, string[]>();
  for (const x of streets) streetsOf.set(x.property_id, [...(streetsOf.get(x.property_id) ?? []), x.street]);
  const byId = new Map(props.map((p) => [p.id, p]));
  const rmByKey = new Map(rm.map((r) => [`${r.location_id}|${r.property_id}`, r]));
  const liveGroups = groups.filter((g) => g.active !== false);
  const direct = new Map<string, string[]>();
  for (const g of liveGroups) for (const m of g.members) direct.set(m, [...(direct.get(m) ?? []), g.id]);

  // The chain up from a property. A cycle or a missing parent stops it (the trigger forbids both; a
  // page never loops on bad data).
  const chain = (id: string): FoundationProperty[] => {
    const out: FoundationProperty[] = [];
    const seen = new Set<string>();
    for (let p = byId.get(id); p && !seen.has(p.id); p = p.parent_property_id ? byId.get(p.parent_property_id) : undefined) { seen.add(p.id); out.unshift(p); }
    // A Rent Manager property that counts under another sits under it, one step only (the database refuses chains).
    const target = out[0]?.counts_under_id ? byId.get(out[0].counts_under_id) : undefined;
    if (target && !seen.has(target.id) && !target.parent_property_id) out.unshift(target);
    return out;
  };
  const statusOf = (x: FoundationProperty): PropertyStatus => {
    if (x.active === false || x.status === 'not_managed') return 'not_managed';
    if (x.status === 'insurance_only' || x.source === 'insurance') return 'insurance_only';
    return 'managed';
  };
  const strictest = (xs: FoundationProperty[]): PropertyStatus =>
    xs.map(statusOf).reduce<PropertyStatus>((a, b) => (PROPERTY_STATUSES.indexOf(b) > PROPERTY_STATUSES.indexOf(a) ? b : a), 'managed');

  const nodes = new Map<string, PropertyNode>();
  for (const p of props) {
    const up = chain(p.id);
    const top = up[0] ?? p;
    const countsUnder = !p.parent_property_id && p.counts_under_id && up.length > 1 && up[0].id === p.counts_under_id ? p.counts_under_id : null;
    const status = strictest(up);
    const tied = (x: FoundationProperty) => (x.rm_location_id != null && x.rm_property_id != null ? rmByKey.get(`${x.rm_location_id}|${x.rm_property_id}`) ?? null : null);
    const own = tied(p);
    const loc = p.rm_location_id ?? [...up].reverse().find((x) => x.rm_location_id != null)?.rm_location_id ?? null;
    const locName = own?.location_name ?? (loc != null ? rm.find((r) => r.location_id === loc)?.location_name ?? null : null);
    // Insurance only is in no portfolio or group (owner, Dec 15 2026: "Insurance-only properties follow the same rules
    // as the others, just not part of the portfolios and groups"): not by membership, and not through the property
    // above it, so a filter by a group never shows it (the database refuses the membership, private.guard_group_member).
    const gids = new Set<string>();
    if (status !== 'insurance_only') for (const x of up) for (const g of direct.get(x.id) ?? []) gids.add(g);
    nodes.set(p.id, {
      id: p.id, name: p.name, label: up.length > 1 ? `${p.name}${UNDER}${top.name}` : p.name,
      parentId: p.parent_property_id, topId: top.id, topName: top.name, path: up.map((x) => x.id), depth: up.length - 1,
      isPart: up.length > 1 && !countsUnder, isLevel: false, insuranceOnly: top.source === 'insurance', status, countsUnder, streets: streetsOf.get(p.id) ?? [],
      active: p.active !== false, managed: status === 'managed', locationId: loc, locationName: locName,
      rmPropertyId: p.rm_location_id != null ? p.rm_property_id : null, shortName: own?.short_name ?? null, groupIds: [...gids],
    });
  }

  // A level is a part with a part under it.
  for (const n of nodes.values()) {
    const parent = n.parentId ? nodes.get(n.parentId) : undefined;
    if (parent?.isPart) parent.isLevel = true;
  }
  // Outside Insurance a level is a group of what is under it, itself included (a record still on the level
  // counts in it), at every depth. An insurance-only property is in no group, so neither are its levels.
  const levelGroups: Array<{ id: string; name: string; kind: string }> = [];
  if (levelsAs === 'groups') {
    for (const l of nodes.values()) if (l.isLevel && l.status !== 'insurance_only') levelGroups.push({ id: l.id, name: l.name, kind: LEVEL_KIND });
    const isGroup = new Set(levelGroups.map((g) => g.id));
    for (const n of nodes.values()) if (n.status !== 'insurance_only') for (const a of n.path) if (isGroup.has(a)) n.groupIds.push(a);
  }

  // Tree order: Rent Manager properties by name, each followed by its parts (by name, depth first).
  const kids = new Map<string | null, PropertyNode[]>();
  for (const n of nodes.values()) {
    const up = n.parentId ?? n.countsUnder;
    const k = up && nodes.has(up) ? up : null;
    kids.set(k, [...(kids.get(k) ?? []), n]);
  }
  const ordered: PropertyNode[] = [];
  const walk = (k: string | null) => { for (const n of (kids.get(k) ?? []).sort(byName)) { ordered.push(n); walk(n.id); } };
  walk(null);
  // Anything a broken parent chain kept out of the tree still belongs on the list, after the rest.
  const placed = new Set(ordered.map((n) => n.id));
  for (const n of [...nodes.values()].sort(byName)) if (!placed.has(n.id)) ordered.push(n);

  // The one list of Rent Manager locations, from Rent Manager's own property list. A location counts as
  // managed while any portal property in it is; one with no portal property yet stays managed (nothing
  // in it was switched off).
  const locations = new Map<number, string>();
  for (const r of rm) if (!locations.has(r.location_id)) locations.set(r.location_id, r.location_name || `Location ${r.location_id}`);
  const tops = [...nodes.values()].filter((n) => !n.isPart && n.locationId != null);
  const locManaged = (id: number) => { const here = tops.filter((n) => n.locationId === id); return !here.length || here.some((n) => n.managed); };
  return {
    properties: ordered,
    groups: [...liveGroups.map((g) => ({ id: g.id, name: g.name, kind: g.kind ?? null })), ...levelGroups]
      .sort((a, b) => (a.kind === 'portfolio' ? 0 : 1) - (b.kind === 'portfolio' ? 0 : 1) || byName(a, b)),
    locations: [...locations].map(([id, name]) => ({ id, name, managed: locManaged(id) })).sort(byName),
    exclusions: exclusions.filter((e) => e.module === OUR_OWN || (EXCLUSION_MODULES as readonly string[]).includes(e.module))
      .map((e) => ({ module: e.module, property_id: e.property_id, rm_unit_id: e.rm_unit_id == null ? null : Number(e.rm_unit_id), unit_name: e.unit_name ?? null })),
    levels: levelsAs,
  };
}

/** Is this property offered as a property in a picker? Everything in Insurance's tree; elsewhere, not a level. */
export const pickable = (f: Foundation, n: PropertyNode): boolean => f.levels !== 'groups' || !n.isLevel;

/**
 * Where a property sits in a picker: the nearest property above it the picker offers (`parent`, null for a
 * Rent Manager property) and how deep that puts it. Outside Insurance a building under a condo's levels sits
 * straight under its Rent Manager property; ticking that property takes the building with it.
 */
export function pickPlace(f: Foundation, n: PropertyNode): { parent: string | null; depth: number } {
  const above = n.path.slice(0, -1).map((id) => nodeOf(f, id)).filter((x): x is PropertyNode => !!x && pickable(f, x));
  return { parent: above.length ? above[above.length - 1].id : null, depth: above.length };
}

/* ---------------------------------------------------------------- lookups */

const cache = new WeakMap<Foundation, { node: Map<string, PropertyNode>; under: Map<string, Set<string>>; rm: Map<string, string>; short: Map<string, string>; name: Map<string, string | null> }>();
function index(f: Foundation) {
  let x = cache.get(f);
  if (x) return x;
  const node = new Map(f.properties.map((n) => [n.id, n]));
  const under = new Map<string, Set<string>>();
  for (const n of f.properties) for (const a of n.path) { const s = under.get(a) ?? new Set<string>(); s.add(n.id); under.set(a, s); }
  const rm = new Map<string, string>();
  const short = new Map<string, string>();
  const name = new Map<string, string | null>();
  for (const n of f.properties) {
    if (n.locationId == null) continue;
    // A property that counts under another answers for that one (private.property_for_rm does the same).
    const as = n.countsUnder ?? n.id;
    if (n.rmPropertyId != null && !n.isPart) rm.set(`${n.locationId}|${n.rmPropertyId}`, as);
    if (n.shortName && !n.isPart) short.set(`${n.locationId}|${n.shortName.trim().toUpperCase()}`, as);
    // A name shared by two properties in one location is no answer.
    const k = `${n.locationId}|${nameKey(n.name)}`;
    const nm = n.isPart ? n.id : as;
    name.set(k, name.has(k) && name.get(k) !== nm ? null : nm);
  }
  x = { node, under, rm, short, name };
  cache.set(f, x);
  return x;
}

/** Case, spacing, punctuation and "&"/"and" don't tell two buildings apart (lib/property-links.ts `nameKey`). */
export const nameKey = (s: string | null | undefined): string =>
  String(s ?? '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '');

export const nodeOf = (f: Foundation, id: string | null | undefined): PropertyNode | null => (id ? index(f).node.get(id) ?? null : null);

/** The label a page shows for a property id: "Part — under Property", or the name. */
export const propertyLabel = (f: Foundation, id: string | null | undefined, none = 'No property'): string => nodeOf(f, id)?.label ?? none;

/** The property and every part under it, at any depth. */
export const withParts = (f: Foundation, ids: Iterable<string>): Set<string> => {
  const out = new Set<string>();
  for (const id of ids) for (const x of index(f).under.get(id) ?? [id]) out.add(x);
  return out;
};

/**
 * Does Nova still manage this property? False for a property switched to "No longer managed" on
 * Administration › Properties and for every part under it, so a module leaves it out of counts, runs
 * and emails, not only pickers. A record with no property, or one the foundation doesn't know (cut by
 * the person's property limit), is not known to be unmanaged, so it counts.
 */
export const managed = (f: Foundation, id: string | null | undefined): boolean => nodeOf(f, id)?.managed ?? true;

/** Only the records at properties Nova still manages (`managed`), for a count, a run or an email. */
export const onlyManaged = <T>(f: Foundation, rows: T[], propertyId: (r: T) => string | null | undefined): T[] =>
  rows.filter((r) => managed(f, propertyId(r)));

/** The Rent Manager locations, each once; `managedOnly` leaves out a location where nothing is managed any more. */
export const locationsOf = (f: Foundation, opts: { managedOnly?: boolean } = {}): FoundationLocation[] =>
  f.locations.filter((l) => !opts.managedOnly || l.managed);

/**
 * Is this record left out of this module? Every module asks this one question instead of keeping a list of
 * its own (check:properties own-exclusion). A record with no property is never left out. It is left out when:
 *   - its property is no longer managed, or insurance only (left out of everything);
 *   - it is the company's own (module 'all', set on Administration › Permissions), which every module leaves out;
 *   - the module leaves out its property or any property above it (a part goes with its property), or its
 *     Rent Manager unit (`rmUnitId`, in that property's own location).
 * Insurance is the exception to the first two (owner, Dec 15 2026: Insurance still shows the properties Nova
 * insures, its own included): an Insurance record is there because the property is insured, whatever its status.
 * Only Insurance's own exclusions leave a record out of Insurance. A picker for new Insurance work still
 * leaves out properties no longer managed (`pickerChoices`).
 */
export function excludedFrom(f: Foundation, module: ExclusionModule, propertyId: string | null | undefined, rmUnitId?: number | null): boolean {
  if (!propertyId) return false;
  const insurance = module === 'insurance';
  if (!insurance && !managed(f, propertyId)) return true;
  const path = nodeOf(f, propertyId)?.path ?? [propertyId];
  return (f.exclusions ?? []).some((e) => (e.module === module || (!insurance && e.module === OUR_OWN)) && path.includes(e.property_id)
    && (e.rm_unit_id == null || (rmUnitId != null && e.rm_unit_id === Number(rmUnitId))));
}

/** A property's status (`PropertyStatus`); one the foundation doesn't know is managed, as `managed` says. */
export const statusOf = (f: Foundation, id: string | null | undefined): PropertyStatus => nodeOf(f, id)?.status ?? 'managed';

/** Only the records a module keeps: `excludedFrom` for each, by its property and (when it has one) its unit. */
export const keepFor = <T>(f: Foundation, module: ExclusionModule, rows: T[], propertyId: (r: T) => string | null | undefined,
  rmUnitId?: (r: T) => number | null | undefined): T[] => rows.filter((r) => !excludedFrom(f, module, propertyId(r), rmUnitId?.(r) ?? null));

/** What a module leaves out, for its setup page: whole properties and single units, each with its property's label. */
export const exclusionsOf = (f: Foundation, module: ExclusionModule | typeof OUR_OWN) =>
  (f.exclusions ?? []).filter((e) => e.module === module).map((e) => ({ ...e, label: propertyLabel(f, e.property_id) }));

/**
 * The one street rule (owner, Dec 15 2026: units are placed in a building part by street, "normalised the
 * way the building plan does it"): lower case, punctuation to spaces, the common words shortened, spaces
 * squeezed. Word for word the database's private.street_key and Leasing's normStreet.
 */
export function streetKey(s: string | null | undefined): string {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'ave').replace(/\broad\b/g, 'rd').replace(/\bboulevard\b/g, 'blvd')
    .replace(/\bplace\b/g, 'pl').replace(/\bcourt\b/g, 'ct').replace(/\bdrive\b/g, 'dr').replace(/\blane\b/g, 'ln')
    .split(/\s+/).filter(Boolean).join(' ');
}

/**
 * The part a unit at this street sits in, under its Rent Manager property (`propertyId`, or any part of it):
 * the part whose street address the unit's address is, or begins with ("7 Woodland Street Unit 2" is at
 * "7 Woodland St"); the longest such address wins. No match is the Rent Manager property itself. Never looks
 * outside that one Rent Manager property, so a street is never matched in another location.
 */
export function partForStreet(f: Foundation, propertyId: string | null | undefined, street: string | null | undefined): string | null {
  const top = topOf(f, propertyId);
  if (!top) return null;
  const s = streetKey(street);
  if (!s) return top;
  let best: { id: string; len: number } | null = null;
  for (const n of f.properties) {
    if (n.topId !== top || !n.isPart) continue;
    for (const st of n.streets) {
      const k = streetKey(st);
      if (k && (s === k || s.startsWith(`${k} `)) && (!best || k.length > best.len)) best = { id: n.id, len: k.length };
    }
  }
  return best?.id ?? top;
}

/** The Rent Manager property a property belongs to. */
export const topOf = (f: Foundation, id: string | null | undefined): string | null => nodeOf(f, id)?.topId ?? null;

/** True when `id` is `ancestor` or sits anywhere under it. */
export const isUnder = (f: Foundation, id: string | null | undefined, ancestor: string): boolean => !!nodeOf(f, id)?.path.includes(ancestor);

/**
 * The portal property for a Rent Manager record, in its own location only: by PropertyID first, then
 * the short code, then the name (only a name no other property in that location has). Mirrors
 * `private.property_for_rm` in the database.
 */
export function propertyForRm(f: Foundation, loc: number | null | undefined, k: { rmPropertyId?: number | null; short?: string | null; name?: string | null }): string | null {
  if (loc == null) return null;
  const x = index(f);
  if (k.rmPropertyId != null) { const hit = x.rm.get(`${loc}|${k.rmPropertyId}`); if (hit) return hit; }
  if (k.short) { const hit = x.short.get(`${loc}|${k.short.trim().toUpperCase()}`); if (hit) return hit; }
  if (k.name) { const hit = x.name.get(`${loc}|${nameKey(k.name)}`); if (hit) return hit; }
  return null;
}

/* ---------------------------------------------------------------- filtering */

/** What a property filter has picked. Empty everywhere is every property. */
export type PropertyPick = { locations: string[]; portfolios: string[]; groups: string[]; properties: string[] };
export const NO_PICK: PropertyPick = { locations: [], portfolios: [], groups: [], properties: [] };
export type PickDim = keyof PropertyPick;
export const pickIsEmpty = (p: PropertyPick) => !p.locations.length && !p.portfolios.length && !p.groups.length && !p.properties.length;

/**
 * Does a record at this property pass the pick? Each dimension is "any of" what is ticked, and the
 * dimensions are all required. A property ticked takes its parts; a group holds its members' parts.
 * A record with no property passes only an empty pick.
 */
export function matchesPick(f: Foundation, propertyId: string | null | undefined, pick: PropertyPick, skip?: PickDim): boolean {
  const on = (d: PickDim) => d !== skip && pick[d].length > 0;
  if (!on('locations') && !on('portfolios') && !on('groups') && !on('properties')) return true;
  const n = nodeOf(f, propertyId);
  if (!n) return false;
  if (on('locations') && !pick.locations.includes(String(n.locationId))) return false;
  if (on('portfolios') && !n.groupIds.some((g) => pick.portfolios.includes(g))) return false;
  if (on('groups') && !n.groupIds.some((g) => pick.groups.includes(g))) return false;
  if (on('properties') && !pick.properties.some((p) => n.path.includes(p))) return false;
  return true;
}

/**
 * The pick in a page's address, by name (a link a person can read, and the same filter on a page whose numbers are
 * worked out on the server): ?location=&portfolio=&group=&property=, several names joined by "|".
 */
export const PICK_ADDRESS: ReadonlyArray<readonly [string, PickDim]> = [['location', 'locations'], ['portfolio', 'portfolios'], ['group', 'groups'], ['property', 'properties']];

/** What each name in the address can be: a location, a portfolio, another group or a property (by its name or its label). */
function addressChoices(f: Foundation, d: PickDim): Array<{ id: string; names: string[] }> {
  if (d === 'locations') return f.locations.map((l) => ({ id: String(l.id), names: [l.name] }));
  if (d === 'portfolios') return f.groups.filter((g) => g.kind === 'portfolio').map((g) => ({ id: g.id, names: [g.name] }));
  if (d === 'groups') return f.groups.filter((g) => g.kind !== 'portfolio').map((g) => ({ id: g.id, names: [g.name] }));
  return f.properties.map((p) => ({ id: p.id, names: [p.label, p.name] }));
}

/** The address's names ("?portfolio=SBM Portfolio|Nova South") as a pick; a name nothing has is left out. */
export function pickFromNames(f: Foundation, names: Partial<Record<PickDim, string | null | undefined>>): PropertyPick {
  const out: PropertyPick = { ...NO_PICK };
  for (const [, d] of PICK_ADDRESS) {
    const want = (names[d] ?? '').split('|').map((x) => x.trim().toLowerCase()).filter(Boolean);
    out[d] = want.length ? addressChoices(f, d).filter((c) => c.names.some((n) => want.includes(n.toLowerCase()))).map((c) => c.id) : [];
  }
  return out;
}

/** The pick's names in one list, for the address, or null when nothing is picked there. */
export function pickNames(f: Foundation, d: PickDim, ids: string[]): string | null {
  const names = addressChoices(f, d).filter((c) => ids.includes(c.id)).map((c) => c.names[0]);
  return names.length ? names.join('|') : null;
}

/** The pick read from a page's search params (?location=&portfolio=&group=&property=). */
export const pickFromAddress = (f: Foundation, sp: Record<string, string | string[] | undefined>): PropertyPick =>
  pickFromNames(f, Object.fromEntries(PICK_ADDRESS.map(([k, d]) => [d, typeof sp[k] === 'string' ? (sp[k] as string).slice(0, 400) : null])));

/**
 * `depth` and `short` (the name alone) let a property list show parts indented under their property, level by level;
 * `parent` is the option above it, so ticking a property takes its parts (MultiSelect shows them as included).
 */
export type PickOption = { key: string; label: string; count: number; depth?: number; short?: string; parent?: string | null };
export type PickOptions = Record<PickDim, PickOption[]>;

/**
 * What each list offers: only what has records under the other lists' picks, with how many (the NTQ
 * register's rule, owner Nov 30 2026); what is ticked always stays, to untick. A property's count
 * includes its parts'; a part is offered as "Part — under Property" after its property.
 */
export function pickOptions(f: Foundation, rowPropertyIds: Array<string | null | undefined>, pick: PropertyPick): PickOptions {
  const portfolio = new Set(f.groups.filter((g) => g.kind === 'portfolio').map((g) => g.id));
  const groupName = new Map(f.groups.map((g) => [g.id, g.name]));
  const count = (dim: PickDim) => {
    const n = new Map<string, number>();
    for (const id of rowPropertyIds) {
      if (!matchesPick(f, id, pick, dim)) continue;
      const node = nodeOf(f, id);
      if (!node) continue;
      const keys = dim === 'locations' ? (node.locationId == null ? [] : [String(node.locationId)])
        : dim === 'portfolios' ? node.groupIds.filter((g) => portfolio.has(g))
        : dim === 'groups' ? node.groupIds.filter((g) => !portfolio.has(g))
        : node.path.filter((p) => { const x = nodeOf(f, p); return !x || pickable(f, x); });
      for (const k of keys) n.set(k, (n.get(k) ?? 0) + 1);
    }
    for (const k of pick[dim]) if (!n.has(k)) n.set(k, 0);
    return n;
  };
  const loc = count('locations');
  const port = count('portfolios');
  const grp = count('groups');
  const prop = count('properties');
  const ordered = (m: Map<string, number>, label: (k: string) => string | undefined) =>
    [...m].map(([key, c]) => ({ key, label: label(key) ?? key, count: c }));
  return {
    locations: ordered(loc, (k) => f.locations.find((l) => String(l.id) === k)?.name).sort(byLabel),
    portfolios: ordered(port, (k) => groupName.get(k)).sort(byLabel),
    groups: ordered(grp, (k) => groupName.get(k)).sort(byLabel),
    // Tree order, so each part follows its property.
    // Tree order, each part indented under the one above it, at any depth (a building under a group of buildings
    // under a condo under the Rent Manager property).
    // Outside Insurance a level is a group, so it is not offered here unless an older pick still has it ticked.
    properties: f.properties.filter((p) => prop.has(p.id) && (pickable(f, p) || pick.properties.includes(p.id)))
      .map((p) => ({ key: p.id, label: p.label, count: prop.get(p.id) ?? 0, ...pickPlace(f, p), short: p.name })),
  };
}
const byLabel = (a: PickOption, b: PickOption) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });

/** The portfolio and other group names a property is in, for a column or an export. */
export function groupNamesOf(f: Foundation, id: string | null | undefined): { portfolios: string[]; groups: string[] } {
  const n = nodeOf(f, id);
  if (!n) return { portfolios: [], groups: [] };
  const out = { portfolios: [] as string[], groups: [] as string[] };
  for (const g of f.groups) if (n.groupIds.includes(g.id)) (g.kind === 'portfolio' ? out.portfolios : out.groups).push(g.name);
  return out;
}

/**
 * Properties for a picker in a form: tree order, parts labelled under their property. Properties not managed
 * (no longer managed, or insurance only), and their parts, are left out unless asked (`inactive`); with
 * `module`, so are the properties that module leaves out, except that Insurance's picker offers the insurance-only
 * and the company's own (never one no longer managed, unless `inactive`); with `rmOnly`, Insurance's own (not in
 * Rent Manager yet) are left out. A property that counts under another is never offered: its records go to that one.
 */
export const pickerChoices = (f: Foundation, opts: { inactive?: boolean; topOnly?: boolean; module?: ExclusionModule; rmOnly?: boolean } = {}) =>
  f.properties.filter((p) => !p.countsUnder && pickable(f, p)
    && (opts.inactive || (opts.module === 'insurance' ? p.status !== 'not_managed' : p.managed))
    && (!opts.module || opts.inactive || !excludedFrom(f, opts.module, p.id))
    && (!opts.rmOnly || !p.insuranceOnly) && (!opts.topOnly || !p.isPart)).map((p) => ({ id: p.id, label: p.label, ...pickPlace(f, p) }));

/**
 * The levels a form can offer as groups outside Insurance (a condo, a block of buildings): choosing one is
 * choosing everything under it. Same rules as `pickerChoices` for status and the module's exclusions.
 */
export const levelChoices = (f: Foundation, opts: { inactive?: boolean; module?: ExclusionModule } = {}) =>
  f.levels !== 'groups' ? [] : f.properties.filter((p) => p.isLevel && (opts.inactive || p.managed)
    && (!opts.module || opts.inactive || !excludedFrom(f, opts.module, p.id))).map((p) => ({ id: p.id, label: p.name, under: p.topName }));

/**
 * Every property choice a form offers, for `PropertyPicker` / `PropertySelect` (components/ui): the properties
 * (`pickerChoices`, each building with its Rent Manager property as `parent`), then the levels as property groups
 * (`levelChoices`) outside Insurance. `keep` adds ids a record already points at that the list would leave out,
 * so a form never loses what is saved.
 */
export function formChoices(f: Foundation, opts: { inactive?: boolean; module?: ExclusionModule; keep?: Iterable<string> } = {}) {
  const out: Array<{ id: string; name: string; depth: number; parent: string | null; short: string; level?: boolean }> = [
    ...pickerChoices(f, opts).map((c) => ({ id: c.id, name: c.label, depth: c.depth, parent: c.parent, short: nodeOf(f, c.id)?.name ?? c.label })),
    ...levelChoices(f, opts).map((c) => ({ id: c.id, name: `${c.label}${UNDER}${c.under}`, depth: 0, parent: null, short: c.label, level: true })),
  ];
  const have = new Set(out.map((c) => c.id));
  for (const id of opts.keep ?? []) {
    const n = nodeOf(f, id);
    if (!n || have.has(id)) continue;
    have.add(id);
    out.push({ id, name: n.label, depth: 0, parent: null, short: n.name, level: f.levels === 'groups' && n.isLevel ? true : undefined });
  }
  return out;
}
