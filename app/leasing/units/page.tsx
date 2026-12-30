import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, isLimited, myPermissions, refusal } from '@/lib/permissions/server';
import { loadKnowledge, loadLeasingSettings, loadOffers, loadPlaces, loadTurns, loadUnitReads, loadUnitTypes, loadUnits } from '@/lib/leasing-data';
import { loadBrokerChoices } from '@/lib/unit-listing';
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
  // The reserved units' turns on the make-ready board, and the brokers a unit can be shared with (owner, Dec 29 2026).
  const [turns, brokers] = await Promise.all([loadTurns(sb, units.filter((u) => u.status === 'reserved')), loadBrokerChoices(sb)]);
  return (
    <UnitsView turns={turns} brokers={brokers} places={places} knowledge={knowledge} hidden={settings.hidden_property_ids.length} offers={offers} units={units} foundation={foundation} types={types} parkingTypes={settings.parking_types} lastRead={reads[0] ?? null} today={todayNY()} rm={rmConfigured()}
      can={{ edit: holds(p, 'leasing.units.units', 'edit'), types: holds(p, 'leasing.units.units', 'edit') && !limited, read: holds(p, 'leasing.units', 'edit') && holds(p, 'leasing.read_units', 'allow'),
        moveIn: holds(p, 'leasing.units.units', 'edit') && holds(p, 'leasing.move_in_rm', 'allow'),
        release: holds(p, 'leasing.leads.leads', 'edit') && holds(p, 'leasing.reserve_unit', 'allow') }} />
  );
}
