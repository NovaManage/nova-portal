'use client';

import { useMemo } from 'react';
import { buildViews, type RunSlice, type View, type Col, type InsightHides } from '@/lib/payroll-insights';
import { Hidden } from '@/components/Hidden';
import { Badge, Card, CardHead, Count, DataTable, Empty, Field, Figures, Icon, Pills, PropertyFilter, useSticky, type Column, fmtMoney } from '@/components/ui';
import { usePayrollPick } from '@/components/payroll/usePayrollPick';
import type { Foundation } from '@/lib/property-foundation';

const cell = (v: any, kind: Col['kind']) => {
  /* A figure with no value says so with a dash; a note with nothing to add is left empty rather than
     drawn as a dash that reads like a missing figure ("Billed in total" has no note). */
  if (v === null || v === undefined || v === '') return numeric(kind) ? '—' : '';
  if (kind === 'money') return fmtMoney(Number(v));
  if (kind === 'hours' || kind === 'num') {
    return Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  return String(v);
};
const numeric = (k: Col['kind']) => k === 'money' || k === 'num' || k === 'hours';

/* The views whose rows are one property each (or a unit in one), and the property's short name on a row.
   Only these take the property filter: the rest are by person, department, bill, kind or run, and a
   property filter on them would say nothing true. */
const SHORT_OF: Record<string, (r: Record<string, any>) => string | null> = {
  property: (r) => r.property,
  'commission-property': (r) => r.property,
  'c-property': (r) => r.key,
  // "Short name · unit" (lib/payroll-insights contractorCut).
  'c-unit': (r) => String(r.key ?? '').split(' · ')[0],
};

/**
 * One thing at a time.
 *
 * There is far more here than anybody wants at once, so the page shows exactly
 * one view and keeps the rest a click away. The choice of which runs to look
 * across sits above it, because it changes every number underneath.
 */
export default function InsightsView({ runs, properties, foundation, propertyIds = [], hides = null }: {
  runs: RunSlice[]; properties: any[]; foundation: Foundation; propertyIds?: { short_name: string; property_id: string }[]; hides?: InsightHides | null;
}) {
  const regular = runs.filter((r) => r.runType === 'regular');
  const commission = runs.filter((r) => r.runType === 'commission');

  /* The latest closed run by default: an open one is an estimate on part of a period. */
  /* The filters are remembered for the visit, like every list's (useSticky). A remembered run that is no
     longer on file falls back to the default. */
  const defaultScope = (runs.find((r) => r.status === 'closed') ?? runs[0])?.id ?? 'all';
  const [keptScope, setScope] = useSticky<string>('payroll.insights.scope', defaultScope);
  const scope = keptScope.startsWith('all') || runs.some((r) => r.id === keptScope) ? keptScope : defaultScope;
  const estimate = (r: RunSlice) => r.status !== 'closed';
  const [pick, setPick] = useSticky<string>('payroll.insights.view', 'recovery');
  const [q, setQ] = useSticky('payroll.insights.q', '');

  const chosen = useMemo(() => {
    if (scope === 'all') return runs;
    if (scope === 'all-regular') return regular;
    if (scope === 'all-commission') return commission;
    return runs.filter((r) => r.id === scope);
  }, [scope, runs, regular, commission]);

  const views = useMemo(() => buildViews(chosen, properties, hides), [chosen, properties, hides]);
  const whole: View | undefined = views.find((v) => v.key === pick) ?? views[0];

  /* The shared property filter (owner, Dec 16 2026), on the views by property only. Under a pick the
     view is worked out again from the runs' lines at the properties chosen, by the same buildViews, so
     its totals are those properties' own; with nothing picked every figure is exactly as before. */
  const place = usePayrollPick('payroll.insights', foundation, propertyIds);
  const byProperty = Boolean(whole && SHORT_OF[whole.key]);
  const narrowed = useMemo(() => {
    if (!place.picked || !byProperty) return null;
    const ok = (short: string | null | undefined) => place.matches(short);
    const slices = chosen.map((r) => ({ ...r, result: { ...r.result,
      bills: (r.result?.bills ?? []).filter((b: any) => b.kind !== 'D' || ok(b.shortName)),
      lines: (r.result?.lines ?? []).filter((l: any) => ok(l.shortName)),
      review: (r.result?.review ?? []).filter((x: any) => ok(x.shortName)) } }));
    return buildViews(slices, properties, hides);
  }, [place, byProperty, chosen, properties, hides]);
  const view: View | undefined = (whole && narrowed?.find((v) => v.key === whole.key)) ?? whole;
  const placeRows = useMemo(() => (whole && SHORT_OF[whole.key] ? whole.rows.map((r) => place.idFor(SHORT_OF[whole.key](r))) : []), [whole, place]);

  const groups = useMemo(() => {
    const m = new Map<string, View[]>();
    for (const v of views) m.set(v.group, [...(m.get(v.group) ?? []), v]);
    return [...m.entries()];
  }, [views]);

  const rows = useMemo(() => {
    if (!view) return [];
    if (!q.trim()) return view.rows;
    const needle = q.trim().toLowerCase();
    return view.rows.filter((r) => Object.values(r).some((v) =>
      typeof v === 'string' && v.toLowerCase().includes(needle)));
  }, [view, q]);

  if (!runs.length) {
    return (
      <Card>
        <Empty title="Nothing to look at yet">Open a pay run and load its files, and it will appear here.</Empty>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <div className="n-card-body n-toolbar-form">
          <Field label="Across which runs" htmlFor="insights-scope" className="n-grow">
            <select className="n-select" id="insights-scope" value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="all">Everything on file ({runs.length} runs)</option>
              {regular.length > 0 && (
                <option value="all-regular">
                  Every payroll run ({regular.length})
                </option>
              )}
              {commission.length > 0 && (
                <option value="all-commission">
                  Every commission run ({commission.length})
                </option>
              )}
              <option disabled>──────────</option>
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.runType === 'commission' ? 'Commission' : 'Payroll'}&nbsp;· {r.label}
                  {estimate(r) ? ' — estimate, period in progress' : ''}
                </option>
              ))}
            </select>
          </Field>
          <p className="n-footnote n-m0">
            {chosen.length === 1
              ? (estimate(chosen[0]) ? <Badge tone="warn">Estimate, period in progress: the figures will change</Badge>
                : 'One run. Every figure below came off its bills.')
              : `${chosen.length} runs added together${chosen.some(estimate) ? `, ${chosen.filter(estimate).length} of them an estimate (period in progress)` : ''}.`}
          </p>
        </div>
        {/* What to look at: one group of pills per kind of view. A filter, not an action, so the
            chosen view is the one ink pill across all the groups. */}
        <div className="n-card-body n-ruled n-row n-row-loose">
          {groups.map(([group, items]) => (
            <div key={group} className="n-stack tight">
              <span className="n-label">{group}</span>
              <Pills label={`What to look at: ${group}`} value={view?.key ?? ''} onChange={(k) => { setPick(k); setQ(''); }}
                items={items.map((v) => ({ key: v.key, label: v.title }))} />
            </div>
          ))}
        </div>
      </Card>

      {view && (
        <>
          {view.headline && (
            <Figures label={view.title} items={view.headline.map((h) => ({
              label: h.label, value: h.value === 'Hidden' ? <Hidden /> : h.value, sub: h.note }))} />
          )}

          <Card clip>
            <CardHead title={<>{view.title} <Count n={rows.length} tone="quiet" /></>} sub={<span className="n-measure n-block">{view.blurb}</span>}
              actions={view.rows.length > 12 || byProperty ? (
                <div className="n-row">
                  {view.rows.length > 12 && (
                    <div className="n-search">
                      <Icon name="search" />
                      <input className="n-input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find in this view"
                        aria-label={`Find in ${view.title}`} />
                    </div>
                  )}
                  {byProperty && <PropertyFilter size="md" foundation={foundation} rows={placeRows} value={place.pick} onChange={place.setPick} />}
                </div>
              ) : undefined} />
            {/* The view brings its own totals (worked out with what this person may see); they are
                shown only over the whole view, not over a search. Keyed by the view so a new view
                starts unsorted. */}
            <DataTable<any> key={view.key} stickyKey={`payroll.insights.${view.key}`} caption={view.title}
              rows={rows.map((r, i) => ({ ...r, __i: i }))} rowKey={(r) => String(r.__i)}
              empty={<Empty title={q.trim() ? `Nothing matches “${q.trim()}”` : narrowed ? 'Nothing at the properties chosen' : 'Nothing in the runs chosen'}>{q.trim() ? 'Try fewer letters, or clear the search.' : narrowed ? 'Clear the property filter, or choose more runs above.' : 'Choose more runs above.'}</Empty>}
              totalsLabel={view.totals && !q.trim() && view.columns[0]
                ? () => <span className="n-strong">{view.totals![view.columns[0].key] === undefined ? 'Total' : cell(view.totals![view.columns[0].key], view.columns[0].kind)}</span>
                : undefined}
              columns={view.columns.map((c, ci): Column<any> => ({
                // A view may leave a heading blank (the first column of "What payroll costs…"): every column is named.
                key: c.key, label: c.label || (ci === 0 ? 'Item' : 'Note'),
                kind: c.kind === 'money' ? 'money' : numeric(c.kind) ? 'num' : 'text',
                sortValue: c.hidden ? () => null : (r) => {
                  const v = r[c.key];
                  return numeric(c.kind) && v != null && v !== '' ? Number(v) : v;
                },
                render: (r) => (c.hidden ? <Hidden /> : ci === 0 ? <span className="n-strong">{cell(r[c.key], c.kind)}</span> : cell(r[c.key], c.kind)),
                total: !view.totals || q.trim() || ci === 0 || view.totals[c.key] === undefined ? undefined
                  : <span className="n-strong">{c.hidden ? <Hidden /> : cell(view.totals[c.key], c.kind)}</span>,
              }))} />
          </Card>
        </>
      )}
    </>
  );
}
