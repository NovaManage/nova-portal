/**
 * Leasing: from approval to the keys (owner, Dec 8 2026). Three steps after Application approved:
 *
 *   Lease sent: Rent Manager has sent the prospect a lease to sign (a signing packet), or a person marks it
 *     sent another way.
 *   Lease signed: the packet is completed in Rent Manager, or a lease signed another way is in the prospect's
 *     Rent Manager history, recent, and read as a signed lease. Never on a person's word alone.
 *   Payments received: the security deposit and the first month's rent are paid in Rent Manager (the first
 *     month is $99, or the offer's amount, while a first-month offer is on); or an agency's promise-to-pay
 *     letter is in the prospect's history, read for what it covers: the deposit and the rent, or the deposit
 *     only with the rent paid in Rent Manager.
 *
 * Pure, so scripts/test-leasing-closing.mts pins each rule. Amounts are integer cents.
 */
import type { Stage } from '@/lib/leasing-core';
import { fmtMoney } from '@/components/ui/format';
import { withParts, type Foundation } from '@/lib/property-foundation';

/** A file in the prospect's history is looked at only if it was put there this recently: a lease from years ago is someone else's. */
export const RECENT_FILE_DAYS = 60;

/* ------------------------------------------------------------------ the lease, from Rent Manager's signing packets */

export type Packet = { id: number; account_id: number; name: string; status: string; created: string | null; completed: string | null };

/** A signing packet as Rent Manager returns it. */
export function packetOf(p: any): Packet {
  return { id: Number(p.SignableDocumentPacketID), account_id: Number(p.AccountID), name: String(p.Name ?? ''), status: String(p.Status ?? ''),
    created: p.CreateDate ? String(p.CreateDate) : null, completed: p.CompletedDate ? String(p.CompletedDate) : null };
}

/** Statuses of a packet never sent, or taken back. */
const NOT_SENT = /draft|cancel|void|declin|expir|delet/i;

/**
 * When the lease went out and when it was signed, from the prospect's packets: a lease (not a renewal or
 * another form) that was sent, the first one; signed when Rent Manager says completed.
 */
export function leaseFromPackets(packets: Packet[]): { sent_at: string | null; signed_at: string | null; packet_id: number | null } {
  const leases = packets.filter((p) => /lease/i.test(p.name) && !/renewal/i.test(p.name) && !NOT_SENT.test(p.status))
    .sort((a, b) => String(a.created).localeCompare(String(b.created)));
  if (!leases.length) return { sent_at: null, signed_at: null, packet_id: null };
  const signed = leases.find((p) => /complet/i.test(p.status));
  return { sent_at: leases[0].created, signed_at: signed ? signed.completed ?? signed.created : null, packet_id: (signed ?? leases[0]).id };
}

/* ------------------------------------------------------------------ the money, from the prospect's charges */

export type Charge = { id: number; type: string; cents: number; paid_cents: number; date: string };

/** A charge as Rent Manager returns it, with its charge type's name from its own location. */
export function chargeOf(c: any): Charge {
  return { id: Number(c.ChargeID), type: String(c.ChargeTypeName ?? ''), cents: Math.round(Number(c.Amount ?? 0) * 100),
    paid_cents: Math.round(Number(c.AmountAllocated ?? 0) * 100), date: String(c.TransactionDate ?? '').slice(0, 10) };
}

const isDeposit = (c: Charge) => /deposit/i.test(c.type) && !/pet|key|fee/i.test(c.type);
const isRent = (c: Charge) => /\brent\b/i.test(c.type) && !/deposit|parking|garage|storage|pet|late/i.test(c.type);

export type Payments = {
  deposit_cents: number; deposit_paid_cents: number;
  /** The first month's rent as charged, what is expected for it (the offer's amount while one is on), and what is paid. */
  rent_cents: number; rent_expected_cents: number; rent_paid_cents: number;
  deposit_ok: boolean; rent_ok: boolean;
};

/**
 * Whether the deposit and the first month are paid. Each location names its own charge types, so they are
 * known by their words ("DP - Security Deposits", "RC - Rent Charge"). Paid means settled in Rent Manager:
 * a payment, a credit or a concession allocated to the charge. With a first-month offer on, the first month
 * needs only the offer's amount (owner, Dec 8 2026: "the payments step expects $99 for the first month
 * instead of full rent; the deposit stays the same").
 */
export function paymentsFrom(charges: Charge[], offerCents: number | null): Payments {
  const deposits = charges.filter(isDeposit);
  const firstRent = charges.filter(isRent).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)[0];
  const deposit_cents = deposits.reduce((s, c) => s + c.cents, 0);
  const deposit_paid_cents = deposits.reduce((s, c) => s + Math.min(c.paid_cents, c.cents), 0);
  const rent_cents = firstRent?.cents ?? 0;
  const rent_expected_cents = firstRent ? (offerCents !== null ? Math.min(offerCents, rent_cents) : rent_cents) : 0;
  const rent_paid_cents = firstRent ? Math.min(firstRent.paid_cents, rent_cents) : 0;
  return {
    deposit_cents, deposit_paid_cents, rent_cents, rent_expected_cents, rent_paid_cents,
    // Nothing charged is nothing paid: zero is a value, and a deposit of $0 charged is not a deposit collected.
    deposit_ok: deposit_cents > 0 && deposit_paid_cents >= deposit_cents,
    rent_ok: !!firstRent && rent_paid_cents >= rent_expected_cents && rent_expected_cents > 0,
  };
}

/* ------------------------------------------------------------------ how far it got */

const CLOSING: Stage[] = ['approved', 'lease_sent', 'lease_signed', 'paid'];

/**
 * The step Rent Manager shows a lead at, from approval on: lease sent, then signed, then paid. Each needs
 * the one before, whether Rent Manager showed it or a person proved it (`current`); payments made before a
 * lease is signed wait for the signing.
 */
export function closingStage(current: Stage, lease: { sent_at: string | null; signed_at: string | null }, pay: Payments | null): Stage | null {
  const at = CLOSING.indexOf(current);
  if (at < 0) return null;
  let reached = at;
  if (lease.sent_at && reached < 1) reached = 1;
  if (lease.signed_at && reached < 2) reached = 2;
  if (pay && pay.deposit_ok && pay.rent_ok && reached >= 2) reached = 3;
  return reached > at ? CLOSING[reached] : null;
}

/* ------------------------------------------------------------------ files read from the prospect's history */

/** What a file in the prospect's history was read as (lib/leasing-closing.ts asks the model, with this shape). */
export type FileReading = {
  kind: 'lease' | 'agency_letter' | 'other';
  /** A lease: the renter's signature on it (handwritten or electronic). */
  signed: boolean;
  /** A promise-to-pay letter: the agency, and what it promises for this renter. */
  agency: string | null;
  covers_deposit: boolean; deposit_cents: number | null;
  covers_rent: boolean; rent_cents: number | null;
  summary: string;
};

/** Whether a file is recent enough to be this lead's: put in the history within RECENT_FILE_DAYS of today. */
export function recentFile(date: string, today: string): boolean {
  const d = Date.parse(`${date.slice(0, 10)}T12:00:00Z`), t = Date.parse(`${today}T12:00:00Z`);
  return Number.isFinite(d) && t - d <= RECENT_FILE_DAYS * 86_400_000 && d <= t + 86_400_000;
}

const money = (c: number) => fmtMoney(c / 100);

/**
 * What an agency's promise-to-pay letter settles (owner, Dec 8 2026): "if it only covers the deposit we
 * should have the rent collected and if it covers both then we can proceed". A letter that names an amount
 * must reach what is charged; one that covers something without an amount is taken for the whole of it.
 */
export function letterVerdict(r: FileReading, pay: Payments | null): { ok: boolean; line: string } {
  if (r.kind !== 'agency_letter') return { ok: false, line: 'The file isn’t a promise-to-pay letter from an agency.' };
  const who = r.agency ? `${r.agency}’s letter` : 'The agency’s letter';
  const depositDue = pay?.deposit_cents ?? 0, rentDue = pay?.rent_expected_cents ?? 0;
  const depositOk = r.covers_deposit && (r.deposit_cents === null || depositDue === 0 || r.deposit_cents >= depositDue);
  const rentOk = r.covers_rent && (r.rent_cents === null || rentDue === 0 || r.rent_cents >= rentDue);
  if (!r.covers_deposit) return { ok: false, line: `${who} doesn’t cover the security deposit.` };
  if (!depositOk) return { ok: false, line: `${who} covers ${money(r.deposit_cents!)} of the ${money(depositDue)} deposit.` };
  if (rentOk) return { ok: true, line: `${who} covers the deposit and the first month’s rent.` };
  if (pay?.rent_ok) return { ok: true, line: `${who} covers the deposit; the first month’s rent is paid in Rent Manager.` };
  const partly = r.covers_rent && r.rent_cents !== null ? ` It covers ${money(r.rent_cents)} of the first month.` : '';
  return { ok: false, line: `${who} covers the deposit only.${partly} Collect the first month’s rent${rentDue ? ` (${money(rentDue)})` : ''} in Rent Manager.` };
}

/* ------------------------------------------------------------------ a first-month offer */

export type OfferKind = 'first_month' | 'no_proration';
export type Offer = { id: string; property_id: string; unit_id: string | null; first_month_cents: number | null; starts_on: string | null; ends_on: string;
  /** A lower first month (the Dec 8 2026 offer), or no prorated rent moving in from `move_in_from` (Dec 16 2026). Missing is the first. */
  kind?: OfferKind; move_in_from?: string | null;
  /** The property and every part under it (`withCovers`). */
  covers?: string[] };

/**
 * The offer of one kind that applies to a unit on a day: the unit's own first, else its property's (or the property
 * of a part it sits in). The first-month kind is the default, as it was the only one: it is the money the Payments
 * received step expects, and no-proration never changes that (they pay the full next month).
 */
export function offerFor<O extends Offer>(offers: O[], unit: { id: string | null; property_id: string | (string | null)[] | null }, day: string, kind: OfferKind = 'first_month'): O | null {
  const on = offers.filter((o) => (o.kind ?? 'first_month') === kind && o.ends_on >= day && (!o.starts_on || o.starts_on <= day));
  const props = (Array.isArray(unit.property_id) ? unit.property_id : [unit.property_id]).filter(Boolean) as string[];
  // A property's offer is on its buildings too: a unit is often filed under a building of the property the offer names.
  const covers = (o: O, pid: string) => o.property_id === pid || !!o.covers?.includes(pid);
  return (unit.id ? on.find((o) => o.unit_id === unit.id) : null)
    ?? props.map((pid) => on.find((o) => !o.unit_id && covers(o, pid))).find(Boolean) ?? null;
}

/** Every kind of offer on a unit on a day, first month first. */
export function offersOn<O extends Offer>(offers: O[], unit: { id: string | null; property_id: string | (string | null)[] | null }, day: string): O[] {
  return (['first_month', 'no_proration'] as const).map((k) => offerFor(offers, unit, day, k)).filter((o): o is O => !!o);
}

/** Each offer with the properties it covers: its own and every part under it (buildings, and theirs). */
export function withCovers<O extends Offer>(offers: O[], foundation: Foundation): O[] {
  // The parts under a property come from the one property foundation (they used to be walked here by hand).
  return offers.map((o) => ({ ...o, covers: [...withParts(foundation, [o.property_id])] }));
}

/** An offer in words: "First month $99 until Jan 31", or "No prorated rent moving in from Dec 28, until Dec 31". `day` writes a date. */
export function offerWords(o: Pick<Offer, 'first_month_cents' | 'ends_on' | 'kind' | 'move_in_from'>, day: (d: string) => string): string {
  if (o.kind === 'no_proration') return `No prorated rent moving in from ${day(o.move_in_from ?? o.ends_on)}, until ${day(o.ends_on)}`;
  const c = o.first_month_cents ?? 0;
  return `First month ${fmtMoney(c / 100, { whole: c % 100 === 0 })} until ${day(o.ends_on)}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * A no-proration offer as a renter is told it, with its terms (owner, Dec 16 2026: "move in as early as December 28th
 * with no prorated rent charged, provided their unit is move-in ready. To qualify, tenants must pay their security
 * deposit in full along with January's rent"). The month after the move-in day is the one paid in full.
 */
export function noProrationTerms(o: Pick<Offer, 'move_in_from' | 'ends_on'>, day: (d: string) => string): string {
  const from = o.move_in_from ?? o.ends_on;
  const m = Number(from.slice(5, 7));
  const month = MONTHS[(m - 1) % 12], next = MONTHS[m % 12];
  return `Move in as early as ${day(from)} with no prorated rent charged for the rest of ${month}, if the unit is ready to move in. `
    + `To qualify, the security deposit is paid in full together with ${next}’s rent. The offer is on until ${day(o.ends_on)}.`;
}

/** An offer row as a special is built from: its special, property and unit, and its terms. */
export type SpecialRow = Offer & { special_id: string; property_name: string; unit_name: string | null };

/** A special: the rows saved together (its properties and units), one line on the page (owner, Dec 16 2026). */
export type Special<O extends SpecialRow = SpecialRow> = { id: string; first: O; rows: O[]; properties: { id: string; name: string; units: string[] }[] };

/** The offers grouped into their specials, the one ending soonest first. */
export function specialsOf<O extends SpecialRow>(offers: O[]): Special<O>[] {
  const m = new Map<string, O[]>();
  for (const o of offers) m.set(o.special_id, [...(m.get(o.special_id) ?? []), o]);
  return [...m.entries()].map(([id, rows]) => {
    const props = new Map<string, { id: string; name: string; units: string[] }>();
    for (const o of rows) {
      const p = props.get(o.property_id) ?? { id: o.property_id, name: o.property_name, units: [] };
      if (o.unit_name) p.units.push(o.unit_name);
      props.set(o.property_id, p);
    }
    for (const p of props.values()) p.units.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    return { id, first: rows[0], rows, properties: [...props.values()].sort((a, b) => a.name.localeCompare(b.name)) };
  }).sort((a, b) => a.first.ends_on.localeCompare(b.first.ends_on));
}

/** Where a special is on, in words: "Every unit at Sample Court; units 1A, 2B at Example Gardens". */
export const whereWords = (sp: Special<any>, max = 6) => {
  const parts = sp.properties.map((p) => (p.units.length ? `${p.units.length === 1 ? 'unit' : 'units'} ${p.units.join(', ')} at ${p.name}` : p.name));
  return parts.length > max ? `${parts.slice(0, max).join('; ')}; and ${parts.length - max} more` : parts.join('; ');
};

