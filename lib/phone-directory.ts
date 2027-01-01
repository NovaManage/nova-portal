/**
 * The tenants' accounts as the phone receptionist may tell them (owner, Jan 1 2027; what is said is decided in
 * lib/phone-account-core): every current tenant's phone numbers, balance, last payments and charges, lease end and
 * open repairs, read from Rent Manager and AppWork by /api/cron/phone-directory every 20 minutes into
 * phone_accounts. It is a copy, because the portal has one Rent Manager login and another job may hold it while
 * somebody is on the phone. Each location's ids, codes and managers are read in that location only.
 *
 * A location that fails keeps its last copy, whose age the receptionist is told (and past three hours she says no
 * money from it). Server only: `db` is the service-role client, which the route has guarded.
 */
import { awOrders, inBatches } from '@/lib/appwork';
import { saysAppworkDown } from '@/lib/appwork-down';
import { todayNY } from '@/lib/dates';
import { rmManagers } from '@/lib/rm-managers';
import { rmReadAllById, withRm, type RmClient } from '@/lib/rm-client';
import { readAll } from '@/lib/supabase/read-all';
import { appworkUnit } from '@/lib/phone-repairs-core';
import { finishedLines, repairLines } from '@/lib/phone-sends-core';
import { places } from '@/lib/phone-watch';
import { emailHint, tenDigits, type BuildingIssue, type HistoryLine, type AccountData, type AccountRepair, type AccountRow } from '@/lib/phone-account-core';
import { isEmail } from '@/lib/notify/address';

const DAY = 86_400_000;
const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const day = (v: unknown) => String(v ?? '').slice(0, 10);

/** Whose phone may open an account: the tenant and co-tenants, never an occupant, guarantor or a contact no longer active. */
export const accountHolder = (c: any) => c?.IsActive !== false && (c?.IsPrimary === true || /^(applicant|coapplicant)$/i.test(String(c?.ApplicantType ?? '')));
/** How a payment was made, from Rent Manager's reference, only where it is sure. */
export const paidHow = (ref: unknown) => { const r = String(ref ?? '').trim();
  return /^cashpay/i.test(r) ? 'CashPay' : /^(web pay|epay|auto pay)\b/i.test(r) ? (/\b(chk|sav)\b/i.test(r) ? 'by bank account' : /\b(visa|mc|disc|amex)\b/i.test(r) ? 'by card' : '') : /^(e?mo)\b/i.test(r) ? 'money order' : /^flex/i.test(r) ? 'Flex' : ''; };

/** The number a tenant knows their own payment by: the money order or check, or the card confirmation. Nothing else in Rent Manager's comment is taken. */
export const paidRef = (ref: unknown, comment: unknown): string | undefined => {
  const r = String(ref ?? '').trim(), paper = /^(e?mo|eck)\s*-\s*(?=.*\d{3})([\w-]+)$/i.exec(r), auth = /\bAuth\s*#\s*-?\s*(\d{6,})/i.exec(String(comment ?? ''));
  return paper ? `${/mo$/i.test(paper[1]) ? 'money order' : 'check or money order'} number ${paper[2]}` : auth ? `confirmation number ${auth[1]}` : undefined; };

export type LocationRead = {
  tenants: any[]; payments: any[]; charges: any[]; credits?: any[];
  /** ChargeTypeID → its name and words, in this location. */
  types: Map<number, { name: string; words: string }>;
  manager: (unitId: number, propertyId: number) => string | null;
};
export type HomeOf = (loc: number, unitId: number) => { street: string; unit: string; repairs: AccountRepair[] | null; done?: AccountData['repairs_done']; building?: BuildingIssue[] } | null;
/** The newest days are read every run; the thirteen months behind them once a night, and kept with the row. */
const NEW_DAYS = 60, HISTORY_DAYS = 396;
export type Earlier = (loc: number, tenantId: number) => { history?: HistoryLine[]; history_from?: string | null } | null;
/** This read's lines, with the older ones already kept. */
export function joinHistory(fresh: HistoryLine[], readFrom: string, kept: { history?: HistoryLine[]; history_from?: string | null } | null): { history: HistoryLine[]; history_from: string } {
  const old = kept?.history_from && kept.history_from < readFrom ? (kept.history ?? []).filter((l) => l.date < readFrom) : [];
  return { history: [...fresh, ...old].sort((a, b) => b.date.localeCompare(a.date)), history_from: kept?.history_from && kept.history_from < readFrom ? kept.history_from : readFrom };
}
/** Trouble the whole building may share: the same kind reported by several apartments in the last week and still open. */
const SHARED = /heat|hot water|no water|boiler|elevator|power/i;
export function buildingIssues(homes: Array<{ key: string; street: string; repairs: AccountRepair[] }>, key: string, today: string): BuildingIssue[] {
  const me = homes.find((h) => h.key === key);
  if (!me) return [];
  const week = new Date(Date.parse(`${today}T12:00:00Z`) - 7 * DAY).toISOString().slice(0, 10), out = new Map<string, BuildingIssue>();
  for (const h of homes) {
    if (h.key === key || h.street !== me.street) continue;
    for (const what of new Set(h.repairs.filter((r) => SHARED.test(r.what) && r.opened >= week).map((r) => r.what))) {
      const since = h.repairs.filter((r) => r.what === what && r.opened >= week).map((r) => r.opened).sort()[0], had = out.get(what);
      out.set(what, { what, units: (had?.units ?? 0) + 1, since: had && had.since < since ? had.since : since });
    }
  }
  return [...out.values()].filter((b) => b.units >= 2);
}

/** The newest `n` lines, and the rest of the last one's day: two money orders brought in together are one visit, and told apart one sounds like all of it. */
function newestDays<T extends { date: string }>(sorted: T[], n: number): T[] {
  const last = sorted[n - 1]?.date;
  return last === undefined ? sorted : sorted.filter((x, i) => i < n || x.date === last);
}
/**
 * Risk Protection is charged every month by Rent Manager's own program, not as a recurring charge, so the recurring
 * ones alone made "what am I charged every month" $20 short. It counts when charged in the last 35 days and the month before that.
 */
export function riskProtection(history: HistoryLine[], today: string): { what: string; cents: number } | null {
  const lines = history.filter((l) => l.kind === 'charge' && /^risk protection$/i.test(l.what)).sort((a, b) => b.date.localeCompare(a.date)), last = lines[0];
  if (!last || Date.parse(today) - Date.parse(last.date) > 35 * DAY) return null;
  const [y, m] = last.date.split('-').map(Number), before = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  return lines.some((l) => l.date.startsWith(before)) ? { what: last.what, cents: last.cents } : null;
}

/** One location's tenants as rows. Pure; a tenant without one home today is left out. */
export function accountRows(loc: number, r: LocationRead, homeOf: HomeOf, inCollections: Set<string>, now: Date, o: { readDays?: number; earlier?: Earlier } = {}): AccountRow[] {
  const today = todayNY(now), since = (n: number) => todayNY(new Date(now.getTime() - n * DAY));
  const isHousing = (id: unknown) => r.types.get(Number(id))?.name.toUpperCase() === 'SEC8', isRent = (id: unknown) => r.types.get(Number(id))?.name.toUpperCase() === 'RC';
  const by = (rows: any[]) => { const m = new Map<number, any[]>(); for (const x of rows) { const k = Number(x.AccountID); m.set(k, [...(m.get(k) ?? []), x]); } return m; };
  const pays = by(r.payments), charges = by(r.charges), credits = by(r.credits ?? []);
  const wordsOf = (id: unknown) => r.types.get(Number(id))?.words || 'Charge';
  /** Money between Nova and a housing program is never told as the tenant's. */
  const aboutHousing = (id: unknown) => isHousing(id) || /section 8|subsidy/i.test(wordsOf(id));
  const out: AccountRow[] = [];
  for (const t of r.tenants) {
    if (t.Status !== 'Current' || t.Balance == null) continue;
    const id = Number(t.TenantID);
    const leases = (t.Leases ?? []).filter((l: any) => day(l.MoveInDate) && day(l.MoveInDate) <= today && (!day(l.MoveOutDate) || day(l.MoveOutDate) >= today));
    if (leases.length !== 1) continue;
    const home = homeOf(loc, Number(leases[0].UnitID));
    if (!home) continue;
    const people = (t.Contacts ?? []).filter(accountHolder);
    const phones = people.flatMap((c: any) => (c.PhoneNumbers ?? []).map((p: any) => ({ n: tenDigits(p.StrippedPhoneNumber || p.PhoneNumber), no: p.IsOptOut === true || p.IsInvalidForTexting === true }))).filter((p: any) => p.n);
    if (!phones.length) continue;
    const main = people.find((c: any) => c.IsPrimary);
    const back = new Set((t.PaymentReversals ?? []).map((x: any) => Number(x.PaymentID)));
    const mine = charges.get(id) ?? [];
    const rents = (t.RecurringCharges ?? []).filter((c: any) => isRent(c.ChargeTypeID) && (!day(c.FromDate) || day(c.FromDate) <= today) && (!day(c.ToDate) || day(c.ToDate) >= today));
    const newest = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date);
    const readFrom = since(o.readDays ?? NEW_DAYS);
    const fresh: HistoryLine[] = [
      ...(pays.get(id) ?? []).filter((p) => day(p.TransactionDate) >= readFrom && cents(p.Amount) > 0 && !/^(transfer|dd\b)/i.test(String(p.Reference ?? '')))
        .map((p) => ({ date: day(p.TransactionDate), cents: cents(p.Amount), what: `Payment${paidHow(p.Reference) ? ` ${paidHow(p.Reference).replace(/^(CashPay|Flex|money order)$/, 'by $1')}` : ''}`, kind: back.has(Number(p.PaymentID ?? p.ID)) ? 'returned' as const : 'payment' as const, ...(paidRef(p.Reference, p.Comment) ? { ref: paidRef(p.Reference, p.Comment) } : {}) })),
      ...mine.filter((c) => !isHousing(c.ChargeTypeID) && day(c.TransactionDate) >= readFrom && cents(c.Amount) > 0)
        .map((c) => ({ date: day(c.TransactionDate), cents: cents(c.Amount), what: r.types.get(Number(c.ChargeTypeID))?.words || 'Charge', kind: 'charge' as const })),
      ...(credits.get(id) ?? []).filter((c) => !aboutHousing(c.ChargeTypeID) && day(c.TransactionDate) >= readFrom && cents(c.Amount) > 0)
        .map((c) => ({ date: day(c.TransactionDate), cents: cents(c.Amount), what: `Credit for ${wordsOf(c.ChargeTypeID)}`, kind: 'credit' as const }))];
    // Every term on record, across apartments; a term entered again from the same day replaces the one before it.
    const terms = new Map<string, { from: string; to: string | null; made: string }>();
    for (const l of t.Leases ?? []) for (const x of [...(l.LeaseRenewals ?? []), ...((l.LeaseRenewals ?? []).length ? [] : [l])]) { const f = day(x.StartDate), made = String(x.CreateDate ?? ''); if (f && (!terms.has(f) || terms.get(f)!.made < made)) terms.set(f, { from: f, to: day(x.EndDate) || null, made }); }
    const whole = joinHistory(fresh, readFrom, o.earlier?.(loc, id) ?? null), risk = riskProtection(whole.history, today);
    const repeats = (t.RecurringCharges ?? []).filter((c: any) => !aboutHousing(c.ChargeTypeID) && cents(c.Amount) > 0 && (!day(c.FromDate) || day(c.FromDate) <= today) && (!day(c.ToDate) || day(c.ToDate) >= today)).map((c: any) => ({ what: wordsOf(c.ChargeTypeID), cents: cents(c.Amount) }));
    const before = (t.Leases ?? []).filter((l: any) => l !== leases[0] && day(l.MoveInDate) && day(l.MoveOutDate) && day(l.MoveOutDate) < (day(leases[0].MoveInDate) || today)).map((l: any) => { const h = Number(l.UnitID) > 0 ? homeOf(loc, Number(l.UnitID)) : null; return { from: day(l.MoveInDate), to: day(l.MoveOutDate), home: h ? `${h.street}, apartment ${h.unit}` : null }; }).sort((a: any, b: any) => a.from.localeCompare(b.from));
    const movedIn = (t.Leases ?? []).map((l: any) => day(l.MoveInDate)).filter(Boolean).sort();
    const data: AccountData = {
      names: [...new Set<string>(people.map((c: any) => String(c.FirstName ?? '').trim()).filter(Boolean))], street: home.street, unit: home.unit, manager: r.manager(Number(leases[0].UnitID), Number(leases[0].PropertyID)),
      has_email: isEmail(String(main?.Email ?? '').trim()),
      balance: cents(t.Balance), housing: mine.filter((c) => isHousing(c.ChargeTypeID)).reduce((s, c) => s + Math.max(0, cents(c.Amount) - cents(c.AmountAllocated)), 0),
      rent: rents.length === 1 ? cents(rents[0].Amount) : null, lease_end: day(leases[0].EndDate) || null,
      payments: newestDays((pays.get(id) ?? []).filter((p) => !back.has(Number(p.PaymentID ?? p.ID)) && day(p.TransactionDate) >= since(60) && cents(p.Amount) > 0 && !/^(transfer|dd\b)/i.test(String(p.Reference ?? '')))
        .map((p) => ({ date: day(p.TransactionDate), cents: cents(p.Amount), how: paidHow(p.Reference), ...(paidRef(p.Reference, p.Comment) ? { ref: paidRef(p.Reference, p.Comment) } : {}) })).sort(newest), 3),
      charges: newestDays(mine.filter((c) => !isHousing(c.ChargeTypeID) && day(c.TransactionDate) >= since(35) && cents(c.Amount) > 0 && r.types.get(Number(c.ChargeTypeID))?.words)
        .map((c) => ({ date: day(c.TransactionDate), cents: cents(c.Amount), what: r.types.get(Number(c.ChargeTypeID))!.words })).sort(newest), 6),
      in_collections: inCollections.has(`${loc}:${id}`), repairs: home.repairs, building: home.building ?? [],
      ...whole,
      monthly: risk && !repeats.some((x: { what: string }) => x.what === risk.what) ? [...repeats, risk] : repeats,
      deposits: (t.SecurityDepositSummaries ?? []).filter((x: any) => cents(x.Amount) > 0).map((x: any) => ({ what: wordsOf(x.ChargeTypeID).replace(/^Security Deposits$/i, 'Security deposit'), cents: cents(x.Amount) })),
      terms: [...terms.values()].sort((a, b) => b.from.localeCompare(a.from)).map(({ from, to }) => ({ from, to })), before, moved_in: day(leases[0].MoveInDate) || null, with_nova_since: movedIn[0] ?? null, due_day: Number(t.RentDueDay) || null,
      repairs_done: home.done ?? null,
      reach: { phones: [...new Set<string>(phones.map((p: any) => p.n.slice(-4)))], email: emailHint(main?.Email) },
    };
    const uniq = (xs: string[]) => [...new Set(xs)];
    const stop = new Set(phones.filter((p: any) => p.no).map((p: any) => p.n));
    out.push({ location_id: loc, tenant_id: id, phones: uniq(phones.map((p: any) => p.n)), text_phones: uniq(phones.map((p: any) => p.n)).filter((n) => !stop.has(n)), data, read_at: now.toISOString() });
  }
  return out;
}

async function readLocation(rm: RmClient, loc: number, now: Date, days: number): Promise<LocationRead> {
  const since = (n: number) => todayNY(new Date(now.getTime() - n * DAY));
  const types = await rm.getAll('ChargeTypes', loc, { fields: 'ChargeTypeID,Name,Description' });
  const housing = types.filter((t) => /^sec8$/i.test(String(t.Name ?? '').trim())).map((t) => Number(t.ChargeTypeID));
  const CHARGE = { fields: 'ChargeID,AccountID,AccountType,ChargeTypeID,Amount,AmountAllocated,TransactionDate' };
  const tenants = await rmReadAllById(rm, 'Tenants', loc, 'TenantID', { filters: 'Status,eq,Current', fields: 'TenantID,Status,Balance,Contacts,Leases,RecurringCharges,PaymentReversals,SecurityDepositSummaries,RentDueDay', embeds: 'Balance,Contacts,Contacts.PhoneNumbers,Leases,Leases.LeaseRenewals,RecurringCharges,PaymentReversals,SecurityDepositSummaries' });
  const payments = await rmReadAllById(rm, 'Payments', loc, 'PaymentID', { filters: `TransactionDate,ge,${since(Math.max(60, days))}`, fields: 'PaymentID,AccountID,Reference,Comment,Amount,TransactionDate' });
  const credits = await rmReadAllById(rm, 'Credits', loc, 'CreditID', { filters: `TransactionDate,ge,${since(Math.max(60, days))};AccountType,eq,Customer`, fields: 'CreditID,AccountID,AccountType,ChargeTypeID,Amount,TransactionDate' });
  const recent = await rmReadAllById(rm, 'Charges', loc, 'ChargeID', { filters: `TransactionDate,ge,${since(Math.max(60, days))};AccountType,eq,Customer`, ...CHARGE });
  const open: any[] = [];
  for (const id of housing) open.push(...await rmReadAllById(rm, 'Charges', loc, 'ChargeID', { filters: `ChargeTypeID,eq,${id};IsFullyAllocated,eq,false;AccountType,eq,Customer`, ...CHARGE }));
  const charges = [...new Map([...recent, ...open].map((c) => [Number(c.ChargeID), c])).values()];
  const manager = await rmManagers(rm, loc);
  return { tenants, payments, charges, credits, manager, types: new Map(types.map((t) => [Number(t.ChargeTypeID), { name: String(t.Name ?? '').trim(), words: String(t.Description ?? '').replace(/\s+/g, ' ').trim() }])) };
}

export type DirectoryResult = { saved: number; removed: number; orders: number; failed: string[];
  /** AppWork's own outage is the Overseer's to tell, once; until it is back the receptionist says repairs can't be seen. */
  appworkDown?: boolean };
export async function refreshDirectory(db: any, now: Date = new Date()): Promise<DirectoryResult> {
  const out: DirectoryResult = { saved: 0, removed: 0, orders: 0, failed: [] };
  const admin = db;   // the server's own client: which tenants have a case open, and nothing else about it
  const [{ known, appworkProperty }, cases] = await Promise.all([places(db),
    readAll(() => admin.from('collections_cases').select('location_id, tenant_id').eq('status', 'open').order('id'))]);
  if (cases.error) throw new Error(`The open collections cases could not be read: ${cases.error.message}`);
  const inCollections = new Set(cases.data.map((c: any) => `${c.location_id}:${c.tenant_id}`));
  const units = new Map(known.filter((u) => u.rm_location_id && u.rm_unit_id).map((u) => [`${u.rm_location_id}:${u.rm_unit_id}`, u]));

  // AppWork first: it is slow, and Rent Manager's one login should be held as short as possible.
  const props = [...new Set([...units.values()].map((u) => appworkProperty(u.property_id!)).filter((x): x is number => !!x))];
  const orders = new Map<number, any[]>();
  await inBatches(props, 4, async (p) => { try { orders.set(p, await awOrders(p, todayNY(new Date(now.getTime() - 60 * DAY)), todayNY(new Date(now.getTime() + DAY)))); } catch (e: any) { const why = String(e?.message ?? e); if (saysAppworkDown(why)) out.appworkDown = true; else out.failed.push(`AppWork property ${p}: ${why.slice(0, 160)}`); } });
  const openOf = new Map<string, AccountRepair[]>(), doneOf = new Map<string, NonNullable<AccountData['repairs_done']>>();
  for (const [p, list] of orders) {
    const names = [...new Map(list.filter((o) => o.unit_id).map((o) => [Number(o.unit_id), { id: Number(o.unit_id), number: String(o.unit_number ?? '') }])).values()];
    for (const [key, u] of units) {
      if (appworkProperty(u.property_id!) !== p) continue;
      const unit = appworkUnit(names, u.name);
      const lines = unit ? repairLines(list, unit.id) : [];
      if (unit) doneOf.set(key, finishedLines(list, unit.id).slice(0, 5));
      openOf.set(key, lines.slice(0, 5).map((l) => ({ number: l.number, what: l.what, opened: l.opened, status: l.status })));
    }
  }
  out.orders = [...orders.values()].reduce((s, x) => s + x.length, 0);
  const streetOf = (u: { street: string }) => String(u.street ?? '').split(/\b(?:unit|apt|apartment)\b/i)[0].trim();
  const homes = [...units].map(([key, u]) => ({ key, street: `${u.rm_location_id}:${streetOf(u as any).toLowerCase()}`, repairs: openOf.get(key) ?? [] }));
  const homeOf: HomeOf = (loc, unitId) => { const u = units.get(`${loc}:${unitId}`); if (!u) return null;
    const street = streetOf(u as any), i = u.name.indexOf('-');
    return street && i >= 0 ? { street, unit: u.name.slice(i + 1), repairs: openOf.get(`${loc}:${unitId}`) ?? null, done: doneOf.get(`${loc}:${unitId}`) ?? null, building: buildingIssues(homes, `${loc}:${unitId}`, todayNY(now)) } : null; };

  const locs = [...new Set([...units.values()].map((u) => Number(u.rm_location_id)))].sort((a, b) => a - b);
  for (const loc of locs) {
    try {
      const kept = new Map<number, any>();
      const had = await readAll(() => db.from('phone_accounts').select('tenant_id, data').eq('location_id', loc).order('tenant_id'));
      if (had.error) throw new Error(had.error.message);
      for (const k of had.data as any[]) kept.set(Number(k.tenant_id), k.data);
      // All thirteen months once a night, and whenever a location has none yet; older lines are kept in between.
      const night = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' }).format(now) === '04' && now.getUTCMinutes() < 20;
      const days = night || ![...kept.values()].some((d) => d?.history_from && d?.terms) ? HISTORY_DAYS : NEW_DAYS;
      const rows = accountRows(loc, await withRm((rm) => readLocation(rm, loc, now, days), { waitMs: 60_000, until: now.getTime() + 250_000 }), homeOf, inCollections, now, { readDays: days, earlier: (_l, t) => kept.get(t) ?? null });
      if (!rows.length) throw new Error('no tenants came back, so the last copy is kept');
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await db.from('phone_accounts').upsert(rows.slice(i, i + 200), { onConflict: 'location_id,tenant_id' });
        if (error) throw new Error(error.message);
      }
      out.saved += rows.length;
      // Someone who moved out, or has no number any more: their row is older than this read.
      const { data: gone, error } = await db.from('phone_accounts').delete().eq('location_id', loc).lt('read_at', now.toISOString()).select('tenant_id');
      if (error) throw new Error(error.message);
      out.removed += gone?.length ?? 0;
    } catch (e: any) { out.failed.push(`Location ${loc}: ${String(e?.message ?? e).slice(0, 200)}`); }
  }
  return out;
}
