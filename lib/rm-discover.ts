/**
 * A read-only pass over Rent Manager, before anything is ever posted.
 *
 * Rent Manager's import files name things — a property short name, a GL
 * account number, a payee — and the Web API wants IDs, looked up inside each
 * location. Its record shapes are not documented to us field by field. So
 * rather than guess, this reads what is already there: the payroll documents
 * the last closed run imported from its files are in Rent Manager now, and
 * their amounts are known to the cent. Found by amount, they show the exact
 * fields a bill, a bill line and an invoice charge carry in
 * each location — which is what a posted document has to look like.
 *
 * GET only. Records that are not payroll documents or lookups are kept as
 * field names only, never values.
 */

import { RmClient, withRm } from '@/lib/rm-client';

type Target = { kind: 'bill' | 'invoice'; label: string; amount: number;
  locationKey: string | null; group?: string };

/** Resources worth asking about; whichever answer is what this API calls them. */
const PROBES = ['Bills', 'Checks', 'BillPayments', 'Payments', 'VendorPayments', 'Payables',
  'Journals', 'Vendors', 'Banks', 'BankAccounts', 'Charges', 'ChargeTypes', 'GLAccounts',
  'Properties', 'Owners', 'Accounts'];

/** Where a payroll document might be found, newest first. */
const DOCUMENT_SOURCES: { path: string; embeds?: string; kinds: Target['kind'][] }[] = [
  { path: 'Bills', embeds: 'BillDetails', kinds: ['bill'] },
  { path: 'Charges', kinds: ['invoice'] },
];

const cents = (n: unknown) => Math.round(Number(n) * 100);

/** Every number on a record, one level down too, so a total is found wherever it sits. */
function amountsOn(rec: any): Set<number> {
  const out = new Set<number>();
  for (const v of Object.values(rec ?? {})) {
    if (typeof v === 'number') out.add(cents(v));
    else if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) out.add(cents(v));
  }
  return out;
}

/** The newest records of a resource: its last pages, without knowing its fields. */
async function newest(rm: RmClient, path: string, locationId: number, embeds?: string, want = 200) {
  const first = await rm.request('GET', path, { locationId, query: { pagesize: 1, pagenumber: 1 } });
  const total = first.total ?? (Array.isArray(first.data) ? first.data.length : 0);
  if (!total) return [];
  const size = 100;
  const lastPage = Math.max(1, Math.ceil(total / size));
  const rows: any[] = [];
  for (let p = lastPage; p >= 1 && rows.length < want; p--) {
    const r = await rm.request('GET', path, { locationId,
      query: { pagesize: size, pagenumber: p, ...(embeds ? { embeds } : {}) } });
    rows.push(...(Array.isArray(r.data) ? r.data : []));
  }
  return rows;
}

export type DiscoveryRow = {
  location_id: number | null; location_name: string | null; kind: string; path: string | null;
  status: number | null; summary: Record<string, unknown>; records: unknown[];
};

export async function discoverRentManager(targets: Target[]): Promise<DiscoveryRow[]> {
  return withRm((rm) => discover(rm, targets));
}

async function discover(rm: RmClient, targets: Target[]): Promise<DiscoveryRow[]> {
  const out: DiscoveryRow[] = [];

  /* Which locations this user can open. */
  const locs = await rm.request('GET', 'Locations',
    { query: { fields: 'LocationID,Name,FriendlyName' } });
  const locations: any[] = Array.isArray(locs.data) ? locs.data : [];
  out.push({ location_id: null, location_name: null, kind: 'locations', path: 'Locations',
    status: locs.status, summary: { count: locations.length }, records: locations });

  for (const loc of locations) {
    const id = Number(loc.LocationID);
    const name = String(loc.FriendlyName || loc.Name || id);
    const note = (kind: string, path: string | null, status: number | null,
      summary: Record<string, unknown>, records: unknown[] = []) =>
      out.push({ location_id: id, location_name: name, kind, path, status, summary, records });

    /* 1. Which resources answer here, and the fields their records carry. */
    for (const path of PROBES) {
      try {
        const r = await rm.request('GET', path, { locationId: id, query: { pagesize: 1, pagenumber: 1 } });
        const first = Array.isArray(r.data) ? r.data[0] : r.data;
        note('probe', path, r.status, { total: r.total, fields: first ? Object.keys(first) : [] });
      } catch (e: any) {
        note('probe', path, e?.status ?? null, { error: String(e?.message ?? e).slice(0, 300) });
      }
    }

    /* 2. The lookups posting will need, as IDs and names only. */
    for (const [path, fields] of [
      ['Properties', 'PropertyID,ShortName,Name'],
      ['GLAccounts', 'GLAccountID,Reference,Name'],
      ['ChargeTypes', 'ChargeTypeID,Name'],
      ['Vendors', 'VendorID,Name'],
      ['Banks', 'BankID,Name'],
    ] as const) {
      try {
        const rows = await rm.getAll(path, id, { fields });
        note('lookup', path, 200, { count: rows.length }, rows);
      } catch (e: any) {
        note('lookup', path, e?.status ?? null, { error: String(e?.message ?? e).slice(0, 300) });
      }
    }

    /* 3. The last run's documents, found by amount among the newest records. */
    for (const src of DOCUMENT_SOURCES) {
      const wanted = targets.filter((t) => src.kinds.includes(t.kind));
      if (!wanted.length) continue;
      try {
        const rows = await newest(rm, src.path, id, src.embeds);
        const hits: any[] = [];
        for (const rec of rows) {
          const on = amountsOn(rec);
          const t = wanted.find((w) => on.has(cents(w.amount)));
          if (t) hits.push({ matched: t, record: rec });
        }
        note('documents', src.path, 200, { scanned: rows.length, matched: hits.length,
          looking_for: wanted.map((w) => `${w.label} ${w.amount.toFixed(2)}`) }, hits);
      } catch (e: any) {
        note('documents', src.path, e?.status ?? null, { error: String(e?.message ?? e).slice(0, 300) });
      }
    }
  }
  return out;
}
