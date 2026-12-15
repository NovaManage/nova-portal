/**
 * The Eviction Status sheet, brought into the portal once.
 *
 * Its rows were copied into collections_sheet_import as they stood (one row,
 * the sheet's cells in order). Here each is read the way the sheet meant it —
 * dates in every format people typed, "N/A" as empty, a filled "Date case
 * closed" meaning closed — matched to its tenant in Rent Manager (current or
 * past) by name, unit and dates, and made into a case. Rows that cannot be
 * matched with confidence wait in Setup for a person to pick the tenant.
 * Nothing is written to Rent Manager.
 */
import type { Db } from '@/lib/ai';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { withRm, type RmClient } from '@/lib/rm-client';
import { event } from '@/lib/collections-run';
import { todayNY, addDays } from '@/lib/collections';

/** Which Rent Manager location each tab of the sheet is. */
export const TAB_LOCATION: Record<string, number> = { 'Nova South': 3, 'Carriage-Regency': 12, 'SBM Portfolio': 17 };

/* ---------------------------------------------------------- reading cells */

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/**
 * A date as typed in the sheet: 5/31/2024, 4-17-2024, 07/08/25, 3/4//2025,
 * 10/31/2023. — and, without a year, the year that puts it on or after `after`.
 * Impossible or far-off dates (a typo like 20224 or 2034) are left empty.
 */
export function sheetDay(raw: string | null | undefined, after?: string | null): string | null {
  const t = String(raw ?? '').trim().replace(/\.+$/, '').replace(/\s+/g, '');
  if (!t || /^n\/?a$/i.test(t)) return null;
  const m = t.match(/^(\d{1,2})[\/-]+(\d{1,3})(?:[\/-]+(\d{2,5}))?$/);
  if (!m) return null;
  const mo = Number(m[1]); const d = Number(m[2]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  let y: number;
  if (m[3]) {
    y = Number(m[3]);
    if (m[3].length === 2) y += 2000;
    if (m[3].length > 4) return null;
  } else {
    const ref = after ?? todayNY();
    y = Number(ref.slice(0, 4));
    if (iso(y, mo, d) < ref) y += 1;
    if (after && iso(y, mo, d) > addDays(after, 300)) y -= 1;
  }
  const thisYear = Number(todayNY().slice(0, 4));
  if (y < 2019 || y > thisYear + 1) return null;
  const out = iso(y, mo, d);
  // 2/30 and the like.
  if (new Date(`${out}T12:00:00Z`).getUTCDate() !== d) return null;
  return out;
}

/** Yes / No as the sheet has it; a date in a yes/no column (it happens) is a yes. */
export function sheetYesNo(raw: string | null | undefined): 'yes' | 'no' | null {
  const t = String(raw ?? '').trim().toLowerCase();
  if (!t || /^n\s*\/?\s*a$/.test(t)) return null;
  if (t.startsWith('y')) return 'yes';
  if (t === 'n' || t.startsWith('no')) return 'no';
  if (sheetDay(t)) return 'yes';
  return null;
}

const filled = (raw: string | null | undefined) => String(raw ?? '').trim() !== '';

export type SheetCase = {
  unit: string; name: string; open: boolean; sent: string | null; closed_on: string | null;
  court: Record<string, string>; dates: string[];
};

/** One row of a property tab: unit, name, the dates and answers, closed or not. */
export function readRow(cells: string[]): SheetCase {
  const c = (i: number) => String(cells[i] ?? '').trim();
  const sent = sheetDay(c(2));
  const ref = sent;
  const d = (i: number) => sheetDay(c(i), ref);
  const court: Record<string, string> = {};
  const put = (k: string, v: string | null) => { if (v) court[k] = v; };
  put('filed_on', d(3)); put('return_on', d(4)); put('appeared', sheetYesNo(c(5))); put('affidavit', sheetYesNo(c(6)));
  put('court_on', d(7)); put('stipulation', sheetYesNo(c(8))); put('judgment_on', d(9)); put('noncompliance_on', d(10));
  put('execution_on', d(11)); put('motion_open', sheetYesNo(c(12))); put('motion_on', d(13)); put('eviction_on', d(14));
  const dates = [sent, ...Object.entries(court).filter(([k]) => k.endsWith('_on')).map(([, v]) => v)].filter(Boolean) as string[];
  // The sheet's own rule: anything in "Date case closed" closes the case.
  const open = !filled(c(15));
  const closed_on = open ? null : (sheetDay(c(15), ref) ?? [...dates].sort().pop() ?? null);
  return { unit: c(0), name: c(1), open, sent, closed_on, court, dates };
}

/* ---------------------------------------------------------- matching */

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const STOP = new Set(['jr', 'sr', 'ii', 'iii', 'john', 'doe']);
export const nameWords = (s: string) => fold(String(s ?? '')).split(/[^a-z]+/).filter((w) => w.length >= 2 && !STOP.has(w));
const unitKey = (s: string) => fold(String(s ?? '')).replace(/[^a-z0-9]/g, '');

function close(a: string, b: string) {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  if (a.startsWith(b) || b.startsWith(a)) return Math.abs(a.length - b.length) <= 2;
  // One letter off: a typo in the sheet (Revera / Rivera).
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; let j = 0; let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}
const hits = (want: string[], have: string[]) => want.some((w) => have.some((h) => close(w, h)));

export type RmTenant = { id: number; display: number | null; name: string; first: string[]; last: string[];
  status: string; start: string | null; end: string | null;
  units: { id: number; key: string[]; name: string; property: string | null; propertyName: string | null; propertyId: number | null }[];
  /** Additional contacts on the account (co-tenants, adult occupants): the sheet often names one of them. */
  others: { first: string[]; last: string[] }[] };

/** Every tenant of a location, current and past, with the units they leased. */
export async function tenantsOf(rm: RmClient, loc: number): Promise<RmTenant[]> {
  const [tenants, leases, units, props, contacts] = await Promise.all([
    rm.getAll('Tenants', loc, { fields: 'TenantID,TenantDisplayID,Name,FirstName,LastName,Status,PostingStartDate,PostingEndDate' }),
    rm.getAll('Leases', loc, { fields: 'LeaseID,TenantID,UnitID' }).catch(() => [] as any[]),
    rm.getAll('Units', loc, { fields: 'UnitID,Name,PropertyID' }).catch(() => [] as any[]),
    rm.getAll('Properties', loc, { fields: 'PropertyID,Name,ShortName' }).catch(() => [] as any[]),
    rm.getAll('Contacts', loc, { fields: 'ContactID,FirstName,LastName,ParentID,ParentType,IsPrimary' }).catch(() => [] as any[]),
  ]);
  const othersOf = new Map<number, { first: string[]; last: string[] }[]>();
  for (const c of contacts) {
    if (c.ParentType && c.ParentType !== 'Tenant') continue;
    const list = othersOf.get(Number(c.ParentID)) ?? [];
    list.push({ first: nameWords(c.FirstName ?? ''), last: nameWords(c.LastName ?? '') });
    othersOf.set(Number(c.ParentID), list);
  }
  const prop = new Map(props.map((p: any) => [Number(p.PropertyID), p]));
  const unit = new Map(units.map((u: any) => [Number(u.UnitID), u]));
  const byTenant = new Map<number, any[]>();
  for (const l of leases) {
    const u = unit.get(Number(l.UnitID)); if (!u) continue;
    const list = byTenant.get(Number(l.TenantID)) ?? []; list.push(u); byTenant.set(Number(l.TenantID), list);
  }
  return tenants.map((t: any) => ({
    id: Number(t.TenantID), display: t.TenantDisplayID ? Number(t.TenantDisplayID) : null, name: String(t.Name ?? ''),
    first: nameWords(t.FirstName ?? ''), last: nameWords(t.LastName ?? ''), status: String(t.Status ?? ''),
    start: t.PostingStartDate ? String(t.PostingStartDate).slice(0, 10) : null,
    end: t.PostingEndDate ? String(t.PostingEndDate).slice(0, 10) : null,
    units: (byTenant.get(Number(t.TenantID)) ?? []).map((u: any) => {
      const p = prop.get(Number(u.PropertyID));
      const short = String(p?.ShortName ?? '');
      return { id: Number(u.UnitID), name: String(u.Name ?? ''), property: short || null, propertyName: p?.Name ?? null,
        propertyId: Number(u.PropertyID) || null,
        key: [unitKey(u.Name), unitKey(`${short}${u.Name}`)].filter(Boolean) };
    }),
    others: othersOf.get(Number(t.TenantID)) ?? [],
  }));
}

/** The best tenant for a sheet row, or why none could be chosen. */
export function bestTenant(row: SheetCase, list: RmTenant[]): { t: RmTenant | null; why: string } {
  const words = nameWords(row.name);
  const u = unitKey(row.unit);
  const uTail = unitKey(row.unit.split('-').slice(1).join('-'));
  const scored = list.map((t) => {
    // The tenant, or one of the other people on the account (the sheet may name either).
    const people = [{ first: t.first, last: t.last }, ...t.others];
    const who = people.find((x) => x.last.length && hits(x.last, words) && (!x.first.length || hits(x.first, words)))
      ?? people.find((x) => x.last.length && hits(x.last, words));
    const last = Boolean(who);
    const first = Boolean(who && who.first.length && hits(who.first, words));
    const unit = Boolean(u) && t.units.some((x) => x.key.some((k) => k === u || (uTail.length >= 2 && k.endsWith(uTail) && k.length - uTail.length <= 4)));
    const when = row.sent ?? row.dates[0] ?? null;
    const fits = Boolean(when && t.start && t.start <= addDays(when, 30) && (!t.end || t.end >= addDays(when, -60)));
    return { t, last, first, unit, fits, score: (last ? 3 : 0) + (first ? 2 : 0) + (unit ? 3 : 0) + (fits ? 1 : 0) };
  }).filter((x) => x.last && (x.first || x.unit)).sort((a, b) => b.score - a.score);
  if (!scored.length) return { t: null, why: 'No tenant with this name in Rent Manager.' };
  if (scored.length > 1 && scored[0].score === scored[1].score) {
    return { t: null, why: `More than one possible tenant: ${scored.slice(0, 3).map((x) => `${x.t.name} (#${x.t.display ?? x.t.id}, ${x.t.status})`).join(', ')}.` };
  }
  return { t: scored[0].t, why: '' };
}

/* ---------------------------------------------------------- making cases */

/** The case row for a sheet row and its tenant. */
function caseRow(row: SheetCase, t: RmTenant, loc: number, locName: string, tab: string, rowNo: number) {
  const lease = t.units.find((x) => x.key.includes(unitKey(row.unit))) ?? t.units[t.units.length - 1];
  const start = row.sent ?? [...row.dates].sort()[0] ?? row.closed_on ?? todayNY();
  return {
    status: row.open ? 'open' : 'closed', location_id: loc, location_name: locName,
    tenant_id: t.id, tenant_display_id: t.display, name: t.name || row.name,
    property_short: lease?.property ?? row.unit.split('-')[0] ?? null, property_name: lease?.propertyName ?? null,
    unit: lease?.name ?? row.unit, approved_on: start, sent_attorney_on: start,
    court: row.court, outcome: row.open ? null : 'sheet', closed_on: row.open ? null : row.closed_on ?? start,
    rm_sync: { imported: true }, imported_from: `${tab}, row ${rowNo}`,
  };
}

/** The location's name as Rent Manager has it (rm_properties, through the one property foundation), never a list of Collections' own. */
async function locationName(db: Db, loc: number): Promise<string> {
  const f = await loadPropertyFoundation(db);
  return f.locations.find((l) => l.id === loc)?.name ?? String(loc);
}

async function create(db: Db, r: any, row: SheetCase, t: RmTenant, loc: number, by: string | null) {
  if (row.open) {
    const { data: dup } = await db.from('collections_cases_seen').select('id').eq('status', 'open')
      .eq('location_id', loc).eq('tenant_id', t.id).maybeSingle();
    if (dup) {
      await db.from('collections_sheet_import').update({ status: 'duplicate', case_id: dup.id, note: 'This tenant already has an open case.' }).eq('id', r.id);
      return 'duplicate';
    }
  }
  const { data: c, error } = await db.from('collections_cases').insert(caseRow(row, t, loc, await locationName(db, loc), r.tab, r.row_no)).select('id').single();
  if (error) {
    await db.from('collections_sheet_import').update({ status: 'unmatched', note: error.message }).eq('id', r.id);
    return 'error';
  }
  await event(db, { case_id: c.id, by, kind: 'import', text: `Imported from the Eviction Status sheet (${r.tab}, row ${r.row_no})` });
  await db.from('collections_sheet_import').update({ status: 'imported', case_id: c.id, note: null }).eq('id', r.id);
  return 'imported';
}

/** The Stipulation tab: payments onto the open case with the same unit and name. */
async function stipulations(db: Db) {
  const { data: rows } = await db.from('collections_sheet_import').select('*').eq('tab', 'Stipulation').in('status', ['pending', 'unmatched']);
  const { data: open } = await db.from('collections_cases_seen').select('id, name, unit, property_short, court, imported_from').eq('status', 'open').not('imported_from', 'is', null);
  let n = 0;
  for (const r of rows ?? []) {
    const cells: string[] = r.cells;
    const unit = unitKey(cells[0]); const words = nameWords(cells[1]);
    const c = (open ?? []).find((x: any) => hits(nameWords(x.name), words)
      && (unitKey(`${x.property_short ?? ''}${x.unit ?? ''}`) === unit || unitKey(x.unit ?? '') === unit || unitKey(x.unit ?? '').endsWith(unitKey(cells[0].split('-').slice(1).join('-')))))
      ?? (open ?? []).find((x: any) => hits(nameWords(x.name), words));
    if (!c) { await db.from('collections_sheet_import').update({ status: 'unmatched', note: 'No open imported case with this name.' }).eq('id', r.id); continue; }
    const obtained = sheetDay(cells[2]);
    const payments: { due: string; paid?: boolean }[] = [];
    for (let i = 0; i < 10; i++) {
      const due = sheetDay(cells[5 + i * 2], obtained);
      if (due) payments.push({ due, paid: String(cells[6 + i * 2] ?? '').toUpperCase() === 'TRUE' });
    }
    const stip = { obtained_on: obtained, final_stay: sheetYesNo(cells[3]) ?? '', end_on: sheetDay(cells[4], obtained), payments };
    await db.from('collections_cases').update({ stip }).eq('id', c.id);
    await db.from('collections_sheet_import').update({ status: 'imported', case_id: c.id, note: null }).eq('id', r.id);
    n++;
  }
  return n;
}

/** Imports every waiting row: matches it in Rent Manager and makes the case. */
export async function runImport(db: Db, opts: { budgetMs?: number } = {}) {
  const stop = Date.now() + (opts.budgetMs ?? 240000);
  const { data: rows } = await db.from('collections_sheet_import').select('*').eq('status', 'pending').neq('tab', 'Stipulation').order('tab').order('row_no');
  const out: Record<string, number> = { imported: 0, unmatched: 0, duplicate: 0, error: 0 };
  const byLoc = new Map<number, any[]>();
  for (const r of rows ?? []) {
    const loc = TAB_LOCATION[r.tab]; if (!loc) continue;
    const list = byLoc.get(loc) ?? []; list.push(r); byLoc.set(loc, list);
  }
  await withRm(async (rm) => {
    for (const [loc, list] of byLoc) {
      if (Date.now() > stop) break;
      const tenants = await tenantsOf(rm, loc);
      // Oldest first, so a tenant's earlier, closed rows are in before the open one.
      const read = list.map((r) => ({ r, row: readRow(r.cells) }))
        .sort((a, b) => Number(a.row.open) - Number(b.row.open) || String(a.row.sent ?? '').localeCompare(String(b.row.sent ?? '')));
      for (const { r, row } of read) {
        if (Date.now() > stop) break;
        if (!row.name) { await db.from('collections_sheet_import').update({ status: 'skipped', note: 'No name.' }).eq('id', r.id); continue; }
        const { t, why } = bestTenant(row, tenants);
        if (!t) { await db.from('collections_sheet_import').update({ status: 'unmatched', note: why }).eq('id', r.id); out.unmatched++; continue; }
        out[await create(db, r, row, t, loc, null)]++;
      }
    }
  }, { patient: true });
  out.stipulations = await stipulations(db);
  const { count } = await db.from('collections_sheet_import').select('id', { count: 'exact', head: true }).eq('status', 'pending');
  out.left = count ?? 0;
  return out;
}

/** A person picked the tenant for a row the import could not match. */
export async function importRowAs(db: Db, rowId: string, loc: number, tenantId: number, by: string) {
  const { data: r } = await db.from('collections_sheet_import').select('*').eq('id', rowId).single();
  if (!r || r.status === 'imported') return { ok: false, text: 'This row is already in.' };
  const row = readRow(r.cells);
  const t = await withRm(async (rm) => (await tenantsOf(rm, loc)).find((x) => x.id === tenantId) ?? null);
  if (!t) return { ok: false, text: 'That tenant was not found in Rent Manager.' };
  const res = await create(db, r, row, t, loc, by);
  if (res === 'imported' && row.open) await stipulations(db);
  return { ok: res === 'imported', text: res === 'imported' ? `${row.name} is in.` : res === 'duplicate' ? 'This tenant already has an open case.' : 'Could not add it.' };
}

/* ---------------------------------------------------------- enriching */

/**
 * The imported cases, filled in from Rent Manager and the sheet: each unit's PM,
 * the eviction Rent Manager opened at the NTQ (its start is the NTQ date), the
 * case number if the sheet had none, and the history — every date the sheet
 * kept, as an entry in the case's activity on that day.
 */
export async function enrichImported(db: Db, opts: { budgetMs?: number } = {}) {
  const stop = Date.now() + (opts.budgetMs ?? 240000);
  const { data: cases } = await db.from('collections_cases_seen').select('*').not('imported_from', 'is', null);
  const out = { pm: 0, ntq: 0, history: 0, docket: 0 };
  const byLoc = new Map<number, any[]>();
  for (const c of cases ?? []) { const l = byLoc.get(c.location_id) ?? []; l.push(c); byLoc.set(c.location_id, l); }
  // The PM from Rent Manager only: the unit's Property Manager field, else the property's manager.
  const { managersFor } = await import('@/lib/collections-rm');
  await withRm(async (rm) => {
    for (const [loc, list] of byLoc) {
      if (Date.now() > stop) break;
      const tenants = new Map((await tenantsOf(rm, loc)).map((t) => [t.id, t]));
      const evictions = await rm.getAll('Evictions', loc, { fields: 'EvictionID,CustomerID,StartDate,IsClosed,CaseNumber' }).catch(() => [] as any[]);
      const unitOf = (c: any) => {
        const t = tenants.get(c.tenant_id);
        return t?.units.find((u) => u.key.includes(unitKey(c.unit)) || u.name === c.unit) ?? t?.units[t.units.length - 1] ?? null;
      };
      const pm = await managersFor(rm, loc, list.map((c) => unitOf(c)?.id ?? 0));
      for (const c of list) {
        const patch: Record<string, any> = {};
        const u = unitOf(c);
        const who = pm(u?.id ?? null, u?.propertyId ?? null);
        if (!c.manager_name && who) { patch.manager_name = who; out.pm++; }
        // The eviction Rent Manager opened for this case: the latest one started before it went to the attorney.
        const sent = c.sent_attorney_on ?? c.approved_on;
        const ev = evictions.filter((e: any) => Number(e.CustomerID) === c.tenant_id && String(e.StartDate ?? '').slice(0, 10) <= addDays(sent, 7))
          .sort((a: any, b: any) => String(b.StartDate).localeCompare(String(a.StartDate)))[0];
        if (ev) {
          const start = String(ev.StartDate).slice(0, 10);
          if (start >= addDays(sent, -150)) {
            if (!c.issued_on) { patch.issued_on = start; patch.approved_on = start; out.ntq++; }
            if (!c.rm_eviction_id) patch.rm_eviction_id = Number(ev.EvictionID);
            if (!c.docket_no && ev.CaseNumber) { patch.docket_no = String(ev.CaseNumber).trim().toUpperCase(); out.docket++; }
          }
        }
        if (Object.keys(patch).length) await db.from('collections_cases').update(patch).eq('id', c.id);
        out.history += await history(db, { ...c, ...patch });
      }
    }
  }, { patient: true });
  return out;
}

const HISTORY: [string, string][] = [
  ['filed_on', 'Summons & complaint filed'], ['return_on', 'Return date'], ['court_on', 'Court date / default judgment filed'],
  ['judgment_on', 'Judgment / stipulation'], ['noncompliance_on', 'Non-compliance filed'], ['execution_on', 'Execution obtained'],
  ['motion_on', 'Motion to open — court date'], ['eviction_on', 'Eviction date'],
];

/** The sheet's dates as entries in the case's activity, each on its own day (once). */
async function history(db: Db, c: any) {
  const { count } = await db.from('collections_events_seen').select('id', { count: 'exact', head: true }).eq('case_id', c.id).eq('kind', 'history');
  if (count) return 0;
  const ct = c.court ?? {};
  const at = (d: string) => `${d}T12:00:00-05:00`;
  const rows: any[] = [];
  if (c.issued_on) rows.push({ at: at(c.issued_on), text: 'NTQ issued (eviction started in Rent Manager)' });
  if (c.sent_attorney_on) rows.push({ at: at(c.sent_attorney_on), text: 'Sent to the attorney' });
  for (const [k, label] of HISTORY) {
    if (!ct[k]) continue;
    let text = label;
    if (k === 'court_on') text = String(ct.appeared).toLowerCase() === 'no' ? 'Default judgment filed' : 'Court date';
    if (k === 'judgment_on') text = String(ct.stipulation).toLowerCase() === 'yes' ? 'Stipulation' : 'Judgment';
    rows.push({ at: at(ct[k]), text });
  }
  if (c.closed_on) rows.push({ at: at(c.closed_on), text: 'Case closed' });
  if (!rows.length) return 0;
  await db.from('collections_events').insert(rows.map((r) => ({ case_id: c.id, by: null, kind: 'history', ...r, text: `${r.text} (from the Eviction Status sheet)` })));
  return rows.length;
}
