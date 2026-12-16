import { supabaseServer } from '@/lib/supabase/server';
import PropertyLimitNote from '@/components/PropertyLimitNote';
import { isLimited } from '@/lib/permissions/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { loadSettingsFor, loadTechFeed, signedIn } from '@/lib/compliance-data';
import { addDays } from '@/lib/compliance-core';
import { todayNY } from '@/lib/dates';
import SetupView, { type PlacePick } from './SetupView';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import ViolationsSetup from '@/components/compliance/ViolationsSetup';
import { loadIssuers, loadVioSettings } from '@/lib/compliance-violations-data';

export const dynamic = 'force-dynamic';

/** The rules Compliance works by, and the last reads of Rent Manager and AppWork. */
export default async function ComplianceSetup() {
  // Every property's details: not for someone limited to certain properties (permissions part 4).
  if (await isLimited()) return <PropertyLimitNote what="Compliance setup" />;
  const sb = await supabaseServer();
  const id = await signedIn(sb);
  // The technicians seen in the last 60 days, for "Leave out of the ranking" — read with the rest.
  const [settings, p, { data: runs }, feed, foundation] = await Promise.all([
    loadSettingsFor(sb), myPermissions(),
    sb.from('compliance_runs').select('as_of, status, trigger, started_at, finished_at, error, counts').order('started_at', { ascending: false }).limit(10),
    loadTechFeed(sb, addDays(todayNY(), -60)).catch(() => ({ n: [] as string[], r: [] })),
    loadPropertyFoundation(sb),
  ]);
  // The managed Rent Manager properties, for "Properties left out" (the move-out read reads only these).
  const places: PlacePick[] = foundation.properties.filter((n) => !n.isPart && n.active && n.locationId != null && n.rmPropertyId != null)
    .map((n) => ({ key: `${n.locationId}:${n.rmPropertyId}`, name: n.name, location: n.locationName ?? `Location ${n.locationId}` }));
  const techs = [...feed.n].sort();
  // Violations and Section 8: its own part of Setup (compliance.settings.violations).
  const vio = holds(p, 'compliance.settings.violations', 'view');
  const [vioSettings, issuers] = vio ? await Promise.all([loadVioSettings(sb), loadIssuers(sb)]) : [null, []];
  return <SetupView settings={settings}
    can={{ moveOuts: holds(p, 'compliance.settings.move_outs', 'edit'), techs: holds(p, 'compliance.settings.technicians', 'edit'),
      violations: holds(p, 'compliance.settings.violations', 'edit') }}
    canRefresh={['compliance.today_refresh', 'compliance.refresh', 'compliance.tech_refresh'].some((k) => holds(p, k, 'allow'))} runs={runs ?? []} techs={techs} places={places}
    violations={vioSettings ? <ViolationsSetup settings={vioSettings} issuers={issuers} canEdit={holds(p, 'compliance.settings.violations', 'edit')}
      canIssuers={holds(p, 'compliance.violations.cases', 'edit')}
      canConnect={holds(p, 'compliance.settings.violations', 'edit') && holds(p, 'compliance.create_orders', 'allow')} /> : null} />;
}
