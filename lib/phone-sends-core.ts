/**
 * What the receptionist can have sent to a resident (owner, Jan 1 2027: "send stuff to the phone or email on
 * file"). The caller gives an address, or calls from the number on the account (lib/phone-account-core). An email goes
 * only to the address Rent Manager holds for that apartment's one current resident; a text, only to the number that
 * is on the line. Pure, tested in scripts/test-phone-sends.mts.
 */
import { isEmail } from '@/lib/notify/address';
import type { TextKind } from '@/lib/phone-account-core';

export const SEND_KINDS = ['statement', 'lease', 'repairs', 'payment_options', 'apartments'] as const;
export type SendKind = (typeof SEND_KINDS)[number];
export const SEND_WORDS: Record<SendKind | TextKind, string> = {
  statement: 'account statement', lease: 'copy of the lease', repairs: 'repair update', payment_options: 'ways to pay',
  app_setup: 'tenant app setup', cashpay: 'CashPay steps', apply: 'the application link', apartments: 'list of open apartments', office: 'office address',
};
export type SendRequest = { id: number; what: SendKind | TextKind; via?: 'email' | 'text' | null; to_phone?: string | null; location_id?: number | null; tenant_id?: number | null; caller_name: string | null; callback_number: string | null; street_address: string; city: string | null; unit: string | null; created_at: string; /** What they are looking for, for a list of apartments. */ details?: Record<string, unknown> | null };

/** A current tenant as Rent Manager gives one, with its contacts and leases. */
export type RmResident = {
  TenantID: number; TenantDisplayID?: number | string; Name?: string; Status?: string;
  Contacts?: Array<{ FirstName?: string; Email?: string | null; IsPrimary?: boolean }>;
  UserDefinedValues?: Array<{ Name?: unknown; Value?: unknown }>;
  Leases?: Array<{ UnitID: number; MoveInDate?: string | null; MoveOutDate?: string | null }>;
};
export type Resident = { tenantId: number; displayId: string; name: string; firstName: string; email: string; twaId: string };

/** The one person living in the apartment today and their email, or why a person must handle it. */
export function residentOf(rows: RmResident[], unitId: number, today: string): { resident: Resident; why?: undefined } | { resident: null; why: string } {
  const day = (v?: string | null) => String(v ?? '').slice(0, 10);
  const here = rows.filter((t) => t.Status === 'Current' && (t.Leases ?? []).some((l) => Number(l.UnitID) === unitId
    && day(l.MoveInDate) && day(l.MoveInDate) <= today && (!day(l.MoveOutDate) || day(l.MoveOutDate) >= today)));
  if (!here.length) return { resident: null, why: 'Rent Manager shows nobody living in that apartment now.' };
  if (here.length > 1) return { resident: null, why: 'Rent Manager shows more than one current tenant in that apartment.' };
  const main = (here[0].Contacts ?? []).filter((c) => c.IsPrimary);
  const email = String(main[0]?.Email ?? '').trim();
  if (main.length !== 1 || !isEmail(email)) return { resident: null, why: 'The tenant has no working email in Rent Manager.' };
  return { resident: { tenantId: Number(here[0].TenantID), displayId: String(here[0].TenantDisplayID ?? here[0].TenantID), name: String(here[0].Name ?? ''), firstName: String(main[0].FirstName ?? '').trim(), email,
    twaId: String((here[0].UserDefinedValues ?? []).find((x) => String(x.Name ?? '').trim() === 'TWA ID')?.Value ?? '').trim() } };
}

/** Whose address an email to a resident carries, and the mailbox it is sent from. Never the portal's own (owner, Jan 1 2027). */
export type From = { address: string; name: string; mailbox: string };
export function senderFor(manager: string | null, s: { manager_emails?: Record<string, string>; service_email?: string | null; service_mailbox?: string | null }): From | null {
  const hit = Object.entries(s.manager_emails ?? {}).find(([k]) => k.toLowerCase() === String(manager ?? '').toLowerCase());
  if (hit && isEmail(hit[1])) return { address: hit[1], name: hit[0], mailbox: hit[1] };
  return isEmail(s.service_email) && isEmail(s.service_mailbox) ? { address: s.service_email!, name: 'Nova Management', mailbox: s.service_mailbox! } : null;
}

/** An open repair as the resident may read it: its number, kind, day and where it stands, and never the staff's own notes. */
export type RepairLine = { number: number; what: string; opened: string; status: string };
const kindOf = (o: any) => [o.subcategory, o.category].map((x) => String(x ?? '').replace(/\s+/g, ' ').trim()).find((x) => x && !/^general$/i.test(x)) ?? 'Repair';
/** The ones marked finished, newest first. */
export function finishedLines(orders: any[], unitId: number): Array<{ number: number; what: string; opened: string; done: string }> {
  return orders.filter((o) => Number(o.unit_id) === unitId && o.completed_at && !/cancel/i.test(String(o.status ?? '')))
    .map((o) => ({ number: Number(o.id), what: kindOf(o), opened: String(o.created_at ?? '').slice(0, 10), done: String(o.completed_at).slice(0, 10) })).sort((a, b) => b.done.localeCompare(a.done));
}
export function repairLines(orders: any[], unitId: number): RepairLine[] {
  const word = (o: any) => (o.scheduled_at || o.scheduled_date ? 'Scheduled' : /unassigned|new|open/i.test(String(o.status ?? '')) ? 'Received' : /hold/i.test(String(o.status ?? '')) ? 'On hold' : 'With maintenance');
  return orders.filter((o) => Number(o.unit_id) === unitId && !o.completed_at && !/complet|cancel/i.test(String(o.status ?? '')))
    .map((o) => ({ number: Number(o.id), what: kindOf(o), opened: String(o.created_at ?? '').slice(0, 10), status: word(o) }))
    .sort((a, b) => b.opened.localeCompare(a.opened));
}
