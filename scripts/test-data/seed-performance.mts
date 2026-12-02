/**
 * Seeds the TEST project's Collections performance (Collections › Performance): a week of the
 * daily figures the portal works out from Rent Manager each morning, at live shape: every
 * portfolio (SBM, Carriage-Regency by manager, and Nova South's CT, AD, SD and NB by property),
 * about 1,450 tenants behind them, some 700 who still owe and some 250 with open
 * Section 8 of every age, payments coming in through the month so each day stands a little
 * better than the one before.
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-performance.mts
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-performance.mts --remove
 *
 * Built in the shape lib/collections-dashboard.ts buildDashboard() stores (collections, owes,
 * subsidy, issues, counts), with the seed's own properties, managers and tenants: nothing real.
 * Balances tie: each tenant's balance is their open charges plus prior months plus unapplied.
 *
 * Marker: run ids are seed uuids of table code 0x0d50 (5eed0d50-5eed-…). A real Refresh on the
 * test project replaces the run for its own day only.
 */
import { TODAY, addDays, client, insertAll, nyAt, removeChangeLog, removeWhere, removing, report, rng, sid, bySid, LIVED_IN, personName, unitName } from './_seed-lib.mts';

const db = client();
const CODE = 0x0d50;
const DAYS = 7; // TODAY and the six days before it, one run each, as the morning job keeps them

async function remove() {
  return {
    collections_dashboard_runs: await removeWhere(db, 'collections_dashboard_runs', bySid(CODE)),
    change_log: await removeChangeLog(db, ['collections_dashboard_runs']),
  };
}

/* ------------------------------------------------------------- the tenants */

const r = rng(5150);
const NOVA_PORTS = ['CT', 'AD', 'SD', 'NB'] as const;
const AGENCIES = ['Capitol Region Housing Authority', 'Riverbend Housing Authority', 'State Rental Assistance Program', 'Northfield Housing Authority', 'Greater Valley HA'];
const first = (name: string) => name.split(' ')[0];
const c2 = (n: number) => Math.round(n * 100) / 100;
const CARRIAGE_PMS = ['Rosalind', 'Dmitri', 'Priya'];

type Tenant = {
  id: number; tenant: string; units: string; property: string; portfolio: string; manager: string; loc: 'sbm' | 'carriage' | 'nova';
  rent: number; s8: number; other: number; payDay: number; partial: number; s8Day: number; otherDay: number;
  prior: number; s8Prior: [number, number, number, number, number]; unapplied: number;
  status: string; movedOut: number; agency: string;
};

const tenants: Tenant[] = [];
LIVED_IN.forEach((p, pi) => {
  const portfolio = p.loc === 'sbm' ? 'SBM' : p.loc === 'carriage' ? 'CRA' : NOVA_PORTS[pi % NOVA_PORTS.length];
  for (let u = 0; u < p.units; u++) {
    const subsidised = r.chance(0.3);
    const contract = r.int(18, 37) * 50;
    const s8 = subsidised ? c2(contract * r.int(40, 85) / 100) : 0;
    const neverPays = r.chance(0.13);
    const late = !neverPays && r.chance(0.35);
    const prior = neverPays ? c2(contract * r.int(1, 8) / 2) : late && r.chance(0.4) ? c2(r.int(5, 120) * 10) : r.chance(0.08) ? c2(r.int(2, 40) * 5) : 0;
    const s8Late = subsidised && r.chance(0.6);
    const s8Prior: Tenant['s8Prior'] = s8Late
      ? [r.chance(0.6) ? s8 : 0, r.chance(0.35) ? s8 : 0, r.chance(0.3) ? c2(s8 * r.int(1, 3)) : 0, r.chance(0.15) ? c2(s8 * r.int(1, 6)) : 0, r.chance(0.08) ? c2(s8 * r.int(1, 4)) : 0]
      : [0, 0, 0, 0, 0];
    const moved = r.chance(0.03);
    tenants.push({
      id: 950_000 + tenants.length + 1, tenant: personName(r), units: unitName(r, u), property: p.name, portfolio, loc: p.loc,
      manager: p.loc === 'carriage' ? r.pick(CARRIAGE_PMS) : first(p.manager),
      rent: c2(contract - s8), s8, other: r.chance(0.18) ? c2(r.pick([50, 75, 35, 120, 18.5, 240])) : 0,
      payDay: neverPays ? 99 : late ? r.int(6, 40) : r.int(1, 5), partial: !neverPays && r.chance(0.1) ? r.int(20, 80) / 100 : 0,
      s8Day: s8Late && r.chance(0.5) ? 99 : r.int(2, 12), otherDay: neverPays || r.chance(0.3) ? 99 : r.int(1, 20),
      prior, s8Prior, unapplied: r.chance(0.07) ? -c2(r.int(5, 120) * 5) : 0,
      status: moved ? 'Past' : r.chance(0.04) ? 'Notice' : 'Current', movedOut: moved ? r.int(2, 11) : 0,
      agency: subsidised ? (r.chance(0.08) ? '' : r.chance(0.05) ? `${AGENCIES[0]} + ${AGENCIES[2]}` : r.pick(AGENCIES)) : '',
    });
  }
});

/* ------------------------------------------------------------------- a day */

const us = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;

function dayRun(asOf: string) {
  const dom = Number(asOf.slice(8, 10));
  const month = 'November 2026', through = us(asOf);
  const coll = new Map<string, any>();
  const owes: any[] = [], subsidy: any[] = [];
  for (const t of tenants) {
    // What is still open of this month's charges on this day: rent paid on the tenant's day (some only in part).
    const rentOpen = t.payDay <= dom ? (t.partial ? c2(t.rent * (1 - t.partial)) : 0) : t.rent;
    const s8Open = t.s8 && t.s8Day > dom ? t.s8 : 0;
    const otherOpen = t.other && t.otherDay > dom ? t.other : 0;
    const key = t.portfolio === 'CRA' ? `CRA|${t.manager}` : `${t.portfolio}|${t.property}`;
    const c = coll.get(key) ?? { portfolio: t.portfolio, property: t.portfolio === 'CRA' ? 'Carriage-Regency (seed)' : t.property, manager: t.manager,
      rent_charged: 0, s8_charged: 0, other_charged: 0, rent_open: 0, s8_open: 0, other_open: 0, month, through };
    c.rent_charged += t.rent; c.s8_charged += t.s8; c.other_charged += t.other;
    c.rent_open += rentOpen; c.s8_open += s8Open; c.other_open += otherOpen;
    coll.set(key, c);

    const s8PriorSum = t.s8Prior.reduce((s, v) => s + v, 0);
    // Prior months take in the Section 8 still open from before; the balance is everything open less what is unapplied.
    const openPrior = c2(t.prior + s8PriorSum);
    const balance = c2(rentOpen + s8Open + otherOpen + openPrior + t.unapplied);
    const place = { tenant: t.tenant, tenant_id: t.id, units: t.units, property: t.property, portfolio: t.portfolio, manager: t.manager, loc: t.loc,
      status: t.status, moved_out: t.movedOut ? `moved out ${us(`2026-11-${String(t.movedOut).padStart(2, '0')}`)}` : '', month, through };
    if (balance > 0.004) owes.push({ ...place, managers: t.manager, open_rent: rentOpen, open_s8: s8Open, open_other: otherOpen, open_prior: openPrior,
      open_s8_prior: c2(s8PriorSum), unapplied: t.unapplied, balance });
    const s = [s8Open, ...t.s8Prior];
    if (s.some((v) => v > 0.004)) subsidy.push({ ...place, s_month: s[0], s_1: s[1], s_2: s[2], s_3_5: s[3], s_6_11: s[4], s_12p: s[5],
      s_total: c2(s.reduce((a, v) => a + v, 0)), balance, agency: t.agency });
  }
  const collections = [...coll.values()].map((c) => {
    for (const k of ['rent_charged', 's8_charged', 'other_charged', 'rent_open', 's8_open', 'other_open']) c[k] = c2(c[k]);
    return c;
  });
  const ow = owes.sort((a, b) => b.balance - a.balance).map((o, i) => ({ id: i + 1, ...o }));
  const sub = subsidy.map((o, i) => ({ id: i + 1, ...o }));
  const two = tenants.filter((t) => t.status === 'Current').slice(40, 42);
  const issues = {
    problems: [`${LIVED_IN[5].name}: no property manager set on the property in Rent Manager`],
    investigate: two.map((t) => `${t.loc} ${t.tenant}: 2 active leases (${t.units} ${t.property} ${t.manager}, ${t.units}-B ${t.property} ${t.manager}); counted under ${t.units}`),
    left_out: [`nova ${tenants[7].tenant} (${tenants[7].units}): no lease active this month, balance $412.50`],
  };
  const counts = { owes_rows: ow.length, owed: c2(ow.reduce((s, o) => s + o.balance, 0)), collections_rows: collections.length,
    subsidy_rows: sub.length, subsidy_open: c2(sub.reduce((s, o) => s + o.s_total, 0)) };
  return { data: { as_of: asOf, month, through, collections, owes: ow, subsidy: sub, issues, counts }, counts, issues };
}

/* -------------------------------------------------------------------- run */

const gone = await remove();
if (removing) { report('Removed the Collections performance seed', gone); process.exit(0); }

const runs = Array.from({ length: DAYS }, (_, i) => addDays(TODAY, -i)).map((asOf, i) => {
  const { data, counts, issues } = dayRun(asOf);
  // The morning job works out yesterday's figures at about 6 AM.
  const next = addDays(asOf, 1);
  return { id: sid(CODE, i + 1), as_of: asOf, trigger: 'schedule', started_at: nyAt(next, 6, 0), finished_at: nyAt(next, 6, 3),
    status: 'done', data, counts, issues, error: null };
});
await insertAll(db, 'collections_dashboard_runs', runs, 1);
const last = runs[0].counts;
report('Seeded Collections performance', {
  'runs (one a day)': runs.length,
  'collections rows': last.collections_rows,
  [`tenants who owe (${TODAY})`]: last.owes_rows,
  [`tenants with open subsidy (${TODAY})`]: last.subsidy_rows,
});
