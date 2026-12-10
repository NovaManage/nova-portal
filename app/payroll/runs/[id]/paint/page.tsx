import { notFound } from 'next/navigation';
import { Page, PageHead, Alert, Card, CardBody, CardHead } from '@/components/ui';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { holds, myPermissions, refusalAll } from '@/lib/permissions/server';
import { hideTyped, seesAllPay } from '@/lib/permissions/redact';
import { loadPaint, paintStep, assignList, type PaintView as View } from '@/lib/appwork-paint';
import { backTo } from '@/components/payroll/backTo';
import PaintView from './PaintView';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * The unit paints (owner, Dec 8 2026), part of Step 3 of the run beside the tubs: each paint the
 * painters finished on the make-ready board is paid in this run or left for the next, and billed to
 * its owner at the pay plus the up-charge.
 */
export default async function Paint({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> }) {
  const { id } = await params;
  /* The way back is always Step 3 of the run, where the paints are summed up beside the tubs: the
     run's own link hands it over (?back=), and without one it is built here (owner, Dec 8 2026). */
  const back = { href: backTo((await searchParams).back)?.href ?? `/payroll/runs/${id}?step=tubs`, label: 'Back to Step 3 of the run' };
  const sb = await supabaseServer();
  const refused = await refusalAll(sb, [['payroll.runs', 'view'], ['payroll.runs.tubs', 'view']]);
  if (refused) {
    return (
      <Page template="list">
        <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: 'Unit paints' }]} title="Unit paints" />
        <Card><CardHead title="You can’t see the unit paints" /><CardBody><Alert tone="info">{refused}</Alert></CardBody></Card>
      </Page>
    );
  }
  /* Checked above: the make-ready board's copy (Compliance's tables), the painters and the rates are
     read with the server's own client, and the pay and what was typed are taken out below for anyone
     who does not see all pay. */
  const db = supabaseAdmin() ?? sb;
  const perms = await myPermissions();
  /* Notes not in English yet are translated and kept by someone who may decide the paints; for
     anyone else, looking sends nothing (the tubs' rule). */
  const whole = await loadPaint(db, id, { translate: holds(perms, 'payroll.runs.tubs', 'edit') });
  if (!whole) notFound();
  const step = paintStep(whole);
  const view = redactPaint(whole, perms);
  const canEdit = holds(perms, 'payroll.runs.tubs', 'edit') && !view.closed;
  const canSetup = canEdit && holds(perms, 'payroll.setup', 'edit');
  const people = canSetup ? await assignList(db) : [];
  const period = view.period.label;
  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: period, href: `/payroll/runs/${id}` }, { label: 'Unit paints' }]}
        title={`Unit paints, ${period}`} lede="Part of Step 3 of the run, beside the tubs: each paint the painters finished on the make-ready board is paid in this run or left for the next, and billed to its owner."
        back={back} />
      <PaintView view={JSON.parse(JSON.stringify(view))} step={step} canEdit={canEdit} canSetup={canSetup} people={people} back={back.href} />
    </Page>
  );
}

/**
 * For anyone who does not see all pay: the painters' pay, the rates and the Cost they typed go (shown
 * as Hidden), and what was typed on the task is hidden whole; what owners are billed stays.
 */
function redactPaint(v: View, perms: any): View & { hidden?: { pay: boolean } } {
  if (seesAllPay(perms)) return v;
  return {
    ...v, hidden: { pay: true },
    rates: { pay: { studio: null, '1br': null, '2br': null, '3br': null }, secondCoat: null, upcharge: v.rates.upcharge },
    painters: v.painters.map((p) => ({ ...p, fcNumber: null })),
    totals: { ...v.totals, pay: null as any, byPainter: v.totals.byPainter.map((b) => ({ ...b, pay: null as any, fcNumber: null })) },
    jobs: v.jobs.map((j) => ({
      ...j, cost: null, price: { pay: null, bill: j.price.bill },
      description: j.description ? hideTyped(j.description, perms) : null,
      descriptionEnglish: j.descriptionEnglish ? hideTyped(j.descriptionEnglish, perms) : null,
      notes: j.notes.map((n) => ({ ...n, text: hideTyped(n.text, perms) ?? '', english: n.english ? hideTyped(n.english, perms) : null })),
      decision: j.decision ? { ...j.decision, note: j.decision.note ? hideTyped(j.decision.note, perms) : null } : null,
      flags: j.flags.map((f) => ({ ...f, text: f.plain ?? f.text })),
    })),
  };
}
