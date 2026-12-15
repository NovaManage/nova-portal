'use client';

import { useMemo, useState } from 'react';
import { setNoLongerManaged } from '@/lib/property-link-actions';
import { useRun } from '@/lib/useRun';
import { Card, CardBody, CardHead, Confirm, DataTable, Empty, Joined, Pills, Switch, Toolbar, useSticky, type Column } from '@/components/ui';

export type ManagedRow = { id: string; name: string; where: string; parts: number; managed: boolean };
type View = 'managed' | 'not' | 'all';

/**
 * "No longer managed" (owner, Dec 15 2026): one switch per Rent Manager property. Switched on, the
 * property and every part under it leave every picker, filter, count, run and email in every module;
 * its records stay, and switching it off again brings it back. Needs Edit on the property list.
 */
export default function ManagedList({ rows, canEdit, locations }: { rows: ManagedRow[]; canEdit: boolean;
  /** Every location Rent Manager has, as the morning read found them (never a list kept here). */
  locations: string[] }) {
  const { run, busy } = useRun();
  const [ask, setAsk] = useState<ManagedRow | null>(null);
  const counts = useMemo(() => ({ managed: rows.filter((r) => r.managed).length, not: rows.filter((r) => !r.managed).length, all: rows.length }), [rows]);
  // Opens on the ones switched off when there are any, else on the list to switch one off from.
  const [view, setView] = useSticky<View>('props.managed.view', counts.not ? 'not' : 'managed');
  // Each location, with how many of its properties Nova still manages, so a location left entirely shows.
  const byLocation = useMemo(() => locations.map((l) => {
    const here = rows.filter((r) => r.where === l);
    return { l, managed: here.filter((r) => r.managed).length, total: here.length };
  }), [locations, rows]);
  const shown = rows.filter((r) => view === 'all' || (view === 'not' ? !r.managed : r.managed));

  const change = (r: ManagedRow, noLonger: boolean) => run(() => setNoLongerManaged(r.id, noLonger));

  const columns: Column<ManagedRow>[] = [
    { key: 'name', label: 'Property', render: (r) => <><span className="n-strong">{r.name}</span>
      {r.parts > 0 && <span className="n-sub">{r.parts} part{r.parts === 1 ? '' : 's'} under it</span>}</> },
    { key: 'where', label: 'Location' },
    // The switch says the state itself ("On" is no longer managed), so there is no separate state column.
    { key: 'managed', label: 'No longer managed', sortValue: (r) => (r.managed ? 0 : 1), render: (r) => (
      <Switch on={!r.managed} label={`${r.name} is no longer managed`} disabled={busy || !canEdit}
        onChange={(v) => (v ? setAsk(r) : change(r, false))} />
    ) },
  ];

  return (
    <Card aria-labelledby="managed-h">
      <CardHead id="managed-h" title="No longer managed"
        sub={canEdit
          ? 'Switch a property on here when Nova no longer manages it. It and its parts leave every list, filter, count, run and email in every module. Its records stay, and switching it off brings it back.'
          : 'Properties Nova no longer manages are left out of every list, count, run and email. Changing this needs Edit on the property list.'} />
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
          { key: 'not', label: 'No longer managed', count: counts.not },
          { key: 'managed', label: 'Managed', count: counts.managed },
          { key: 'all', label: 'All', count: counts.all },
        ]} />
      </Toolbar>
      <DataTable columns={columns} rows={shown} rowKey={(r) => r.id} stickyKey="props-managed" caption="Properties and whether Nova still manages them"
        empty={view === 'not'
          ? <Empty ok title="Nova manages every property">Choose Managed or All to switch one off.</Empty>
          : <Empty title="No properties in this list">Choose another list above, or All.</Empty>} />
      {ask && (
        <Confirm title={`Nova no longer manages ${ask.name}?`} confirmLabel="No longer managed" busy={busy} onClose={() => setAsk(null)}
          onConfirm={() => { const r = ask; setAsk(null); change(r, true); }}>
          <p>{ask.name}{ask.parts > 0 ? ` and its ${ask.parts} part${ask.parts === 1 ? '' : 's'}` : ''} will be left out of every list, filter,
            count, run and email in every module. Nothing is deleted: its records stay, and you can switch it back here.</p>
        </Confirm>
      )}
    </Card>
  );
}
