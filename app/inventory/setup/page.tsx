import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadItems, loadProperties, loadRmMap, loadSettings } from '@/lib/inventory-data';
import SetupView from './SetupView';

export const dynamic = 'force-dynamic';

const TABS = ['catalog', 'billing', 'rm', 'places'] as const;

/**
 * Inventory › Setup (plan 3.8): the catalog and its prices, the billing switches, and each location's Rent
 * Manager accounts, typed from that location and confirmed by a person before the first posting; and the
 * places (locations, properties, units) left out of Inventory.
 */
export default async function SetupPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.setup', 'view')) notFound();
  const q = await searchParams;
  const tab = (TABS as readonly string[]).includes(q.tab ?? '') ? (q.tab as typeof TABS[number]) : 'catalog';
  const [items, settings, map, properties, p, { data: customers }, { data: units }, { data: excluded }] = await Promise.all([
    loadItems(sb, { all: true }), loadSettings(sb), loadRmMap(sb), loadProperties(sb), myPermissions(),
    sb.from('inventory_rm_customers').select('property_id, customer_id'),
    sb.from('inventory_units').select('seen_at').is('gone_at', null).order('seen_at', { ascending: false }).limit(1),
    sb.from('inventory_excluded').select('location_id, property_id, unit_id'),
  ]);
  const can = (part: string) => holds(p, part, 'edit');

  return <SetupView tab={tab}
    can={{ catalog: can('inventory.setup.catalog'), billing: can('inventory.setup.general'), rm: can('inventory.setup.rm'), readNow: holds(p, 'inventory.read_now', 'allow') }}
    items={items}
    settings={{ cap: (settings.cap_cents / 100).toFixed(2), autoPost: settings.auto_post, staleDays: settings.stale_days, billingLocation: settings.billing_location }}
    locations={map.map((m) => ({ id: m.location_id, name: m.location_name, customerId: m.customer_id, vendorId: m.vendor_id, bankId: m.bank_id,
      gl: m.gl ?? {}, chargeTypes: m.charge_types ?? {}, confirmedAt: m.confirmed_at }))}
    properties={properties}
    customers={Object.fromEntries((customers ?? []).map((c: any) => [c.property_id, c.customer_id]))}
    excluded={(excluded ?? []) as { location_id: number | null; property_id: string | null; unit_id: string | null }[]}
    lastRead={units?.[0]?.seen_at ?? null} />;
}
