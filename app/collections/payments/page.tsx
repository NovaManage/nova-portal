import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions } from '@/lib/permissions/server';
import { rmPostingEnabled } from '@/lib/rm-client';
import { monthStart, todayNY, addDays } from '@/lib/collections';
import PaymentsView from './PaymentsView';
import { Page, PageHead } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function PaymentsPage() {
  const sb = await supabaseServer();
  const [{ data: rows }, p, { data: fixed }] = await Promise.all([
    sb.from('collections_alloc_groups').select('*').gte('month', monthStart(addDays(monthStart(todayNY()), -1))).neq('status', 'resolved').order('location_name').order('property_short').order('unit'),
    myPermissions(),
    sb.from('collections_alloc_groups').select('id, month, location_name, payments').eq('status', 'written'),
  ]);
  return (
    <Page template="list">
      <PageHead title="Online payments" lede="Online payments checked every morning for how Rent Manager applied them, and the fix: this month’s rent first, then older rent, then other charges (never Section 8)." />
      <PaymentsView rows={rows ?? []} fixed={fixed ?? []} canEdit={holds(p, 'collections.payments', 'edit') && holds(p, 'collections.fix_payments', 'allow')} postingOn={rmPostingEnabled()} />
    </Page>
  );
}
