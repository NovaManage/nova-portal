import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { rmPostingEnabled } from '@/lib/rm-client';
import { monthStart, todayNY, addDays, isManaged } from '@/lib/collections';
import { readAll } from '@/lib/supabase/read-all';
import { loadPropertyFoundation } from '@/lib/property-foundation-load';
import PaymentsView from './PaymentsView';
import { Page, PageHead } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function PaymentsPage() {
  const sb = await supabaseServer();
  // Every row (Supabase stops at 1,000 whatever is asked): the fixed ones grow month after month.
  const [{ data: rows }, p, { data: fixed }, foundation] = await Promise.all([
    readAll(() => sb.from('collections_alloc_groups').select('*').gte('month', monthStart(addDays(monthStart(todayNY()), -1))).neq('status', 'resolved')
      .order('location_name').order('property_short').order('unit').order('id')),
    myPermissions(),
    readAll(() => sb.from('collections_alloc_groups').select('id, month, location_name, property_id, payments').eq('status', 'written').order('id')),
    loadPropertyFoundation(sb),
  ]);
  // A property no longer managed is out of every Collections list (owner, Dec 15 2026).
  const managed = (r: any) => isManaged(foundation, r.property_id);
  return (
    <Page template="list">
      <PageHead title="Online payments" lede="Online payments checked every morning for how Rent Manager applied them, and the fix: this month’s rent first, then older rent, then other charges (never Section 8)." />
      <PaymentsView rows={rows.filter(managed)} fixed={fixed.filter(managed)} foundation={foundation} canEdit={holds(p, 'collections.payments', 'edit') && holds(p, 'collections.fix_payments', 'allow')} postingOn={rmPostingEnabled()} />
    </Page>
  );
}
