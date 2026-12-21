/**
 * What collections reads from Rent Manager. It only reads.
 *
 * The 15th's pull is a handful of requests a location, not one per tenant:
 * every current tenant with their open charges and recurring charges, then six
 * months of payments and three months of history notes, each as one paged list
 * (and the files attached to those notes, for the tenants on the list).
 * Codes are looked up by name in each location — SEC8 in one database is not
 * the same ID as SEC8 in the next — and nothing found in one location is used
 * in another.
 *
 * The case refresh does the same for the tenants who have an open case, and
 * turns what it finds into ticks: the NTQ issued, the served copy uploaded,
 * late fees removed, rent changed to U&O. A person can always overrule a tick.
 *
 * The SSN and date of birth are read only to say whether they are filled in;
 * the values are turned into yes/no on the spot and never kept or logged.
 */

import type { RmClient } from '@/lib/rm-client';
import { keepsLateFee } from '@/lib/collections-stages';
import {
  addDays, monthStart, qualifies, findPromises, distinctPromises, lifeEvent, DO_NOT_NTQ, recommend,
  type CollectionsSettings, type Promise_, type NoteLite, type Payment, type ReviewKind, type Ledger, type LifeEvent,
} from '@/lib/collections';

type Maps = { codeById: Map<number, string>; idsByCode: Map<string, number[]>; category: Map<number, string>;
  /** Eviction outcomes that mean the tenant was evicted, in this location. */
  evicted: Set<number> };

async function maps(rm: RmClient, loc: number): Promise<Maps> {
  const [types, cats, outcomes] = await Promise.all([
    rm.getAll('ChargeTypes', loc, { fields: 'ChargeTypeID,Name' }),
    rm.getAll('HistoryCategories', loc, { fields: 'HistoryCategoryID,Name' }),
    rm.getAll('EvictionOutcomes', loc, { fields: 'EvictionOutcomeID,Name,Type' }).catch(() => [] as any[]),
  ]);
  // Rent Manager types every outcome Evicted or NotEvicted; the name is the fallback ("Not Evicted-…" is not one).
  const evicted = new Set<number>(outcomes.filter((o: any) => String(o.Type ?? '') === 'Evicted'
    || (!o.Type && /evicted/i.test(String(o.Name ?? '')) && !/not\s*evicted/i.test(String(o.Name ?? ''))))
    .map((o: any) => Number(o.EvictionOutcomeID)));
  const codeById = new Map<number, string>();
  const idsByCode = new Map<string, number[]>();
  for (const t of types) {
    const code = String(t.Name ?? '').trim().toUpperCase();
    codeById.set(Number(t.ChargeTypeID), code);
    idsByCode.set(code, [...(idsByCode.get(code) ?? []), Number(t.ChargeTypeID)]);
  }
  const category = new Map<number, string>();
  for (const c of cats) category.set(Number(c.HistoryCategoryID), String(c.Name ?? '').trim());
  return { codeById, idsByCode, category, evicted };
}

/**
 * Why a tenant is past the review, or null: an eviction Rent Manager still has
 * open, or one it closed as Evicted. Both happen with the tenant still Current:
 * an eviction is often closed in Rent Manager before the tenant is moved out
 * (Nov 2026: two tenants in court, one evicted on the 5th, were on the list
 * because their evictions had been closed as Evicted a week before).
 */
export function pastReview(evictions: any[], evicted: Set<number>): string | null {
  const ev = (evictions ?? []) as any[];
  if (ev.some((e) => e.IsClosed !== true)) return 'eviction open in Rent Manager';
  if (ev.some((e) => e.IsClosed === true && evicted.has(Number(e.EvictionOutcomeID)))) return 'evicted in Rent Manager';
  return null;
}

/** A Section 8 tenant: billed a Section 8 recurring charge this month (owner, Nov 2026). */
export function isSection8(rc: any[], codeById: Map<number, string>, codes: Set<string>, today: string) {
  return activeRecurring(rc, today).some((r) => codes.has(codeById.get(Number(r.ChargeTypeID)) ?? ''));
}

const d10 = (s: any) => (s ? String(s).slice(0, 10) : null);

/** Recurring charges in force today. */
function activeRecurring(rc: any[], today: string) {
  return (rc ?? []).filter((r) => Number(r.Frequency ?? 1) === 1
    && (!r.FromDate || d10(r.FromDate)! <= today) && (!r.ToDate || d10(r.ToDate)! >= today));
}

/** The tenant's own monthly rent: recurring rent or U&O, without any Section 8 part. */
function monthlyRent(rc: any[], m: Maps, today: string) {
  return activeRecurring(rc, today)
    .filter((r) => ['RC', 'U&O'].includes(m.codeById.get(Number(r.ChargeTypeID)) ?? ''))
    .reduce((t, r) => t + Number(r.Amount ?? 0), 0);
}

/**
 * The property manager of each unit, from the unit's own "Property Manager"
 * field in Rent Manager. A property like Carriage-Regency is split between two
 * PMs by building, so the property alone cannot say whose tenant it is.
 */
export async function unitManagers(rm: RmClient, loc: number, unitIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const ids = [...new Set(unitIds.filter((x) => x > 0))];
  for (let i = 0; i < ids.length; i += 150) {
    const units = await rm.getAll('Units', loc, { fields: 'UnitID,UserDefinedValues', embeds: 'UserDefinedValues',
      filters: `UnitID,in,(${ids.slice(i, i + 150).join(',')})` });
    for (const u of units) {
      const v = ((u.UserDefinedValues ?? []) as any[]).find((x) => /^property\s*manager$/i.test(String(x.Name ?? '').trim()));
      const name = String(v?.Value ?? '').trim();
      if (name) out.set(Number(u.UnitID), name);
    }
  }
  return out;
}

/**
 * The manager on each property in Rent Manager (the property's Manager field), by
 * PropertyID, in this one location.
 */
export async function propertyManagers(rm: RmClient, loc: number): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (const p of await rm.getAll('Properties', loc, { fields: 'PropertyID,ManagerName' })) {
    const name = String(p.ManagerName ?? '').trim();
    if (name) out.set(Number(p.PropertyID), name);
  }
  return out;
}

/**
 * Who looks after a tenant, from Rent Manager only: the unit's own "Property Manager"
 * field where it has one (Carriage-Regency, split between PMs by building), else the
 * manager on the property. Never another section's setup (owner, Nov 2026: Payroll's
 * assignments are Payroll's).
 */
export async function managersFor(rm: RmClient, loc: number, unitIds: number[]) {
  const [byUnit, byProperty] = await Promise.all([
    unitManagers(rm, loc, unitIds).catch(() => new Map<number, string>()),
    propertyManagers(rm, loc).catch(() => new Map<number, string>()),
  ]);
  return (unitId: number | null | undefined, propertyId: number | null | undefined) =>
    (unitId ? byUnit.get(Number(unitId)) : undefined) ?? (propertyId ? byProperty.get(Number(propertyId)) : undefined) ?? null;
}

/**
 * What the review reads of a tenant's history: the notes staff type, and the emails, the tenant's own
 * among them ("I'll be making a $500 payment on Friday 12/18/2026, then the final $605 on 12/23").
 * Rent Manager keeps emails apart from notes: reading HistoryNotes alone never saw them (owner, Dec
 * 2026: 65-305's emailed promise was missed and a NTQ suggested). The History resource holds both.
 * Calls come in from the phone system on their own (collections_calls), so they are not read twice.
 * Emails count for what the tenant says (a promise, a move-out); a PM's "Do NOT issue NTQ" and the
 * PM's contacts are read from staff notes only, so a tenant's "please don't send a notice to quit"
 * holds nothing. An open case's history (the quit-date outreach audit) stays on staff notes.
 */
export const TENANT_WORDS = 'HistoryType,in,(Note,Email)';

export type Candidate = {
  location_id: number; location_name: string;
  tenant_id: number; tenant_display_id: number | null; name: string;
  property_short: string | null; property_name: string | null; unit: string | null;
  unit_id: number | null;
  /** Rent Manager's PropertyID, in this location: to place the tenant among the portal's properties (not stored). */
  rm_property_id?: number | null;
  /** The PM, from Rent Manager: the unit's field, else the property's manager. */
  manager: string | null;
  rent: number; balance: number; owed: number; section8: number;
  paid_this_month: number; payments_this_month: number;
  on_time_6: number; paid_months_6: number;
  contacts_30: number; last_contact_on: string | null;
  promise: Promise_ | null; do_not_ntq: boolean;
  rm_open_eviction: boolean;
  /** The eviction Rent Manager still has open (not closed), any start date. */
  rm_eviction: { start_on: string | null; id: number } | null;
  notes: NoteLite[];
  /** Billed a Section 8 recurring charge: goes on the Section 8 run, never the 15th's. */
  s8_tenant: boolean;
  /** Why the tenant is past the review (an open eviction, evicted), or null. Read for a recheck. */
  past_review: string | null;
  /** Every dated or priced promise in the three months of notes, each once. */
  promises: Promise_[];
  /** Payments from about three months back, to check the promises against. */
  payments: Payment[];
  /** Files attached to the history notes in the three months. */
  files: NoteFile[];
  /** The balance now and the charges since, to tell whether a promise to clear the balance was kept. */
  ledger: Ledger;
  /** A death, a move-out or a notice to vacate in the notes (read by rule; the model may read better). */
  life: LifeEvent | null;
  /** The day the tenant moved in (Rent Manager's lease), to leave move-in balances off the review. */
  move_in: string | null;
};

export type NoteFile = { note_id: number; file_id: number; at: string; name: string; note: string; url: string | null };

/** How far back the review reads the history notes: three months. */
export const NOTE_DAYS = 92;

/**
 * Everyone in one location who belongs on the review: owed, without Section 8
 * charges, more than a month's rent.
 */
export async function pullLocation(rm: RmClient, loc: number, locName: string,
  s: CollectionsSettings, today: string, only?: number[], kind: ReviewKind | 'both' = 'regular'): Promise<Candidate[]> {
  const m = await maps(rm, loc);
  const excluded = new Set(s.excluded_codes.map((c) => c.toUpperCase()));
  const leftOut = new Set((s.excluded_properties ?? []).map(String));

  const tenantQuery: Record<string, string | number> = {
    fields: 'TenantID,TenantDisplayID,Name,PropertyID,Balance,Status,OpenReceivables,RecurringCharges,Evictions,Leases',
    embeds: 'Balance,OpenReceivables,RecurringCharges,Evictions,Leases',
    filters: only?.length ? `TenantID,in,(${only.join(',')})` : 'Status,eq,Current',
  };
  const tenants = await rm.getAll('Tenants', loc, tenantQuery);

  const picked: any[] = [];
  for (const t of tenants) {
    const open = (t.OpenReceivables ?? []) as any[];
    const s8 = open.filter((r) => excluded.has(m.codeById.get(Number(r.ChargeTypeID)) ?? ''))
      .reduce((a, r) => a + Number(r.AmountDue ?? 0), 0);
    const balance = Number(t.Balance ?? 0);
    const owed = Math.round((balance - s8) * 100) / 100;
    const rent = monthlyRent(t.RecurringCharges, m, today);
    if (!only && !qualifies(owed, rent, s.min_balance)) continue;
    const first = open[0] ?? {};
    // Properties left out in Setup (e.g. the management company's own) are never reviewed.
    if (!only && leftOut.has(`${loc}:${Number(first.PropertyID)}`)) continue;
    // A tenant whose eviction is open in Rent Manager, or who was evicted, is past the review: not listed.
    if (!only && pastReview(t.Evictions, m.evicted)) continue;
    // Section 8 tenants have a run of their own; each run lists only its own.
    const s8Tenant = isSection8(t.RecurringCharges, m.codeById, excluded, today);
    if (!only && kind !== 'both' && s8Tenant !== (kind === 'section8')) continue;
    picked.push({ t, s8, balance, owed, rent, s8Tenant,
      property_short: first.PropertyShortName ?? null, property_name: first.PropertyName ?? null,
      unit: first.UnitName ?? null, unit_id: Number(first.UnitID) || null,
      property_id: Number(first.PropertyID ?? t.PropertyID) || null });
  }
  if (!picked.length) return [];
  const ids = new Set(picked.map((p) => Number(p.t.TenantID)));

  /* Six months of payments, and three months of notes, for the whole location in
     one list each — then kept only for the tenants on the review. */
  const since6 = monthStart(addDays(monthStart(today), -160));
  const [payments, notes] = await Promise.all([
    rm.getAll('Payments', loc, { filters: `TransactionDate,ge,${since6}`,
      fields: 'AccountID,Amount,TransactionDate,ReversalDate,AccountType' }),
    rm.getAll('History', loc, { filters: `HistoryDate,ge,${addDays(today, -NOTE_DAYS)};EntityType,eq,Tenant;${TENANT_WORDS}`,
      fields: 'HistoryID,ParentID,HistoryType,HistoryCategoryID,HistoryDate,Note,FileID' }),
  ]);

  const payBy = new Map<number, { on: string; amt: number }[]>();
  for (const p of payments) {
    const id = Number(p.AccountID);
    // Only the tenant's own account: an owner or vendor can carry the same number.
    if (!ids.has(id) || p.ReversalDate || (p.AccountType && p.AccountType !== 'Customer')) continue;
    payBy.set(id, [...(payBy.get(id) ?? []), { on: d10(p.TransactionDate)!, amt: Number(p.Amount ?? 0) }]);
  }
  const notesBy = new Map<number, NoteLite[]>();
  const withFile: any[] = [];
  for (const n of notes) {
    const id = Number(n.ParentID);
    if (!ids.has(id)) continue;
    const email = n.HistoryType === 'Email';
    notesBy.set(id, [...(notesBy.get(id) ?? []), {
      at: String(n.HistoryDate), category: (email ? 'Email: ' : '') + (m.category.get(Number(n.HistoryCategoryID)) ?? ''),
      text: String(n.Note ?? '').replace(/\s+/g, ' ').trim().slice(0, 600), ...(email ? { email: true } : {}) }]);
    if (Number(n.FileID) > 0) withFile.push(n);
  }
  // Their charges over the same months, so a promise to clear the balance can be checked (balance on a day).
  const chargeBy = new Map<number, Payment[]>();
  const tids = [...ids];
  for (let i = 0; i < tids.length; i += 100) {
    const got = await rm.getAll('Charges', loc, { fields: 'AccountID,Amount,TransactionDate',
      filters: `TransactionDate,ge,${addDays(today, -NOTE_DAYS - 10)};AccountID,in,(${tids.slice(i, i + 100).join(',')})` }).catch(() => [] as any[]);
    for (const c of got) {
      const id = Number(c.AccountID);
      chargeBy.set(id, [...(chargeBy.get(id) ?? []), { on: d10(c.TransactionDate)!, amt: Number(c.Amount ?? 0) }]);
    }
  }
  // The files on those notes, with their download links: asked for only for the tenants listed.
  const filesBy = new Map<number, NoteFile[]>();
  const noteIds = withFile.map((n) => Number(n.HistoryID)).filter((x) => x > 0);
  for (let i = 0; i < noteIds.length; i += 100) {
    const got = await rm.getAll('HistoryNotes', loc, { filters: `HistoryID,in,(${noteIds.slice(i, i + 100).join(',')})`,
      fields: 'HistoryID,ParentID,HistoryDate,Note,FileID,Attachment', embeds: 'Attachment' }).catch(() => [] as any[]);
    for (const n of got) {
      const id = Number(n.ParentID);
      filesBy.set(id, [...(filesBy.get(id) ?? []), { note_id: Number(n.HistoryID), file_id: Number(n.FileID),
        at: String(n.HistoryDate), name: String(n.Attachment?.Name ?? n.Note ?? 'File').slice(0, 160),
        note: String(n.Note ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), url: n.Attachment?.DownloadURL ?? null }]);
    }
  }

  const pmOf = await managersFor(rm, loc, picked.map((p) => Number(p.unit_id)).filter(Boolean));
  const thisMonth = monthStart(today);
  return picked.map(({ t, s8, balance, owed, rent, s8Tenant, property_short, property_name, unit, unit_id, property_id }) => {
    const id = Number(t.TenantID);
    const pays = payBy.get(id) ?? [];
    const mine = pays.filter((p) => p.on >= thisMonth);
    // The last six full months: paid in full, and paid in full by the 5th.
    let paidMonths = 0; let onTime = 0;
    for (let i = 1; i <= 6; i++) {
      const start = monthStart(addDays(thisMonth, -28 * i - 2));
      const next = monthStart(addDays(start, 32));
      const inMonth = pays.filter((p) => p.on >= start && p.on < next);
      const total = inMonth.reduce((a, p) => a + p.amt, 0);
      const early = inMonth.filter((p) => p.on <= start.slice(0, 8) + '05').reduce((a, p) => a + p.amt, 0);
      if (rent > 0 && total >= rent * 0.95) paidMonths++;
      if (rent > 0 && early >= rent * 0.95) onTime++;
    }
    const ns = (notesBy.get(id) ?? []).sort((a, b) => b.at.localeCompare(a.at));
    // The PM's own notes: what staff did and decided (not the tenant's emails).
    const recent = ns.filter((n) => n.at.slice(0, 10) >= addDays(today, -30) && !n.email);
    const contacts = recent.filter((n) => /call|communication/i.test(n.category)
      || /\b(call|spoke|vm|voicemail|text|email)/i.test(n.text));
    let promise: Promise_ | null = null;
    const found: Promise_[] = [];
    for (const n of ns) {
      const ps = findPromises(n.text, n.at.slice(0, 10));
      found.push(...ps);
      // The newest note's latest dated part ("$700 tonight and the rest next week": next week).
      const dated = ps.filter((p) => p.date && p.date >= addDays(today, -3)).sort((a, b) => b.date!.localeCompare(a.date!))[0];
      if (!promise && dated) promise = dated;
    }
    // Open means Rent Manager has not closed it — however long ago it started.
    const openEv = ((t.Evictions ?? []) as any[]).filter((e) => e.IsClosed !== true)
      .sort((a, b) => String(b.StartDate).localeCompare(String(a.StartDate)))[0];
    return {
      location_id: loc, location_name: locName,
      tenant_id: id, tenant_display_id: t.TenantDisplayID ?? null, name: String(t.Name ?? ''),
      property_short, property_name, unit, unit_id, rm_property_id: property_id ?? null, manager: pmOf(unit_id, property_id),
      rent, balance, owed, section8: s8,
      paid_this_month: Math.round(mine.reduce((a, p) => a + p.amt, 0) * 100) / 100,
      payments_this_month: mine.length,
      on_time_6: onTime, paid_months_6: paidMonths,
      contacts_30: contacts.length, last_contact_on: contacts[0]?.at.slice(0, 10) ?? null,
      promise, do_not_ntq: recent.some((n) => DO_NOT_NTQ.test(n.text)),
      rm_open_eviction: Boolean(openEv),
      rm_eviction: openEv ? { start_on: d10(openEv.StartDate), id: Number(openEv.EvictionID) } : null,
      notes: ns.slice(0, 40),
      s8_tenant: s8Tenant,
      past_review: pastReview(t.Evictions, m.evicted),
      promises: distinctPromises(found),
      payments: pays.filter((p) => p.on >= addDays(today, -NOTE_DAYS - 10)),
      files: (filesBy.get(id) ?? []).sort((a, b) => b.at.localeCompare(a.at)),
      ledger: { balanceNow: balance, charges: chargeBy.get(id) ?? [], floor: s8 },
      life: lifeEvent(ns),
      move_in: moveInOf(t.Leases),
    };
  });
}

/** The tenant's move-in: the earliest move-in date on their leases (a renewal keeps the first). */
export function moveInOf(leases: any[] | null | undefined): string | null {
  return ((leases ?? []) as any[]).map((l) => d10(l.MoveInDate)).filter((d): d is string => Boolean(d) && d! > '1900-01-01').sort()[0] ?? null;
}

export { recommend };

/* ------------------------------------------------------- the case refresh */

export type SignedDoc = { file_id: number; note_id: number; uploaded_on: string; title: string; url: string | null };

export type CaseFacts = {
  owed: number; rent: number;
  /** Rent Manager's UnitID of an open charge, when there is one: fills in a case opened before it was kept. */
  unit_id: number | null;
  letters: Record<"ntq" | "reinstatement", { note_id: number; file_id: number; at: string; name: string } | null>;
  issued_on: string | null; rm_eviction_id: number | null;
  rm_stage: string | null; rm_eviction_closed: boolean;
  served_doc_on: string | null; served_doc: SignedDoc | null;
  late_fees_off: boolean | null;
  auto: Record<string, any>;
  notesSince: NoteLite[];
  /** The tenant's history notes from CASE_HISTORY_DAYS before the NTQ, newest first. */
  history: (NoteLite & { file?: string })[];
  paidSince: number;
  lastPaidOn: string | null;
};

/** How far before the NTQ a case keeps the tenant's history notes, and how many at most. */
export const CASE_HISTORY_DAYS = 60;
const CASE_HISTORY_MAX = 120;

/**
 * One location's open cases, read fresh. `cases` carries each tenant and the
 * dates that matter: when the NTQ was approved and issued, and when the PM
 * calls began.
 *
 * The SSN and date of birth are read only to say whether they are there. The
 * values never leave this function: they are turned into true/false here and
 * nothing else is kept, logged or returned.
 */
export async function refreshLocationCases(rm: RmClient, loc: number, s: CollectionsSettings,
  today: string, cases: { tenant_id: number; approved_on: string; issued_on: string | null;
    sent_marshal_on: string | null; notes_from: string; rm_eviction_id?: number | null }[]): Promise<Map<number, CaseFacts>> {
  const out = new Map<number, CaseFacts>();
  if (!cases.length) return out;
  const m = await maps(rm, loc);
  const excluded = new Set(s.excluded_codes.map((c) => c.toUpperCase()));
  const ids = [...new Set(cases.map((c) => c.tenant_id))];
  const earliest = cases.map((c) => c.approved_on).sort()[0];

  const tenants: any[] = [];
  const onFile = new Map<number, { ssn: boolean; dob: boolean }>();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    tenants.push(...await rm.getAll('Tenants', loc, {
      fields: 'TenantID,Balance,DoNotChargeLateFees,OpenReceivables,RecurringCharges,Evictions',
      embeds: 'Balance,OpenReceivables,RecurringCharges,Evictions',
      filters: `TenantID,in,(${chunk.join(',')})`,
    }));
    const contacts = await rm.getAll('Contacts', loc, {
      fields: 'ContactID,ParentID,ParentType,IsPrimary,DateOfBirth,FederalTaxID',
      filters: `ParentID,in,(${chunk.join(',')})`,
    });
    for (const id of chunk) {
      const mine = contacts.filter((x) => Number(x.ParentID) === id && (!x.ParentType || x.ParentType === 'Tenant'));
      const primary = mine.find((x) => x.IsPrimary) ?? mine[0];
      onFile.set(id, {
        ssn: Boolean(String(primary?.FederalTaxID ?? '').replace(/[^0-9]/g, '').length >= 4),
        dob: Boolean(primary?.DateOfBirth),
      });
    }
  }
  /* Late fees since the NTQ that are still on the ledger, paid or not. Only the open ones were
     looked at until Nov 2026, so a fee Rent Manager covered with the tenant's prepaid credit
     looked removed while it was still there. Only a fee a payment was applied to stays. */
  const lcIds = m.idsByCode.get('LC') ?? [];
  const lateCharges: any[] = [];
  for (let i = 0; lcIds.length && i < ids.length; i += 100) {
    lateCharges.push(...await rm.getAll('Charges', loc, {
      filters: `TransactionDate,ge,${earliest};AccountID,in,(${ids.slice(i, i + 100).join(',')});ChargeTypeID,in,(${lcIds.join(',')})`,
      fields: 'ID,AccountID,ChargeTypeID,Amount,AmountAllocated,TransactionDate,Allocations', embeds: 'Allocations',
    }).catch(() => [] as any[]));
  }
  const [stages, notes, payments] = await Promise.all([
    rm.getAll('EvictionWorkflowStages', loc, { fields: 'EvictionWorkflowStageID,Name' }).catch(() => [] as any[]),
    // From before the NTQ: the case keeps the collections history that led to it (CASE_HISTORY_DAYS).
    rm.getAll('HistoryNotes', loc, {
      filters: `HistoryDate,ge,${addDays(earliest, -CASE_HISTORY_DAYS)};EntityType,eq,Tenant;ParentID,in,(${ids.join(',')})`,
      fields: 'HistoryID,ParentID,HistoryCategoryID,HistoryDate,Note,FileID,Attachment',
      embeds: 'Attachment',
    }),
    rm.getAll('Payments', loc, {
      filters: `TransactionDate,ge,${earliest};AccountID,in,(${ids.join(',')})`,
      fields: 'AccountID,Amount,TransactionDate,ReversalDate',
    }),
  ]);
  const stageName = new Map(stages.map((x: any) => [Number(x.EvictionWorkflowStageID), String(x.Name)]));

  for (const c of cases) {
    const t = tenants.find((x) => Number(x.TenantID) === c.tenant_id);
    if (!t) continue;
    const code = (r: any) => m.codeById.get(Number(r.ChargeTypeID)) ?? '';
    const open = (t.OpenReceivables ?? []) as any[];
    const s8 = open.filter((r) => excluded.has(code(r))).reduce((a, r) => a + Number(r.AmountDue ?? 0), 0);
    const owed = Math.round((Number(t.Balance ?? 0) - s8) * 100) / 100;
    const rec = activeRecurring(t.RecurringCharges, today);

    const mine = notes.filter((n) => Number(n.ParentID) === c.tenant_id).map((n) => ({
      id: Number(n.HistoryID), at: String(n.HistoryDate), category: m.category.get(Number(n.HistoryCategoryID)) ?? '',
      text: String(n.Note ?? '').replace(/\s+/g, ' ').trim().slice(0, 600), file: Number(n.FileID) > 0,
      fileId: Number(n.FileID), url: n.Attachment?.DownloadURL ?? null, fileName: n.Attachment?.Name ?? null,
    })).sort((a, b) => a.at.localeCompare(b.at));

    // Issued: Rent Manager's eviction started, or its NTQ letter note, on or after approval.
    const evs = (t.Evictions ?? []) as any[];
    // This case's eviction: the one it is linked to, else an open one started since approval —
    // never an earlier case's eviction that was closed the same day.
    const ev = evs.filter((e) => c.rm_eviction_id ? Number(e.EvictionID) === Number(c.rm_eviction_id)
      : !e.IsClosed && d10(e.StartDate)! >= c.approved_on)
      .sort((a, b) => String(a.StartDate).localeCompare(String(b.StartDate)))[0];
    const ntqNote = mine.find((n) => /notice to quit/i.test(n.category) && /ntq|notice to quit/i.test(n.text)
      && n.at.slice(0, 10) >= c.approved_on);
    const issued = c.issued_on ?? d10(ev?.StartDate) ?? ntqNote?.at.slice(0, 10) ?? null;

    // The signed NTQ back from the marshal: a file under Notice to Quit / Eviction, after it went out,
    // that is not the letter Rent Manager printed.
    const after = c.sent_marshal_on ?? issued;
    const served = after ? [...mine].reverse().find((n) => n.file && /notice to quit|eviction|legal/i.test(n.category)
      && n.at.slice(0, 10) >= after && !(n.id === ntqNote?.id) && !/^NTQ Letter/i.test(n.text)) : undefined;

    const since = issued ?? c.approved_on;
    const lateAfter = [
      ...open.filter((r) => code(r) === 'LC' && d10(r.TransactionDate ?? r.Date)! > since),
      ...lateCharges.filter((x) => Number(x.AccountID) === c.tenant_id && d10(x.TransactionDate)! > since
        && Number(x.AmountAllocated ?? 0) > 0 && !keepsLateFee(x)),
    ];
    const rentOpen = open.filter((r) => code(r) === 'RC' && d10(r.TransactionDate ?? r.Date)! >= since);
    const uoRec = rec.some((r) => code(r) === 'U&O');
    const rcRec = rec.some((r) => code(r) === 'RC');
    const f = onFile.get(c.tenant_id) ?? { ssn: false, dob: false };

    out.set(c.tenant_id, {
      owed, rent: monthlyRent(t.RecurringCharges, m, today),
      unit_id: Number(open.find((r) => Number(r.UnitID) > 0)?.UnitID) || null,
      issued_on: issued, rm_eviction_id: ev?.EvictionID ?? null,
      rm_stage: ev ? stageName.get(Number(ev.CurrentStageID)) ?? null : null,
      rm_eviction_closed: ev?.IsClosed === true,
      served_doc_on: served?.at.slice(0, 10) ?? null,
      served_doc: served ? { file_id: served.fileId, note_id: served.id, uploaded_on: served.at.slice(0, 10),
        title: served.fileName ?? served.text, url: served.url } : null,
      letters: (() => {
        const pick = (re: RegExp) => [...mine].reverse().find((n) => n.file && n.at.slice(0, 10) >= c.approved_on && re.test(n.text));
        const ref = (n: any) => n ? { note_id: n.id, file_id: n.fileId, at: n.at, name: n.fileName ?? n.text } : null;
        return { ntq: ref(pick(/^ntq letter|notice to quit letter/i)), reinstatement: ref(pick(/reinstat|reciss/i)) };
      })(),
      late_fees_off: typeof t.DoNotChargeLateFees === 'boolean' ? t.DoNotChargeLateFees : null,
      auto: {
        ntq_letter: Boolean(mine.find((n) => n.file && n.at.slice(0, 10) >= c.approved_on && /ntq letter|notice to quit/i.test(n.text))),
        reinstatement_letter: Boolean(mine.find((n) => n.file && n.at.slice(0, 10) >= c.approved_on && /reinstat|reciss/i.test(n.text))),
        served_ntq: Boolean(served),
        dob: f.dob,
        ssn: f.ssn,
        late_removed: lateAfter.length === 0,
        rent_to_uo: rentOpen.length === 0,
        recurring_uo: uoRec && !rcRec,
        recurring_back: rcRec && !uoRec,
        // What the tenant is billed each month in Rent Manager: rent, U&O, or both (each with its amount).
        recurring: rec.filter((r) => ['RC', 'U&O'].includes(code(r))).map((r) => ({ code: code(r), amount: Number(r.Amount ?? 0), from: d10(r.FromDate) })),
        ...(typeof t.DoNotChargeLateFees === 'boolean' ? { late_off: t.DoNotChargeLateFees, late_on: !t.DoNotChargeLateFees } : {}),
      },
      notesSince: mine.filter((n) => n.at.slice(0, 10) >= c.notes_from)
        .map(({ at, category, text }) => ({ at, category, text })),
      /* Every history note from CASE_HISTORY_DAYS before the NTQ, newest first, for deciding
         whether to send the case to the attorney (owner, Nov 2026). Until then the case kept only
         the notes since the call list, often one or two, and the collections calls, promises and
         legal notes before it were not on the case at all. */
      history: mine.filter((n) => n.at.slice(0, 10) >= addDays(c.issued_on ?? c.approved_on, -CASE_HISTORY_DAYS))
        .reverse().slice(0, CASE_HISTORY_MAX)
        .map((n) => ({ at: n.at, category: n.category, text: n.text || (n.fileName ? `File: ${n.fileName}` : ''), ...(n.file ? { file: n.fileName ?? 'File' } : {}) })),
      paidSince: payments.filter((p) => Number(p.AccountID) === c.tenant_id && !p.ReversalDate
        && d10(p.TransactionDate)! >= since).reduce((a, p) => a + Number(p.Amount ?? 0), 0),
      // The day of the last payment since the NTQ: a paid-up case closes a week after it (owner, Nov 2026).
      lastPaidOn: payments.filter((p) => Number(p.AccountID) === c.tenant_id && !p.ReversalDate && d10(p.TransactionDate)! >= since)
        .map((p) => d10(p.TransactionDate)!).sort().pop() ?? null,
    });
  }
  return out;
}
