'use client';

import { useMemo, useState } from 'react';
import { setCountsUnder, setPropertyStatus } from '@/lib/property-link-actions';
import { PROPERTY_STATUSES, STATUS_LABEL, type PropertyStatus } from '@/lib/property-foundation';
import { useRun } from '@/lib/useRun';
import { Card, CardBody, CardHead, Confirm, DataTable, Empty, Joined, Pills, Toolbar, useSticky, type Column } from '@/components/ui';

export type ManagedRow = { id: string; name: string; where: string; locationId: number | null; parts: number; status: PropertyStatus;
  /** The property this one counts under (same location), or null. */
  countsUnder: string | null };
type View = PropertyStatus | 'all';

/** What each status does, in the words the confirmation uses. */
const MEANS: Record<PropertyStatus, string> = {
  managed: 'will show in every module again',
  insurance_only: 'will show only in Insurance: every other module leaves it out of its lists, filters, counts, runs and emails',
  not_managed: 'will be left out of every list, filter, count, run and email in every module',
};

/**
 * Each Rent Manager property's status (owner, Dec 15 2026): Managed, Insurance only (Nova insures it but doesn't
 * manage it) or No longer managed. Its records stay whatever it is, and changing it back brings them back. A
 * property can also count under another in its own location (a basement Rent Manager keeps as its own
 * property), set by someone who manages permissions. Status needs Edit on the property list.
 */
export default function ManagedList({ rows, canEdit, canTies, locations }: { rows: ManagedRow[]; canEdit: boolean;
  /** May say a property counts under another (manages permissions). */
  canTies: boolean;
  /** Every location Rent Manager has, as the morning read found them (never a list kept here). */
  locations: string[] }) {
  const { run, busy } = useRun();
  const [ask, setAsk] = useState<{ r: ManagedRow; to: PropertyStatus } | null>(null);
  const counts = useMemo(() => {
    const c = { managed: 0, insurance_only: 0, not_managed: 0, all: rows.length } as Record<View, number>;
    for (const r of rows) c[r.status]++;
    return c;
  }, [rows]);
  const [view, setView] = useSticky<View>('props.status.view', 'all');
  // Each location, with how many of its properties Nova still manages, so a location left entirely shows.
  const byLocation = useMemo(() => locations.map((l) => {
    const here = rows.filter((r) => r.where === l);
    return { l, managed: here.filter((r) => r.status === 'managed').length, total: here.length };
  }), [locations, rows]);
  const shown = rows.filter((r) => view === 'all' || r.status === view);
  const nameOf = useMemo(() => new Map(rows.map((r) => [r.id, r.name])), [rows]);

  const choose = (r: ManagedRow, to: PropertyStatus) => (to === 'managed' ? run(() => setPropertyStatus(r.id, to)) : setAsk({ r, to }));

  const columns: Column<ManagedRow>[] = [
    { key: 'name', label: 'Property', render: (r) => <><span className="n-strong">{r.name}</span>
      {r.parts > 0 && <span className="n-sub">{r.parts} part{r.parts === 1 ? '' : 's'} under it</span>}</> },
    { key: 'where', label: 'Location' },
    { key: 'status', label: 'Status', sortValue: (r) => PROPERTY_STATUSES.indexOf(r.status), render: (r) => (
      <select className="n-select sm" aria-label={`${r.name}: status`} value={r.status} disabled={busy || !canEdit}
        onChange={(e) => choose(r, e.target.value as PropertyStatus)}>
        {PROPERTY_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
      </select>
    ) },
    // Only another Rent Manager property in the same location, never one that itself counts under another.
    { key: 'countsUnder', label: 'Counts under', phoneWide: true, sortValue: (r) => (r.countsUnder ? nameOf.get(r.countsUnder) ?? '' : ''), render: (r) => {
      if (!canTies || r.locationId == null) return r.countsUnder ? nameOf.get(r.countsUnder) ?? '' : '';
      const targets = rows.filter((x) => x.id !== r.id && x.locationId === r.locationId && !x.countsUnder);
      return (
        <select className="n-select sm" aria-label={`${r.name}: counts under`} value={r.countsUnder ?? ''} disabled={busy}
          onChange={(e) => run(() => setCountsUnder(r.id, e.target.value || null))}>
          <option value="">Its own property</option>
          {targets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      );
    } },
  ];

  return (
    <Card aria-labelledby="managed-h">
      <CardHead id="managed-h" title="Status"
        sub={canEdit
          ? 'Choose what Nova does with each Rent Manager property. Insurance only shows it in Insurance and nowhere else; No longer managed leaves it out of every module. Its records stay, and choosing Managed brings it back.'
          : 'What Nova does with each Rent Manager property. Changing it needs Edit on the property list.'} />
      {byLocation.length > 0 && (
        <CardBody>
          <p className="n-sub n-m0">
            Every location in Rent Manager, read every morning ({byLocation.length}):{' '}
            <Joined items={byLocation.map((x) => `${x.l} ${x.total === 0 ? '(no property in the portal)'
              : x.managed === 0 ? '(none managed)' : `(${x.managed} of ${x.total} managed)`}`)} />
          </p>
        </CardBody>
      )}
      <Toolbar>
        <Pills label="Which properties to show" value={view} onChange={setView} items={[
          { key: 'all', label: 'All', count: counts.all },
          ...PROPERTY_STATUSES.map((s) => ({ key: s as View, label: STATUS_LABEL[s], count: counts[s] })),
        ]} />
      </Toolbar>
      <DataTable columns={columns} rows={shown} rowKey={(r) => r.id} stickyKey="props-managed" caption="Rent Manager properties and their status"
        empty={view === 'all'
          ? <Empty title="No Rent Manager properties yet">They appear here after the morning read of Rent Manager.</Empty>
          : <Empty ok title={`No property is ${STATUS_LABEL[view].toLowerCase()}`}>Choose All to change one.</Empty>} />
      {ask && (
        <Confirm title={`Make ${ask.r.name} ${STATUS_LABEL[ask.to].toLowerCase()}?`} confirmLabel={STATUS_LABEL[ask.to]} busy={busy}
          onClose={() => setAsk(null)} onConfirm={() => { const a = ask; setAsk(null); run(() => setPropertyStatus(a.r.id, a.to)); }}>
          <p>{ask.r.name}{ask.r.parts > 0 ? ` and its ${ask.r.parts} part${ask.r.parts === 1 ? '' : 's'}` : ''} {MEANS[ask.to]}.
            Nothing is deleted: its records stay, and you can change it back here.</p>
        </Confirm>
      )}
    </Card>
  );
}
