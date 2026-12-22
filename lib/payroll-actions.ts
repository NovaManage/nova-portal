'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { isHiddenText, type GatedTable } from '@/lib/permissions/redact';
import { tableReader } from '@/lib/permissions/pay-reader';

/*
 * Every change here needs Edit on Payroll setup (pay periods: Edit on Pay runs). The
 * database refuses on its own, but an update or delete it refuses returns no error, so
 * asking first is what stops a "Saved." over nothing.
 */
import { inputToRate, GL_ROLES } from '@/lib/payroll';

// The portal's one action answer (lib/actions.ts), passed on for the pages that import it from here.
import type { Result } from '@/lib/actions';
export type { Result };

const fail = (e: any): Result => ({ ok: false, error: e?.message ?? String(e) });
const str = (v: FormDataEntryValue | null) => {
  const s = v === null ? '' : String(v).trim();
  return s === '' ? null : s;
};
/* A note is hidden whole from someone who does not see every pay figure ("Note hidden",
   lib/permissions/redact hideTypedRows). The edit form starts from what they were shown, so a
   note that comes back still holding the marker is the stored one, unseen: it is kept as it is
   rather than saved over with the marker. */
/* A note is capped where it is accepted (1,000 characters): each action that saves one refuses longer. */
const noteLong = (fd: FormData): Result | null => {
  const v = str(fd.get('note'));
  return v && v.length > 1000 ? { ok: false, error: 'That note is too long: keep it under 1,000 characters.' } : null;
};
const noteOf = (fd: FormData): { note?: string | null } => {
  const v = str(fd.get('note'));
  /* The edit form now starts empty over a hidden note and says "Note hidden" beside it, with
     `note_kept`: left empty, the stored note is kept as well. */
  if (isHiddenText(v) || (v === null && fd.get('note_kept') === '1')) return {};
  return { note: v };
};

/*
 * The setup tables hold typed notes, so the database lets someone read them with their own
 * session only if they see all pay (scripts/sql/2026-11-16-permissions-setup-notes.sql) — and an
 * update, a delete or an upsert that cannot read the row silently does nothing. So, after each
 * action's own Edit check, they are written through the reader (the service client for anyone
 * else), and each update and delete is read back to say whether it took.
 */
const writer = async (sb: any, table: GatedTable) => (await tableReader(sb, table)).db;
const NOT_TAKEN: Result = { ok: false, error: 'Nothing was changed: that row is gone, or you may not change it. Refresh the page.' };

/* --------------------------------------------------------------------- rates */

/**
 * Records a new value for a rate from a date forward.
 *
 * There is deliberately no "edit the rate". A run reads the value in force on
 * its own period end, so changing a number in place would silently restate
 * every run that already used it. Correcting a mistake means deleting the row
 * that was wrong, which is offered separately and only while nothing has used it.
 */
export async function savePayrollRate(kindKey: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit')
    // The value of a rate is a field of its own: seeing it is not changing it.
    ?? await refusal(sb, 'payroll.setup.payroll_rates.value', 'edit');
  if (refused) return { ok: false, error: refused };
  { const long = noteLong(fd); if (long) return long; }

  const { data: kind } = await sb.from('payroll_rate_kinds')
    .select('label, unit').eq('key', kindKey).maybeSingle();
  if (!kind) return { ok: false, error: 'No such rate.' };

  const value = inputToRate(String(fd.get('value') ?? ''), kind.unit);
  if (value === null) return { ok: false, error: 'That is not a number.' };
  if (value < 0) return { ok: false, error: 'A rate cannot be negative.' };

  const from = str(fd.get('effective_from'));
  if (!from) return { ok: false, error: 'A date is required — a rate has to start somewhere.' };

  const { data: took, error } = await (await writer(sb, 'payroll_rates')).from('payroll_rates').upsert({
    kind_key: kindKey, value, effective_from: from, ...noteOf(fd),
  }, { onConflict: 'kind_key,effective_from' }).select('id');

  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: `${kind.label} set from ${from}.` };
}

export async function deletePayrollRate(id: string): Promise<Result> {
  const sb = await supabaseServer();
  /* Taking a value away changes what a run reads, as setting one does — and the rates are
     readable with one's own session only with the value field, so without it the row below
     would read as already gone. */
  const refused = await refusal(sb, 'payroll.setup', 'edit')
    ?? await refusal(sb, 'payroll.setup.payroll_rates.value', 'edit');
  if (refused) return { ok: false, error: refused };

  const db = await writer(sb, 'payroll_rates');
  const { data: row } = await db.from('payroll_rates')
    .select('kind_key, effective_from').eq('id', id).maybeSingle();
  if (!row) return { ok: false, error: 'That rate is already gone.' };

  const { count } = await db.from('payroll_rates')
    .select('id', { count: 'exact', head: true }).eq('kind_key', row.kind_key);
  if ((count ?? 0) <= 1) {
    return { ok: false,
      error: 'This is the only value on file for that rate. Add its replacement first — '
           + 'a run with no rate to read cannot be calculated at all.' };
  }

  const { data: took, error } = await db.from('payroll_rates').delete().eq('id', id).select('id');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Removed.' };
}

/** Add a rate the calculation does not know about yet, or retitle one it does. */
export async function savePayrollRateKind(key: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const label = str(fd.get('label'));
  if (!label) return { ok: false, error: 'Give it a name first.' };

  const row = {
    label,
    blurb: str(fd.get('blurb')),
    unit: str(fd.get('unit')) ?? 'percent',
    sort_order: Number(fd.get('sort_order') ?? 99) || 99,
  };

  if (key) {
    const { error } = await sb.from('payroll_rate_kinds').update(row).eq('key', key);
    if (error) return fail(error);
  } else {
    // The key is what the calculation refers to, so it is derived once and then
    // left alone — renaming the label later must not move the ground under it.
    const newKey = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!newKey) return { ok: false, error: 'That name has no letters or numbers in it.' };
    const { error } = await sb.from('payroll_rate_kinds').insert({ key: newKey, ...row });
    if (error) return fail(error);
  }

  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: key ? 'Updated.' : 'Added.' };
}

export async function setRateKindActive(key: string, active: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { error } = await sb.from('payroll_rate_kinds').update({ active }).eq('key', key);
  if (error) return fail(error);
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: active ? 'Restored.' : 'Hidden.' };
}

/* ------------------------------------------------------------------ calendar */

export async function saveRunType(key: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const patch: Record<string, any> = {
    label: str(fd.get('label')),
    blurb: str(fd.get('blurb')),
    process_lag_days: Number(fd.get('process_lag_days') ?? 0) || 0,
  };
  if (!patch.label) return { ok: false, error: 'Give it a name first.' };

  const cadence = str(fd.get('cadence'));
  if (cadence === 'biweekly') patch.period_anchor_end = str(fd.get('period_anchor_end'));
  if (cadence === 'monthly') {
    const d = Number(fd.get('month_start_day') ?? 0);
    if (!(d >= 1 && d <= 28)) {
      return { ok: false,
        error: 'Pick a start day between 1 and 28, so every month has one.' };
    }
    patch.month_start_day = d;
  }

  const { error } = await sb.from('payroll_run_types').update(patch).eq('key', key);
  if (error) return fail(error);
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true,
    message: 'Saved. Periods already on file keep their dates — generate to add new ones.' };
}

/** Fills in any periods missing between two dates. Existing ones are left alone. */
export async function generatePeriods(
  runType: string, fromISO: string, toISO: string,
): Promise<Result> {
  const sb = await supabaseServer();
  // The pay calendar is Payroll setup's own part (owner, Nov 2026), not Pay runs'.
  const refused = await refusal(sb, 'payroll.setup.calendar', 'edit');
  if (refused) return { ok: false, error: refused };
  /* The function is security invoker. The periods are dates only and readable by anyone who may
     see Payroll (since Nov 2026), so it runs with their own session after the Edit check above,
     and what it says it added is read back. */
  const db = sb;
  const count = async () => (await db.from('payroll_periods').select('id', { count: 'exact', head: true })
    .eq('run_type', runType).gte('ends_on', fromISO).lte('starts_on', toISO)).count ?? 0;
  const before = await count();
  const { data, error } = await db.rpc('generate_payroll_periods', {
    p_run_type: runType, p_from: fromISO, p_to: toISO,
  });
  if (error) return fail(error);
  revalidatePath('/payroll/setup', 'layout');
  const n = Number(data ?? 0);
  const added = (await count()) - before;
  if (added < n) {
    return { ok: false, error: `${n} period${n === 1 ? ' was' : 's were'} to be added, but only ${Math.max(0, added)} can be found. Refresh the calendar to see where it stands.` };
  }
  return { ok: true,
    message: n === 0 ? 'Nothing to add — every period in that window already exists.'
                     : `${n} period${n === 1 ? '' : 's'} added.` };
}

/** A holiday moves one period's dates. It does not change the rule. */
export async function savePeriod(id: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  // The pay calendar is Payroll setup's own part (owner, Nov 2026), not Pay runs'.
  const refused = await refusal(sb, 'payroll.setup.calendar', 'edit');
  if (refused) return { ok: false, error: refused };
  { const long = noteLong(fd); if (long) return long; }
  const starts = str(fd.get('starts_on'));
  const ends = str(fd.get('ends_on'));
  const process = str(fd.get('process_on'));
  if (!starts || !ends || !process) return { ok: false, error: 'All three dates are needed.' };
  if (ends < starts) return { ok: false, error: 'The period ends before it starts.' };

  const { data: took, error } = await sb.from('payroll_periods')
    .update({ starts_on: starts, ends_on: ends, process_on: process })
    .eq('id', id).select('id');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  /* The note is kept apart from the dates (payroll_period_notes, all pay only), written through
     the reader after the check above; an empty note removes it, a hidden one is kept as it is. */
  const n = noteOf(fd);
  if ('note' in n) {
    const notes = await writer(sb, 'payroll_period_notes');
    const { error: e2 } = n.note
      ? await notes.from('payroll_period_notes').upsert({ id, note: n.note, updated_at: new Date().toISOString() }).select('id')
      : await notes.from('payroll_period_notes').delete().eq('id', id);
    if (e2) return fail(e2);
    if (n.note) {
      const { data: kept } = await notes.from('payroll_period_notes').select('note').eq('id', id).maybeSingle();
      if (kept?.note !== n.note) return { ok: false, error: 'The dates were saved, but the note wasn’t: you may not change pay period notes.' };
    }
  }
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Period updated.' };
}

export async function deletePeriod(id: string): Promise<Result> {
  const sb = await supabaseServer();
  // The pay calendar is Payroll setup's own part (owner, Nov 2026), not Pay runs'.
  const refused = await refusal(sb, 'payroll.setup.calendar', 'edit');
  if (refused) return { ok: false, error: refused };
  // Its note goes with it (on delete cascade).
  const { data: took, error } = await sb.from('payroll_periods').delete().eq('id', id).select('id');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Period removed.' };
}

/* ----------------------------------------------------------------- locations */

export async function saveLocation(key: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  { const long = noteLong(fd); if (long) return long; }
  const label = str(fd.get('label'));
  if (!label) return { ok: false, error: 'Give it a name first.' };

  const row = {
    label,
    rm_account: str(fd.get('rm_account')),
    ...noteOf(fd),
    sort_order: Number(fd.get('sort_order') ?? 99) || 99,
  };

  const db = await writer(sb, 'payroll_locations');
  if (key) {
    const { data: took, error } = await db.from('payroll_locations').update(row).eq('key', key).select('key');
    if (error) return fail(error);
    if (!took?.length) return NOT_TAKEN;
  } else {
    const newKey = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!newKey) return { ok: false, error: 'That name has no letters or numbers in it.' };
    const { error } = await db.from('payroll_locations').insert({ key: newKey, ...row });
    if (error) return fail(error);
    // A location nothing can be matched to is useless, so it starts with its own
    // name as an alias. Every other spelling is added as it turns up.
    await sb.from('payroll_location_aliases')
      .insert({ alias: label, location_key: newKey, source: 'any' });
  }

  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: key ? 'Updated.' : 'Added.' };
}

export async function setLocationActive(key: string, active: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { data: took, error } = await (await writer(sb, 'payroll_locations')).from('payroll_locations').update({ active }).eq('key', key).select('key');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: active ? 'Restored.' : 'Hidden.' };
}

export async function addLocationAlias(locationKey: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const alias = str(fd.get('alias'));
  if (!alias) return { ok: false, error: 'Type the spelling as the export writes it.' };

  const { error } = await sb.from('payroll_location_aliases')
    .insert({ alias, location_key: locationKey, source: str(fd.get('source')) ?? 'any' });

  if (error) {
    return error.code === '23505'
      ? { ok: false, error: `“${alias}” is already pointing at a location.` }
      : fail(error);
  }
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: `“${alias}” now means that location.` };
}

export async function deleteLocationAlias(id: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { error } = await sb.from('payroll_location_aliases').delete().eq('id', id);
  if (error) return fail(error);
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Removed.' };
}

/* ------------------------------------------------------------- the listing */

import { parseListingRows } from '@/lib/payroll-import';
import { readSheetBytes } from '@/lib/sheet-file';

/**
 * Loads the Payroll Listing and rebuilds everything that hangs off it.
 *
 * This is the one import that defines the world: which codes exist, what Rent
 * Manager calls each unit, which property it belongs to, and — by counting the
 * rows that are actually units — how many units a property has for the payroll
 * allocation. Nothing here is typed in twice.
 *
 * What the listing does not say is kept: which manager looks after a property,
 * and which SBM trade departments cover it.
 */
export async function importPayrollListing(base64: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  let rows;
  try {
    rows = parseListingRows(readSheetBytes(Buffer.from(base64, 'base64')).rows);
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'That file could not be read.' };
  }
  if (!rows.length) return { ok: false, error: 'No rows recognised in that file.' };

  // A code must be unique: it is what every import matches on.
  const seen = new Map<string, number>();
  for (const r of rows) {
    const k = r.code.trim().toLowerCase();
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  const dupes = [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k);
  if (dupes.length) {
    return { ok: false,
      error: `${dupes.length} code${dupes.length === 1 ? ' is' : 's are'} in the listing more `
           + `than once: ${dupes.slice(0, 8).join(', ')}${dupes.length > 8 ? '…' : ''}. `
           + 'Each code has to name one unit, so nothing was imported.' };
  }

  const { data: opt } = await sb.from('payroll_options')
    .select('value').eq('key', 'unit_count_exclude').maybeSingle();
  let notAUnit: RegExp | null = null;
  try { notAUnit = opt?.value ? new RegExp(opt.value, 'i') : null; } catch { notAUnit = null; }

  // Properties, entirely derived.
  type P = { units: number; loc: string | null; pf: string | null; rmp: string | null };
  const props = new Map<string, P>();
  for (const r of rows) {
    if (!r.shortName) continue;
    const p = props.get(r.shortName)
      ?? { units: 0, loc: r.listingLocation, pf: r.portfolio, rmp: r.rmProperty };
    if (!notAUnit || !notAUnit.test(r.code)) p.units += 1;
    p.loc = p.loc ?? r.listingLocation;
    p.pf = p.pf ?? r.portfolio;
    p.rmp = p.rmp ?? r.rmProperty;
    props.set(r.shortName, p);
  }

  // A property hidden by hand (Garden Street) stays hidden when the listing still carries it.
  const propDb = await writer(sb, 'payroll_properties');
  const unitDb = await writer(sb, 'payroll_units');
  const { data: hidden } = await propDb.from('payroll_properties').select('short_name').eq('active', false);
  const keepHidden = new Set((hidden ?? []).map((h: any) => h.short_name));
  const { error: pErr } = await propDb.from('payroll_properties').upsert(
    [...props.entries()].map(([short_name, p], i) => ({
      short_name, units: p.units, listing_location: p.loc,
      portfolio: p.pf, rm_property: p.rmp, active: !keepHidden.has(short_name), sort_order: i * 10,
    })), { onConflict: 'short_name' });
  if (pErr) return fail(pErr);

  // Units, in batches so one very large listing does not time out.
  const payload = rows.map((r) => ({
    code: r.code, rm_unit: r.rmUnit, short_name: r.shortName,
    street: r.street, city: r.city, state: r.state, zip: r.zip,
    listing_location: r.listingLocation, portfolio: r.portfolio,
    building: r.building, rm_property: r.rmProperty,
    source_sheet: 'Payroll Listing', active: true,
  }));
  for (let i = 0; i < payload.length; i += 500) {
    const { data: took, error } = await unitDb.from('payroll_units')
      .upsert(payload.slice(i, i + 500), { onConflict: 'code_norm' }).select('id');
    if (error) return fail(error);
    if ((took ?? []).length !== payload.slice(i, i + 500).length) return NOT_TAKEN;
  }

  // A code that has gone from the listing should stop resolving.
  const codes = new Set(rows.map((r) => r.code.trim().toLowerCase()));
  /* Read in pages: there are over two thousand codes and a plain select stops at a
     thousand, so half the list was never looked at. A code added by hand is not the
     listing's to retire. */
  const existing: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await unitDb.from('payroll_units').select('id, code_norm, active, origin')
      .order('id').range(from, from + 999);
    if (error) return fail(error);
    existing.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  const gone = existing.filter((u: any) => u.active && u.origin !== 'manual' && !codes.has(u.code_norm));
  for (let i = 0; i < gone.length; i += 200) {
    const { error } = await unitDb.from('payroll_units').update({ active: false })
      .in('id', gone.slice(i, i + 200).map((u: any) => u.id));
    if (error) return fail(error);
  }

  // Any Location the listing uses that nobody has mapped to a billing location.
  const { data: known } = await sb.from('payroll_listing_locations').select('listing_label');
  const mapped = new Set((known ?? []).map((k: any) => k.listing_label));
  const unknown = [...new Set(rows.map((r) => r.listingLocation).filter(Boolean))]
    .filter((l) => !mapped.has(l as string));

  revalidatePath('/payroll/setup', 'layout');
  revalidatePath('/payroll');
  const bits = [`${rows.length} codes`, `${props.size} properties`];
  if (gone.length) bits.push(`${gone.length} retired`);
  if (unknown.length) {
    bits.push(`${unknown.length} location${unknown.length === 1 ? '' : 's'} not mapped to a bill: `
      + unknown.join(', '));
  }
  return { ok: true, message: `Listing loaded — ${bits.join(', ')}.` };
}

/* --------------------------------------------------------------- settings */

export async function saveListingLocation(label: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { error } = await sb.from('payroll_listing_locations').upsert({
    listing_label: label,
    payroll_location: str(fd.get('payroll_location')),
    commission_location: str(fd.get('commission_location')),
    sort_order: Number(fd.get('sort_order') ?? 99) || 99,
  }, { onConflict: 'listing_label' });
  if (error) return fail(error);
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Saved.' };
}

/** Which manager looks after a property, and which trades cover it. */
export async function savePropertySetting(shortName: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  { const long = noteLong(fd); if (long) return long; }
  const { data: took, error } = await (await writer(sb, 'payroll_properties')).from('payroll_properties').update({
    manager_name: str(fd.get('manager_name')),
    maintenance_dept: str(fd.get('maintenance_dept')),
    janitor_dept: str(fd.get('janitor_dept')),
    security_dept: str(fd.get('security_dept')),
    add_maintenance_dept: str(fd.get('add_maintenance_dept')),
    ...noteOf(fd),
  }).eq('short_name', shortName).select('short_name');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Saved.' };
}

export async function saveOption(key: string, value: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { error } = await sb.from('payroll_options').update({ value }).eq('key', key);
  if (error) return fail(error);
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Saved. Re-import the listing to apply it.' };
}

/* ----------------------------------------------------- manager assignments */

export async function saveManagerAssignment(
  id: string | null, fd: FormData,
): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  { const long = noteLong(fd); if (long) return long; }
  const row = {
    short_name: str(fd.get('short_name')),
    manager_name: str(fd.get('manager_name')),
    units: Number(fd.get('units') ?? 0) || 0,
    ...noteOf(fd),
  };
  if (!row.short_name) return { ok: false, error: 'Pick a property.' };
  if (!row.manager_name) return { ok: false, error: 'Name the manager.' };
  if (row.units <= 0) return { ok: false, error: 'Units have to be more than zero.' };

  const db = await writer(sb, 'payroll_manager_assignments');
  const { data: took, error } = id
    ? await db.from('payroll_manager_assignments').update(row).eq('id', id).select('id')
    : await db.from('payroll_manager_assignments').insert(row).select('id');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: id ? 'Updated.' : 'Added.' };
}

export async function deleteManagerAssignment(id: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { data: took, error } = await (await writer(sb, 'payroll_manager_assignments')).from('payroll_manager_assignments').delete().eq('id', id).select('id');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Removed.' };
}

/* ------------------------------------------------------- units: add / edit */

export async function saveUnit(id: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  { const long = noteLong(fd); if (long) return long; }
  const code = str(fd.get('code'));
  if (!code) return { ok: false, error: 'A Fingercheck code is required — it is the key.' };

  const row: Record<string, any> = {
    code,
    rm_unit: str(fd.get('rm_unit')) ?? code,
    short_name: str(fd.get('short_name')),
    building: str(fd.get('building')),
    ...noteOf(fd),
    // The listing cannot tell a general job from an apartment, so this is set here and kept.
    is_property: fd.get('is_property') === 'on',
    is_office: fd.get('is_office') === 'on',
  };
  // Something added here is not the listing's to retire.
  if (!id) row.origin = 'manual';

  const db = await writer(sb, 'payroll_units');
  const { data: took, error } = id
    ? await db.from('payroll_units').update(row).eq('id', id).select('id')
    : await db.from('payroll_units').insert(row).select('id');
  if (error) {
    return error.code === '23505'
      ? { ok: false, error: `Code “${code}” already exists. Edit that row instead.` }
      : fail(error);
  }
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: id ? 'Updated.' : 'Added.' };
}

export async function setUnitActive(id: string, active: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { data: took, error } = await (await writer(sb, 'payroll_units')).from('payroll_units').update({ active }).eq('id', id).select('id');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: active ? 'Restored.' : 'Retired.' };
}

export async function deleteUnit(id: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { data: took, error } = await (await writer(sb, 'payroll_units')).from('payroll_units').delete().eq('id', id).select('id');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Deleted.' };
}

/* -------------------------------------------------- properties: add / edit */

/**
 * Changes a payroll property's departments and note. Rent Manager is the source of every property
 * (owner, Nov 2026; PAY-02): a payroll property, its name, units, portfolio and Rent Manager
 * property come only from the listing import (importPayrollListing), so nothing here adds one from
 * typed words, and an edit never takes those from the form.
 */
export async function saveProperty(shortName: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  if (!shortName) {
    return { ok: false, error: 'A property can’t be added here: properties come from the Rent Manager listing. '
      + 'Bring in the listing on Properties & codes, and it adds any property Rent Manager has.' };
  }
  { const long = noteLong(fd); if (long) return long; }

  const known = (v: string | null) => (v && /^SP /i.test(v) ? v : v);
  /* A second maintenance department is there to name someone else who also
     covers the property. Naming the same department twice would spread its
     cost over the property twice. */
  const maint = str(fd.get('maintenance_dept'));
  const addMaint = str(fd.get('add_maintenance_dept'));
  if (maint && addMaint && maint === addMaint) {
    return { ok: false,
      error: `Additional maintenance cannot be ${maint} as well — that is already the `
           + 'maintenance department, and its cost would be counted twice. Leave it empty '
           + 'unless a second department covers this property.' };
  }
  // Only what is set here: the name, portfolio and Rent Manager property stay as the import wrote them.
  const row: Record<string, any> = {
    ...(fd.has('units') ? { units: fd.get('units') === '' ? null : Number(fd.get('units')) } : {}),
    ...(fd.has('listing_location') ? { listing_location: str(fd.get('listing_location')) } : {}),
    maintenance_dept: known(str(fd.get('maintenance_dept'))),
    janitor_dept: known(str(fd.get('janitor_dept'))),
    security_dept: known(str(fd.get('security_dept'))),
    add_maintenance_dept: known(str(fd.get('add_maintenance_dept'))),
    ...noteOf(fd),
  };

  const db = await writer(sb, 'payroll_properties');
  const { data: took, error } = await db.from('payroll_properties').update(row).eq('short_name', shortName).select('short_name');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Saved.' };
}

export async function setPropertyActive(shortName: string, active: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { data: took, error } = await (await writer(sb, 'payroll_properties')).from('payroll_properties').update({ active }).eq('short_name', shortName).select('short_name');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: active ? 'Restored.' : 'Hidden.' };
}

export async function deleteProperty(shortName: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { count } = await (await writer(sb, 'payroll_units')).from('payroll_units')
    .select('id', { count: 'exact', head: true }).eq('short_name', shortName);
  if (count) {
    return { ok: false,
      error: `${count} code${count === 1 ? '' : 's'} still point at ${shortName}. Hide it `
           + 'instead, or move those codes first.' };
  }
  const { data: took, error } = await (await writer(sb, 'payroll_properties')).from('payroll_properties').delete().eq('short_name', shortName).select('short_name');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Deleted.' };
}

export async function deleteLocation(key: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { count } = await sb.from('payroll_listing_locations')
    .select('listing_label', { count: 'exact', head: true })
    .or(`payroll_location.eq.${key},commission_location.eq.${key}`);
  if (count) {
    return { ok: false,
      error: `${count} listing location${count === 1 ? '' : 's'} still bill to this block. `
           + 'Point them elsewhere first, or hide it instead.' };
  }
  const { data: took, error } = await (await writer(sb, 'payroll_locations')).from('payroll_locations').delete().eq('key', key).select('key');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Deleted.' };
}

/* ------------------------------------------------- departments (the trades) */

/**
 * A department is a group of people Fingercheck pays together. Three kinds
 * matter here: the ones a whole portfolio's payroll lands in, the trades whose
 * cost is spread over the properties they cover, and the managers' own.
 */
export async function saveDepartment(code: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const newCode = str(fd.get('code'));
  if (!newCode) return { ok: false, error: 'A department code is required.' };

  const row: Record<string, any> = {
    code: newCode,
    description: str(fd.get('description')),
    wc_type: str(fd.get('wc_type')),
    bill_group: str(fd.get('bill_group')),
    is_sbm_trade: fd.get('is_sbm_trade') === 'on',
    sort_order: fd.get('sort_order') ? Number(fd.get('sort_order')) : 0,
  };

  const { error } = code
    ? await sb.from('payroll_departments').update(row).eq('code', code)
    : await sb.from('payroll_departments').insert(row);
  if (error) {
    return error.code === '23505'
      ? { ok: false, error: `“${newCode}” already exists.` }
      : fail(error);
  }
  /* Renaming one has to carry the properties that point at it, or they would
     quietly stop being covered. */
  if (code && code !== newCode) {
    for (const col of ['maintenance_dept', 'janitor_dept', 'security_dept',
      'add_maintenance_dept']) {
      const { error: e } = await (await writer(sb, 'payroll_properties')).from('payroll_properties').update({ [col]: newCode }).eq(col, code);
      if (e) return fail(e);
    }
  }
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: code ? 'Saved.' : 'Added.' };
}

export async function setDepartmentActive(code: string, active: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { error } = await sb.from('payroll_departments').update({ active }).eq('code', code);
  if (error) return fail(error);
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: active ? 'Restored.' : 'Hidden.' };
}

export async function deleteDepartment(code: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { data: users } = await (await writer(sb, 'payroll_properties')).from('payroll_properties')
    .select('short_name')
    .or(`maintenance_dept.eq.${code},janitor_dept.eq.${code},security_dept.eq.${code},`
      + `add_maintenance_dept.eq.${code}`);
  if (users?.length) {
    const names = users.map((u: any) => u.short_name).slice(0, 5).join(', ');
    return { ok: false,
      error: `${users.length} propert${users.length === 1 ? 'y' : 'ies'} still name ${code} `
           + `(${names}${users.length > 5 ? '…' : ''}). Take it off those first, or hide it.` };
  }
  const { error } = await sb.from('payroll_departments').delete().eq('code', code);
  if (error) return fail(error);
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Deleted.' };
}

/* ------------------------------------------- accounts: general ledger, invoices */


/** The account a kind of line posts to. One account per role. */
export async function saveGlAccount(role: string, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const code = str(fd.get('code'));
  if (!code) return { ok: false, error: 'An account number is required.' };
  if (!GL_ROLES.some((r) => r.role === role)) {
    return { ok: false, error: 'That is not a kind of line the calculation posts.' };
  }

  const row = {
    role, code, label: str(fd.get('label')) ?? code,
    used_for: str(fd.get('used_for')), active: true,
  };
  const { data: existing } = await sb.from('payroll_gl_accounts')
    .select('id').eq('role', role).maybeSingle();

  const { error } = existing
    ? await sb.from('payroll_gl_accounts').update(row).eq('id', existing.id)
    : await sb.from('payroll_gl_accounts').insert(row);
  if (error) return fail(error);

  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Saved. Runs re-read it the next time they are opened.' };
}

/** Where a group of properties is invoiced, and under what charge codes. */
export async function saveInvoiceTarget(id: string | null, fd: FormData): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  { const long = noteLong(fd); if (long) return long; }
  const label = str(fd.get('label'));
  const prefix = str(fd.get('charge_prefix'));
  if (!label) return { ok: false, error: 'Name it, so the run can say which one is wrong.' };
  if (!prefix) return { ok: false, error: 'A charge prefix is required.' };

  const names = String(fd.get('short_names') ?? '')
    .split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const catchAll = fd.get('catch_all') === 'on';

  if (!names.length && !catchAll) {
    return { ok: false,
      error: 'Either name the properties this covers, or mark it as taking the rest of its '
           + 'bill. As it stands nothing would be invoiced.' };
  }

  const row: Record<string, any> = {
    run_type: str(fd.get('run_type')) ?? 'regular',
    account_number: str(fd.get('account_number')),
    charge_prefix: prefix,
    label,
    short_names: names,
    source_group: str(fd.get('source_group')),
    catch_all: catchAll,
    ...noteOf(fd),
    sort_order: fd.get('sort_order') ? Number(fd.get('sort_order')) : 99,
  };

  const db = await writer(sb, 'payroll_invoice_targets');
  const { data: took, error } = id
    ? await db.from('payroll_invoice_targets').update(row).eq('id', id).select('id')
    : await db.from('payroll_invoice_targets').insert(row).select('id');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;

  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: id ? 'Saved.' : 'Added.' };
}

export async function setInvoiceTargetActive(id: string, active: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { data: took, error } = await (await writer(sb, 'payroll_invoice_targets')).from('payroll_invoice_targets').update({ active }).eq('id', id).select('id');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: active ? 'Restored.' : 'Hidden.' };
}

export async function deleteInvoiceTarget(id: string): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { data: took, error } = await (await writer(sb, 'payroll_invoice_targets')).from('payroll_invoice_targets').delete().eq('id', id).select('id');
  if (error) return fail(error);
  if (!took?.length) return NOT_TAKEN;
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: 'Deleted.' };
}

/** The Rent Manager account every payroll invoice posts to. */
export async function setInvoiceAccountForAll(
  runType: string, account: string,
): Promise<Result> {
  const sb = await supabaseServer();
  const refused = await refusal(sb, 'payroll.setup', 'edit');
  if (refused) return { ok: false, error: refused };
  const { error } = await (await writer(sb, 'payroll_invoice_targets')).from('payroll_invoice_targets')
    .update({ account_number: account.trim() || null }).eq('run_type', runType);
  if (error) return fail(error);
  revalidatePath('/payroll/setup', 'layout');
  return { ok: true, message: `Every ${runType} invoice now posts to ${account.trim()}.` };
}
