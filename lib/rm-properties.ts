/**
 * Rent Manager is the source of every property in the portal
 * (scripts/sql/2026-11-18-rm-property-source.sql). This reads every location's properties
 * from Rent Manager (GET only, never a write), keeps rm_properties in step, gives each tied
 * portal property Rent Manager's name, and, once every property already in the portal is
 * tied, adds the Rent Manager properties the portal doesn't have yet.
 *
 * Run every morning (/api/cron/rm-properties) and when someone reads the list again on
 * Administration > Properties. Always with the service client: rm_properties is written only
 * here. Rent Manager locations are separate databases, so a property is its location and
 * PropertyID together, never carried from one location to another.
 *
 * Server only.
 */
import { withRm, rmConfigured } from '@/lib/rm-client';
import { syncPlan, detailsPlan, nameKey, type RmProperty, type PortalTop, type DetailsChange } from '@/lib/property-links';

export type SyncResult = { ok: true; read: number; renamed: number; added: number; gone: number;
  waiting: number; untied: number; kept: number; toReview: number; problems: string[] } | { ok: false; error: string };

/** Every row, a page at a time: the API returns at most 1,000 rows per read, and a partial
    list would add properties twice or miss ones Rent Manager no longer has. */
async function allRows(q: () => any): Promise<{ data: any[]; error: any }> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q().range(from, from + 999);
    if (error) return { data: out, error };
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return { data: out, error: null };
  }
}

export async function syncRmProperties(db: any, opts: { patient?: boolean } = {}): Promise<SyncResult> {
  if (!rmConfigured()) return { ok: false, error: 'Rent Manager is not connected (RM_* settings in Vercel).' };
  const now = new Date().toISOString();
  const problems: string[] = [];
  const read: (RmProperty & { billing_name: string | null; owner_name: string | null; unit_count: number | null })[] = [];
  const readLocations: number[] = [];
  try {
    await withRm(async (rm) => {
      const locs = await rm.request('GET', 'Locations', { query: { fields: 'LocationID,Name,FriendlyName' } });
      for (const loc of (Array.isArray(locs.data) ? locs.data : [])) {
        const id = Number(loc.LocationID);
        const where = String(loc.FriendlyName || loc.Name || id);
        try {
          const rows = await rm.getAll('Properties', id, { fields: 'PropertyID,ShortName,Name,BillingName1,PrimaryOwnerID' });
          /* The owner and the units, from this location's own records (owner, Nov 26 2026): the
             owning entity comes from Billing Name 1 or the primary owner, the unit count from its units. */
          const owners = new Map<number, string>();
          const units = new Map<number, number>();
          try {
            for (const o of await rm.getAll('Owners', id, { fields: 'OwnerID,Name' })) owners.set(Number(o.OwnerID), String(o.Name ?? '').trim());
            for (const u of await rm.getAll('Units', id, { fields: 'UnitID,PropertyID' })) {
              units.set(Number(u.PropertyID), (units.get(Number(u.PropertyID)) ?? 0) + 1);
            }
          } catch (e: any) {
            problems.push(`${where}: owners or units could not be read (${String(e?.message ?? e).slice(0, 120)}).`);
          }
          for (const r of rows) {
            read.push({ location_id: id, property_id: Number(r.PropertyID), location_name: where,
              short_name: r.ShortName ? String(r.ShortName).trim() : null,
              name: String(r.Name ?? r.ShortName ?? r.PropertyID).trim(),
              billing_name: r.BillingName1 ? String(r.BillingName1).trim() || null : null,
              owner_name: owners.get(Number(r.PrimaryOwnerID)) || null,
              unit_count: units.size ? units.get(Number(r.PropertyID)) ?? 0 : null });
          }
          readLocations.push(id);
        } catch (e: any) {
          // One location not answering never marks its properties gone: it is left as it was.
          problems.push(`${where} could not be read (${String(e?.message ?? e).slice(0, 120)}).`);
        }
      }
    }, { patient: opts.patient });
  } catch (e: any) {
    return { ok: false, error: `Rent Manager could not be read: ${String(e?.message ?? e).slice(0, 200)}` };
  }

  // Rent Manager's list, as it is now. Whether an entry is a real property is the portal's
  // own mark and is never touched here.
  for (let i = 0; i < read.length; i += 500) {
    const { error } = await db.from('rm_properties').upsert(
      read.slice(i, i + 500).map((r) => ({ ...r, seen_at: now, gone_at: null })), { onConflict: 'location_id,property_id' });
    if (error) return { ok: false, error: `Rent Manager's list was not saved: ${error.message}` };
  }
  let gone = 0;
  if (readLocations.length) {
    const seen = new Set(read.map((r) => `${r.location_id}|${r.property_id}`));
    const { data: had } = await allRows(() => db.from('rm_properties').select('location_id, property_id')
      .in('location_id', readLocations).is('gone_at', null).order('location_id').order('property_id'));
    const missing = (had ?? []).filter((r: any) => !seen.has(`${r.location_id}|${r.property_id}`));
    for (const m of missing) {
      await db.from('rm_properties').update({ gone_at: now })
        .eq('location_id', m.location_id).eq('property_id', m.property_id);
    }
    gone = missing.length;
  }

  const [{ data: rmAll, error: re }, { data: portal, error: pe }] = await Promise.all([
    allRows(() => db.from('rm_properties').select('location_id, property_id, name, short_name, location_name, is_property, gone_at')
      .order('location_id').order('property_id')),
    // Every column, so where each comes from (source, 2027-01-29) is read once the migration is in, and nothing fails before.
    allRows(() => db.from('properties').select('*').order('id')),
  ]);
  if (re || pe) return { ok: false, error: (re ?? pe)!.message };
  const plan = syncPlan((rmAll ?? []) as RmProperty[], (portal ?? []) as PortalTop[]);

  for (const r of plan.renames) {
    const { error } = await db.from('properties').update({ name: r.name }).eq('id', r.id);
    if (error) problems.push(`A property could not take its Rent Manager name (${error.message}).`);
  }
  let added = 0;
  // One at a time, so one that is refused never stops the others.
  for (const r of plan.add) {
    const { error } = await db.from('properties').insert({
      name: r.name, rm_location_id: r.location_id, rm_property_id: r.property_id, in_rent_manager: true });
    if (error) problems.push(`${r.name} (${r.location_name ?? r.location_id}) was not added (${error.message}).`);
    else added++;
  }

  /* Owning entity and unit count: kept in step on every property already reviewed; the others
     wait on Insurance › Setup until someone applies them (owner, Nov 26 2026). */
  const changes = await rmDetailsChanges(db);
  if ('error' in changes) problems.push(changes.error);
  const auto = 'error' in changes ? [] : changes.filter((c) => c.reviewed);
  const applied = auto.length ? await applyRmDetails(db, auto, false) : { applied: 0, problems: [] };
  problems.push(...applied.problems);

  return { ok: true, read: read.length, renamed: plan.renames.length, added, gone,
    waiting: plan.add.length ? 0 : plan.waiting.length, untied: plan.untied,
    kept: applied.applied, toReview: 'error' in changes ? 0 : changes.length - auto.length, problems };
}

/** What Rent Manager would change on each tied property's owning entity and unit count (lib/property-links detailsPlan). */
export async function rmDetailsChanges(db: any): Promise<DetailsChange[] | { error: string }> {
  const [{ data: props, error: e1 }, { data: rm, error: e2 }, { data: ents, error: e3 }] = await Promise.all([
    db.from('properties').select('id, name, entity_id, unit_count, rm_location_id, rm_property_id, rm_synced_at, parent_property_id, active')
      .is('parent_property_id', null).not('rm_property_id', 'is', null).eq('active', true),
    db.from('rm_properties').select('location_id, property_id, billing_name, owner_name, unit_count').is('gone_at', null),
    db.from('entities').select('id, name'),
  ]);
  if (e1 || e2 || e3) return { error: `Rent Manager's owners and units could not be compared (${(e1 ?? e2 ?? e3).message}).` };
  const rmBy = new Map((rm ?? []).map((r: any) => [`${r.location_id}|${r.property_id}`, r]));
  const entBy = new Map((ents ?? []).map((e: any) => [e.id, e.name]));
  return detailsPlan((props ?? []).map((p: any) => ({
    id: p.id, name: p.name, rm_synced_at: p.rm_synced_at, entity_id: p.entity_id,
    entity_name: p.entity_id ? entBy.get(p.entity_id) ?? null : null, unit_count: p.unit_count,
    rm: rmBy.get(`${p.rm_location_id}|${p.rm_property_id}`) ?? null,
  })));
}

/**
 * Applies Rent Manager's owning entity and unit count to the properties given: the entity is found
 * by name (ignoring case and spacing) or added, and the property is marked reviewed, so the morning
 * read keeps it in step from then on. Policy lines already written keep their entity.
 */
export async function applyRmDetails(db: any, changes: DetailsChange[], markReviewed = true) {
  const problems: string[] = [];
  let applied = 0;
  const { data: ents } = await db.from('entities').select('id, name, active');
  const byKey = new Map((ents ?? []).map((e: any) => [nameKey(e.name), e]));
  for (const c of changes) {
    const patch: Record<string, any> = {};
    if (c.entity) {
      let e: any = byKey.get(nameKey(c.entity.to));
      if (!e) {
        const { data: made, error } = await db.from('entities').insert({ name: c.entity.to }).select('id, name, active').single();
        if (error) { problems.push(`${c.name}: the entity ${c.entity.to} could not be added (${error.message}).`); continue; }
        e = made; byKey.set(nameKey(made.name), made);
      } else if (e.active === false) {
        await db.from('entities').update({ active: true }).eq('id', e.id);
      }
      patch.entity_id = e.id;
    }
    if (c.units) patch.unit_count = c.units.to;
    if (markReviewed) patch.rm_synced_at = new Date().toISOString();
    const { error } = await db.from('properties').update(patch).eq('id', c.id);
    if (error) problems.push(`${c.name} could not take Rent Manager's details (${error.message}).`);
    else applied++;
  }
  return { applied, problems };
}
