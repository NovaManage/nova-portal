import { requireModule } from '@/lib/access-server';
import { supabaseServer } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * The grant is enforced here as well as in row level security. RLS is what
 * actually protects the data; this only spares someone without payroll access
 * a page of empty panels and an error they cannot act on.
 */
export default async function PayrollLayout({ children }: { children: React.ReactNode }) {
  const sb = await supabaseServer();
  // Opens to anyone who can see any area of Payroll; each page then needs its own area.
  await requireModule(sb, 'payroll');
  // Every payroll page is drawn with the design system: no module scale of its own.
  return <>{children}</>;
}
