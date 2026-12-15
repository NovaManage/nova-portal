import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, isLimited, myPermissions, refusal } from '@/lib/permissions/server';
import { loadKnowledge, loadLeasingSettings, loadOffers, loadPlaces, loadUnitReads, loadUnitTypes, loadUnits } from '@/lib/leasing-data';
import { rmConfigured } from '@/lib/rm-client';
import { todayNY } from '@/lib/dates';
import UnitsView from './UnitsView';

export const dynamic = 'force-dynamic';

/** Every unit Rent Manager lists at the person's properties: what can be offered, and what the team knows about it. */
export default async function LeasingUnits() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'leasing.units', 'view')) notFound();
  const [p, { units, foundation }, reads, settings, types, limited, offers, places, knowledge] = await Promise.all([myPermissions(), loadUnits(sb), loadUnitReads(sb, 1),
    loadLeasingSettings(sb), loadUnitTypes(sb), isLimited(sb), loadOffers(sb, todayNY()), loadPlaces(sb), loadKnowledge(sb)]);
  return (
    <UnitsView places={places} knowledge={knowledge} hidden={settings.hidden_property_ids.length} offers={offers} units={units} foundation={foundation} types={types} parkingTypes={settings.parking_types} lastRead={reads[0] ?? null} today={todayNY()} rm={rmConfigured()}
      can={{ edit: holds(p, 'leasing.units.units', 'edit'), types: holds(p, 'leasing.units.units', 'edit') && !limited, read: holds(p, 'leasing.units', 'edit') && holds(p, 'leasing.read_units', 'allow') }} />
  );
}
