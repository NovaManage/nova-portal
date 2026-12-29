/**
 * Compliance › Violations and Section 8, done by the server: what AppWork says of each case's work orders,
 * what Rent Manager says a Section 8 unit's housing payment is, and the morning email. Called by the
 * compliance morning job (app/api/cron/compliance, with the service-role client) and by a person's
 * Refresh on a case (with their own session, after the action has checked them). Reads only, except
 * for the portal's own rows and the email.
 */
import { awOrder, appworkConfigured } from '@/lib/appwork';
import { normalizeOrder } from '@/lib/compliance-core';
import { withRm, rmConfigured, type RmClient } from '@/lib/rm-client';
import { dayWords, todayNY } from '@/lib/dates';
import { contactOf, digest, emailList, forTechnician, orderNotes, stageLabel, wordsFromOrder, SEP, type DigestCase } from '@/lib/compliance-violations-core';
import { readOrderNotes } from '@/lib/compliance-violations-ai';
import { loadCases, loadVioSettings, type CaseRow } from '@/lib/compliance-violations-data';
import { settleUnits } from '@/lib/compliance-violations-unit';
import { emails, mailerConfigured, sendMail } from '@/lib/mailer';
import { portalUrl } from '@/lib/payroll-notify';
import { fmtMoney } from '@/components/ui/format';

type Db = { from: (t: string) => any };

type OrderRow = { case_id: string; order_id: number; status: string | null; state: string | null; assigned_to: string | null;
  completed_at: string | null; items_read_at: string | null };
export const ORDER_ROW = 'case_id, order_id, status, state, assigned_to, completed_at, items_read_at';

/**
 * Keep what AppWork says of one order on the case, and when the order is newly completed, read its notes
 * once for each repair (owner, Dec 14 2026): fixed ones are marked fixed; one the notes say was not done,
 * or that they do not settle, stays open with the order's word on it, and the person following the case
 * is asked to set it (the case's Attention card and Today). Shared by the morning read, a person's
 * Refresh and AppWork's webhook. Returns whether anything changed.
 */
export async function applyOrder(db: Db, r: OrderRow, raw: any): Promise<boolean> {
  const o = normalizeOrder(raw);
  const patch: Record<string, unknown> = { status: o.status || null, state: o.state, assigned_to: o.assignedTo, assigned_at: o.assignedAt,
    completed_at: o.completedAt, seen_at: new Date().toISOString() };
  const changed = patch.status !== r.status || patch.state !== r.state || patch.assigned_to !== r.assigned_to || patch.completed_at !== r.completed_at;
  if (patch.state !== r.state) {
    await db.from('compliance_vio_events').insert({ case_id: r.case_id, kind: 'order',
      text: `Work order #${r.order_id} ${patch.state === 'completed' ? 'completed' : patch.state === 'cancelled' ? 'cancelled' : 'reopened'} in AppWork${o.assignedTo ? ` (${o.assignedTo})` : ''}` });
  }
  if (o.state === 'completed' && !r.items_read_at) {
    await readOrderItems(db, r.case_id, Number(r.order_id), raw?.events ?? [], o.completedAt);
    patch.items_read_at = new Date().toISOString();
  }
  await db.from('compliance_vio_orders').update(patch).eq('case_id', r.case_id).eq('order_id', r.order_id);
  return changed;
}

/** Each open repair of the case, set from what a completed order says. */
async function readOrderItems(db: Db, caseId: string, orderId: number, events: any[], completedAt: string | null) {
  const { data } = await db.from('compliance_vio_items').select('id, description, location, responsible, paperwork, state, due_on').eq('case_id', caseId).order('seq');
  const items = ((data ?? []) as any[]).filter((i) => forTechnician(i));
  if (!items.length) return;
  const notes = orderNotes(events);
  let reading: { n: string; word: string; note: string }[] | null = null;
  let failed = '';
  if (notes.length) {
    try { reading = await readOrderNotes(db as any, caseId, items, notes); } catch (e: any) { failed = String(e?.message ?? e).slice(0, 160); }
  }
  const words = wordsFromOrder(items.map((i) => i.id), notes, reading);
  const day = completedAt ? todayNY(new Date(completedAt)) : todayNY();
  const n = { fixed: 0, not_done: 0, unclear: 0 };
  for (const it of items) {
    const w = words.get(it.id)!;
    n[w.word]++;
    const patch: Record<string, unknown> = { order_word: w.word, order_note: w.note, order_id: orderId, order_checked_at: null };
    if (w.word === 'fixed') { patch.state = 'fixed'; patch.fixed_on = day; }
    await db.from('compliance_vio_items').update(patch).eq('id', it.id);
  }
  const parts = [n.fixed && `${n.fixed} fixed`, n.not_done && `${n.not_done} not done`, n.unclear && `${n.unclear} to check`].filter(Boolean).join(', ');
  await db.from('compliance_vio_events').insert({ case_id: caseId, kind: 'order',
    text: `Work order #${orderId} read: ${parts}${notes.length ? '' : ' (no notes on the order: all done)'}${failed ? ` (the notes could not be read: ${failed})` : ''}` });
}

/** AppWork's word on each live order of these cases. Returns how many changed. */
export async function refreshOrders(db: Db, caseIds: string[] | null): Promise<{ read: number; changed: number; errors: string[] }> {
  if (!appworkConfigured()) return { read: 0, changed: 0, errors: ['AppWork is not connected (APPWORK_* settings in Vercel).'] };
  let q = db.from('compliance_vio_orders').select(ORDER_ROW).neq('state', 'cancelled');
  if (caseIds) q = q.in('case_id', caseIds);
  const { data: rows } = await q;
  // Done orders stay done; the morning only asks about open ones, and a done one whose notes were not
  // read yet (a person's Refresh asks about all of its case's).
  const want = ((rows ?? []) as OrderRow[]).filter((r) => caseIds || r.state !== 'completed' || !r.items_read_at);
  let changed = 0;
  const errors: string[] = [];
  for (const r of want) {
    try {
      if (await applyOrder(db, r, await awOrder(Number(r.order_id)))) changed++;
    } catch (e: any) {
      errors.push(`Order #${r.order_id}: ${String(e?.message ?? e).slice(0, 160)}`);
    }
  }
  return { read: want.length, changed, errors };
}

/* ------------------------------------------------------------------ the housing payment */

const d10 = (s: any) => (s ? String(s).slice(0, 10) : null);

/** The Section 8 part of a tenant's monthly charges in force today: SEC8 recurring charges, in cents. */
export function section8Cents(recurring: any[], sec8Ids: Set<number>, today: string): number {
  return (recurring ?? []).filter((r) => Number(r.Frequency ?? 1) === 1 && sec8Ids.has(Number(r.ChargeTypeID))
    && (!r.FromDate || d10(r.FromDate)! <= today) && (!r.ToDate || d10(r.ToDate)! >= today))
    .reduce((t, r) => t + Math.round(Number(r.Amount ?? 0) * 100), 0);
}

/**
 * The tenant living in a unit today and the housing authority's monthly payment for them: the unit's
 * lease with no move-out (or one still ahead), and that tenant's SEC8 recurring charges. The SEC8 code is
 * looked up by name in the unit's own location, never carried from another (each location is its own
 * database).
 */
export async function readHap(rm: RmClient, loc: number, unitId: number, today: string):
  Promise<{ tenant_id: number; tenant_name: string; hap_cents: number; phone: string | null; email: string | null } | null> {
  const leases = await rm.getAll('Leases', loc, { filters: `UnitID,eq,${unitId}`, fields: 'LeaseID,TenantID,UnitID,MoveInDate,MoveOutDate' });
  const now = leases.filter((l: any) => (!l.MoveInDate || d10(l.MoveInDate)! <= today) && (!l.MoveOutDate || d10(l.MoveOutDate)! >= today))
    .sort((a: any, b: any) => String(b.MoveInDate ?? '').localeCompare(String(a.MoveInDate ?? '')))[0];
  if (!now) return null;
  const [types, tenants] = await Promise.all([
    rm.getAll('ChargeTypes', loc, { fields: 'ChargeTypeID,Name' }),
    rm.getAll('Tenants', loc, { filters: `TenantID,eq,${Number(now.TenantID)}`, fields: 'TenantID,Name,RecurringCharges,Contacts',
      embeds: 'RecurringCharges,Contacts.PhoneNumbers' }),
  ]);
  const t = tenants[0];
  if (!t) return null;
  const sec8 = new Set<number>(types.filter((x: any) => String(x.Name ?? '').trim().toUpperCase() === 'SEC8').map((x: any) => Number(x.ChargeTypeID)));
  return { tenant_id: Number(t.TenantID), tenant_name: String(t.Name ?? '').trim(), hap_cents: section8Cents(t.RecurringCharges ?? [], sec8, today),
    ...contactOf(t.Contacts) };
}

/** Each open Section 8 case's tenant and payment, read again. */
export async function refreshHap(db: Db, caseIds: string[] | null, today = todayNY()): Promise<{ read: number; errors: string[] }> {
  if (!rmConfigured()) return { read: 0, errors: ['Rent Manager is not connected (RM_* settings in Vercel).'] };
  let q = db.from('compliance_vio_cases').select('id, rm_location_id, rm_unit_id, hap_cents, tenant_name, tenant_phone, tenant_email').eq('kind', 'section8').is('closed_on', null)
    .not('rm_unit_id', 'is', null).not('rm_location_id', 'is', null);
  if (caseIds) q = q.in('id', caseIds);
  const { data: cases } = await q;
  if (!cases?.length) return { read: 0, errors: [] };
  const errors: string[] = [];
  let read = 0;
  await withRm(async (rm) => {
    for (const c of cases) {
      try {
        const r = await readHap(rm, Number(c.rm_location_id), Number(c.rm_unit_id), today);
        const patch: Record<string, unknown> = { hap_read_at: new Date().toISOString() };
        if (r) {
          patch.rm_tenant_id = r.tenant_id; patch.hap_cents = r.hap_cents;
          // A tenant typed from the letter is kept; Rent Manager's name fills it when empty.
          if (!c.tenant_name) patch.tenant_name = r.tenant_name;
          if (!c.tenant_phone && r.phone) patch.tenant_phone = r.phone;
          if (!c.tenant_email && r.email) patch.tenant_email = r.email;
        }
        await db.from('compliance_vio_cases').update(patch).eq('id', c.id);
        read++;
      } catch (e: any) {
        errors.push(String(e?.message ?? e).slice(0, 160));
      }
    }
  });
  return { read, errors };
}

/* ------------------------------------------------------------------ the morning email */

const toDigest = (c: CaseRow): DigestCase => ({ id: c.id, kind: c.kind, label: c.title, address: c.place, due: c.due, late: c.late,
  dueSoon: c.dueSoon, daysLate: c.daysLate, stage: c.stage, follow: c.follow_name, abated: c.kind === 'section8' && !!c.abated_from && c.abated_from <= todayNY() });

/**
 * The morning email: only when Setup has it on, only to the addresses Setup lists (with its copies), once
 * a day (the day is written before sending, so a second run that morning sends nothing), and only when
 * there is something late, due soon or abated.
 */
export async function sendMorningEmail(db: Db, today = todayNY()): Promise<string> {
  const s = await loadVioSettings(db);
  if (!s.email_on) return 'email off';
  if (s.email_last_on === today) return 'already sent today';
  const to = emailList(s.email_to).ok, cc = emailList(s.email_cc).ok;
  if (!to.length) return 'no one to send to';
  if (!mailerConfigured) return 'email not configured';
  const rows = await loadCases(db, today, { open: true });
  const d = digest(rows.map(toDigest));
  if (!d) return 'nothing to say';
  const { error } = await db.from('compliance_vio_settings').update({ email_last_on: today }).eq('id', 1);
  if (error) return `not sent: ${error.message}`;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const base = portalUrl();
  const line = (x: DigestCase) => {
    const c = byId.get(x.id)!;
    // A citation still to appeal, or a call for the re-inspection, is said first: it is what to do today.
    const act = c.appeal?.state === 'to_file' ? `Appeal the citation by ${dayWords(c.appeal.due!, { today })}`
      : c.call ? (c.call.why === 'again' ? 'Call again for the re-inspection' : `Call ${c.kind === 'section8' ? 'the agency' : 'the inspector'} for the re-inspection`) : null;
    const note = [act, stageLabel(c.stage), c.follow_name, c.kind === 'section8' && c.hap_lost_cents ? `${fmtMoney(c.hap_lost_cents / 100)} lost so far` : null].filter(Boolean).join(SEP);
    return { title: c.title, place: c.place, due: c.late ? (c.daysLate ? `${c.daysLate} days late` : 'Re-inspection result to record') : c.due ? `Due ${dayWords(c.due, { today })}` : 'Abated',
      note, href: `${base}/compliance/violations/${c.id}` };
  };
  const mail = emails.violationsMorning({ late: d.late.map(line), soon: d.soon.map(line), abated: d.abated.map(line), dayWords: dayWords(today, { weekday: true, today }) },
    `${base}/compliance/violations`);
  await sendMail(to.join(', '), mail.subject, mail.html, [], cc.length ? cc.join(', ') : undefined);
  return `sent to ${to.length}${cc.length ? ` (+${cc.length} copied)` : ''}`;
}

/** The violations step of the compliance morning: orders, units, payments, then the email. Never throws. */
export async function runViolationsMorning(db: Db, today = todayNY()): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  try { out.orders = await refreshOrders(db, null); } catch (e: any) { out.orders = String(e?.message ?? e); }
  // Before the payments, which are read by unit.
  try { out.units = await settleUnits(db, null, { ai: true }); } catch (e: any) { out.units = String(e?.message ?? e); }
  try { out.hap = await refreshHap(db, null, today); } catch (e: any) { out.hap = String(e?.message ?? e); }
  try { out.email = await sendMorningEmail(db, today); } catch (e: any) { out.email = `failed: ${String(e?.message ?? e).slice(0, 200)}`; }
  return out;
}
