import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { holds, myPermissions, refusal } from '@/lib/permissions/server';
import { loadCase, loadIssuers, loadPeople, loadProperties, loadUnits, loadVioSettings } from '@/lib/compliance-violations-data';
import { unitFlag } from '@/lib/compliance-violations-core';
import { appworkWritesOn } from '@/lib/appwork';
import { todayNY } from '@/lib/dates';
import CaseView from './CaseView';

export const dynamic = 'force-dynamic';

/** One case: where it stands and what is next, its items, its AppWork work orders, its letters and what happened. */
export default async function ViolationCase({ params }: { params: Promise<{ id: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'compliance.violations.cases', 'view')) notFound();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const today = todayNY();
  // Row level security decides: a case at a property outside the person's limit reads as no case.
  const c = await loadCase(sb, id, today);
  if (!c) notFound();
  const p = await myPermissions();
  const canEdit = holds(p, 'compliance.violations.cases', 'edit');
  // Rent Manager's units: to say when the case's is wrong, and sent only to someone who can choose it.
  const [units, people, issuers, properties, settings] = await Promise.all([
    loadUnits(sb), loadPeople(sb), loadIssuers(sb), loadProperties(sb, [c.row.property_id]), loadVioSettings(sb),
  ]);
  return (
    <CaseView c={c} today={today} dueSoonDays={settings.due_soon_days} people={people}
      issuers={issuers.filter((i) => i.kind === c.row.kind && (i.active || i.id === c.row.issuer_id))}
      properties={properties} units={canEdit ? units : []} flag={unitFlag(c.row, units)} canEdit={canEdit}
      canOrder={canEdit && holds(p, 'compliance.create_orders', 'allow')} ordersOn={appworkWritesOn()} />
  );
}
