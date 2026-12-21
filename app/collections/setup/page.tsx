import { SETTING_SECTIONS } from '@/lib/collections-settings-sections';
import { supabaseServer } from '@/lib/supabase/server';
import PropertyLimitNote from '@/components/PropertyLimitNote';
import { isLimited } from '@/lib/permissions/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { loadSettings } from '@/lib/collections-run';
import { unstable_cache } from 'next/cache';
import { rmConfigured, withRm } from '@/lib/rm-client';
import SetupForm from './SetupForm';
import SetupTesting from './SetupTesting';
import SetupImport from './SetupImport';
import LeftOut from './LeftOut';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { exclusionsOf, pickerChoices } from '@/lib/property-foundation';
import { MAILS } from '@/lib/collections-emails';
import { STAGES, stageOf, todayNY, caseDay } from '@/lib/collections';

export const dynamic = 'force-dynamic';

type Loc = { id: number; name: string };
type Prop = { key: string; loc: number; name: string };

/**
 * Location and property names from Rent Manager, read in one session and kept
 * for six hours: they rarely change, and reading them every time made Setup
 * slow. A failed read is not kept, so the next visit tries again.
 */
const rmNames = unstable_cache(async (ids: number[]): Promise<{ locations: Loc[]; properties: Prop[] }> => {
  return withRm(async (rm) => {
    const r = await rm.request('GET', 'Locations', { query: { fields: 'LocationID,Name,FriendlyName' } });
    const locations = (Array.isArray(r.data) ? r.data : []).map((l: any) => ({ id: Number(l.LocationID), name: String(l.FriendlyName || l.Name) }))
      .sort((a: Loc, b: Loc) => a.name.localeCompare(b.name));
    const properties: Prop[] = [];
    for (const loc of ids) {
      for (const p of await rm.getAll('Properties', loc, { fields: 'PropertyID,Name,ShortName,IsActive' })) {
        if (p.IsActive === false) continue;
        properties.push({ key: `${loc}:${Number(p.PropertyID)}`, loc, name: String(p.Name || p.ShortName) });
      }
    }
    return { locations, properties: properties.sort((a, b) => a.name.localeCompare(b.name)) };
  }, { waitMs: 8000 });
}, ['collections-setup-rm-names'], { revalidate: 6 * 3600 });

async function rmLists(ids: number[]) {
  const fallback = { locations: ids.map((id) => ({ id, name: `Location ${id}` })), properties: [] as Prop[] };
  if (!rmConfigured()) return fallback;
  try { return await rmNames([...ids].sort((a, b) => a - b)); } catch { return fallback; }
}

export default async function SetupPage() {
  // Every property's details: not for someone limited to certain properties (permissions part 4).
  if (await isLimited()) return <PropertyLimitNote what="Collections setup" />;
  const sb = await supabaseServer();
  const s = await loadSettings(sb);
  // Rent Manager names are not awaited: the page shows at once and those two fields fill in.
  const rm = rmLists(s.location_ids);
  const [{ data: casePms }, { data: reviewPms }, { data: contacts }, { data: me }, { data: test }, { data: imp }] = await Promise.all([
    /* The PMs Collections has met, as Rent Manager names them (the unit's Property Manager field,
       else the property's manager): never another section's setup. */
    sb.from('collections_cases_seen').select('manager_name').eq('status', 'open').not('manager_name', 'is', null),
    sb.from('collections_reviews').select('manager_name').not('manager_name', 'is', null).order('refreshed_at', { ascending: false }).limit(1000),
    sb.from('collections_pm_contacts').select('*'),
    sb.auth.getUser(),
    sb.from('collections_cases_seen').select('*').eq('is_test', true).eq('status', 'open').limit(1).maybeSingle(),
    sb.from('collections_sheet_import').select('id, tab, row_no, cells, status, note').order('tab').order('row_no'),
  ]);
  const counts: Record<string, number> = {};
  for (const r of imp ?? []) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const testStage = test ? STAGES.find((x) => x.key === stageOf(test, s, caseDay(test, todayNY())))?.label : undefined;
  const p = await myPermissions();
  // What Collections leaves out one property or unit at a time, left out and brought back only here.
  const f = await loadPropertyFoundation(sb);
  const leftOut = exclusionsOf(f, 'collections').map((e) => ({ key: `${e.property_id}|${e.rm_unit_id ?? ''}`, propertyId: e.property_id,
    label: e.label, rmUnitId: e.rm_unit_id, unitName: e.unit_name ?? null }));
  const names = [...new Set([...(casePms ?? []), ...(reviewPms ?? []), ...(contacts ?? [])].map((x: any) => x.manager_name).filter(Boolean))].sort() as string[];
  return (
    <SetupForm s={s} pms={names} contacts={contacts ?? []} edits={Object.keys(SETTING_SECTIONS).filter((k) => holds(p, k, 'edit'))} rm={rm}
        testing={<SetupTesting testTenant={(s as any).test_tenant ?? null} testCase={test ? { id: test.id, name: test.name, stage: testStage } : null}
          mails={MAILS} canEdit={holds(p, 'collections.settings.testing', 'edit')} myEmail={me.user?.email ?? null} />}
        leftOut={<LeftOut rows={leftOut} choices={pickerChoices(f, { topOnly: true, rmOnly: true, module: 'collections' }).map(({ id, label }) => ({ id, label }))} canEdit={holds(p, 'collections.settings.timeline', 'edit') || holds(p, 'insurance.lists.properties', 'edit')} />}
        sheet={<SetupImport counts={counts} rows={(imp ?? []).filter((r: any) => r.status === 'unmatched')} canImport={holds(p, 'collections.review', 'edit') && holds(p, 'collections.import_sheet', 'allow')} />} />
  );
}
