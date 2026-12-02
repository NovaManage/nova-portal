import Link from 'next/link';
import { clock12 } from '@/lib/payroll';
import { notFound, redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAll } from '@/lib/permissions/server';
import { fingercheckGet } from '@/lib/fingercheck';
import { periodLabel } from '@/lib/payroll';
import { payReader } from '@/lib/permissions/pay-reader';
import { can, hideTyped, seesAllPay } from '@/lib/permissions/redact';
import { Hidden, WithHidden } from '@/components/Hidden';

import { Alert, Card, CardHead, Count, Empty, Page, PageHead, ServerTable, type ServerRow } from '@/components/ui';
import { backTo } from '@/components/payroll/backTo';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Why are some people paid as one position after punching as another?
 *
 * Read-only and nothing stored: the time cards and the labor allocation are
 * read live from Fingercheck for the period, each time-card row is lined up
 * with its raw punches and its paid-hours row, and what differs between the
 * rows that became the other position and the ones that did not is counted.
 */

const clean = (s: unknown) => String(s ?? '').trim();
const day = (s: unknown) => clean(s).slice(0, 10);
/** "7:42 AM": 12-hour, as everywhere in the portal. */
const hm = (s: unknown) => {
  const m = /T(\d{2}):(\d{2})/.exec(clean(s));
  return m ? clock12(Number(m[1]) * 60 + Number(m[2])) : '';
};
/** A punch's details are a GPS fix; the address says enough, the coordinates are left out. */
const place = (s: unknown) => { const m = /"Address":"([^"]*)"/.exec(clean(s)); return m ? m[1] : clean(s); };
const ATTRS = ['EarningCode', 'IsInPunchEdit', 'IsOutPunchEdit', 'InPunhType', 'OutPunhType', 'InDetails',
  'OutDetails', 'InNote', 'OutNote', 'Notes', 'Job', 'JobPunch', 'HistoryJobIn', 'HistoryJobOut', 'Position',
  'AutoPay', 'RecordType'] as const;

export default async function PositionAudit({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> }) {
  const back = backTo((await searchParams).back);
  const { id } = await params;
  const sb = await supabaseServer();
  // The audit was the admin's; it opens to whoever may view as the reviewer.
  if (await refusalAll(sb, [['payroll.runs', 'view'], ['payroll.view_as_reviewer', 'allow']])) redirect(`/payroll/runs/${id}/exceptions`);

  /* Read for someone who may not read the pay snapshots themselves once the checks above have
     passed — the run's period too, which is readable with one's own session only with all pay.
     What reaches the page is held to what they may see (sixth review): a paid-hours rate needs
     pay rates (and gas pay, on a gas row), and Fingercheck's punch notes are typed by a person,
     so they are "Note hidden" for anyone without all pay. */
  const { db, perms } = await payReader(sb);
  const isGasRow = (r: any) => /^gas$/i.test(clean(r?.EarningCode ?? r?.earningCode ?? r?.Code));
  const rateOf = (ph: any) => (ph == null || !can(perms, 'rates') || (isGasRow(ph) && !can(perms, 'gas')) ? null : ph.Rate ?? null);
    const typed = (v: unknown) => (seesAllPay(perms) || typeof v !== 'string' ? v : hideTyped(v, perms));
  const { data: run } = await db.from('payroll_runs').select('id, payroll_periods(starts_on, ends_on)').eq('id', id).maybeSingle();
  if (!run) notFound();
  const p: any = (run as any).payroll_periods;
  const { data: snap } = await db.from('payroll_fc_snapshots')
    .select('pulled_at, punches:data->raw_punches, paid:data->paid_hours, employees:data->employees')
    .eq('run_id', id).order('pulled_at', { ascending: false }).limit(1).maybeSingle();
  if (!snap) return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: periodLabel(p), href: `/payroll/runs/${id}` }, { label: 'Position audit' }]}
        title={<>Position audit, {periodLabel(p)}</>}
        back={{ href: back?.href ?? `/payroll/runs/${id}?step=review`, label: back?.label ?? 'Back to the run' }} />
      <Empty title="Nothing has been pulled from Fingercheck for this run yet">The audit reads the latest pull. Pull from Fingercheck on the run, then open this again.</Empty>
    </Page>
  );

  const employees = ((snap as any).employees ?? []) as any[];
  const paid = ((snap as any).paid ?? []) as any[];
  const punches = ((snap as any).punches ?? []) as any[];

  // Who to look at: PM and Leasing people, and anyone paid on a position that is not their default.
  const home = new Map(employees.map((e) => [String(e.EmployeeID), e]));
  const ids = new Set<string>();
  for (const e of employees) if (['PM', 'LEASING'].includes(clean(e.CostCenter2).toUpperCase())) ids.add(String(e.EmployeeID));
  for (const x of paid) {
    const def = clean(home.get(String(x.EmployeeID))?.CostCenter2);
    if (clean(x.cc2Code) && def && clean(x.cc2Code) !== def && clean(x.cc2Code).toLowerCase() !== 'contractor') ids.add(String(x.EmployeeID));
  }

  const [tc, alloc] = await Promise.all([
    fingercheckGet('time_cards_audit', 'v1/Reports/GetAllTimeCardsForDateRange', { startDate: p.starts_on, endDate: p.ends_on }),
    fingercheckGet('labor_allocation_audit', 'v1/Employees/GetAllEmployeesLaborAllocation'),
  ]);
  const tcFailed = tc.status !== 200;
  const allocFailed = alloc.status !== 200;
  const cards = (Array.isArray(tc.body) ? tc.body as any[] : []).filter((r) => ids.has(String(r.EmployeeID)))
    .map((c) => ({ ...c, InNote: typed(c.InNote), OutNote: typed(c.OutNote), Notes: typed(c.Notes) }));
  const allocations = (Array.isArray(alloc.body) ? alloc.body as any[] : []).filter((r) => ids.has(String(r.EmployeeID)));

  /* Line each time-card row up with its paid-hours row and its punches. */
  const rows = cards.map((c) => {
    const ph = paid.find((x) => String(x.EmployeeID) === String(c.EmployeeID) && day(x.DateWorked) === day(c.DateWorked)
      // The cards carry no earning code: matched on the day and the actual in and out.
      && clean(x.ActualTimeIn) === clean(c.ActualTimeIn)
      && clean(x.ActualTimeOut) === clean(c.ActualTimeOut));
    const pin = punches.find((x) => String(x.EmployeeID) === String(c.EmployeeID) && clean(x.ActualTime) === clean(c.ActualTimeIn));
    const pout = punches.find((x) => String(x.EmployeeID) === String(c.EmployeeID) && clean(x.ActualTime) === clean(c.ActualTimeOut));
    const tcPos = clean(c.cc2Code || c.CostCenter2);
    const punchPos = clean(pin?.CostCenter2 ?? pout?.CostCenter2);
    return { c, ph, pin, pout, tcPos, punchPos, paidPos: clean(ph?.cc2Code), def: clean(home.get(String(c.EmployeeID))?.CostCenter2),
      moved: Boolean(punchPos && tcPos && punchPos !== tcPos) };
  }).sort((a, b) => clean(a.c.LastFirst).localeCompare(clean(b.c.LastFirst)) || clean(a.c.ActualTimeIn).localeCompare(clean(b.c.ActualTimeIn)));

  /* What differs: each attribute's values on rows that moved position vs rows that did not. */
  const tally = (list: typeof rows, f: (r: any) => unknown) => {
    const m = new Map<string, number>();
    for (const r of list) { const v = clean(f(r)) || '(blank)'; m.set(v, (m.get(v) ?? 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([v, n]) => `${v} ×${n}`).join(', ');
  };
  const moved = rows.filter((r) => r.moved);
  const kept = rows.filter((r) => !r.moved);
  const compare = [
    ...ATTRS.map((a) => ({ attr: a, moved: tally(moved, (r) => /Details/.test(a) ? place(r.c[a]) : r.c[a]),
      kept: tally(kept, (r) => /Details/.test(a) ? place(r.c[a]) : r.c[a]) })),
    // The rate is a pay rate: counted only for someone who may see it.
    ...(can(perms, 'rates') ? [{ attr: 'Paid-hours rate', moved: tally(moved, (r) => rateOf(r.ph)), kept: tally(kept, (r) => rateOf(r.ph)) }] : []),
    { attr: 'Punch entry type', moved: tally(moved, (r) => r.pin?.EntryType), kept: tally(kept, (r) => r.pin?.EntryType) },
    { attr: 'Paid-hours position', moved: tally(moved, (r) => r.paidPos), kept: tally(kept, (r) => r.paidPos) },
  ].filter((x) => x.moved !== x.kept);

  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Payroll', href: '/payroll' }, { label: 'Pay runs', href: '/payroll/runs' }, { label: periodLabel(p), href: `/payroll/runs/${id}` }, { label: 'Position audit' }]} title={<>Position audit, {periodLabel(p)}</>}
        lede={<>Read live from Fingercheck and not stored. Each time-card row next to its punches and its
          paid-hours row, for {ids.size} people: everyone defaulting to PM or Leasing and anyone paid on
          a position that is not their default. Back to the{' '}
          <Link className="n-link" href={`/payroll/runs/${id}/exceptions`}>exceptions</Link>.</>}
        back={{ href: back?.href ?? `/payroll/runs/${id}?step=review`, label: back?.label ?? 'Back to the run' }} />

      {/* When Fingercheck did not answer, the tables that depend on that read are not drawn: an empty
          table would claim a fact ("Nothing differs", "No time-card rows") that was never read. One
          alert says what could not be read and what to do instead. */}
      {(tcFailed || allocFailed) && (
        <Alert tone="warn" title={`Fingercheck did not answer, so ${tcFailed && allocFailed ? 'this audit' : tcFailed ? 'the time cards' : 'the labor allocation'} could not be read.`}>
          {[tcFailed && `Time cards: ${tc.status ? `error ${tc.status}` : 'no answer'}`,
            allocFailed && `${tcFailed ? 'labor' : 'Labor'} allocation: ${alloc.status ? `error ${alloc.status}` : 'no answer'}`].filter(Boolean).join('; ')}.
          {' '}Nothing here is stored, so open this page again in a few minutes to read it again.
        </Alert>
      )}

      {/* The two short tables side by side from 1600px; the row-by-row table below takes the width. */}
      <div className={!tcFailed && !allocFailed ? 'n-pair-wide even' : undefined}>
      {!tcFailed && (
      <Card>
        <CardHead title="What differs" actions={<span className="n-sub">{moved.length} moved&nbsp;· {kept.length} not</span>}
          sub={<>A row &ldquo;moved&rdquo; when the time card&rsquo;s position is not the position on its punches. Only
            fields whose values differ between the two groups are listed. Fingercheck&rsquo;s time cards carry
            edit flags, notes and details, but not who edited them or when.</>} />
        <ServerTable compact cards={false} stickyKey="payroll.audit.differs" caption="What differs"
          empty={<Empty title="Nothing differs">{rows.length ? 'Rows that moved position look like the rest.' : 'No time-card rows were read.'}</Empty>}
          columns={[
            { key: 'attr', label: 'Field', className: 'n-mono' },
            { key: 'moved', label: 'Rows that moved position', show: 'moved_s' },
            { key: 'kept', label: 'Rows that did not', show: 'kept_s' },
          ]}
          rows={compare.map((x): ServerRow => ({ id: x.attr, attr: x.attr, moved: x.moved, kept: x.kept,
            moved_s: <WithHidden text={x.moved} />, kept_s: <WithHidden text={x.kept} /> }))} />
      </Card>
      )}

      {!allocFailed && (
      <Card>
        <CardHead title={<>Labor allocation <Count n={allocations.length} tone="quiet" /></>}
          sub="Fingercheck’s per-person allocation: hours can be split across cost centers by these percentages when pay is built." />
        <ServerTable compact stickyKey="payroll.audit.allocation" caption="Labor allocation"
          empty={<Empty title="No allocations">Nobody among these people has hours split across cost centers.</Empty>}
          columns={[
            { key: 'who', label: 'Employee' },
            { key: 'pct', label: '%', kind: 'num' },
            { key: 'dept', label: 'Department' },
            { key: 'pos', label: 'Position' },
            { key: 'job', label: 'Job' },
          ]}
          rows={allocations.map((a, i): ServerRow => ({ id: String(i),
            who: clean(home.get(String(a.EmployeeID))?.LastFirst) || a.EmployeeID, pct: a.AllocationPercent,
            dept: a.CostCenter1, pos: a.CostCenter2, job: a.Job }))} />
      </Card>
      )}
      </div>

      {!tcFailed && (
      <Card>
        <CardHead title={<>Row by row <Count n={rows.length} tone="quiet" /></>} sub="A row that moved position is tinted." />
        <ServerTable compact cards={false} stickyKey="payroll.audit.rows" caption="Row by row"
          empty={<Empty title="No time-card rows">Fingercheck returned no time cards for these people in this period.</Empty>}
          columns={[
            { key: 'who', label: 'Employee' },
            { key: 'day', label: 'Day', kind: 'date', className: 'n-mono' },
            { key: 'code', label: 'Code' },
            { key: 'hours', label: 'Hours', kind: 'num' },
            { key: 'inout', label: 'In / out', className: 'n-mono', show: 'inout_s' },
            { key: 'punchPos', label: 'Punch pos.' },
            { key: 'tcPos', label: 'Card pos.', show: 'tcPos_s' },
            { key: 'paidPos', label: 'Paid pos.' },
            { key: 'edits', label: 'Edits' },
            { key: 'types', label: 'Punch types' },
            { key: 'job', label: 'Job' },
            { key: 'notes', label: 'Notes / details', show: 'notes_s' },
            { key: 'rate', label: 'Rate', kind: 'num', show: 'rate_s' },
          ]}
          rows={rows.map((r, i): ServerRow => ({ id: String(i), attention: r.moved,
            who: clean(r.c.LastFirst), day: day(r.c.DateWorked), code: r.c.EarningCode, hours: r.c.Hours,
            inout: clean(r.c.ActualTimeIn),
            inout_s: <>{hm(r.c.ActualTimeIn)}–{hm(r.c.ActualTimeOut)}
              {(hm(r.c.TimeIn) !== hm(r.c.ActualTimeIn) || hm(r.c.TimeOut) !== hm(r.c.ActualTimeOut))
                && <div className="n-muted">card {hm(r.c.TimeIn)}–{hm(r.c.TimeOut)}</div>}</>,
            punchPos: r.punchPos || '—', tcPos: r.tcPos, tcPos_s: <strong>{r.tcPos}</strong>, paidPos: r.paidPos || '—',
            edits: [r.c.IsInPunchEdit ? 'in edited' : '', r.c.IsOutPunchEdit ? 'out edited' : ''].filter(Boolean).join(', '),
            types: [clean(r.c.InPunhType), clean(r.c.OutPunhType)].filter(Boolean).join(' / '),
            job: [clean(r.c.Job), clean(r.c.JobPunch)].filter(Boolean).join(' / '),
            notes: [r.c.InNote, r.c.OutNote, r.c.Notes, place(r.c.InDetails), place(r.c.OutDetails)].map(clean).filter(Boolean).join('\u00a0· '),
            notes_s: <WithHidden text={[r.c.InNote, r.c.OutNote, r.c.Notes, place(r.c.InDetails), place(r.c.OutDetails)].map(clean).filter(Boolean).join('\u00a0· ')} />,
            // Sorted on the rate only as this person may see it (rateOf is null when withheld).
            rate: rateOf(r.ph) ?? null,
            /* A rate there is but withheld says Hidden, never blank: blank would read as no rate. */
            rate_s: <>{r.ph?.Rate == null ? '' : rateOf(r.ph) ?? <Hidden />}</>,
          }))} />
      </Card>
      )}
    </Page>
  );
}
