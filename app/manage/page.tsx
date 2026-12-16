import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import PropertyLimitNote from '@/components/PropertyLimitNote';
import { isLimited, refusalAny } from '@/lib/permissions/server';
import { DEFAULTS, milestones, type Settings } from '@/lib/renewal';
import { rmDetailsChanges } from '@/lib/rm-properties';
import { todayNY } from '@/lib/dates';
import SetupView from './SetupView';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import { readAll } from '@/lib/supabase/read-all';

export const dynamic = 'force-dynamic';

/**
 * Insurance › Setup: every insurance setting and list in one place (owner, Nov 26 2026), as each
 * other section has its Setup. Properties (with their buildings and what Rent Manager says of them),
 * groups and entities; carriers, brokers and the other lists policies point at; Our standards and the
 * renewal reminders (moved from Renewals); who new recommendations go to (moved from Recommendations).
 * The page opens for anyone who may see any of its sections, and each section shows only to them.
 */
export default async function Setup() {
  const sb = await supabaseServer();
  if (await refusalAny(sb, [['insurance.lists', 'view'], ['insurance.renewals.standards', 'view'],
    ['insurance.renewals.reminders', 'view'], ['insurance.recommendations.settings', 'view']])) notFound();
  // Every property's details: not for someone limited to certain properties (permissions part 4).
  if (await isLimited()) return <PropertyLimitNote what="Insurance setup" />;

  const [carriers, brokerages, contacts, ptypes, finCos, entities, gl, props, blds, grps,
    cfg, excl, subs, stds, runs, recCfg, policies, links, learning] = await Promise.all([
    sb.from('carriers').select('id, name, active').order('name'),
    sb.from('brokerages').select('id, name, active').order('name'),
    sb.from('broker_contacts')
      .select('id, name, email, phone, extension, brokerage_id, active').order('name'),
    sb.from('policy_types')
      .select('id, code, name, category, sort_order, gl_account_premium, gl_account_finance, active').order('sort_order').order('code'),
    sb.from('finance_companies').select('id, name, active').order('name'),
    sb.from('entities').select('id, name, active').order('name'),
    sb.from('gl_accounts').select('id, number, name, parent, postable, active').eq('active', true).order('number'),
    // Setup edits the properties and the groups themselves (owner, units, ties, members): the editor reads the tables.
    sb.from('properties').select('id, name, entity_id, unit_count, in_rent_manager, parent_property_id, active, rm_property_id, rm_synced_at, source, status').order('name'),
    // Every building, read whole: one read stops at 1,000 rows whatever .limit asks.
    readAll(() => sb.from('buildings').select('id, name, city, unit_count, property_id, part_of_id, note, active').order('name').order('id')),
    sb.from('property_groups')
      .select('id, name, kind, note, property_group_members(properties(id, name, unit_count))')
      .eq('active', true).order('name'),
    sb.from('renewal_settings').select('*').maybeSingle(),
    sb.from('exclusions').select('*').eq('active', true).order('stance').order('name'),
    sb.from('sublimits').select('*').eq('active', true).order('name'),
    sb.from('coverage_standards').select('*').eq('active', true).order('sort').order('name'),
    sb.from('renewal_runs').select('*').order('ran_at', { ascending: false }).limit(5),
    sb.from('rec_settings').select('*').maybeSingle(),
    sb.from('policies_seen').select('id, policy_number, expiration_date, status, is_draft')
      .eq('is_draft', false).not('status', 'in', '("cancelled","rewritten")').gte('expiration_date', todayNY())
      .order('expiration_date').limit(200),
    sb.from('policy_links').select('predecessor_id').neq('kind', 'property_move'),
    // The last look at what the renewals show (Renewals › Our standards; nothing for anyone else).
    sb.from('renewal_learnings').select('*').order('made_at', { ascending: false }).limit(1).maybeSingle(),
  ]);

  const settings: Settings = { ...DEFAULTS, ...(cfg.data ?? {}) };
  // The policies a test reminder can be sent for: those still to renew.
  const renewed = new Set((links.data ?? []).map((l: any) => l.predecessor_id));
  const upcoming = (policies.data ?? []).filter((p: any) => !renewed.has(p.id))
    .map((p: any) => ({ ...p, milestones: milestones(p.expiration_date, settings) }));
  const rmChanges = await rmDetailsChanges(sb);
  // Rent Manager's locations, for a property Insurance adds (the shared foundation's list).
  const { locations } = await loadPropertyFoundation(sb);

  return (
    <SetupView
      properties={props.data ?? []}
      buildings={blds.data ?? []}
      groups={(grps.data ?? []).map((g: any) => ({
        ...g, members: (g.property_group_members ?? []).map((m: any) => m.properties).filter(Boolean),
      }))}
      entities={(entities.data ?? []).filter((e: any) => e.active)}
      listsData={{
        carriers: carriers.data ?? [], brokerages: brokerages.data ?? [], broker_contacts: contacts.data ?? [],
        policy_types: ptypes.data ?? [], finance_companies: finCos.data ?? [], entities: entities.data ?? [],
        gl_accounts: gl.data ?? [],
      }}
      glAccounts={(gl.data ?? []).filter((a: any) => a.postable)}
      settings={settings} rawSettings={cfg.data} runs={runs.data ?? []} upcoming={upcoming}
      policyTypes={(ptypes.data ?? []).filter((t: any) => t.active)}
      standards={stds.data ?? []} exclusions={excl.data ?? []} sublimits={subs.data ?? []}
      learning={learning.data ?? null}
      recSettings={recCfg.data ?? null}
      rmChanges={'error' in rmChanges ? [] : rmChanges}
      rmError={'error' in rmChanges ? rmChanges.error : null}
      locations={locations}
    />
  );
}
