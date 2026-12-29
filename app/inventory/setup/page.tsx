import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadItems, loadRmMap, loadSettings } from '@/lib/inventory-data';
import SetupView from './SetupView';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';

export const dynamic = 'force-dynamic';

/**
 * Inventory › Setup (plan 3.8), on the form template like every other setup page: the catalog and its
 * prices, the billing switches, each location's Rent Manager accounts (picked by name from that location),
 * the properties billed to their own account, and the places Inventory serves.
 */
export default async function SetupPage() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.setup', 'view')) notFound();
  const p = await myPermissions();
  const [items, settings, map, foundation, { data: customers }, { data: units }, { data: excluded }, notBuildings, { data: plan }] = await Promise.all([
    loadItems(sb, { all: true }), loadSettings(sb), loadRmMap(sb),
    // Every property tied to Rent Manager, inactive ones too, so Places shows the whole location (the one property foundation).
    loadPropertyFoundation(sb),
    sb.from('inventory_rm_customers').select('*'),
    sb.from('inventory_units').select('seen_at').is('gone_at', null).order('seen_at', { ascending: false }).limit(1),
    sb.from('inventory_excluded').select('location_id, property_id, unit_id'),
    // Rent Manager entries an admin marked "not a real building" (Administration › Properties): not in the
    // portal, so not in Inventory; named here so a location that seems to be missing properties says why.
    sb.from('rm_properties').select('location_id, location_name, name, short_name').eq('is_property', false).is('gone_at', null).order('name'),
    // The accounts set once for every location (owner, Dec 23 2026).
    sb.from('inventory_rm_plan').select('vendor_name, expense').eq('id', 1).maybeSingle(),
  ]);
  const can = (part: string) => holds(p, part, 'edit');

  return <SetupView
    can={{ catalog: can('inventory.setup.catalog'), billing: can('inventory.setup.general'), rm: can('inventory.setup.rm'), readNow: holds(p, 'inventory.read_now', 'allow') }}
    items={items}
    plan={{ vendorName: plan?.vendor_name ?? null, expense: plan?.expense ?? {} }}
    settings={{ cap: (settings.cap_cents / 100).toFixed(2), autoPost: settings.auto_post, staleDays: settings.stale_days, billingLocation: settings.billing_location }}
    locations={map.map((m) => ({ id: m.location_id, name: m.location_name, customerId: m.customer_id, vendorId: m.vendor_id, bankId: m.bank_id,
      gl: m.gl ?? {}, chargeTypes: m.charge_types ?? {}, labels: m.labels ?? {}, confirmedAt: m.confirmed_at, poUserId: m.po_user_id ?? null }))}
    properties={foundation.properties.filter((n) => n.rmPropertyId != null).map((n) => ({ id: n.id, name: n.name, rm_location_id: n.locationId!, active: n.active }))
      .sort((a, b) => a.name.localeCompare(b.name))}
    customers={(customers ?? []).map((c: any) => ({ propertyId: c.property_id as string, id: c.customer_id as number, name: (c.customer_name ?? null) as string | null }))}
    excluded={(excluded ?? []) as { location_id: number | null; property_id: string | null; unit_id: string | null }[]}
    notBuildings={((notBuildings.data ?? []) as any[]).map((r) => ({ locationId: r.location_id as number,
      locationName: (r.location_name ?? null) as string | null, name: String(r.name ?? r.short_name ?? '') }))}
    lastRead={units?.[0]?.seen_at ?? null} />;
}
