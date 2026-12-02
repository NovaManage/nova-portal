import { notFound, redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal } from '@/lib/permissions/server';
import { setupHref } from '@/components/payroll/setupHref';

export const dynamic = 'force-dynamic';

/** An old address: Payroll setup is one page now, and this lands on its section (owner, Nov 23 2026). */
export default async function Moved({ searchParams }: { searchParams: Promise<{ back?: string }> }) {
  if (await refusal(await supabaseServer(), 'payroll.setup', 'view')) notFound();
  redirect(setupHref('rent-manager', (await searchParams).back));
}
