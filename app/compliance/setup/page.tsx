import { supabaseServer } from '@/lib/supabase/server';
import PropertyLimitNote from '@/components/PropertyLimitNote';
import { isLimited } from '@/lib/permissions/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { loadSettingsFor, loadTechFeed, signedIn } from '@/lib/compliance-data';
import { addDays } from '@/lib/compliance-core';
import { todayNY } from '@/lib/dates';
import SetupView from './SetupView';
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
  const [settings, p, { data: runs }, feed] = await Promise.all([
    loadSettingsFor(sb), myPermissions(),
    sb.from('compliance_runs').select('as_of, status, trigger, started_at, finished_at, error, counts').order('started_at', { ascending: false }).limit(10),
    loadTechFeed(sb, addDays(todayNY(), -60)).catch(() => ({ n: [] as string[], r: [] })),
  ]);
  const techs = [...feed.n].sort();
  // Violations and Section 8: its own part of Setup (compliance.settings.violations).
  const vio = holds(p, 'compliance.settings.violations', 'view');
  const [vioSettings, issuers] = vio ? await Promise.all([loadVioSettings(sb), loadIssuers(sb)]) : [null, []];
  return <SetupView settings={settings} canEdit={holds(p, 'compliance.settings', 'edit')} canRefresh={['compliance.today_refresh', 'compliance.refresh', 'compliance.tech_refresh'].some((k) => holds(p, k, 'allow'))} runs={runs ?? []} techs={techs}
    violations={vioSettings ? <ViolationsSetup settings={vioSettings} issuers={issuers} canEdit={holds(p, 'compliance.settings.violations', 'edit')}
      canIssuers={holds(p, 'compliance.violations.cases', 'edit')}
      canConnect={holds(p, 'compliance.settings.violations', 'edit') && holds(p, 'compliance.create_orders', 'allow')} /> : null} />;
}
