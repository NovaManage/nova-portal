/**
 * The commission run checked against Rent Manager: each line (one unit and commission type)
 * held against what Rent Manager says happened in that unit.
 *
 * This is the reading the owner did by hand from reports #76 (lease expiration), #77 (move in / move
 * out) and #51 (GL 5003 by unit), done for every line at once:
 *
 *  - Move In and Transfer: who moved in, when, and the rent they moved in at (the rent charge
 *    types of THAT location, read by name: an ID means something else in each location).
 *  - Is a move-in really a transfer? The same tenant record, or the same name in another
 *    location, moved out of another Nova unit just before. The reason is said in words.
 *  - Was the unit already back-billed for this type, in this tenancy? (GL 5003 bill lines.)
 *  - Lease sense: a renewal needs a renewed lease term, and cannot come months after a
 *    move-in; a move-in needs a move-in.
 *
 * Pure: the Rent Manager read is lib/payroll-commission-rm-read.ts. Nothing here decides money
 * on its own. It suggests the rent (a person's typed rent always wins) and raises flags, which a
 * person clears with an override and a reason.
 */

export type RmLease = { leaseId: number; tenantId: number; unitId: number; propertyId: number;
  moveIn: string | null; moveOut: string | null };
export type RmTerm = { leaseId: number; unitId: number; start: string | null; end: string | null; created: string | null };
export type RmRentLine = { tenantId: number; unitId: number; amount: number; from: string | null; to: string | null; type: string };
export type RmBackBill = { unitId: number; date: string | null; amount: number; type: string; bill: string };

/** One Rent Manager location as read for the run. Every id in it belongs to this location only. */
export type RmLocationRead = {
  locationId: number; locationName: string;
  /** The run's properties' units: name → id. */
  units: { unitId: number; name: string; propertyId: number }[];
  /** Every lease of those units. */
  leases: RmLease[];
  /** Every lease term (LeaseRenewals) of those units. */
  terms: RmTerm[];
  /** Leases in this location that ended around the period, for transfers. */
  moveOuts: RmLease[];
  /** Units and properties named on those move-outs. */
  places: { unitId: number; unit: string; propertyId: number; property: string }[];
  tenants: { tenantId: number; first: string; last: string }[];
  /** Recurring rent charges of the tenants who moved in, by rent charge types of this location. */
  rents: RmRentLine[];
  /** Lines of bills coded to GL 5003 (Commission Expense) on the run's units. */
  backBills: RmBackBill[];
};

/** A line of the run, and where it lives in Rent Manager (null when the portal cannot tell). */
export type LineTarget = {
  key: string; code: string; typeCode: string; unitName: string | null;
  shortName: string | null; portfolio: string | null;
  rm: { locationId: number; propertyId: number } | null;
  /** Why it could not be placed, when rm is null. */
  why?: string | null;
};

export type FlagKind = 'not_found' | 'vacant' | 'no_move_in' | 'early_move_in' | 'looks_like_move_in' | 'no_renewal'
  | 'renewal_too_soon' | 'transfer' | 'not_a_transfer' | 'back_billed' | 'no_rent';
export type Flag = { kind: FlagKind; text: string };

export type Finding = {
  key: string; code: string; typeCode: string;
  place: { locationId: number; locationName: string; unitId: number; unit: string } | null;
  tenant: { tenantId: number; name: string; moveIn: string | null; moveOut: string | null } | null;
  rent: { amount: number; from: string | null; types: string[] } | null;
  term: { start: string | null; end: string | null } | null;
  transfer: { from: string; moveOut: string | null; reason: string; samePortfolio: boolean | null } | null;
  backBilled: { date: string | null; amount: number; type: string; bill: string; sameType: boolean }[];
  /** What the portal suggests as the rent (the charge basis), and why. Typed rent wins. */
  suggest: { rent: number; why: string } | null;
  flags: Flag[];
  /** What Rent Manager says, line by line, for the reviewer to read. */
  facts: string[];
};

/** A renewed term may start this many days before the term it follows ends (a lease re-signed
    a little early, or a term ending mid-month) and still be on time. More than that is too soon. */
export const RENEWAL_EARLY_DAYS = 31;
/** A renewal claimed while the lease term still has longer than this to run is not due yet. */
export const RENEWAL_DUE_DAYS = 75;
/** How far before the period a move-in may fall and still be this run's (paid late). */
export const MOVE_IN_GRACE_DAYS = 31;
/** How close a move-out elsewhere must be to the move-in for it to be a transfer. */
export const TRANSFER_GAP_DAYS = 45;
/** A true transfer within a portfolio is billed at a set $50, entered as the rent. */
export const TRANSFER_FLAT = 50;

const d10 = (s: unknown) => { const t = String(s ?? '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null; };
const ms = (d: string) => Date.parse(`${d}T12:00:00Z`);
export const addDays = (d: string, n: number) => new Date(ms(d) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((ms(b) - ms(a)) / 86_400_000);
/** Whole months from a to b, by calendar (Jan 31 → Mar 30 is 1). */
export const monthsBetween = (a: string, b: string) => {
  const [ay, am, ad] = a.split('-').map(Number); const [by, bm, bd] = b.split('-').map(Number);
  return (by - ay) * 12 + (bm - am) - (bd < ad ? 1 : 0);
};
const fold = (s: string) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const usDay = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US',
  { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'no date');
const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const cents = (n: number) => Math.round(n * 100);

/** Which Rent Manager charge types are rent, by their own name in their own location. */
export const isRentType = (name: string, description = '') => {
  const s = `${name} ${description}`.toLowerCase();
  return /\brent\b|^rc\b|section\s*8|\bsec\s*8\b|\bhap\b/.test(s) && !/late|fee|deposit|concession|credit|discount|prorat/.test(s);
};

/** The kind of commission a bill line was for, from its comment ("Renewal", "Move In"). */
export function billType(comment: string): 'R' | 'MI' | 'T' | null {
  const s = comment.toLowerCase();
  if (/renew/.test(s)) return 'R';
  if (/transfer/.test(s)) return 'T';
  if (/move[\s-]?in/.test(s)) return 'MI';
  return null;
}

/**
 * The rent a tenant moved in at: their rent charges on the unit (tenant portion and any
 * subsidy together) in force at the move-in, or the first ones set after it (a first part
 * month is often charged by hand, and the recurring rent starts the next month).
 */
export function moveInRent(lines: RmRentLine[], tenantId: number, unitId: number, moveIn: string | null) {
  const mine = lines.filter((l) => l.tenantId === tenantId && (l.unitId === unitId || l.unitId < 0) && l.amount > 0);
  if (!mine.length) return null;
  const at = moveIn ?? '0000-00-00';
  const covers = (l: RmRentLine) => (!l.from || l.from <= at) && (!l.to || l.to >= at);
  let pick = mine.filter(covers);
  if (!pick.length) {
    const after = mine.filter((l) => (l.from ?? '') > at).map((l) => l.from as string).sort();
    pick = after.length ? mine.filter((l) => l.from === after[0]) : [];
  }
  if (!pick.length) {
    const latest = mine.map((l) => l.from ?? '').sort().pop();
    pick = mine.filter((l) => (l.from ?? '') === latest);
  }
  const amount = pick.reduce((t, l) => t + cents(l.amount), 0) / 100;
  const from = pick.map((l) => l.from).filter(Boolean).sort()[0] ?? null;
  return { amount, from, types: [...new Set(pick.map((l) => l.type))] };
}

export function analyseCommission(
  targets: LineTarget[], reads: RmLocationRead[], period: { startsOn: string; endsOn: string },
  /** A Rent Manager location and property → the portfolio the portal files it under. */
  portfolioOf: (locationId: number, propertyId: number) => string | null,
): Finding[] {
  const byLoc = new Map(reads.map((r) => [r.locationId, r]));
  const nameOf = new Map<string, string>();
  for (const r of reads) for (const t of r.tenants) nameOf.set(`${r.locationId}|${t.tenantId}`, `${t.first} ${t.last}`.trim());
  const placeOf = new Map<string, { unit: string; property: string; propertyId: number }>();
  for (const r of reads) for (const p of r.places) placeOf.set(`${r.locationId}|${p.unitId}`, p);
  for (const r of reads) for (const u of r.units) if (!placeOf.has(`${r.locationId}|${u.unitId}`)) {
    placeOf.set(`${r.locationId}|${u.unitId}`, { unit: u.name, property: '', propertyId: u.propertyId });
  }

  return targets.map((t): Finding => {
    const f: Finding = { key: t.key, code: t.code, typeCode: t.typeCode, place: null, tenant: null, rent: null,
      term: null, transfer: null, backBilled: [], suggest: null, flags: [], facts: [] };
    const flag = (kind: FlagKind, text: string) => f.flags.push({ kind, text });
    if (t.typeCode === 'INS') return f;            // an inspection bills nobody: nothing to check

    const loc = t.rm ? byLoc.get(t.rm.locationId) : undefined;
    if (!t.rm || !loc) {
      flag('not_found', t.why ?? `${t.shortName ?? t.code} is not tied to a Rent Manager property, so nothing could be checked.`);
      return f;
    }
    const norm = (s: string) => s.trim().toLowerCase();
    const unit = loc.units.find((u) => u.propertyId === t.rm!.propertyId && norm(u.name) === norm(t.unitName ?? t.code));
    if (!unit) {
      flag('not_found', `There is no unit ${t.unitName ?? t.code} at this property in Rent Manager (${loc.locationName}).`);
      return f;
    }
    f.place = { locationId: loc.locationId, locationName: loc.locationName, unitId: unit.unitId, unit: unit.name };

    const leases = loc.leases.filter((l) => l.unitId === unit.unitId)
      .sort((a, b) => String(a.moveIn ?? '').localeCompare(String(b.moveIn ?? '')));
    const { startsOn: start, endsOn: end } = period;
    const tenantOf = (l: RmLease) => ({ tenantId: l.tenantId, name: nameOf.get(`${loc.locationId}|${l.tenantId}`) ?? `tenant #${l.tenantId}`,
      moveIn: l.moveIn, moveOut: l.moveOut });
    // The latest move-in up to the end of the period: the tenancy this line is about.
    const latest = [...leases].reverse().find((l) => l.moveIn && l.moveIn <= addDays(end, 15)) ?? null;
    const inPeriod = latest && latest.moveIn! >= start && latest.moveIn! <= addDays(end, 15) ? latest : null;

    if (latest) {
      f.tenant = tenantOf(latest);
      f.facts.push(`${f.tenant.name} moved in ${usDay(latest.moveIn)}${latest.moveOut ? `, moved out ${usDay(latest.moveOut)}` : ''}.`);
    }
    if (!latest || (latest.moveOut && latest.moveOut < start)) {
      flag('vacant', `No one lives in ${unit.name} in Rent Manager${latest?.moveOut ? `: the last tenant moved out ${usDay(latest.moveOut)}` : ''}.`);
    }

    /* ------------------------------------------------ move-ins and transfers */
    if (t.typeCode === 'MI' || t.typeCode === 'T') {
      const label = t.typeCode === 'MI' ? 'move-in' : 'transfer';
      if (!inPeriod && latest?.moveIn && latest.moveIn >= addDays(start, -MOVE_IN_GRACE_DAYS) && latest.moveIn < start) {
        flag('early_move_in', `The move-in was ${usDay(latest.moveIn)}, before this period. Check it was not paid last month.`);
      } else if (!inPeriod) {
        flag('no_move_in', `Rent Manager has no move-in for ${unit.name} between ${usDay(start)} and ${usDay(end)}`
          + `${latest?.moveIn ? `; the last one was ${usDay(latest.moveIn)}` : ''}. A ${label} needs one.`);
      }
      const lease = inPeriod ?? (f.flags.some((x) => x.kind === 'early_move_in') ? latest : null);
      if (lease) {
        const r = moveInRent(loc.rents, lease.tenantId, unit.unitId, lease.moveIn);
        if (r) {
          f.rent = r;
          f.facts.push(`Rent ${money(r.amount)} a month${r.from ? ` from ${usDay(r.from)}` : ''} (${r.types.join(' + ')}).`);
        } else flag('no_rent', `${f.tenant?.name ?? 'The tenant'} has no recurring rent in Rent Manager yet; enter the rent by hand.`);

        // Did they come from another Nova unit? Same tenant record here, or the same name anywhere.
        const me = fold(nameOf.get(`${loc.locationId}|${lease.tenantId}`) ?? '');
        let best: { r: RmLocationRead; l: RmLease; how: string } | null = null;
        for (const r of reads) {
          for (const l of r.moveOuts) {
            if (!l.moveOut || !lease.moveIn) continue;
            if (r.locationId === loc.locationId && l.unitId === unit.unitId) continue;
            const gap = daysBetween(l.moveOut, lease.moveIn);
            if (gap < -15 || gap > TRANSFER_GAP_DAYS) continue;
            const sameRecord = r.locationId === loc.locationId && l.tenantId === lease.tenantId;
            const sameName = me.length > 3 && fold(nameOf.get(`${r.locationId}|${l.tenantId}`) ?? '') === me;
            if (!sameRecord && !sameName) continue;
            const how = sameRecord ? 'the same tenant record' : `the same name (${nameOf.get(`${r.locationId}|${l.tenantId}`)})`;
            if (!best || sameRecord) best = { r, l, how };
          }
        }
        if (best) {
          const p = placeOf.get(`${best.r.locationId}|${best.l.unitId}`);
          const fromWhere = `${best.r.locationName}${p?.property ? ` · ${p.property}` : ''} · ${p?.unit ?? `unit #${best.l.unitId}`}`;
          const toWhere = `${loc.locationName} · ${t.shortName ?? ''} · ${unit.name}`;
          const oldPf = portfolioOf(best.r.locationId, p?.propertyId ?? best.l.propertyId);
          const newPf = portfolioOf(loc.locationId, t.rm.propertyId) ?? t.portfolio;
          const samePortfolio = oldPf && newPf ? oldPf === newPf : best.r.locationId === loc.locationId ? true : null;
          const reason = `Rent Manager shows ${best.how} moving out of ${fromWhere} on ${usDay(best.l.moveOut)}, `
            + `${Math.abs(daysBetween(best.l.moveOut!, lease.moveIn!))} days ${best.l.moveOut! <= lease.moveIn! ? 'before' : 'after'} `
            + `moving into ${toWhere} on ${usDay(lease.moveIn)}.`;
          // Said once, in its own place (the transfer, or the flag that quotes it), never also as a fact.
          f.transfer = { from: fromWhere, moveOut: best.l.moveOut, reason, samePortfolio };
          if (t.typeCode === 'MI') {
            flag('transfer', `This looks like a transfer, not a move-in. ${reason} `
              + (samePortfolio === false ? 'It moved between portfolios, so the owner is still billed as a move-in, but the agent is paid the transfer rate.'
                : 'Within the portfolio the agent is paid the transfer rate and the owner is billed $50.'));
          }
        } else if (t.typeCode === 'T') {
          flag('not_a_transfer', `No move-out from another Nova unit was found for ${f.tenant?.name ?? 'this tenant'} within `
            + `${TRANSFER_GAP_DAYS} days of moving in. Check it is a transfer and not a move-in.`);
        }

        // The charge basis the owner rule asks for.
        if (t.typeCode === 'T' && f.transfer && f.transfer.samePortfolio !== false) {
          f.suggest = { rent: TRANSFER_FLAT, why: 'A transfer within the portfolio bills the owner $50.' };
        } else if (f.rent) {
          f.suggest = { rent: f.rent.amount, why: t.typeCode === 'T'
            ? 'A transfer between portfolios bills the owner as a move-in: 45% of the new rent.'
            : 'The rent the tenant moved in at, from Rent Manager.' };
        }
      }
    }

    /* ------------------------------------------------------------- renewals */
    if (t.typeCode === 'R') {
      if (inPeriod) {
        flag('looks_like_move_in', `${inPeriod.moveIn ? `${f.tenant?.name ?? 'A tenant'} moved in ${usDay(inPeriod.moveIn)}` : 'A move-in'}, `
          + 'in this period: this is a move-in, not a renewal.');
      }
      const lease = latest && (!latest.moveOut || latest.moveOut >= start) ? latest : null;
      if (lease) {
        const terms = loc.terms.filter((x) => x.leaseId === lease.leaseId && x.start)
          .sort((a, b) => String(a.start).localeCompare(String(b.start)));
        // A renewal is any term after the first: the first is the lease signed at the move-in.
        const renewals = terms.filter((x) => lease.moveIn && x.start! > addDays(lease.moveIn, 31));
        const near = renewals.filter((x) => (x.start! >= addDays(start, -60) && x.start! <= addDays(end, 75))
          || (x.created && x.created >= addDays(start, -30) && x.created <= addDays(end, 15)));
        const term = near[near.length - 1] ?? null;
        /* Whether it is too soon is read from the lease itself (owner, Nov 2026: "use the lease
           dates and lease term"): a lease is renewed when its term ends, so the renewed term has
           to start where the term before it ends — not months into it. */
        if (term) {
          f.term = { start: term.start, end: term.end };
          f.facts.push(`Renewed lease term ${usDay(term.start)} to ${usDay(term.end)}${term.created ? `, entered ${usDay(term.created)}` : ''}.`);
          const prev = terms[terms.indexOf(term) - 1];
          if (prev?.end && term.start! < addDays(prev.end, -RENEWAL_EARLY_DAYS)) {
            f.facts.push(`The term before it ran ${usDay(prev.start)} to ${usDay(prev.end)}.`);
            flag('renewal_too_soon', `The renewal starts ${usDay(term.start)}, but the lease term before it runs ${usDay(prev.start)} `
              + `to ${usDay(prev.end)}, with ${Math.max(0, monthsBetween(term.start!, prev.end))} months still to go. `
              + 'A lease is renewed when its term ends.');
          }
        } else {
          const current = [...terms].reverse().find((x) => x.start! <= end && (!x.end || x.end >= start)) ?? terms[terms.length - 1];
          if (current?.end && current.end > addDays(end, RENEWAL_DUE_DAYS)) {
            flag('renewal_too_soon', `The lease term runs ${usDay(current.start)} to ${usDay(current.end)}: a renewal is not due `
              + `until it ends, and Rent Manager has no renewed term around this period.`);
          } else {
            flag('no_renewal', `Rent Manager has no renewed lease term for ${unit.name} around this period`
              + `${current ? `; the latest term runs ${usDay(current.start)} to ${usDay(current.end)}` : ''}.`);
          }
        }
      }
    }

    /* ---------------------------------------- already charged to the owner? */
    /* This tenancy (or, for a renewal, this lease term). A move-in is often billed when the lease
       is signed, days before the keys change hands, so the tenancy's window opens a little early. */
    const since = t.typeCode === 'R' ? (f.term?.start ? addDays(f.term.start, -90) : addDays(start, -120))
      : (f.tenant?.moveIn ? addDays(f.tenant.moveIn, -45) : addDays(start, -120));
    for (const b of loc.backBills.filter((x) => x.unitId === unit.unitId && x.date && x.date >= since)) {
      const bt = billType(b.type);
      const sameType = bt === t.typeCode || (bt !== null && ['MI', 'T'].includes(bt) && ['MI', 'T'].includes(t.typeCode));
      f.backBilled.push({ date: b.date, amount: b.amount, type: b.type || '(no comment)', bill: b.bill, sameType });
    }
    const dupes = f.backBilled.filter((b) => b.sameType);
    if (dupes.length) {
      const b = dupes[dupes.length - 1];
      flag('back_billed', `${unit.name} was already back-billed for ${b.type} on ${usDay(b.date)}, ${money(b.amount)}`
        + `${b.bill ? ` (bill “${b.bill}”)` : ''}${t.typeCode === 'R' ? ', for this lease term' : ', for this tenancy'}.`);
    }
    for (const b of f.backBilled.filter((x) => !x.sameType)) {
      f.facts.push(`Also back-billed ${b.type} on ${usDay(b.date)}, ${money(b.amount)}.`);
    }
    return f;
  });
}

/** What a flag reads as on a line once a person has looked: cleared by an override with a reason. */
export function openFlags(f: Finding | null | undefined, overridden: boolean): Flag[] {
  if (!f || overridden) return [];
  return f.flags;
}
