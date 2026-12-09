/**
 * A payroll run's documents as Rent Manager will hold them, and the posting of
 * one of them.
 *
 * What is posted is what the import files carried, and nothing else: each
 * location's payroll and contractor bills, the tub bill where Rowan's tubs are included, (Carriage-Regency's too — a bill to
 * vendor 1374, like every other location's), and the invoice charges, which
 * are all to accounts in Nova South. No checks and no payments: the office pays the
 * bills in Rent Manager himself.
 *
 * Every ID is looked up inside the location the document goes to. Properties,
 * GL accounts and the vendor come from the mapping confirmed for that
 * location; units, invoice accounts and charge types are read from that
 * location when the run is reviewed, by the exact name the file would carry.
 * Anything not found is a blocker on the document, never a guess.
 *
 * A document is posted once. The ledger (payroll_rm_postings) holds one row per
 * run and document; before writing, Rent Manager itself is searched for the
 * same document, so a bill imported from the file is never posted again. After
 * writing, the document is read back and tied to the run line by line.
 */

import { RmClient, RmError } from '@/lib/rm-client';
import { readAll } from '@/lib/payroll-db';
import { mayFinalise } from '@/lib/fingercheck-classify';
import { DEAD_LOCATIONS } from '@/lib/payroll-exceptions';
import { lineKeys, activeOverrides, type GlOverride } from '@/lib/rm-overrides';

/** Every invoice is a charge to an account in Nova South. */
export const INVOICE_LOCATION = 'Nova';

export type RmLine = {
  /** Which line this is, for an expense-account override. */
  key: string;
  property: string | null; gl: string | null; unit: string | null;
  amount: number; comment: string;
  propertyId: number | null; glId: number | null; unitId: number | null;
  /** The account the confirmed mapping gives, before any override. */
  defaultGlId: number | null;
  /** The override of the account, when there is one. Never touches the amount. */
  override: { glId: number; ref: string | null; label: string | null; setAt: string | null } | null;
  /** Not in the confirmed mapping: looked up by its number in this location's own chart (commission's 5003). */
  glByNumber?: boolean;
};

export type DocKind = 'bill' | 'charge';
/** Rent Manager's resource for each kind of document. */
export const RESOURCE: Record<DocKind, string> = { bill: 'Bills', charge: 'Charges' };
export const KIND_WORD: Record<DocKind, string> = { bill: 'Bill', charge: 'Charge' };

export type RmDoc = {
  key: string; kind: DocKind;
  locationKey: string; locationId: number | null; locationName: string | null;
  label: string; amount: number; date: string; comment: string;
  /** A bill's payee, as the file names it, and its ID in this location. */
  vendor?: { name: string; id: number | null };
  lines: RmLine[];
  /** An invoice: the account number and charge type the file names. */
  charge?: { account: string | null; accountId: number | null; tenant: string | null;
    chargeType: string; chargeTypeId: number | null; propertyId: number | null; unitId: number | null };
  blockers: string[];
  /** Said on the review, but not stopping the post. */
  notes: string[];
  body: any | null;
  /**
   * A commission document (owner, Nov 2026). Before it is posted, Rent Manager is searched for
   * one to the same payee on the same date: exactly the same one (imported by hand) is taken as
   * this run's, read back and tied; a different one stops the post, so nothing goes in twice.
   */
  commission?: boolean;
};

const cents = (n: unknown) => Math.round(Number(n) * 100);
const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
const clean = (s: unknown) => String(s ?? '').trim();
const day = (iso: string) => `${iso.slice(0, 10)}T00:00:00`;

/** Why nothing in this run may be posted yet; empty when it may. */
/* The failing checks by name, never a bare count (Dec 2026: "2 tie-out check(s) fail" said neither which
   nor where). Only the labels: a check's gap can be one person's pay, so it is said on the run, where it is
   hidden from whoever may not see it. */
const failingChecks = (offBy: any[]) => `${offBy.length === 1 ? 'A tie-out check fails' : 'These tie-out checks fail'} on the run: `
  + `${offBy.map((c) => String(c.label ?? 'a check')).join('; ')}. The run’s posting step says where each gap is.`;

export function postingGate(full: any): string[] {
  const { run, fc, result } = full;
  const out: string[] = [];
  /* A commission run is posted once Fingercheck has processed it and paid what the file says
     (full.commissionChecks, from lib/payroll-commission-fc): there is no approval to wait for. */
  if (run.run_type === 'commission') {
    const c = full.commissionChecks;
    if (!c?.checks) out.push('The commission payroll is not processed in Fingercheck yet. Bills wait for its checks.');
    else if (c.tie && !c.tie.ok) {
      out.push(`Fingercheck paid ${(c.tie.fingercheckCents / 100).toFixed(2)} but the file says ${(c.tie.fileCents / 100).toFixed(2)}: `
        + 'leave out what Fingercheck did not pay (or load the corrected file), so owners are billed only for what was paid.');
    }
    const offBy = (result?.checks ?? []).filter((x: any) => x.ok === false);
    if (offBy.length) out.push(failingChecks(offBy));
    if (result?.problems?.length) out.push(`${result.problems.length} line${result.problems.length === 1 ? '' : 's'} on the run still need a decision. `
      + 'The run’s posting step names each one and where it is settled.');
    return out;
  }
  if (run.run_type !== 'regular') out.push('Only contractors & payroll runs are posted to Rent Manager.');
  if (run.input_source !== 'api') {
    out.push('This run was worked from files, so its bills were imported to Rent Manager from those files.');
  }
  const mode = fc?.mode ?? 'estimate';
  if (mode !== 'actual') {
    out.push(`Fingercheck shows this run as ${String(mode).toUpperCase()}. Posting waits for ACTUAL: `
      + 'processed checks, which cannot change.');
  }
  const gate = mayFinalise(run, mode);
  if (!gate.ok && gate.reason && !out.includes(gate.reason)) out.push(gate.reason);
  const offBy = (result?.checks ?? []).filter((c: any) => c.ok === false);
  if (offBy.length) out.push(failingChecks(offBy));
  if (result?.problems?.length) out.push(`${result.problems.length} row${result.problems.length === 1 ? '' : 's'} on the run still need a decision. `
    + 'Step 9 of the run names each one and where it is settled.');
  return out;
}

/** The confirmed mapping, by location: location key → its ID and lookups. */
export function mappingIndex(rows: any[]) {
  const confirmed = rows.filter((r) => r.confirmed_at && r.rm_id);
  const byLocation = new Map<string, { id: number; name: string | null;
    property: Map<string, number>; gl: Map<string, number>; vendor: Map<string, number> }>();
  for (const r of confirmed.filter((x) => x.kind === 'location')) {
    byLocation.set(r.portal_key, { id: Number(r.location_id), name: r.location_name,
      property: new Map(), gl: new Map(), vendor: new Map() });
  }
  for (const loc of byLocation.values()) {
    for (const r of confirmed.filter((x) => Number(x.location_id) === loc.id)) {
      if (r.kind === 'property') loc.property.set(norm(r.portal_key), Number(r.rm_id));
      if (r.kind === 'gl_account') loc.gl.set(String(r.portal_key).trim(), Number(r.rm_id));
      if (r.kind === 'vendor') loc.vendor.set(norm(r.portal_key), Number(r.rm_id));
    }
  }
  return byLocation;
}

/**
 * A location's confirmed mapping. Commission names one location by another key than payroll does
 * ("SBM Portfolio" for "SBM"): both are the same Rent Manager account (1034), so a key with no
 * mapping of its own takes the one confirmed for the key that shares its account — never by name.
 */
export function mapFor(maps: ReturnType<typeof mappingIndex>, key: string, locations: any[] = []) {
  const own = maps.get(key);
  if (own) return own;
  const account = locations.find((l) => l.key === key)?.rm_account;
  if (!account) return undefined;
  const twins = locations.filter((l) => l.key !== key && l.rm_account === account && maps.has(l.key));
  return twins.length === 1 ? maps.get(twins[0].key) : undefined;
}

/** The run's documents, with every ID the confirmed mapping can give. */
export function buildDocuments(full: any, mappingRows: any[], overrideRows: GlOverride[] = []): RmDoc[] {
  const { ref, result } = full;
  const maps = mappingIndex(mappingRows);
  const docs: RmDoc[] = [];
  const commission = full.run?.run_type === 'commission';

  const groups = (ref.groups as any[]).filter((g) => (commission
    ? g.run_type === 'commission'
    : g.run_type === 'regular' && ['payroll', 'contractor', 'tubs', 'paint'].includes(g.kind)) && !DEAD_LOCATIONS.has(g.location_key));
  for (const g of groups) {
    const mine = (result.bills ?? []).filter((b: any) => b.group === g.key);
    const h = mine.find((b: any) => b.kind === 'H');
    if (!h || !h.amount) continue;
    const loc = mapFor(maps, g.location_key, ref.locations ?? []);
    const blockers: string[] = [];
    if (!loc) blockers.push(`${g.location_key}'s Rent Manager mapping is not confirmed.`);

    const details = mine.filter((b: any) => b.kind === 'D');
    const keys = lineKeys(details);
    const key = `bill:${g.key}`;
    const overrides = activeOverrides(overrideRows, key);
    const notes: string[] = [];
    const lines: RmLine[] = details.map((d: any, i: number) => {
      const propertyId = loc?.property.get(norm(d.shortName)) ?? null;
      const defaultGlId = loc?.gl.get(String(d.gl ?? '').trim()) ?? null;
      // An override made in another location is never applied here.
      const o = overrides.get(keys[i]);
      const override = o && loc && Number(o.location_id) === loc.id
        ? { glId: Number(o.new_gl_id), ref: o.new_gl_ref, label: o.new_gl_label, setAt: o.set_at ?? null } : null;
      if (loc && propertyId == null) blockers.push(`Property ${d.shortName} is not in the confirmed mapping.`);
      /* Commission's one account (5003, Commission Expense) is found by its number in the bill's
         own location when the mapping does not name it (lib/rm-post resolveLive). */
      const glByNumber = commission && defaultGlId == null && !override && Boolean(d.gl);
      if (loc && defaultGlId == null && !override && !glByNumber) blockers.push(`GL account ${d.gl} is not in the confirmed mapping.`);
      return { key: keys[i], property: d.shortName ?? null, gl: d.gl ?? null, unit: d.unit ?? null,
        amount: Number(d.amount), comment: d.comment ?? '', propertyId,
        glId: override ? override.glId : defaultGlId, unitId: null, defaultGlId, override, glByNumber };
    });
    const stale = [...overrides.keys()].filter((k) => !keys.includes(k)).length;
    if (stale) notes.push(`${stale} account override${stale === 1 ? '' : 's'} no longer match${stale === 1 ? 'es' : ''} a line: the run changed since. Set ${stale === 1 ? 'it' : 'them'} again if still wanted.`);
    const total = lines.reduce((t, l) => t + cents(l.amount), 0);
    if (total !== cents(h.amount)) {
      blockers.push(`The lines add to ${(total / 100).toFixed(2)}, not the bill's ${Number(h.amount).toFixed(2)}.`);
    }
    const vendorId = loc?.vendor.get(norm(h.accountName)) ?? null;
    if (loc && vendorId == null) blockers.push(`Vendor ${h.accountName} is not in the confirmed mapping.`);

    docs.push({ key, kind: 'bill', notes, locationKey: g.location_key,
      locationId: loc?.id ?? null, locationName: loc?.name ?? null, label: g.label,
      amount: Number(h.amount), date: h.postDate, comment: h.comment ?? '',
      vendor: { name: h.accountName, id: vendorId }, lines, blockers: [...new Set(blockers)], body: null,
      ...(commission ? { commission: true } : {}) });
  }

  /* Commission invoices, as on the fortnightly run (owner, Nov 2026): one invoice charge per owner
     account in Nova South, for the total that location's owners are billed. */
  if (commission) {
    const inv = maps.get(INVOICE_LOCATION);
    const byAccount = new Map<string, any[]>();
    for (const i of (result.invoices ?? []).filter((x: any) => x.kind === 'commission')) {
      const k = String(i.account ?? '');
      byAccount.set(k, [...(byAccount.get(k) ?? []), i]);
    }
    const header = (result.bills ?? []).find((b: any) => b.kind === 'H');
    for (const [account, list] of byAccount) {
      const blockers: string[] = [];
      if (!inv) blockers.push('Nova South\'s Rent Manager mapping is not confirmed.');
      if (!account) blockers.push(`The commission invoice for ${list[0]?.location ?? 'a location'} has no account number (Payroll setup › Locations).`);
      const total = list.reduce((t, i) => t + cents(i.amount), 0) / 100;
      docs.push({ key: `charge:commission:${account || list[0]?.location}`, kind: 'charge', commission: true,
        locationKey: INVOICE_LOCATION, locationId: inv?.id ?? null, locationName: inv?.name ?? null,
        label: `Commission invoice to ${account || '?'}`, amount: total, date: list[0].date,
        comment: header?.comment ?? 'Commission', lines: [],
        charge: { account: account || null, accountId: null, tenant: null, chargeType: list[0].chargeType,
          chargeTypeId: null, propertyId: null, unitId: null },
        blockers, notes: [], body: null });
    }
    return docs;
  }

  const inv = maps.get(INVOICE_LOCATION);
  const seen = new Map<string, number>();
  for (const i of (result.invoices ?? []).filter((x: any) => x.kind !== 'commission')) {
    const n = (seen.get(i.kind) ?? 0) + 1;
    seen.set(i.kind, n);
    const blockers: string[] = [];
    if (!inv) blockers.push('Nova South\'s Rent Manager mapping is not confirmed.');
    if (!i.account) blockers.push(`The ${i.kind} invoice has no account number.`);
    docs.push({ key: `charge:${i.kind}:${n}:${cents(i.amount)}`, kind: 'charge',
      locationKey: INVOICE_LOCATION, locationId: inv?.id ?? null, locationName: inv?.name ?? null,
      label: `${i.kind === 'payroll' ? 'Payroll' : i.kind === 'tubs' ? 'Tub' : i.kind === 'paint' ? 'Unit paint' : 'Contractor'} invoice to ${i.account ?? '?'}`,
      amount: Number(i.amount), date: i.date, comment: i.comment ?? '', lines: [],
      charge: { account: i.account ?? null, accountId: null, tenant: null, chargeType: i.chargeType,
        chargeTypeId: null, propertyId: null, unitId: null },
      blockers, notes: [], body: null });
  }
  return docs;
}

const inList = (xs: (string | number)[]) => `(${[...new Set(xs)].join(',')})`;

/**
 * Units, invoice accounts and charge types, read from each document's own
 * location by the name the file would carry. GET only. Then each document
 * without a blocker gets the body that would be posted.
 */
export type GlChoice = { id: number; ref: string; name: string };

export async function resolveLive(rm: RmClient, docs: RmDoc[]) {
  const glAccounts: Record<number, GlChoice[]> = {};
  const byLocation = new Map<number, RmDoc[]>();
  for (const d of docs) if (d.locationId != null) {
    byLocation.set(d.locationId, [...(byLocation.get(d.locationId) ?? []), d]);
  }

  for (const [locationId, mine] of byLocation) {
    /* This location's own chart of accounts: the only accounts a line here may
       be moved to, and the check that every override still is one of them. */
    if (mine.some((d) => d.kind === 'bill')) {
      const gl = await rm.getAll('GLAccounts', locationId, { fields: 'GLAccountID,Reference,Name' });
      glAccounts[locationId] = gl.map((g: any) => ({ id: Number(g.GLAccountID), ref: clean(g.Reference),
        name: clean(g.Name) })).sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
      const ids = new Set(glAccounts[locationId].map((g) => g.id));
      for (const d of mine) for (const l of d.lines) {
        if (l.override && !ids.has(l.override.glId)) {
          d.blockers.push(`The account chosen for ${l.comment || 'a line'} (#${l.override.glId}) is not in ${d.locationName}.`);
        }
        if (d.kind === 'bill' && l.glByNumber && l.glId == null) {
          const hit = glAccounts[locationId].filter((g) => g.ref === String(l.gl ?? '').trim());
          if (hit.length === 1) { l.glId = hit[0].id; l.defaultGlId = hit[0].id; }
          else d.blockers.push(hit.length ? `GL account ${l.gl} is in ${d.locationName} more than once.`
            : `GL account ${l.gl} is not in ${d.locationName}.`);
        }
      }
    }

    /* Units: by property and name, in this location. */
    const unitLines = mine.flatMap((d) => d.lines).filter((l) => l.unit && l.propertyId != null);
    if (unitLines.length) {
      const units = await rm.getAll('Units', locationId, {
        fields: 'UnitID,Name,PropertyID',
        filters: `PropertyID,in,${inList(unitLines.map((l) => l.propertyId!))}` });
      for (const d of mine) for (const l of d.lines) {
        if (!l.unit || l.propertyId == null) continue;
        const hit = units.filter((u: any) => Number(u.PropertyID) === l.propertyId && norm(u.Name) === norm(l.unit));
        if (hit.length === 1) l.unitId = Number(hit[0].UnitID);
        else d.blockers.push(hit.length
          ? `Unit ${l.unit} is on ${l.property} more than once in Rent Manager.`
          : `Unit ${l.unit} is not on ${l.property} in Rent Manager.`);
      }
    }

    /* Invoice accounts and charge types: in Nova South, by number and name. */
    const charges = mine.filter((d) => d.kind === 'charge' && d.charge?.account);
    if (charges.length) {
      const numbers = charges.map((d) => d.charge!.account!).filter((a) => /^\d+$/.test(a));
      const tenants = numbers.length ? await rm.getAll('Tenants', locationId, {
        fields: 'TenantID,TenantDisplayID,Name,PropertyID,Leases', embeds: 'Leases',
        filters: `TenantDisplayID,in,${inList(numbers)}` }) : [];
      const types = await rm.getAll('ChargeTypes', locationId, { fields: 'ChargeTypeID,Name' });
      for (const d of charges) {
        const c = d.charge!;
        const t = tenants.find((x: any) => String(x.TenantDisplayID) === String(c.account));
        if (!t) d.blockers.push(`Account ${c.account} is not in ${d.locationName ?? 'this location'}.`);
        else {
          c.accountId = Number(t.TenantID);
          c.tenant = t.Name ?? null;
          c.propertyId = t.PropertyID != null ? Number(t.PropertyID) : null;
          // The account's current lease says which unit its charges sit on.
          const leases = (t.Leases ?? []).filter((l: any) => l.UnitID != null)
            .sort((a: any, b: any) => String(b.MoveInDate ?? '').localeCompare(String(a.MoveInDate ?? '')));
          const live = leases.find((l: any) => !l.MoveOutDate || String(l.MoveOutDate) > d.date) ?? leases[0];
          c.unitId = live ? Number(live.UnitID) : null;
        }
        const ct = types.filter((x: any) => norm(x.Name) === norm(c.chargeType));
        if (ct.length === 1) c.chargeTypeId = Number(ct[0].ChargeTypeID);
        else d.blockers.push(ct.length ? `Charge type ${c.chargeType} is there more than once.`
          : `Charge type ${c.chargeType} is not in ${d.locationName ?? 'this location'}.`);
      }
    }
  }

  for (const d of docs) {
    d.blockers = [...new Set(d.blockers)];
    d.body = d.blockers.length ? null : bodyOf(d);
  }
  return { docs, glAccounts };
}

/** The record Rent Manager is sent: the fields its own imported documents carry. */
export function bodyOf(d: RmDoc) {
  if (d.kind === 'bill') {
    return {
      AccountID: d.vendor!.id, AccountType: 'Vendor',
      PostDate: day(d.date), TransactionDate: day(d.date), DueDate: day(d.date),
      Amount: d.amount,
      ...(d.comment ? { Comment: d.comment } : {}),
      BillDetails: d.lines.map((l, i) => ({
        PropertyID: l.propertyId, ...(l.unitId != null ? { UnitID: l.unitId } : {}),
        GLAccountID: l.glId, Amount: l.amount, Comment: l.comment, SortOrder: i + 1 })),
    };
  }
  const c = d.charge!;
  return {
    AccountID: c.accountId, AccountType: 'Customer', ChargeTypeID: c.chargeTypeId,
    Amount: d.amount, Comment: d.comment, TransactionDate: day(d.date),
    ...(c.propertyId != null ? { PropertyID: c.propertyId } : {}),
    ...(c.unitId != null ? { UnitID: c.unitId } : {}),
  };
}

const embedsOf = (kind: DocKind): Record<string, string> => (kind === 'bill' ? { embeds: 'BillDetails' } : {});
const recId = (_kind: DocKind, rec: any) => Number(rec?.ID);
const amountOf = (_kind: DocKind, rec: any) => rec?.Amount;

/** Documents already in Rent Manager that look like this one, by payee, date and amount. */
async function lookalikes(rm: RmClient, d: RmDoc): Promise<number[]> {
  const b = d.body;
  const r = d.kind === 'bill'
    ? await rm.request('GET', 'Bills', { locationId: d.locationId!, query: {
        fields: 'ID,AccountID,Amount,PostDate',
        filters: `AccountID,eq,${b.AccountID};PostDate,eq,${d.date.slice(0, 10)};Amount,eq,${d.amount.toFixed(2)}` } })
    : await rm.request('GET', 'Charges', { locationId: d.locationId!, query: {
        fields: 'ID,AccountID,ChargeTypeID,Amount,TransactionDate',
        filters: `AccountID,eq,${b.AccountID};ChargeTypeID,eq,${b.ChargeTypeID};`
          + `TransactionDate,eq,${d.date.slice(0, 10)};Amount,eq,${d.amount.toFixed(2)}` } });
  const rows = Array.isArray(r.data) ? r.data : [];
  return rows.filter((x: any) => cents(x.Amount) === cents(d.amount)).map((x: any) => Number(x.ID));
}

/** Read a posted document back and tie it to what was sent, line by line. */
async function readBack(rm: RmClient, d: RmDoc, id: number) {
  const r = await rm.request('GET', `${RESOURCE[d.kind]}/${id}`, {
    locationId: d.locationId!, query: embedsOf(d.kind) });
  const rec: any = Array.isArray(r.data) ? r.data[0] : r.data;
  return tie(d, id, rec);
}

/** A document as Rent Manager holds it, tied to what was sent, line by line. */
function tie(d: RmDoc, id: number, rec: any) {
  const diffs: string[] = [];
  if (!rec) diffs.push('not found when read back');
  const same = (what: string, got: unknown, want: unknown) => {
    if (String(got ?? '') !== String(want ?? '')) diffs.push(`${what}: Rent Manager has ${got ?? '—'}, sent ${want ?? '—'}`);
  };
  same('amount', cents(amountOf(d.kind, rec)), cents(d.amount));
  same('account', rec?.AccountID, d.body.AccountID);
  if (d.kind === 'bill' && d.commission) {
    /* Matched line for line by what each line is, not by order: one imported by hand lists them its own way. */
    const got = [...(rec?.BillDetails ?? [])];
    same('lines', got.length, d.lines.length);
    for (const want of d.body.BillDetails) {
      const i = got.findIndex((g: any) => cents(g.Amount) === cents(want.Amount) && String(g.PropertyID) === String(want.PropertyID)
        && String(g.GLAccountID) === String(want.GLAccountID) && String(g.UnitID ?? '') === String(want.UnitID ?? ''));
      if (i === -1) diffs.push(`no line for ${want.Comment} of ${(cents(want.Amount) / 100).toFixed(2)} on unit #${want.UnitID ?? '—'}`);
      else got.splice(i, 1);
    }
  } else if (d.kind === 'bill') {
    const got = [...(rec?.BillDetails ?? [])].sort((a: any, b: any) => (a.SortOrder ?? 0) - (b.SortOrder ?? 0));
    same('lines', got.length, d.lines.length);
    d.body.BillDetails.forEach((want: any, i: number) => {
      const g = got[i] ?? {};
      same(`line ${i + 1} amount`, cents(g.Amount), cents(want.Amount));
      same(`line ${i + 1} property`, g.PropertyID, want.PropertyID);
      same(`line ${i + 1} GL`, g.GLAccountID, want.GLAccountID);
      same(`line ${i + 1} unit`, g.UnitID ?? '', want.UnitID ?? '');
    });
  } else {
    same('charge type', rec?.ChargeTypeID, d.body.ChargeTypeID);
  }
  return { tieOk: diffs.length === 0, readBack: {
    id, amount: amountOf(d.kind, rec), postDate: rec?.PostDate ?? rec?.TransactionDate,
    lines: d.kind === 'bill' ? (rec?.BillDetails ?? []).length : undefined,
    diffs } };
}

export type PostOutcome = { key: string; status: 'posted' | 'skipped' | 'closed_period' | 'failed' | 'unknown';
  rmId?: number; tieOk?: boolean; message: string };

const idOf = (data: any) => {
  const rec = Array.isArray(data) ? data[0] : data;
  const id = rec?.ID ?? rec?.BillID ?? rec?.ChargeID;
  return id != null ? Number(id) : null;
};

/**
 * Post one document, once. The caller has checked the run's gate, that
 * posting is switched on, and that the user is an admin.
 */
export async function postDocument(sb: any, rm: RmClient, runId: string, d: RmDoc,
  periodLabel: string, userId: string): Promise<PostOutcome> {
  if (d.blockers.length || !d.body || d.locationId == null) {
    return { key: d.key, status: 'failed', message: `${d.label}: ${d.blockers[0] ?? 'not ready'}` };
  }

  const { data: prior } = await sb.from('payroll_rm_postings').select('*')
    .eq('run_id', runId).eq('doc_key', d.key).maybeSingle();
  if (prior?.status === 'posted') {
    return { key: d.key, status: 'skipped', rmId: Number(prior.rm_id),
      message: `${d.label} is already in Rent Manager as ${KIND_WORD[d.kind]} ${prior.rm_id}.` };
  }
  if (prior && (prior.status === 'posting' || prior.status === 'unknown')) {
    return { key: d.key, status: 'unknown', message: `${d.label}: an earlier attempt did not finish cleanly. `
      + 'Use "Check Rent Manager again" before posting it.' };
  }

  /* Rent Manager's own copy wins: a document already there — imported from
     the file, or posted by an attempt whose answer was lost — is not posted. */
  // Every posting ever made there, read in pages: a plain select stops at a thousand rows.
  const { data: known } = await readAll(() => sb.from('payroll_rm_postings').select('rm_id')
    .eq('location_id', d.locationId).eq('doc_kind', d.kind).not('rm_id', 'is', null).order('id'));
  const ours = new Set((known ?? []).map((k: any) => Number(k.rm_id)));
  const already = (await lookalikes(rm, d)).filter((id) => !ours.has(id));
  if (already.length) {
    return { key: d.key, status: 'failed', message: `${d.label}: Rent Manager already has `
      + `${KIND_WORD[d.kind]} ${already.join(', ')} for the same payee, date and amount `
      + `(${d.amount.toFixed(2)}). Nothing was posted. Was it imported from the file?` };
  }

  /* Claim the document in the ledger first, so two clicks cannot both post it. */
  const row = { run_id: runId, doc_key: d.key, doc_kind: d.kind, location_id: d.locationId,
    location_name: d.locationName, label: d.label, amount: d.amount, status: 'posting',
    payload: d.body, posted_by: userId, started_at: new Date().toISOString(),
    error: null, rm_id: null, tie_ok: null, read_back: null, finished_at: null };
  const claim = prior
    ? await sb.from('payroll_rm_postings').update(row).eq('id', prior.id)
        .in('status', ['failed', 'closed_period']).select('id')
    : await sb.from('payroll_rm_postings').insert(row).select('id');
  if (claim.error || !claim.data?.length) {
    return { key: d.key, status: 'failed', message: `${d.label}: could not claim it in the ledger `
      + `(${claim.error?.message ?? 'someone else is posting it'}). Nothing was posted.` };
  }
  const ledgerId = claim.data[0].id;
  const finish = (patch: Record<string, unknown>) => sb.from('payroll_rm_postings')
    .update({ ...patch, finished_at: new Date().toISOString() }).eq('id', ledgerId);

  let rmId: number | null = null;
  try {
    const res = await rm.request('POST', RESOURCE[d.kind],
      { locationId: d.locationId, body: [d.body] });
    rmId = idOf(res.data);
  } catch (e: any) {
    if (e instanceof RmError && e.closedPeriod) {
      const msg = `${d.locationName ?? d.locationKey} is closed for ${periodLabel} (post date `
        + `${d.date.slice(0, 10)}). Nothing was posted. Reopen the period in Rent Manager to post it.`;
      await finish({ status: 'closed_period', error: msg });
      return { key: d.key, status: 'closed_period', message: msg };
    }
    const status = e instanceof RmError ? e.status : undefined;
    const said = (e?.body as any)?.ModelState ? JSON.stringify((e.body as any).ModelState).slice(0, 400)
      : (e?.body as any)?.UserMessage ?? '';
    if (status && status >= 400 && status < 500) {
      // Refused outright: nothing was saved.
      const msg = `${d.label}: Rent Manager refused it (HTTP ${status}). ${said}`.trim();
      await finish({ status: 'failed', error: msg });
      return { key: d.key, status: 'failed', message: msg };
    }
    // No clear answer: it may or may not be there. Look before saying anything.
    const found = await lookalikes(rm, d).then((ids) => ids.filter((id) => !ours.has(id))).catch(() => []);
    if (found.length === 1) rmId = found[0];
    else {
      const msg = `${d.label}: Rent Manager gave no clear answer (${String(e?.message ?? e).slice(0, 200)}). `
        + 'Check it in Rent Manager before trying again.';
      await finish({ status: 'unknown', error: msg });
      return { key: d.key, status: 'unknown', message: msg };
    }
  }
  if (rmId == null) {
    const found = await lookalikes(rm, d).then((ids) => ids.filter((id) => !ours.has(id))).catch(() => []);
    if (found.length === 1) rmId = found[0];
    else {
      const msg = `${d.label}: Rent Manager saved it but did not say under which ID. Check it before trying again.`;
      await finish({ status: 'unknown', error: msg });
      return { key: d.key, status: 'unknown', message: msg };
    }
  }

  const back = await readBack(rm, d, rmId).catch((e: any) =>
    ({ tieOk: false, readBack: { id: rmId, diffs: [`could not read it back: ${e?.message ?? e}`] } }));
  await finish({ status: 'posted', rm_id: String(rmId), tie_ok: back.tieOk, read_back: back.readBack });
  return { key: d.key, status: 'posted', rmId, tieOk: back.tieOk,
    message: `${d.label}: ${KIND_WORD[d.kind]} ${rmId} in ${d.locationName}`
      + (back.tieOk ? ', read back and tied.' : `, but it does not tie: ${back.readBack.diffs.join('; ')}`) };
}

/** After an unclear answer: look in Rent Manager again and settle the ledger row. */
export async function recheckDocument(sb: any, rm: RmClient, runId: string, d: RmDoc) {
  const { data: prior } = await sb.from('payroll_rm_postings').select('*')
    .eq('run_id', runId).eq('doc_key', d.key).maybeSingle();
  if (!prior || !['posting', 'unknown'].includes(prior.status)) return 'Nothing to check.';
  if (!d.body) return `${d.label}: ${d.blockers[0] ?? 'not ready'}`;
  /* A batch that died after writing this document left its Rent Manager ID on the row
     with the status still "posting". That ID is the answer: read it back. Looking for a
     lookalike instead used to leave this very document out as "one of ours", say it was
     not in Rent Manager, and let the next post put it in twice. */
  if (prior.rm_id) {
    let rec: any, missing = false;
    try {
      const r = await rm.request('GET', `${RESOURCE[d.kind]}/${prior.rm_id}`, {
        locationId: d.locationId!, query: embedsOf(d.kind) });
      rec = Array.isArray(r.data) ? r.data[0] : r.data;
      missing = !rec;
    } catch (e: any) {
      if (e?.status !== 404) return `${d.label}: could not read ${KIND_WORD[d.kind]} ${prior.rm_id} back (${e?.message ?? e}). Nothing was changed; try again.`;
      missing = true;
    }
    if (!missing) {
      const back = tie(d, Number(prior.rm_id), rec);
      await sb.from('payroll_rm_postings').update({ status: 'posted', tie_ok: back.tieOk, read_back: back.readBack,
        error: null, finished_at: new Date().toISOString() }).eq('id', prior.id);
      return `${d.label} is in Rent Manager as ${KIND_WORD[d.kind]} ${prior.rm_id}`
        + (back.tieOk ? '.' : `, but it does not tie: ${back.readBack.diffs.join('; ')}`);
    }
  }
  // Every other row's document is ours and not this one's; this row's own never counts against it.
  const { data: known } = await readAll(() => sb.from('payroll_rm_postings').select('id, rm_id')
    .eq('location_id', d.locationId).eq('doc_kind', d.kind).not('rm_id', 'is', null).order('id'));
  const ours = new Set((known ?? []).filter((k: any) => k.id !== prior.id).map((k: any) => Number(k.rm_id)));
  const found = (await lookalikes(rm, d)).filter((id) => !ours.has(id));
  if (found.length === 1) {
    const back = await readBack(rm, d, found[0]);
    await sb.from('payroll_rm_postings').update({ status: 'posted', rm_id: String(found[0]),
      tie_ok: back.tieOk, read_back: back.readBack, error: null, finished_at: new Date().toISOString() })
      .eq('id', prior.id);
    return `${d.label} is in Rent Manager as ${KIND_WORD[d.kind]} ${found[0]}.`;
  }
  if (found.length > 1) return `${d.label}: Rent Manager has ${found.length} that look like it (${found.join(', ')}). Sort it out there first.`;
  // A row that failed holds no Rent Manager ID: a stale one would hide the real document from the next search.
  await sb.from('payroll_rm_postings').update({ status: 'failed', rm_id: null,
    error: 'Checked again: not in Rent Manager.', finished_at: new Date().toISOString() }).eq('id', prior.id);
  return `${d.label} is not in Rent Manager. It can be posted.`;
}

/* ------------------------------------------------------- posting in bulk */

export type BatchResult = { status: 'done' | 'stopped'; posted: number; skipped: number; message: string;
  /** Stopped after a location's first-ever bill, to be checked in Rent Manager. */
  pausedFor?: { locationId: number; locationName: string | null; billId: number } | null };

const sigOf = (kind: DocKind, accountId: unknown, chargeTypeId: unknown, amount: unknown) =>
  kind === 'charge' ? `${accountId}|${chargeTypeId}|${cents(amount)}` : `${accountId}|${cents(amount)}`;

/**
 * A commission document's twin already in Rent Manager: one to the same payee on the same date
 * that is a commission document too (a bill whose comment says so; a charge of the commission
 * charge type). Imported by hand, the invoice may be one charge per unit: together they are the
 * same invoice when they add up to it. Pure, for the tests.
 */
export function commissionTwins(d: { kind: DocKind; amount: number; body: any }, rows: any[]) {
  /* A bill is a commission bill by what it is coded to — a line on this bill's own 5003 account —
     or, failing its lines, by its comment. One imported by hand need not say "Commission" (SBM's,
     Nov 2026, had no comment at all). */
  const glIds = new Set((d.body?.BillDetails ?? []).map((l: any) => String(l.GLAccountID)));
  const same = rows.filter((x) => String(x.AccountID) === String(d.body?.AccountID) && (d.kind === 'bill'
    ? (x.BillDetails ?? []).some((l: any) => glIds.has(String(l.GLAccountID))) || /commission/i.test(String(x.Comment ?? ''))
    : String(x.ChargeTypeID) === String(d.body?.ChargeTypeID)));
  const exact = same.filter((x) => cents(amountOf(d.kind, x)) === cents(d.amount));
  const sum = same.reduce((t, x) => t + cents(amountOf(d.kind, x)), 0);
  return { same, exact,
    /** Take it as this run's: exactly one there, and it is this one. */
    adopt: same.length === 1 && exact.length === 1 ? recId(d.kind, exact[0]) : null,
    /** Or several charges that together are this invoice to the cent (imported a line per unit). */
    adoptAll: d.kind === 'charge' && same.length > 1 && sum === cents(d.amount) ? same.map((x) => recId(d.kind, x)) : null };
}

/**
 * Post many documents in one go — the same rules as one at a time, with far
 * fewer trips to Rent Manager:
 *
 *  1. one search per location and kind for anything already there with the
 *     same payee, date and amount (a file import, or a post whose answer was
 *     lost), instead of one per document;
 *  2. one write per document, each claimed in the ledger first;
 *  3. one read-back per location and kind, tied line by line.
 *
 * Stops at the first document that is not posted cleanly — a closed period,
 * a refusal, an unclear answer — and still reads back what went in before it.
 */
export async function postBatch(db: any, rm: RmClient, runId: string, docs: RmDoc[], periodLabel: string,
  userId: string, progress: (done: number) => Promise<void>,
  opts: { firstPostLocations?: Set<number> } = {}): Promise<BatchResult> {
  const { data: ledgerRows } = await db.from('payroll_rm_postings').select('*').eq('run_id', runId);
  const ledger = new Map<string, any>((ledgerRows ?? []).map((r: any) => [r.doc_key, r]));
  const said: string[] = [];
  let posted = 0, skipped = 0, done = 0, stopped = false;
  let pausedFor: BatchResult['pausedFor'] = null;

  const todo: RmDoc[] = [];
  for (const d of docs) {
    const p = ledger.get(d.key);
    if (p?.status === 'posted') { skipped++; done++; continue; }
    if (p && ['posting', 'unknown'].includes(p.status)) {
      said.push(`${d.label}: an earlier attempt did not finish cleanly — use "Check Rent Manager again" first.`);
      stopped = true; break;
    }
    if (d.blockers.length || !d.body || d.locationId == null) {
      said.push(`${d.label}: ${d.blockers[0] ?? 'not ready'}`);
      stopped = true; break;
    }
    todo.push(d);
  }
  await progress(done);

  /* 1. What is already there, by location, kind and date. */
  /* Every posting the portal has ever made, read in pages. A plain select stops at a
     thousand rows — about six payrolls — and past that the portal's own older documents
     would have looked like someone else's and stopped the batch. */
  const { data: known } = await readAll(() => db.from('payroll_rm_postings')
    .select('location_id, doc_kind, rm_id').not('rm_id', 'is', null).order('id'));
  const ours = new Set((known ?? []).map((k: any) => `${k.location_id}|${k.doc_kind}|${k.rm_id}`));
  const existing = new Map<string, number[]>();
  const twinsIn = new Map<string, any[]>();      // location|kind|date → the commission search's rows
  const groups = new Map<string, RmDoc[]>();
  for (const d of todo) {
    const g = `${d.locationId}|${d.kind}|${d.date.slice(0, 10)}`;
    groups.set(g, [...(groups.get(g) ?? []), d]);
  }
  if (!stopped) {
    for (const [g, list] of groups) {
      const [loc, kind, date] = g.split('|');
      const accounts = [...new Set(list.map((d) => d.body.AccountID))].join(',');
      const rows = kind === 'bill'
        ? await rm.getAll('Bills', Number(loc), { fields: 'ID,AccountID,Amount,PostDate,Comment,BillDetails',
            embeds: 'BillDetails', filters: `PostDate,eq,${date};AccountID,in,(${accounts})` })
        : await rm.getAll('Charges', Number(loc), { fields: 'ID,AccountID,ChargeTypeID,Amount,TransactionDate',
            filters: `TransactionDate,eq,${date};AccountID,in,(${accounts})` });
      const theirs = rows.filter((x: any) => !ours.has(`${loc}|${kind}|${recId(kind as DocKind, x)}`));
      twinsIn.set(g, theirs);
      for (const x of theirs) {
        const s = `${loc}|${sigOf(kind as DocKind, x.AccountID, x.ChargeTypeID, amountOf(kind as DocKind, x))}`;
        existing.set(s, [...(existing.get(s) ?? []), recId(kind as DocKind, x)]);
      }
    }
  }

  /* 2. One write each, claimed in the ledger first. */
  const sent: { d: RmDoc; id: number; ledgerId: string }[] = [];
  for (const d of stopped ? [] : todo) {
    if (d.commission) {
      const t = commissionTwins(d, twinsIn.get(`${d.locationId}|${d.kind}|${d.date.slice(0, 10)}`) ?? []);
      if (t.adopt != null) {
        /* Imported by hand already, and the very same document: it is this run's. It is read back
           and tied line by line below like one the portal wrote; nothing is written. */
        const prior = ledger.get(d.key);
        const row = { run_id: runId, doc_key: d.key, doc_kind: d.kind, location_id: d.locationId,
          location_name: d.locationName, label: d.label, amount: d.amount, status: 'posting',
          payload: d.body, posted_by: userId, started_at: new Date().toISOString(),
          error: null, rm_id: String(t.adopt), tie_ok: null, read_back: null, finished_at: null };
        const claim = prior
          ? await db.from('payroll_rm_postings').update(row).eq('id', prior.id).in('status', ['failed', 'closed_period']).select('id')
          : await db.from('payroll_rm_postings').insert(row).select('id');
        if (claim.error || !claim.data?.length) {
          said.push(`${d.label}: could not record it in the ledger (${claim.error?.message ?? 'someone else is posting it'}).`);
          stopped = true; break;
        }
        sent.push({ d, id: t.adopt, ledgerId: claim.data[0].id });
        said.push(`${d.label}: already in Rent Manager as ${KIND_WORD[d.kind]} ${t.adopt} (imported by hand), taken as this run's.`);
        done++; await progress(done);
        continue;
      }
      if (t.adoptAll) {
        /* Imported by hand a line per unit: the charges together are this invoice, to the cent.
           Recorded as this run's (the first charge's ID, all of them kept), nothing written. */
        const prior = ledger.get(d.key);
        const row = { run_id: runId, doc_key: d.key, doc_kind: d.kind, location_id: d.locationId,
          location_name: d.locationName, label: d.label, amount: d.amount, status: 'posted',
          payload: d.body, posted_by: userId, started_at: new Date().toISOString(), finished_at: new Date().toISOString(),
          error: null, rm_id: String(t.adoptAll[0]), tie_ok: true,
          read_back: { id: t.adoptAll[0], ids: t.adoptAll, amount: d.amount, diffs: [], adopted: true } };
        const claim = prior
          ? await db.from('payroll_rm_postings').update(row).eq('id', prior.id).in('status', ['failed', 'closed_period']).select('id')
          : await db.from('payroll_rm_postings').insert(row).select('id');
        if (claim.error || !claim.data?.length) {
          said.push(`${d.label}: could not record it in the ledger (${claim.error?.message ?? 'someone else is posting it'}).`);
          stopped = true; break;
        }
        skipped++;
        said.push(`${d.label}: already in Rent Manager as ${t.adoptAll.length} charges adding up to ${d.amount.toFixed(2)} (imported by hand), taken as this run's.`);
        done++; await progress(done);
        continue;
      }
      if (t.same.length) {
        const what = t.same.map((x: any) => `${KIND_WORD[d.kind]} ${recId(d.kind, x)} for ${Number(amountOf(d.kind, x)).toFixed(2)}`).join(', ');
        said.push(`${d.label}: Rent Manager already has ${what} to this payee on ${d.date.slice(0, 10)}; the run's is `
          + `${d.amount.toFixed(2)}. Nothing was posted for it, so nothing goes in twice. Settle the difference in Rent Manager or on the run first.`);
        stopped = true; break;
      }
    }
    const already = existing.get(`${d.locationId}|${sigOf(d.kind, d.body.AccountID, d.body.ChargeTypeID, d.amount)}`);
    if (already?.length) {
      said.push(`${d.label}: Rent Manager already has ${KIND_WORD[d.kind]} ${already.join(', ')} `
        + `for the same payee, date and amount (${d.amount.toFixed(2)}). Nothing was posted for it. Was it imported from the file?`);
      stopped = true; break;
    }
    const prior = ledger.get(d.key);
    const row = { run_id: runId, doc_key: d.key, doc_kind: d.kind, location_id: d.locationId,
      location_name: d.locationName, label: d.label, amount: d.amount, status: 'posting',
      payload: d.body, posted_by: userId, started_at: new Date().toISOString(),
      error: null, rm_id: null, tie_ok: null, read_back: null, finished_at: null };
    const claim = prior
      ? await db.from('payroll_rm_postings').update(row).eq('id', prior.id).in('status', ['failed', 'closed_period']).select('id')
      : await db.from('payroll_rm_postings').insert(row).select('id');
    if (claim.error || !claim.data?.length) {
      said.push(`${d.label}: could not claim it in the ledger (${claim.error?.message ?? 'someone else is posting it'}).`);
      stopped = true; break;
    }
    const ledgerId = claim.data[0].id;
    const finish = (patch: Record<string, unknown>) => db.from('payroll_rm_postings')
      .update({ ...patch, finished_at: new Date().toISOString() }).eq('id', ledgerId);

    let id: number | null = null;
    try {
      const res = await rm.request('POST', RESOURCE[d.kind], { locationId: d.locationId!, body: [d.body] });
      id = idOf(res.data);
    } catch (e: any) {
      if (e instanceof RmError && e.closedPeriod) {
        const msg = `${d.locationName ?? d.locationKey} is closed for ${periodLabel} (post date ${d.date.slice(0, 10)}). `
          + 'Nothing was posted for it. Reopen the period in Rent Manager to post it.';
        await finish({ status: 'closed_period', error: msg });
        said.push(msg); stopped = true; break;
      }
      const status = e instanceof RmError ? e.status : undefined;
      const why = (e?.body as any)?.ModelState ? JSON.stringify((e.body as any).ModelState).slice(0, 400)
        : (e?.body as any)?.UserMessage ?? '';
      if (status && status >= 400 && status < 500) {
        const msg = `${d.label}: Rent Manager refused it (HTTP ${status}). ${why}`.trim();
        await finish({ status: 'failed', error: msg });
        said.push(msg); stopped = true; break;
      }
      const msg = `${d.label}: Rent Manager gave no clear answer (${String(e?.message ?? e).slice(0, 200)}). `
        + 'Use "Check Rent Manager again" before posting it again.';
      await finish({ status: 'unknown', error: msg });
      said.push(msg); stopped = true; break;
    }
    if (id == null) {
      const msg = `${d.label}: Rent Manager saved it but did not say under which ID. Use "Check Rent Manager again".`;
      await finish({ status: 'unknown', error: msg });
      said.push(msg); stopped = true; break;
    }
    await db.from('payroll_rm_postings').update({ rm_id: String(id) }).eq('id', ledgerId);
    sent.push({ d, id, ledgerId });
    done++;
    await progress(done);
    /* A location's first-ever bill: stop here so it can be looked at in Rent
       Manager before the rest go in. */
    if (d.kind === 'bill' && opts.firstPostLocations?.has(d.locationId!)) {
      pausedFor = { locationId: d.locationId!, locationName: d.locationName, billId: id };
      said.push(`First post to ${d.locationName}: check Bill #${id} in Rent Manager, then continue.`);
      stopped = true; break;
    }
  }

  /* 3. Read back what went in, one search per location and kind, and tie it. */
  const back = new Map<string, typeof sent>();
  for (const s of sent) {
    const g = `${s.d.locationId}|${s.d.kind}`;
    back.set(g, [...(back.get(g) ?? []), s]);
  }
  const off: string[] = [];
  for (const [g, list] of back) {
    const [loc, kind] = g.split('|');
    let recs: any[] = [];
    let readErr: string | null = null;
    try {
      recs = await rm.getAll(RESOURCE[kind as DocKind], Number(loc), {
        filters: `ID,in,(${list.map((s) => s.id).join(',')})`, ...embedsOf(kind as DocKind) });
    } catch (e: any) { recs = []; readErr = String(e?.message ?? e).slice(0, 160); }
    for (const s of list) {
      /* A read that failed is not a mismatch (Dec 2026: every document read "Posted, doesn't match" when
         Rent Manager simply did not answer the read). Each is read on its own once more; one that still
         cannot be read says so, and stays unchecked (not tied) until "Check Rent Manager again". */
      let t = tie(s.d, s.id, recs.find((r: any) => recId(kind as DocKind, r) === s.id));
      if (readErr) {
        try { t = await readBack(rm, s.d, s.id); }
        catch (e: any) {
          t = { tieOk: false, readBack: { ...t.readBack, diffs: [`could not be read back from Rent Manager (${readErr}); `
            + 'it is posted: press “Check Rent Manager again” on it to tie it'] } } as typeof t;
        }
      }
      await db.from('payroll_rm_postings').update({ status: 'posted', tie_ok: t.tieOk, read_back: t.readBack,
        finished_at: new Date().toISOString() }).eq('id', s.ledgerId);
      posted++;
      if (!t.tieOk) off.push(`${s.d.label} (${KIND_WORD[s.d.kind]} ${s.id}): ${t.readBack.diffs.join('; ')}`);
    }
  }

  const head = `Posted ${posted} of ${docs.length}${skipped ? ` (${skipped} already in)` : ''}`
    + (off.length ? `; ${off.length} do NOT tie: ${off.join(' | ')}` : posted ? ', each read back and tied' : '');
  return { status: stopped ? 'stopped' : 'done', posted, skipped, pausedFor, message: [`${head}.`, ...said].join(' ') };
}
