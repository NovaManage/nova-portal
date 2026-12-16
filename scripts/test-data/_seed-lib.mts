/**
 * Shared parts of the test-data seed scripts (scripts/test-data/seed-*.mts).
 *
 * The seeds fill the Supabase TEST project (Nova Portal Test) with invented data at the
 * volume and shape of the live portal, so a visual sweep sees real-volume screens. They
 * never run against anything else: the client refuses any URL that is not the test project.
 *
 * Every row a seed adds can be found again and removed:
 *  - uuid ids start with 5eed (see `sid`), so `id like '5eed%'` finds them;
 *  - tables keyed by another system's ids use a fixed range (see each script);
 *  - Rent Manager location 900 (the test project's made-up location) holds every property.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { seedTargetAllowed } from '../ci-db/lib.mjs';

export const TEST_REF = 'xyuivzejlpybxxnwtxic';
export const TODAY = '2026-11-18';
export const RM_LOCATION = 900;
export const RM_LOCATION_NAME = 'Test location';

export function client(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  // Never anything but the test project, or CI's own local Supabase on its runner (scripts/ci-db/local.mjs):
  // the live portal holds real tenants and money.
  if (!seedTargetAllowed(url)) {
    console.error(`Refusing to run: NEXT_PUBLIC_SUPABASE_URL is neither the test project (${TEST_REF}) nor a local Supabase.`);
    process.exit(2);
  }
  if (!key) { console.error('Refusing to run: SUPABASE_SERVICE_ROLE_KEY is not set.'); process.exit(2); }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export const removing = process.argv.includes('--remove');

/* --------------------------------------------------------------- ids */

/**
 * A seed uuid: 5eed + a 4-hex table code, then a counter. Valid v4 shape, so Postgres and
 * the change log (which keeps record_id only for uuid-shaped ids) both take it.
 */
export function sid(table: number, n: number): string {
  const t = table.toString(16).padStart(4, '0');
  return `5eed${t}-5eed-4000-8000-${String(n).padStart(12, '0')}`;
}
/** Every seed uuid of one table code sits between these. */
export const sidRange = (table: number) => [sid(table, 0), sid(table, 999_999_999_999)] as const;

/* -------------------------------------------------------------- random */

/** A seeded random number generator (mulberry32), so a re-run makes the same data. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)];
  const chance = (p: number) => next() < p;
  /** Pick by weight: [[value, weight], ...]. */
  const weighted = <T,>(xs: readonly (readonly [T, number])[]): T => {
    const total = xs.reduce((t, [, w]) => t + w, 0);
    let r = next() * total;
    for (const [v, w] of xs) { r -= w; if (r < 0) return v; }
    return xs[xs.length - 1][0];
  };
  return { next, int, pick, chance, weighted };
}
export type Rng = ReturnType<typeof rng>;

/* --------------------------------------------------------------- dates */

export const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
export const addMonths = (iso: string, n: number) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10);
};
export const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
/** A New York business-hours moment on a day, as a timestamp with its offset (EST in Nov–Mar). */
export function nyAt(day: string, hour: number, minute = 0): string {
  const m = Number(day.slice(5, 7));
  const off = m >= 4 && m <= 10 ? '-04:00' : '-05:00';
  return `${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00${off}`;
}
/** Monday to Friday. */
export const isWeekday = (iso: string) => { const d = new Date(`${iso}T12:00:00Z`).getUTCDay(); return d !== 0 && d !== 6; };
export const weekdayOnOrBefore = (iso: string) => { let d = iso; while (!isWeekday(d)) d = addDays(d, -1); return d; };

/* -------------------------------------------------------------- writes */

/** Insert in batches; stops the run on the first error, naming the table. */
export async function insertAll(db: SupabaseClient, table: string, rows: any[], size = 500) {
  for (let i = 0; i < rows.length; i += size) {
    // A field a row leaves out takes the column's default, not null: a bulk insert names every field any row has,
    // so a column added later with a default (renewal_quotes.structure) failed on the rows that don't set it.
    const { error } = await db.from(table).insert(rows.slice(i, i + size), { defaultToNull: false });
    if (error) throw new Error(`${table}: ${error.message} (${error.details ?? ''} ${error.hint ?? ''})`);
  }
  return rows.length;
}

type Filter = (q: any) => any;

/** How many rows a filter matches. */
export async function countWhere(db: SupabaseClient, table: string, where: Filter): Promise<number> {
  const { count, error } = await where(db.from(table).select('*', { count: 'exact', head: true }));
  if (error) throw new Error(`${table} count: ${error.message}`);
  return count ?? 0;
}

/**
 * Delete what a filter matches and check it took. A delete row level security refuses
 * returns no error, so the count afterwards is the proof (the seeds use the service role,
 * but the rule is the same everywhere in this repo).
 */
export async function removeWhere(db: SupabaseClient, table: string, where: Filter): Promise<number> {
  const before = await countWhere(db, table, where);
  if (before) {
    const { error } = await where(db.from(table).delete());
    if (error) throw new Error(`${table} delete: ${error.message}`);
  }
  const after = await countWhere(db, table, where);
  if (after) throw new Error(`${table}: ${after} seed row(s) are still there after the delete.`);
  return before;
}

/** Rows whose uuid column is a seed id of a table code. */
export const bySid = (table: number, col = 'id'): Filter => (q) => q.gte(col, sidRange(table)[0]).lte(col, sidRange(table)[1]);

/**
 * The change log rows the seed's inserts and deletes wrote (the audit trigger keeps the
 * row's uuid as record_id). Removed with the seed so nothing of it is left behind.
 */
export async function removeChangeLog(db: SupabaseClient, tables: string[]) {
  return removeWhere(db, 'change_log', (q) => q.in('table_name', tables).gte('record_id', '5eed0000-0000-0000-0000-000000000000').lte('record_id', '5eedffff-ffff-ffff-ffff-ffffffffffff'));
}

export function report(title: string, counts: Record<string, number>) {
  console.log(`\n${title}`);
  for (const [k, v] of Object.entries(counts)) console.log(`  ${k.padEnd(32)} ${v}`);
}

/* --------------------------------------------------------- shared world */

/**
 * The invented portfolio every module's seed refers to. Each property is a Rent Manager
 * property at location 900 (rm_property_id 101…), written by seed-insurance.mts into
 * rm_properties and properties. Collections and Compliance name them by short code and
 * name, the way they name real Rent Manager properties, so property limits match them.
 */
export type SeedProperty = { rmId: number; short: string; name: string; street: string; city: string; zip: string; units: number; buildings: number;
  /** The AppWork property id Compliance's work orders and inspections carry. */
  aw: number; loc: 'sbm' | 'carriage' | 'nova'; manager: string };

const CITIES: [string, string][] = [
  ['Hartford', '06106'], ['New Britain', '06051'], ['West Hartford', '06119'], ['Wethersfield', '06109'], ['East Hartford', '06108'],
  ['Bristol', '06010'], ['Meriden', '06450'], ['Middletown', '06457'], ['Manchester', '06040'], ['Bloomfield', '06002'],
];
export const MANAGERS = ['Rosalind Achterberg', 'Dmitri Okonkwo-Hale', 'Priya Venkataraman', 'Tomasz Wierzbicki', 'Maria-Fernanda Castellanos-Villanueva', 'Jerome Baptiste'];

const PROPERTY_SEED: [string, string, number, number][] = [
  // [short code, name (as Rent Manager names it), units, buildings]
  ['ELM42', '42 Elm Street', 6, 1],
  ['OAKRDG', 'Oak Ridge Apartments', 96, 6],
  ['CHSTNT', '118-124 Chestnut Street', 24, 3],
  ['WMAIN', 'West Main Street Residences', 48, 4],
  ['ALDEN', 'Alden Court', 32, 2],
  ['SDEANE', 'Silas Deane Gardens', 60, 3],
  ['ACTON', '15 Acton Place', 12, 1],
  ['LISBON', 'Lisbon Terrace', 18, 1],
  ['WTHRS', 'Wethersfield Commons', 72, 9],
  ['WHTMR', 'Whitmore Hollow', 40, 4],
  ['MAPLE7', '7 Maple Avenue', 3, 1],
  ['FRMGTN', 'Farmington Avenue Lofts', 28, 1],
  ['PARKSD', 'Parkside Village at Colt Park', 84, 7],
  ['BRDST', 'Broad Street Apartments', 20, 1],
  ['ZION', '231 Zion Street', 9, 1],
  ['CPTL', 'Capitol Avenue Flats', 16, 1],
  ['ASYLM', 'Asylum Hill Residences', 36, 2],
  ['WOODLD', 'Woodland Street Townhomes', 22, 3],
  ['SIGRNY', 'Sigourney Square', 30, 1],
  ['ALBNY', '1450 Albany Avenue', 14, 1],
  ['BLMFLD', 'Bloomfield Meadows', 44, 4],
  ['BRSTL', 'Bristol Mill Lofts', 52, 1],
  ['MRDN', 'Meriden Heights', 66, 6],
  ['MDLTN', 'Middletown Riverview', 38, 2],
  ['MNCHR', 'Manchester Green', 26, 2],
  ['NBRIT', '88 Arch Street', 8, 1],
  ['STANLY', 'Stanley Quarter Apartments', 46, 3],
  ['EHART', 'East Hartford Gardens', 54, 3],
  ['BURNSD', 'Burnside Avenue Apartments', 18, 1],
  ['PROSPT', '501-509 Prospect Avenue', 15, 1],
  ['FAIRVW', 'Fairview Terrace', 12, 1],
  ['LONGV', 'The Residences at Long View Hill, Buildings A through D', 120, 4],
  ['CMMRCL', 'Commercial Street Garden Apartments and Townhouses', 64, 2],
  ['WSHTN', 'Washington Street Victorian', 4, 1],
  ['GRNWD', 'Greenwood Court', 10, 1],
  ['HLLSD', 'Hillside Avenue Apartments', 21, 1],
  ['BLUHLS', 'Blue Hills Crossing', 33, 1],
  ['MNTGM', 'Montgomery Mill Condominium Units', 11, 1],
  ['RVRSD', 'Riverside Drive Duplexes', 8, 4],
  ['PINE', '17 Pine Street', 3, 1],
  ['CDRHL', 'Cedar Hill Apartments', 27, 1],
  ['HMSTD', 'Homestead Avenue Rowhouses', 14, 7],
  ['NOVAHQ', 'Nova Realty Management Office', 0, 0],
  ['VACLOT', 'Vacant Lot - 300 Park Street', 0, 0],
];

export const PROPERTIES: SeedProperty[] = PROPERTY_SEED.map(([short, name, units, buildings], i) => {
  const [city, zip] = CITIES[i % CITIES.length];
  const street = /^\d/.test(name) ? name : `${100 + ((i * 37) % 1800)} ${['Main', 'Park', 'Broad', 'Washington', 'Farmington', 'Albany', 'Wethersfield', 'Franklin'][i % 8]} ${['Street', 'Avenue', 'Road', 'Boulevard'][i % 4]}`;
  return { rmId: 101 + i, short, name, street, city, zip, units, buildings, aw: 95_100 + i,
    loc: (['sbm', 'carriage', 'nova'] as const)[i % 3], manager: MANAGERS[i % MANAGERS.length] };
});
/** Properties that hold tenants (not the office or the vacant lot). */
export const LIVED_IN = PROPERTIES.filter((p) => p.units > 0);

/* --------------------------------------------------------------- names */

const FIRST = ['Maria', 'James', 'Shaniqua', 'Luis', 'Keisha', 'Andre', 'Yolanda', 'Hector', 'Tamika', 'Wei', 'Olusegun', 'Bridget', 'Carlos',
  'Destiny', 'Rafael', 'Ngozi', 'Patrick', 'Esperanza', 'DeShawn', 'Agnieszka', 'Tyrone', 'Lourdes', 'Miguel', 'Fatima', 'Kevin', 'Marisol',
  'Jean-Baptiste', 'Svetlana', 'Darnell', 'Ana Lucia', 'Ibrahim', 'Kimberly', 'Quentin', 'Rosa', 'Thanh', 'Gloria', 'Emmanuel', 'Brianna'];
const LAST = ['Rodriguez', 'Johnson', 'Williams', 'Santiago', 'Okafor', 'Nguyen', 'Kowalski', 'Rivera', 'Thompson', 'Baptiste', 'Moran',
  'Washington', 'Ortiz', 'Mensah', 'Delgado', "O'Sullivan", 'Haddad', 'Pierre-Louis', 'Castellanos-Villanueva', 'Vasquez', 'Abernathy',
  'Feliciano', 'Goldberg', 'Szczepanski', 'Adeyemi', 'Torres', 'Brown', 'Diaz', 'Mukherjee', 'Lindqvist'];
/** A tenant's name; some long, some with a co-tenant, the way Rent Manager shows them. */
export function personName(r: Rng): string {
  if (r.chance(0.03)) return 'Maria-Fernanda Castellanos-Villanueva';
  const one = `${r.pick(FIRST)} ${r.pick(LAST)}`;
  if (r.chance(0.08)) return `${one} & ${r.pick(FIRST)} ${r.pick(LAST)}`;
  return one;
}
export const TECHS = ['Rafael Esteves', 'Leon Alberto Quiñones', 'Desmond Whitcombe', 'Piotr Nowak', 'Samuel Osei-Bonsu', 'Jorge Castillo',
  'Kenny Tran', 'Anthony DiMaggio', 'Marcus Bellamy', 'Edwin Figueroa', 'Bogdan Kravchenko', 'Terrence Holloway', 'Wilfredo Santana',
  'Mohammed Al-Rashid', 'Christopher Lindgren-Abernathy', 'Victor Mbeki', 'Franco Javi Montenegro', 'Tyler Brooks', 'Andres Paredes',
  'Gary Wojcik', 'Rashad Coleman', 'Hugo Ferreira', 'Elijah Whitfield'];
export const unitName = (r: Rng, i: number) => r.weighted([[`${1 + (i % 4)}${'ABCDEFGH'[i % 8]}`, 4], [`${100 + i}`, 3], [`Unit ${i + 1}`, 1], [`${i + 1}-R`, 1]] as const);

/** Text of about n characters from sentences, so notes read like notes. */
export function prose(r: Rng, sentences: readonly string[], minLen: number, maxLen: number): string {
  const target = r.int(minLen, maxLen);
  let s = '';
  while (s.length < target) s += (s ? ' ' : '') + r.pick(sentences);
  return s.length > maxLen ? `${s.slice(0, maxLen - 1).replace(/\s+\S*$/, '')}.` : s;
}
