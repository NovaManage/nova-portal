/**
 * Compliance › Violations: each case on a real Rent Manager unit (owner, Dec 29 2026: AppWork refused
 * orders for units written as the letter had them). The address and unit are matched in code first; what
 * code can't settle (a misspelled street, a unit written another way) is asked of AI, which may only pick
 * from Rent Manager's own list. Its pick counts by itself only when the house number and the unit agree with
 * what the letter says (`unitAgrees`); otherwise it is a suggestion a person confirms. A unit a person chose
 * is never changed here.
 */
import { askUnit } from '@/lib/compliance-violations-ai';
import { loadUnits, type UnitPick } from '@/lib/compliance-violations-data';
import { matchUnit, unitAgrees } from '@/lib/compliance-violations-core';

type Db = { from: (t: string) => any; auth?: any };
export type FoundUnit = { unit: UnitPick; how: 'address' | 'ai'; sure: boolean; why: string };
export type Place = { address: string | null; unit: string | null };

/** The unit a place names, or why there is none. `error`: AI could not be asked (the month's cap, say), so ask again later. */
export async function resolveUnit(db: Db, place: Place, units: UnitPick[], opts: { ai: boolean; ref?: { table: string; id: string } }):
  Promise<{ found: FoundUnit | null; why: string; error?: string }> {
  const byCode = matchUnit(place.address, place.unit, units).unit as UnitPick | null;
  if (byCode) return { found: { unit: byCode, how: 'address', sure: true, why: '' }, why: '' };
  if (!place.address?.trim()) return { found: null, why: 'the case has no address' };
  if (!opts.ai) return { found: null, why: '', error: 'not asked' };
  try {
    const a = await askUnit(db as any, place, units, opts.ref);
    if (!a.unit) return { found: null, why: a.why };
    return { found: { unit: a.unit, how: 'ai', sure: a.sure && unitAgrees(place, a.unit, units), why: a.why }, why: a.why };
  } catch (e: any) {
    return { found: null, why: '', error: String(e?.message ?? e).slice(0, 200) };
  }
}

/**
 * Put open cases with no Rent Manager unit on theirs, and name each case's unit as Rent Manager does. Run
 * after a case is filed or its address changes, and every morning for any still without one. A case asked
 * about is not asked about again until someone changes it (its last 'unit' line is newer than its last edit).
 */
export async function settleUnits(db: Db, caseIds: string[] | null, opts: { ai: boolean }): Promise<{ set: number; named: number; open: number; errors: string[] }> {
  const out = { set: 0, named: 0, open: 0, errors: [] as string[] };
  let q = db.from('compliance_vio_cases').select('id, address, unit_name, property_id, rm_location_id, rm_unit_id, unit_ok_at').is('closed_on', null).order('id').limit(1000);
  if (caseIds) q = q.in('id', caseIds);
  const { data: cases, error } = await q;
  if (error) throw new Error(error.message);
  if (!cases?.length) return out;
  const units = await loadUnits(db as any);
  for (const c of cases as any[]) {
    if (c.unit_ok_at) continue; // a person accepted it as it is
    const place = { address: c.address, unit: c.unit_name };
    if (c.rm_unit_id != null) {
      const u = units.find((x) => x.rm_unit_id === c.rm_unit_id && x.rm_location_id === c.rm_location_id);
      // Named another way but the same unit: Rent Manager's name. Named as a different unit: a person decides (the case says so).
      if (u && u.name.trim() !== c.unit_name && (!c.unit_name || unitAgrees(place, u, units))) {
        const { data } = await db.from('compliance_vio_cases').update({ unit_name: u.name.trim() }).eq('id', c.id).eq('rm_unit_id', c.rm_unit_id).select('id');
        out.named += data?.length ?? 0;
      }
      continue;
    }
    const { data: ev } = await db.from('compliance_vio_events').select('kind').eq('case_id', c.id).in('kind', ['unit', 'edit']).order('at', { ascending: false }).limit(1);
    if (ev?.[0]?.kind === 'unit') { out.open++; continue; }
    const r = await resolveUnit(db, place, units, { ai: opts.ai, ref: { table: 'compliance_vio_cases', id: c.id } });
    if (r.error) { out.open++; if (opts.ai) out.errors.push(r.error); continue; }
    const said = [c.address, c.unit_name].filter(Boolean).join(', ');
    if (r.found?.sure) {
      const u = r.found.unit;
      const patch: Record<string, unknown> = { rm_location_id: u.rm_location_id, rm_unit_id: u.rm_unit_id, unit_name: u.name.trim() };
      // The property follows the unit: a case filed under another property would ask AppWork for the unit there.
      if (u.property_id) patch.property_id = u.property_id;
      const { data } = await db.from('compliance_vio_cases').update(patch).eq('id', c.id).is('rm_unit_id', null).select('id');
      if (!data?.length) { out.open++; continue; }
      out.set++;
      await db.from('compliance_vio_events').insert({ case_id: c.id, kind: 'unit',
        text: `Unit set to ${u.name.trim()} in Rent Manager, found ${r.found.how === 'ai' ? 'by AI ' : ''}from “${said}”${patch.property_id && patch.property_id !== c.property_id ? '. The case’s property now follows the unit' : ''}.` });
    } else {
      out.open++;
      await db.from('compliance_vio_events').insert({ case_id: c.id, kind: 'unit',
        text: r.found ? `The Rent Manager unit may be ${r.found.unit.name.trim()}, but “${said}” does not settle it: ${r.found.why}`.slice(0, 600)
          : `No Rent Manager unit found for “${said}”${r.why ? `: ${r.why}` : ''}`.slice(0, 600) });
    }
  }
  return out;
}
