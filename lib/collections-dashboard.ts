/**
 * The Collections Dashboard, worked out by the portal from Rent Manager's own
 * records: tenants, leases, units, properties, charges and their allocations.
 *
 * Until now the numbers came from three custom Report Writer reports emailed at
 * 5 AM ("Dashboard Owes (Daily)", "Collections by Property", "PM Collections"),
 * which the API can read but not run. Their formulas are ported here line by
 * line, and the charge-type lists they use are read from the reports
 * themselves on every run, so a code added to a report in Rent Manager is
 * picked up here with no change.
 *
 * What each Report Writer function means, as reproduced (checked against the
 * 11/8/2026 reports, tenant by tenant, to the cent):
 *
 *  - An allocation is a payment or credit applied to a charge. "EntityTransfer"
 *    rows are the bookkeeping half of a deposit transfer and are not counted
 *    (with them a charge would be paid twice; without them every charge's
 *    allocations add up to Rent Manager's own AmountAllocated).
 *  - OpenChargesAmount(types, from, to, asOf): the tenant's charges dated
 *    from..to, less what was allocated to them on or before asOf.
 *  - Lease.TotalCharged(types, start, end): the tenant's charges on that
 *    lease's unit dated start..end (the whole month, even days still ahead).
 *  - Lease.TotalAllocations(types, from, start, end, ..., asOf): allocations on
 *    or before asOf to those charges; "" = every allocation, "PR" = payments,
 *    "WO" = credits whose charge type is WO. So:
 *        charged = charges − credits (other than write-offs)
 *        open    = charges − payments − credits (other than write-offs)
 *    A write-off leaves the charge open, as the reports have it.
 *  - Balance(asOf): the tenant's balance on that day, i.e. today's balance
 *    without what was posted after it.
 *
 * Pure functions below `pullLocation`; the pull is the only part that talks
 * to Rent Manager. Server-only.
 */
import type { RmClient } from '@/lib/rm-client';
import { groupNamesOf, nodeOf, propertyForRm, type Foundation } from '@/lib/property-foundation';

/* ------------------------------------------------------------------ config */

/** A location's name as the figures say it (in lines to look into, and on each tenant row). */
export type LocKey = string;
export type DashLocation = { key: LocKey; id: number; name: string };
export const OWES_REPORT = 'Dashboard Owes (Daily)';

/**
 * The locations Performance reads (owner, Dec 15 2026): every Rent Manager location that holds a managed
 * property, from the one property foundation. Each is read only if its Rent Manager has the "Dashboard
 * Owes (Daily)" report the charge types come from; one without it is left off and said once
 * (`NoOwesReport`). Until then it was a list of three locations here.
 */
export function dashboardLocations(f: Foundation): DashLocation[] {
  const ids = new Set<number>();
  for (const n of f.properties) if (n.active && !n.isPart && n.locationId != null) ids.add(n.locationId);
  return [...ids].sort((a, b) => a - b).map((id) => {
    const name = f.locations.find((l) => l.id === id)?.name ?? `Location ${id}`;
    return { key: name, id, name };
  });
}

/** A location whose Rent Manager has no "Dashboard Owes (Daily)" report: left off the figures, not a failed run. */
export class NoOwesReport extends Error {}

/**
 * Where a Rent Manager property counts on the dashboard (owner, Dec 15 2026): its portal property and
 * the portfolio group that holds it (Lists › Property groups, kind portfolio), from the one property
 * foundation. Until then the portfolios were a list of their own here, by name (231 Farmington Avenue
 * sat under Nova South; Alden-Dean and West Main Street were spelled their own way).
 *   - null: not a portal property, or not managed (`active = false`): never on the dashboard, never a
 *     problem. The management company's own properties are not portal properties.
 *   - portfolio null: a portal property in no portfolio group: off the figures, and said as a problem
 *     when it has a manager (it should be in one).
 */
export type DashPlace = { propertyId: string; portfolio: string | null };
export type DashPlaces = { place: (loc: number, rmPropertyId: number, name: string) => DashPlace | null; portfolios: string[] };

export function dashboardPlaces(f: Foundation, read: number[] = dashboardLocations(f).map((l) => l.id)): DashPlaces {
  const place = (loc: number, rmPropertyId: number, name: string): DashPlace | null => {
    const id = propertyForRm(f, loc, { rmPropertyId, name });
    const n = nodeOf(f, id);
    if (!id || !n || !n.active) return null;
    return { propertyId: id, portfolio: groupNamesOf(f, id).portfolios.sort((a, b) => a.localeCompare(b))[0] ?? null };
  };
  // Every portfolio holding a managed property in the locations read: each one should have rows.
  const locs = new Set(read);
  const portfolios = new Set<string>();
  for (const n of f.properties) if (n.active && !n.isPart && n.locationId != null && locs.has(n.locationId)) for (const g of groupNamesOf(f, n.id).portfolios) portfolios.add(g);
  return { place, portfolios: [...portfolios].sort((a, b) => a.localeCompare(b)) };
}
/** Tenants known to hold two active leases on purpose, never flagged (owner, Oct 19 2026: a PM's own
 *  lease). A server setting, COLLECTIONS_KNOWN_MULTI_LEASE, as "last, first|unit" separated by ";":
 *  the names are real people's, and the code is public (Dec 2 2026). */
const knownOk = () => new Set((process.env.COLLECTIONS_KNOWN_MULTI_LEASE ?? '').split(';')
  .map((s) => s.trim().toLowerCase()).filter(Boolean));

/** The charge-type lists a location's report uses. */
export type TypeLists = { rentOpen: string[]; rent: string[]; other: string[] };

/** Read from the report's "before report" script; the defaults are what SBM's held on 11/9/2026. */
export function parseTypeLists(script: string): TypeLists | null {
  const grab = (name: string) => {
    const m = new RegExp(`\\$${name}\\s*=\\s*"([^"]*)"`).exec(script);
    return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : null;
  };
  const rentOpen = grab('rentTypes'), rent = grab('cRent'), other = grab('cOther');
  if (!rentOpen || !rent || !other) return null;
  return { rentOpen, rent, other };
}

/* --------------------------------------------------------------- the data */

export type Alloc = { date: string; amount: number; src: 'PR' | 'WO' | 'CR' };
export type Charge = { id: number; tenant: number; unit: number; date: string; amount: number; code: string; allocs: Alloc[] };
export type Lease = { unit: number; moveIn: string | null; moveOut: string | null };
export type Tenant = { id: number; name: string; status: string; balance: number; leases: Lease[] };
export type Unit = { id: number; name: string; property: number; pm: string };
export type Property = { id: number; name: string; manager: string };

/** One location as read from Rent Manager for one day. `balance` on each tenant is already as of that day. */
export type RawLocation = {
  key: LocKey; id: number; asOf: string; types: TypeLists;
  tenants: Tenant[]; units: Unit[]; properties: Property[]; charges: Charge[];
  /** TenantID → the subsidy agencies set on the tenant in Rent Manager. */
  agencies: Record<number, string[]>;
};

/* ------------------------------------------------------------------ dates */

const d10 = (x: unknown): string | null => (x ? String(x).slice(0, 10) : null);
const pad = (n: number) => String(n).padStart(2, '0');
export function monthStartOf(d: string) { return d.slice(0, 8) + '01'; }
export function monthEndOf(d: string) {
  const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
  return `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}
/** The first of the month `n` months before the month of `d`. */
export function monthsBack(d: string, n: number) {
  let y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)) - n;
  while (m < 1) { m += 12; y--; }
  return `${y}-${pad(m)}-01`;
}
export function dayBefore(d: string) {
  const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
}
const r2 = (x: number) => Math.round(x * 100) / 100;
const fmtUS = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}/${d.slice(0, 4)}`;

/* ----------------------------------------------------- the report formulas */

const upper = (l: string[]) => new Set(l.map((s) => s.toUpperCase()));

function allocated(c: Charge, asOf: string, src?: Alloc['src']) {
  let s = 0;
  for (const a of c.allocs) if (a.date <= asOf && (!src || a.src === src)) s += a.amount;
  return s;
}

/** OpenChargesAmount(types, from, to, asOf); `types` null = every charge type. */
export function openCharges(cs: Charge[], types: Set<string> | null, from: string, to: string, asOf: string) {
  let s = 0;
  for (const c of cs) {
    if (c.date < from || c.date > to) continue;
    if (types && !types.has(c.code.toUpperCase())) continue;
    s += c.amount - allocated(c, asOf);
  }
  return s;
}

export type Money6 = { cR: number; cS: number; cO: number; oR: number; oS: number; oO: number };

/** One lease's month: charged and open rent, Section 8 and other (the Collections by Property formulas). */
export function leaseMonth(cs: Charge[], unit: number, t: TypeLists, asOf: string): Money6 {
  const ms = monthStartOf(asOf), me = monthEndOf(asOf);
  const out: Money6 = { cR: 0, cS: 0, cO: 0, oR: 0, oS: 0, oO: 0 };
  const groups: [keyof Money6, keyof Money6, Set<string>][] = [
    ['cR', 'oR', upper(t.rent)], ['cS', 'oS', new Set(['SEC8'])], ['cO', 'oO', upper(t.other)]];
  for (const c of cs) {
    if (c.unit !== unit || c.date < ms || c.date > me) continue;
    const code = c.code.toUpperCase();
    for (const [ck, ok, types] of groups) {
      if (!types.has(code)) continue;
      const y = allocated(c, asOf), p = allocated(c, asOf, 'PR'), w = allocated(c, asOf, 'WO');
      out[ck] += c.amount - y + p + w;
      out[ok] += c.amount - y + w;
    }
  }
  return out;
}

/** Everything the "Dashboard Owes (Daily)" report says about one tenant. */
export type TenantCalc = {
  tenant: Tenant;
  units: number[];
  /** The report lists the tenant (has a unit, and is not Past unless charged this month). */
  listed: boolean;
  open_rent: number; open_s8: number; open_other: number; open_prior: number; unapplied: number; balance: number;
  /** Open Section 8 by the month it was charged: this month, 1, 2, 3–5, 6–11, 12+ months ago. */
  s8: [number, number, number, number, number, number];
  month: Money6;
  /** The same per unit, for the per-property and per-manager rows. */
  perUnit: Map<number, Money6>;
};

export function tenantCalc(t: Tenant, cs: Charge[], units: Map<number, Unit>, types: TypeLists, asOf: string): TenantCalc {
  const ms = monthStartOf(asOf), prevEnd = dayBefore(ms), old = '1900-01-01';
  const ids: number[] = [];
  for (const l of t.leases) if (units.has(l.unit) && !ids.includes(l.unit)) ids.push(l.unit);
  // $curCh: positive charges posted this month through the as-of day (payments are never charges here).
  const curCh = cs.reduce((s, c) => s + (c.date >= ms && c.date <= asOf && c.amount > 0 ? c.amount : 0), 0);
  const listed = ids.length > 0 && (t.status !== 'Past' || curCh > 0);
  const rentT = upper(types.rentOpen), s8T = new Set(['SEC8']);
  const oRC = openCharges(cs, rentT, ms, asOf, asOf);
  const oS8 = openCharges(cs, s8T, ms, asOf, asOf);
  const oMon = openCharges(cs, null, ms, asOf, asOf);
  const oPrior = openCharges(cs, null, old, prevEnd, asOf);
  const s8: TenantCalc['s8'] = [
    oS8,
    openCharges(cs, s8T, monthsBack(asOf, 1), prevEnd, asOf),
    openCharges(cs, s8T, monthsBack(asOf, 2), dayBefore(monthsBack(asOf, 1)), asOf),
    openCharges(cs, s8T, monthsBack(asOf, 5), dayBefore(monthsBack(asOf, 2)), asOf),
    openCharges(cs, s8T, monthsBack(asOf, 11), dayBefore(monthsBack(asOf, 5)), asOf),
    openCharges(cs, s8T, old, dayBefore(monthsBack(asOf, 11)), asOf),
  ].map(r2) as TenantCalc['s8'];
  const month: Money6 = { cR: 0, cS: 0, cO: 0, oR: 0, oS: 0, oO: 0 };
  const perUnit = new Map<number, Money6>();
  for (const u of ids) {
    const m = leaseMonth(cs, u, types, asOf);
    perUnit.set(u, m);
    for (const k of Object.keys(month) as (keyof Money6)[]) month[k] += m[k];
  }
  for (const m of [month, ...perUnit.values()]) for (const k of Object.keys(m) as (keyof Money6)[]) m[k] = r2(m[k]);
  return {
    tenant: t, units: ids, listed,
    open_rent: r2(oRC), open_s8: r2(oS8), open_other: r2(oMon - oRC - oS8), open_prior: r2(oPrior),
    unapplied: r2(t.balance - oMon - oPrior), balance: r2(t.balance), s8, month, perUnit,
  };
}

/* ------------------------------------------------- the dashboard's own rules */

export function firstName(pm: string | null | undefined): string | null {
  const p = String(pm ?? '').trim();
  if (!p || p.toLowerCase().startsWith('nova') || p.toLowerCase().includes('not a valid')) return null;
  // The first word, as a name: "PALOMA BARDO" and "paloma bardo" both show "Paloma".
  const w = p.split(/\s+/)[0];
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

/** The unit's manager as the reports read it: the unit's "Property Manager" field, else the property's manager. */
function unitManager(u: Unit, props: Map<number, Property>) {
  const v = u.pm.trim();
  if (v && !v.toLowerCase().includes('not a valid')) return v;
  return props.get(u.property)?.manager ?? '';
}

export type CollectionsRow = {
  portfolio: string; property: string; manager: string;
  /** The portal property and the Rent Manager location (since Dec 15 2026; earlier days have neither). */
  property_id?: string; loc_id?: number;
  /** One row per manager across the property (Carriage-Regency): only for whoever has the whole location. */
  by_manager?: boolean;
  rent_charged: number; s8_charged: number; other_charged: number; rent_open: number; s8_open: number; other_open: number;
  month: string; through: string;
};
export type OwesRow = {
  id: number; tenant: string; units: string; property: string; portfolio: string; manager: string; managers: string;
  status: string; moved_out: string; open_rent: number; open_s8: number; open_other: number; open_prior: number;
  open_s8_prior: number; unapplied: number; balance: number; month: string; through: string;
  loc: LocKey; tenant_id: number; property_id?: string; loc_id?: number;
};
export type SubsidyRow = {
  id: number; tenant: string; units: string; property: string; portfolio: string; manager: string; loc: LocKey;
  property_id?: string; loc_id?: number;
  status: string; moved_out: string; s_month: number; s_1: number; s_2: number; s_3_5: number; s_6_11: number; s_12p: number;
  s_total: number; balance: number; month: string; through: string; agency: string; tenant_id: number;
};
export type Issues = { problems: string[]; investigate: string[]; left_out: string[] };
export type Dashboard = {
  as_of: string; month: string; through: string;
  collections: CollectionsRow[]; owes: OwesRow[]; subsidy: SubsidyRow[]; issues: Issues;
  counts: { owes_rows: number; owed: number; collections_rows: number; subsidy_rows: number; subsidy_open: number };
};

const MONEY: [keyof CollectionsRow, keyof Money6][] = [
  ['rent_charged', 'cR'], ['s8_charged', 'cS'], ['other_charged', 'cO'],
  ['rent_open', 'oR'], ['s8_open', 'oS'], ['other_open', 'oO']];

/**
 * The whole dashboard from the three locations, with the rules the owner set for it
 * (10/9–10/30/2026), as the daily builder had them:
 *  - tenants with a unit only; counted this month if a lease was active on any
 *    day of the month through the as-of day (so those who moved out this month
 *    still count), or if charged this month;
 *  - each tenant under the property and manager of the lease active on the
 *    as-of day (else the latest lease active this month); several leases
 *    active at once → counted under the first and listed to look into;
 *  - each property under its portfolio group (dashboardPlaces; owner, Dec 15 2026);
 *  - collections: SBM and Nova one row per property, Carriage one row per
 *    manager (by the unit's Property Manager, as the PM Collections pages do).
 */
export function buildDashboard(locs: RawLocation[], asOf: string,
  /** "location:PropertyID" keys left out in Setup (Collections setup › Left out of Performance, owner Dec 14 2026):
   *  off every figure, and never reported as a problem. */
  leftOut: Iterable<string>, places: DashPlaces): Dashboard {
  const skip = new Set([...leftOut].map(String));
  const issues: Issues = { problems: [], investigate: [], left_out: [] };
  const ms = monthStartOf(asOf);
  const month = new Date(asOf + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const through = fmtUS(asOf);
  const owes: Omit<OwesRow, 'id'>[] = [];
  const subsidy: Omit<SubsidyRow, 'id'>[] = [];
  const collections: CollectionsRow[] = [];
  const noPortfolio = new Set<string>();

  for (const L of locs) {
    const units = new Map(L.units.map((u) => [u.id, u]));
    const props = new Map(L.properties.map((p) => [p.id, p]));
    const byTenant = new Map<number, Charge[]>();
    for (const c of L.charges) {
      const a = byTenant.get(c.tenant);
      if (a) a.push(c); else byTenant.set(c.tenant, [c]);
    }
    const coll = new Map<string, CollectionsRow>();
    const seen = new Set<string>();
    /* One row per manager for a property whose units name more than one Property Manager in Rent Manager
       (Carriage-Regency, owner Nov 2026: the PM Collections pages); one row under the property's manager
       for every other. Until Dec 15 2026 this was decided by the location (Carriage's alone). */
    const unitPms = new Map<number, Set<string>>();
    for (const u of L.units) {
      const m = firstName(u.pm);
      if (m) unitPms.set(u.property, (unitPms.get(u.property) ?? new Set<string>()).add(m));
    }
    const byManager = (propertyId: number) => (unitPms.get(propertyId)?.size ?? 0) > 1;

    for (const t of L.tenants) {
      const calc = tenantCalc(t, byTenant.get(t.id) ?? [], units, L.types, asOf);

      // Collections by property / by PM: every tenant's leases, as the property reports loop over units.
      for (const [uid, m] of calc.perUnit) {
        const u = units.get(uid)!; const p = props.get(u.property);
        const at = p ? places.place(L.id, p.id, p.name) : null;
        if (!p || !at || skip.has(`${L.id}:${p.id}`)) continue;
        if (Object.values(m).every((v) => Math.abs(v) < 0.005)) continue;
        let key: string, row: Omit<CollectionsRow, keyof Money6 | 'rent_charged' | 's8_charged' | 'other_charged' | 'rent_open' | 's8_open' | 'other_open'>;
        // A property in no portfolio group (the owners' own, with no manager, which the reports never ran for) is off the figures.
        if (!at.portfolio) { if (p.manager) noPortfolio.add(p.name); continue; }
        const ids = { property_id: at.propertyId, loc_id: L.id };
        if (byManager(p.id)) {
          const mgr = firstName(u.pm);
          if (!mgr) { issues.problems.push(`${p.name} unit ${u.name}: no Property Manager on the unit in Rent Manager; its charges are not on any manager's row`); continue; }
          key = `${at.portfolio}|${p.name}|${mgr}`; row = { portfolio: at.portfolio, property: p.name, manager: mgr, month, through, ...ids, by_manager: true };
        } else {
          const one = [...(unitPms.get(p.id) ?? [])];
          const mgr = firstName(p.manager) ?? (one.length === 1 ? one[0] : null);
          if (!mgr) { issues.problems.push(`${p.name}: no property manager set on the property in Rent Manager`); continue; }
          key = `${at.portfolio}|${p.name}`; row = { portfolio: at.portfolio, property: p.name, manager: mgr, month, through, ...ids };
        }
        const c = coll.get(key) ?? { ...row, rent_charged: 0, s8_charged: 0, other_charged: 0, rent_open: 0, s8_open: 0, other_open: 0 };
        for (const [ck, mk] of MONEY) (c as any)[ck] += m[mk];
        coll.set(key, c);
      }

      if (!calc.listed) continue;
      const bal = calc.balance;
      const charged = ['cR', 'cS', 'cO', 'oR', 'oS', 'oO'].some((k) => Math.abs((calc.month as any)[k]) > 0.004);
      const hasSub = calc.s8.some((v) => v > 0.004);
      if (bal <= 0.004 && !charged && !hasSub) continue;

      const leases = t.leases.filter((l) => units.has(l.unit)).map((l) => {
        const u = units.get(l.unit)!; const p = props.get(u.property);
        const at = p ? places.place(L.id, p.id, p.name) : null;
        return { u, prop: p?.name ?? '', at, off: !!p && (!at || skip.has(`${L.id}:${p.id}`)), pm: unitManager(u, props), mi: l.moveIn, mo: l.moveOut,
          now: !!l.moveIn && l.moveIn <= asOf && (!l.moveOut || l.moveOut > asOf),
          month: !!l.moveIn && l.moveIn <= asOf && (!l.moveOut || l.moveOut >= ms) };
      });
      if (leases.length && leases.every((l) => l.off)) continue;
      const ok = leases.filter((l) => !l.off);
      const now = ok.filter((l) => l.now), inMonth = ok.filter((l) => l.month);
      let act = now;
      if (!act.length && inMonth.length) act = [...inMonth].sort((a, b) => String(b.mo ?? asOf).localeCompare(String(a.mo ?? asOf)));
      else if (!act.length && charged && ok.length) act = [...ok].sort((a, b) => String(b.mi ?? '').localeCompare(String(a.mi ?? ''))).slice(0, 1);
      if (!act.length) {
        if (bal > 0.004 && t.status === 'Current' && leases.length) {
          issues.left_out.push(`${L.key} ${t.name} (${leases.map((l) => l.u.name).join(', ')}): no lease active this month, balance $${bal.toFixed(2)}`);
        }
        continue;
      }
      if (now.length > 1 && !knownOk().has(`${t.name.toLowerCase()}|${now[0].u.name.toLowerCase()}`)) {
        issues.investigate.push(`${L.key} ${t.name}: ${now.length} active leases (${now.map((l) => `${l.u.name} ${l.prop} ${l.pm}`).join(', ')}); counted under ${now[0].u.name}`);
      }
      const a = act[0];
      const port = a.at?.portfolio ?? null;
      if (!port) { if (props.get(a.u.property)?.manager) noPortfolio.add(a.prop); continue; }
      const mgr = firstName(a.pm);
      if (!mgr) { issues.problems.push(`${L.key} ${t.name} ${a.u.name}: unknown property manager "${a.pm}"`); continue; }
      const dedupe = `${t.name.toLowerCase()}|${a.u.name.toLowerCase()}|${port}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      const moved = now.length ? '' : a.mo ? `moved out ${a.mo.slice(5, 7)}/${a.mo.slice(8, 10)}/${a.mo.slice(0, 4)}` : '';
      const place = { units: a.u.name, property: a.prop, portfolio: port, manager: mgr, property_id: a.at!.propertyId, loc_id: L.id };
      if (bal > 0.004) {
        owes.push({ ...place, tenant: t.name, tenant_id: t.id, loc: L.key,
          managers: [...new Set(act.map((l) => firstName(l.pm) ?? l.pm))].sort().join(', '),
          status: t.status, moved_out: moved,
          open_rent: calc.open_rent, open_s8: calc.open_s8, open_other: calc.open_other, open_prior: calc.open_prior,
          open_s8_prior: r2(calc.s8.slice(1).reduce((s, v) => s + v, 0)), unapplied: calc.unapplied, balance: bal, month, through });
      }
      const sTot = r2(calc.s8.reduce((s, v) => s + v, 0));
      if (hasSub) {
        subsidy.push({ ...place, tenant: t.name, tenant_id: t.id, loc: L.key, status: t.status, moved_out: moved,
          s_month: calc.s8[0], s_1: calc.s8[1], s_2: calc.s8[2], s_3_5: calc.s8[3], s_6_11: calc.s8[4], s_12p: calc.s8[5],
          s_total: sTot, balance: bal, month, through, agency: (L.agencies[t.id] ?? []).slice().sort().join(' + ') });
      }
    }
    for (const c of coll.values()) {
      for (const [ck] of MONEY) (c as any)[ck] = r2((c as any)[ck]);
      collections.push(c);
    }
  }

  for (const p of noPortfolio) issues.problems.push(`${p}: has a manager but is in no portfolio (Lists › Property groups); it is left off the dashboard`);
  for (const p of places.portfolios) {
    if (!collections.some((r) => r.portfolio === p)) issues.problems.push(`No collections rows for portfolio ${p}`);
  }
  collections.sort((a, b) => a.portfolio.localeCompare(b.portfolio) || a.property.localeCompare(b.property) || a.manager.localeCompare(b.manager));
  const ow = owes.sort((a, b) => b.balance - a.balance).map((r, i) => ({ id: i + 1, ...r }));
  const sub = subsidy.map((r, i) => ({ id: i + 1, ...r }));
  return {
    as_of: asOf, month, through, collections, owes: ow, subsidy: sub, issues,
    counts: { owes_rows: ow.length, owed: r2(ow.reduce((s, r) => s + r.balance, 0)), collections_rows: collections.length,
      subsidy_rows: sub.length, subsidy_open: r2(sub.reduce((s, r) => s + r.s_total, 0)) },
  };
}

/* ------------------------------------------------------ reading Rent Manager */

const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const CHARGE_FIELDS = 'ChargeID,AccountID,AccountType,Amount,TransactionDate,UnitID,ChargeTypeID,Allocations';

const PAGE = 1000;

/** Waits before trying a read again after a gateway error or no answer (Rent Manager's 502s pass in seconds). */
const RETRY_MS = [2_000, 5_000, 10_000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const transient = (e: any) => [502, 503, 504].includes(Number(e?.status))
  || (!e?.status && /did not answer|could not reach/i.test(String(e?.message ?? '')));

/** One read from Rent Manager, tried again on a gateway error (502/503/504) or no answer. */
export async function getWithRetry(rm: Pick<RmClient, 'request'>, path: string, loc: number, query: Record<string, string | number>,
  waits: number[] = RETRY_MS) {
  for (let i = 0; ; i++) {
    try { return await rm.request('GET', path, { locationId: loc, query }); }
    catch (e) {
      if (i >= waits.length || !transient(e)) throw e;
      await sleep(waits[i]);
    }
  }
}

/**
 * Every record of a resource, the way the Rent Manager connector reads it
 * (NovaManage/rm-mcp-server, pullAll):
 *
 *  1. A thousand at a time by ID (ID greater than the last one read), sorted
 *     with `orderby` — page numbers over a list being written to can skip or
 *     repeat records. Every page is checked to really be in ascending ID
 *     order: Rent Manager does not always honour the sort (Charges with
 *     their allocations, for one), and paging by ID on an unsorted answer
 *     skips records.
 *  2. If it is not sorted, or Rent Manager refuses the sort (HTTP 400), the
 *     whole read starts again by page number, with repeats dropped by ID.
 *
 * Either way the count read must equal Rent Manager's own total, or the run
 * stops rather than show a number short.
 */
export async function keyed(rm: Pick<RmClient, 'request'>, path: string, loc: number, idField: string, query: Record<string, string> = {},
  waits: number[] = RETRY_MS) {
  const fields = query.fields && !query.fields.split(',').includes(idField) ? `${idField},${query.fields}` : query.fields;
  const base = { ...query, ...(fields ? { fields } : {}) };
  const id = (x: any) => Number(x?.[idField]);
  const check = (n: number, total: number | null, how: string) => {
    if (total != null && n !== total) throw new Error(`${path} in location ${loc}: read ${n} of ${total} records (${how}); nothing was saved`);
  };

  // 1. By ID, sorted by ID.
  try {
    const rows: any[] = []; let last: number | null = null; let total: number | null = null;
    for (let i = 0; i < 500; i++) {
      const filters = [query.filters, last !== null ? `${idField},gt,${last}` : null].filter(Boolean).join(';');
      const r = await getWithRetry(rm, path, loc,
        { ...base, ...(filters ? { filters } : {}), orderby: idField, pagesize: PAGE, pagenumber: 1 }, waits);
      const got: any[] = Array.isArray(r.data) ? r.data : [];
      if (i === 0) total = r.total;
      if (got.length && !Number.isFinite(id(got[0]))) throw new Error('unsorted');
      for (let k = 1; k < got.length; k++) if (!(id(got[k]) > id(got[k - 1]))) throw new Error('unsorted');
      if (last !== null && got.length && !(id(got[0]) > last)) throw new Error('unsorted');
      rows.push(...got);
      if (got.length < PAGE) break;
      last = id(got[got.length - 1]);
    }
    check(rows.length, total, `by ${idField}`);
    return rows;
  } catch (e: any) {
    if (!(e?.message === 'unsorted' || e?.status === 400)) throw e;
  }

  // 2. By page number, repeats dropped.
  const out = new Map<number, any>(); let total: number | null = null;
  for (let page = 1; page < 500; page++) {
    const r = await getWithRetry(rm, path, loc, { ...base, pagesize: PAGE, pagenumber: page }, waits);
    const got: any[] = Array.isArray(r.data) ? r.data : [];
    total = r.total ?? total;
    for (const x of got) out.set(id(x), x);
    if (got.length < PAGE || (total != null && page * PAGE >= total)) break;
  }
  check(out.size, total, 'by page number');
  return [...out.values()];
}

/**
 * One location from Rent Manager, as of a day (normally yesterday, as the 5 AM
 * reports were; today when someone presses Refresh).
 *
 * Charges read: every charge dated this month, every charge not yet fully
 * paid, and every charge something was applied to after the as-of day (paid
 * since, so open then). That is every charge any of the formulas can see.
 */
export async function pullLocation(rm: RmClient, loc: { key: LocKey; id: number }, asOf: string): Promise<RawLocation> {
  const id = loc.id;
  const ms = monthStartOf(asOf);

  // The report's own charge-type lists.
  const rep = await getWithRetry(rm, 'ReportWriterReports', id,
    { filters: `Name,eq,${OWES_REPORT}`, fields: 'ReportWriterReportID,Name,ExecuteBeforeReportScript' });
  const reports: any[] = Array.isArray(rep.data) ? rep.data : [];
  const def = reports.find((r) => String(r.Name).trim() === OWES_REPORT);
  const types = def ? parseTypeLists(String(def.ExecuteBeforeReportScript ?? '')) : null;
  if (!def) throw new NoOwesReport(`${loc.key}: Rent Manager has no "${OWES_REPORT}" report, so this location is not on the figures`);
  if (!types) throw new Error(`${loc.key}: the "${OWES_REPORT}" report in Rent Manager could not be read for its charge types`);

  // One read at a time, as the Rent Manager connector reads: several large reads at once drew a 502 from its gateway.
  const chargeTypes = await keyed(rm, 'ChargeTypes', id, 'ChargeTypeID', { fields: 'ChargeTypeID,Name' });
  const properties = await keyed(rm, 'Properties', id, 'PropertyID', { fields: 'PropertyID,Name,ManagerName' });
  const unitRows = await keyed(rm, 'Units', id, 'UnitID', { fields: 'UnitID,Name,PropertyID,UserDefinedValues', embeds: 'UserDefinedValues' });
  const tenantRows = await keyed(rm, 'Tenants', id, 'TenantID', { fields: 'TenantID,FirstName,LastName,Status,Balance,Leases', embeds: 'Balance,Leases' });
  const code = new Map<number, string>(chargeTypes.map((c) => [Number(c.ChargeTypeID), String(c.Name ?? '').trim()]));
  const woTypes = chargeTypes.filter((c) => String(c.Name).trim().toUpperCase() === 'WO').map((c) => Number(c.ChargeTypeID));

  // Credits that are write-offs ("WO"): only their IDs are needed.
  const woCredits = new Set<number>();
  if (woTypes.length) {
    const cr = await keyed(rm, 'Credits', id, 'CreditID', { filters: `ChargeTypeID,in,(${woTypes.join(',')})`, fields: 'CreditID' });
    for (const c of cr) woCredits.add(Number(c.CreditID));
  }

  // What was posted or applied after the as-of day.
  const payLate = await keyed(rm, 'Payments', id, 'PaymentID', { filters: `TransactionDate,gt,${asOf}`, fields: 'PaymentID,AccountID,AccountType,Amount,TransactionDate,ReversalDate' });
  const credLate = await keyed(rm, 'Credits', id, 'CreditID', { filters: `TransactionDate,gt,${asOf}`, fields: 'CreditID,AccountID,AccountType,Amount,TransactionDate' });
  const payReversed = await keyed(rm, 'Payments', id, 'PaymentID', { filters: `ReversalDate,gt,${asOf};TransactionDate,le,${asOf}`, fields: 'PaymentID,AccountID,AccountType,Amount,ReversalDate' });
  const payUpd = await keyed(rm, 'Payments', id, 'PaymentID', { filters: `UpdateDate,ge,${asOf}`, fields: 'PaymentID,Allocations', embeds: 'Allocations' });
  const credUpd = await keyed(rm, 'Credits', id, 'CreditID', { filters: `UpdateDate,ge,${asOf}`, fields: 'CreditID,Allocations', embeds: 'Allocations' });

  const charges = new Map<number, any>();
  const add = (rows: any[]) => { for (const r of rows) charges.set(Number(r.ChargeID), r); };
  add(await keyed(rm, 'Charges', id, 'ChargeID', { filters: `TransactionDate,ge,${ms}`, fields: CHARGE_FIELDS, embeds: 'Allocations' }));
  add(await keyed(rm, 'Charges', id, 'ChargeID', { filters: 'IsFullyAllocated,eq,false', fields: CHARGE_FIELDS, embeds: 'Allocations' }));
  const lateIds = new Set<number>();
  for (const x of [...payUpd, ...credUpd]) for (const a of x.Allocations ?? []) {
    if (d10(a.TransactionDate)! > asOf && !charges.has(Number(a.ChargeID))) lateIds.add(Number(a.ChargeID));
  }
  for (const ids of chunks([...lateIds], 150)) {
    add(await keyed(rm, 'Charges', id, 'ChargeID', { filters: `ChargeID,in,(${ids.join(',')})`, fields: CHARGE_FIELDS, embeds: 'Allocations' }));
  }

  // Balance on the as-of day: today's balance without what was posted after it.
  const after = new Map<number, number>();
  const bump = (acct: number, v: number) => after.set(acct, (after.get(acct) ?? 0) + v);
  const out: Charge[] = [];
  for (const r of charges.values()) {
    if (String(r.AccountType ?? 'Customer') !== 'Customer') continue;
    const c: Charge = {
      id: Number(r.ChargeID), tenant: Number(r.AccountID), unit: Number(r.UnitID ?? -1), date: d10(r.TransactionDate)!,
      amount: Number(r.Amount ?? 0), code: code.get(Number(r.ChargeTypeID)) ?? '',
      allocs: ((r.Allocations ?? []) as any[])
        .filter((a) => a.AllocationType !== 'EntityTransfer')
        .map((a) => {
          const credit = Number(a.AppliedCreditID ?? 0);
          return { date: d10(a.TransactionDate)!, amount: Number(a.Amount ?? 0),
            src: credit > 0 ? (woCredits.has(credit) ? 'WO' : 'CR') : 'PR' } as Alloc;
        }),
    };
    if (c.date > asOf) bump(c.tenant, -c.amount);
    out.push(c);
  }
  for (const p of payLate) if (p.AccountType === 'Customer' && !(p.ReversalDate && d10(p.ReversalDate)! > asOf)) bump(Number(p.AccountID), Number(p.Amount ?? 0));
  for (const p of credLate) if (p.AccountType === 'Customer') bump(Number(p.AccountID), Number(p.Amount ?? 0));
  // Paid on or before the day but reversed after it: paid on the day, so not owed then.
  for (const p of payReversed) if (p.AccountType === 'Customer') bump(Number(p.AccountID), -Number(p.Amount ?? 0));

  const units: Unit[] = unitRows.map((u) => {
    const v = ((u.UserDefinedValues ?? []) as any[]).find((x) => /^property\s*manager$/i.test(String(x.Name ?? '').trim()));
    return { id: Number(u.UnitID), name: String(u.Name ?? ''), property: Number(u.PropertyID), pm: String(v?.Value ?? '').trim() };
  });
  const tenants: Tenant[] = tenantRows.map((t) => {
    const last = String(t.LastName ?? '').trim(), first = String(t.FirstName ?? '').trim();
    return {
      id: Number(t.TenantID), name: first ? `${last}, ${first}` : last, status: String(t.Status ?? ''),
      balance: r2(Number(t.Balance ?? 0) + (after.get(Number(t.TenantID)) ?? 0)),
      leases: ((t.Leases ?? []) as any[])
        .sort((a, b) => Number(a.SortOrder ?? a.LeaseID) - Number(b.SortOrder ?? b.LeaseID))
        .map((l) => ({ unit: Number(l.UnitID), moveIn: d10(l.MoveInDate), moveOut: d10(l.MoveOutDate) })),
    };
  });

  // Subsidy agencies, straight from Rent Manager (no saved list to keep up).
  const agencies: Record<number, string[]> = {};
  const subs = await keyed(rm, 'Subsidies', id, 'SubsidyID', { fields: 'SubsidyID,Name,Tenants', embeds: 'Tenants' }).catch(() => [] as any[]);
  for (const s of subs) for (const t of s.Tenants ?? []) {
    const tid = Number(t.TenantID);
    const name = String(s.Name ?? '').trim();
    if (!tid || !name) continue;
    (agencies[tid] ??= []).includes(name) || agencies[tid].push(name);
  }

  return {
    key: loc.key, id, asOf, types, tenants, units,
    properties: properties.map((p) => ({ id: Number(p.PropertyID), name: String(p.Name ?? '').trim(), manager: String(p.ManagerName ?? '').trim() })),
    charges: out, agencies,
  };
}
