/**
 * One property list. Rent Manager is the source: every portal property is one Rent Manager
 * property (scripts/sql/2026-11-18-rm-property-source.sql), or a part under one. AppWork and
 * Payroll name properties their own way and are linked to the portal's. Pure, so the matching
 * can be tested (npm run test:property-links).
 *
 * The portal only PROPOSES. A link counts for property scope once someone who manages
 * permissions has confirmed it (scripts/sql/2026-11-17-property-links.sql); until then a
 * record at that property is hidden from anyone limited to certain properties.
 *
 * Rent Manager locations are separate databases: a Rent Manager property is named by its
 * location and PropertyID together, and is only ever matched on its own name.
 */

/** Rent Manager is not a link: it is the source, tied on the property itself (rm_properties). */
export type LinkSystem = 'appwork' | 'payroll';

export type PortalProperty = { id: string; name: string; active?: boolean | null };

/** What an outside system says about one of its properties. */
export type Seen = {
  system: LinkSystem;
  location_id: number | null;
  location_name?: string | null;
  ext_id: string;
  ext_code: string | null;
  ext_name: string;
  /** Payroll only: the Rent Manager name Payroll keeps for this property. */
  rm_name?: string | null;
};

export type Proposal = Seen & {
  property_id: string | null;
  proposed_how: 'name' | 'code' | null;
};

/**
 * A name reduced to what matters for matching: case, spacing, punctuation and "&"/"and"
 * do not tell two buildings apart; numbers and words do.
 */
export const nameKey = (s: string | null | undefined): string =>
  String(s ?? '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '');

/** The one portal property with this name, or null when none or more than one has it. */
export function byName(props: PortalProperty[], name: string | null | undefined): PortalProperty | null {
  const k = nameKey(name);
  if (!k) return null;
  const hits = props.filter((p) => nameKey(p.name) === k);
  return hits.length === 1 ? hits[0] : null;
}

/**
 * The portal's guess for each outside property. Never a guess that could be two buildings:
 * only a name that matches exactly one portal property is proposed.
 */
export function propose(props: PortalProperty[], seen: Seen[]): Proposal[] {
  return seen.map((s) => {
    const direct = byName(props, s.ext_name);
    if (direct) return { ...s, property_id: direct.id, proposed_how: 'name' as const };
    // Payroll keeps each property's Rent Manager name beside its own short name.
    if (s.system === 'payroll' && s.rm_name) {
      const viaRm = byName(props, s.rm_name);
      if (viaRm) return { ...s, property_id: viaRm.id, proposed_how: 'code' as const };
    }
    return { ...s, property_id: null, proposed_how: null };
  });
}

/** The stored row a refresh writes. A row already decided keeps its decision. */
export type StoredLink = {
  system: LinkSystem; location_id: number | null; ext_id: string;
  status: 'proposed' | 'confirmed' | 'not_a_property';
  property_id: string | null;
};

export const linkKey = (l: { system: string; location_id: number | null; ext_id: string }) =>
  `${l.system}|${l.location_id ?? ''}|${l.ext_id}`;

/**
 * What a refresh writes: new outside properties are added as proposals; one already there
 * gets its name and code brought up to date; a decision (confirmed, or not a property) is
 * never changed by a refresh, and an undecided proposal takes the new guess.
 */
export function refreshPlan(proposals: Proposal[], stored: StoredLink[], now = new Date().toISOString()) {
  const have = new Map(stored.map((s) => [linkKey(s), s]));
  // Two batches, each with the same columns on every row: a batch that mixed shapes would
  // write null into the columns a row left out, and so wipe a decision.
  const undecided: any[] = [];
  const decided: any[] = [];
  for (const p of proposals) {
    const was = have.get(linkKey(p));
    const base = { system: p.system, location_id: p.location_id, location_name: p.location_name ?? null, ext_id: p.ext_id,
      ext_code: p.ext_code, ext_name: p.ext_name, seen_at: now };
    if (was && was.status !== 'proposed') decided.push(base);
    else undecided.push({ ...base, property_id: p.property_id, proposed_how: p.proposed_how, status: 'proposed' });
  }
  return { undecided, decided };
}

/* ------------------------------------------------------------ Rent Manager is the source */

export type RmProperty = { location_id: number; property_id: number; name: string; short_name: string | null;
  location_name?: string | null; is_property?: boolean; gone_at?: string | null };
export type PortalTop = { id: string; name: string; rm_location_id: number | null; rm_property_id: number | null;
  /** 'insurance': Insurance's own, not in Rent Manager yet; it never holds up the morning's additions. */
  source?: string | null;
  parent_property_id: string | null };

export const rmKey = (r: { location_id: number; property_id: number }) => `${r.location_id}|${r.property_id}`;

/**
 * Names that are the same property said a little differently ("231 Farmington" and "231
 * Farmington Avenue", "Nova Realty Management" and "Nova Realty Management LLC"): reduced as
 * above, one starts with the other, and the shorter has at least 6 characters. Only ever a
 * proposal: a person confirms every tie.
 */
export const nearName = (a: string, b: string) => {
  const x = nameKey(a), y = nameKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 6 && long.startsWith(short);
};

/**
 * For each portal property not yet tied to Rent Manager, the Rent Manager property it most
 * likely is: an exact name first, else a near one; only when exactly one untied Rent Manager
 * property (a real building) fits, and never one another portal property also wants.
 */
export function proposeTies(untied: PortalTop[], rm: RmProperty[], tied: Set<string>) {
  const free = rm.filter((r) => r.is_property !== false && !r.gone_at && !tied.has(rmKey(r)));
  const first = untied.map((p) => {
    const exact = free.filter((r) => nameKey(r.name) === nameKey(p.name));
    const near = exact.length ? exact : free.filter((r) => nearName(r.name, p.name));
    return { property: p, guess: near.length === 1 ? near[0] : null, how: exact.length === 1 ? 'name' as const : near.length === 1 ? 'near' as const : null };
  });
  // Two portal properties guessing the same Rent Manager property: neither is proposed.
  const counts = new Map<string, number>();
  for (const f of first) if (f.guess) counts.set(rmKey(f.guess), (counts.get(rmKey(f.guess)) ?? 0) + 1);
  return first.map((f) => (f.guess && counts.get(rmKey(f.guess))! > 1 ? { ...f, guess: null, how: null } : f));
}

/**
 * What the morning read of Rent Manager changes:
 *   - every portal property tied to a Rent Manager property takes its name;
 *   - once nothing in the portal is left untied, every real Rent Manager property not yet in
 *     the portal is added (until then they wait, so one already here isn't added twice).
 */
export function syncPlan(rm: RmProperty[], portal: PortalTop[]) {
  const byRm = new Map(rm.map((r) => [rmKey(r), r]));
  const renames = portal
    .filter((p) => p.rm_property_id != null && p.rm_location_id != null)
    .map((p) => ({ p, r: byRm.get(rmKey({ location_id: p.rm_location_id!, property_id: p.rm_property_id! })) }))
    .filter(({ p, r }) => r && r.name.trim() && r.name.trim() !== p.name)
    .map(({ p, r }) => ({ id: p.id, name: r!.name.trim() }));
  // Insurance's own properties wait to be tied on purpose (Rent Manager doesn't have them yet), so they never
  // hold back adding what Rent Manager has.
  const untied = portal.filter((p) => p.parent_property_id == null && p.rm_property_id == null && p.source !== 'insurance');
  const tied = new Set(portal.filter((p) => p.rm_property_id != null)
    .map((p) => rmKey({ location_id: p.rm_location_id!, property_id: p.rm_property_id! })));
  const waiting = rm.filter((r) => r.is_property !== false && !r.gone_at && !tied.has(rmKey(r)));
  return { renames, untied: untied.length, add: untied.length ? [] : waiting, waiting };
}

/* ---------------------------------------- owning entity and units, from Rent Manager */

/** Nova's own management companies, which most locations carry in Billing Name 1: never an owner. */
export const NOVA_MANAGERS = ['nova realty management llc', 'nova management llc'];

/**
 * The owning entity Rent Manager gives a property (owner, Nov 26 2026): its Billing Name 1, unless
 * that is empty or one of Nova's own management companies, and then its primary owner's name.
 * Null when Rent Manager has neither.
 */
export function entityNameFor(billingName: string | null | undefined, ownerName: string | null | undefined): string | null {
  const b = (billingName ?? '').trim();
  const o = (ownerName ?? '').trim();
  if (b && !NOVA_MANAGERS.includes(b.toLowerCase())) return b;
  return o || null;
}

export type DetailsRow = {
  id: string; name: string; rm_synced_at: string | null;
  entity_id: string | null; entity_name: string | null; unit_count: number | null;
  rm: { billing_name: string | null; owner_name: string | null; unit_count: number | null } | null;
};
export type DetailsChange = {
  id: string; name: string; reviewed: boolean;
  entity: { from: string | null; to: string } | null;
  units: { from: number | null; to: number } | null;
};

/**
 * What Rent Manager would change on each tied top-level property: its owning entity (compared by
 * name, ignoring case and spacing) and its unit count. A property never reviewed waits for someone
 * to apply it; a reviewed one is kept in step by the morning read. Nothing is changed where Rent
 * Manager says nothing (no name, no unit count).
 */
export function detailsPlan(rows: DetailsRow[]): DetailsChange[] {
  const same = (a: string | null, b: string | null) => nameKey(a) === nameKey(b);
  const out: DetailsChange[] = [];
  for (const r of rows) {
    if (!r.rm) continue;
    const want = entityNameFor(r.rm.billing_name, r.rm.owner_name);
    const entity = want && !same(want, r.entity_name) ? { from: r.entity_name, to: want } : null;
    const units = r.rm.unit_count != null && r.rm.unit_count !== r.unit_count
      ? { from: r.unit_count, to: r.rm.unit_count } : null;
    if (entity || units) out.push({ id: r.id, name: r.name, reviewed: !!r.rm_synced_at, entity, units });
  }
  return out;
}
