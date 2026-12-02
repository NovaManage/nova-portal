import { notFound, redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { setupHref } from '@/components/payroll/setupHref';

export const dynamic = 'force-dynamic';

const SECTIONS = ['properties', 'units', 'trades', 'managers', 'billing', 'rates', 'calendar'];
/* Locations and accounts are one section now (Billing). */
const MERGED: Record<string, string> = { locations: 'billing', accounts: 'billing' };

/** An old address (with its ?tab=): Payroll setup is one page now, and this lands on that section. */
export default async function Moved({ searchParams }: { searchParams: Promise<{ back?: string; tab?: string }> }) {
  if (await refusal(await supabaseServer(), 'payroll.setup', 'view')) notFound();
  const { tab, back } = await searchParams;
  const to = tab ? (MERGED[tab] ?? tab) : '';
  redirect(setupHref(SECTIONS.includes(to) ? to : 'properties', back));
}
