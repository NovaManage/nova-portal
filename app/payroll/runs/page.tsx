import { supabaseServer } from '@/lib/supabase/server';
import { myPermissions } from '@/lib/permissions/server';
import { redactRunRow } from '@/lib/permissions/redact';
import { PART_LEDE, runsPart } from '@/lib/payroll-part';
import RunList from './RunList';

export const dynamic = 'force-dynamic';

export default async function Runs() {
  const sb = await supabaseServer();
  // Someone limited to certain properties: the runs' dates and state, each opening to their part.
  const part = await runsPart(sb);
  const types = () => sb.from('payroll_run_types').select('*').eq('active', true).order('sort_order');
  if (part) return <RunList runs={part} types={(await types()).data ?? []} periods={[]} lede={PART_LEDE} />;
  /* The periods are dates only, readable by anyone who may see Payroll; their typed notes are in
     payroll_period_notes, which this page doesn't read. The run's own note is hidden below. */
  const perms = await myPermissions(sb);
  const db = sb;
  const [runs, typesR, periods] = await Promise.all([
    db.from('payroll_runs').select('*, payroll_periods(*)').order('created_at', { ascending: false }),
    types(),
    db.from('payroll_periods').select('*').order('ends_on', { ascending: false }).limit(60),
  ]);

  return (
      <RunList runs={(runs.data ?? []).map((r: any) => redactRunRow(r, perms))} types={typesR.data ?? []}
        periods={periods.data ?? []}
        /* A list that could not be read says so, rather than "No runs here" (Dec 2026). */
        readError={runs.error ? 'The runs could not be read just now. Refresh the page; if it keeps happening, tell whoever looks after the portal.' : null} />
  );
}
