'use client';

/**
 * Who covers what: every employee, their team, the properties that team looks
 * after, and where their hours have gone this period. The reviewer has it
 * beside her list the whole period — it asks nothing and answers nothing, it
 * is there to be read while she judges a punch at a property she half knows.
 *
 * No money: properties and hours only, the same as everything else she sees.
 */

import { useMemo } from 'react';
import { DataTable, Fold, Seg, Toolbar, Icon, useSticky, type Column } from '@/components/ui';

type Person = { emp: string; name: string; position: string; department: string;
  covers: string[]; worked: { name: string; hours: number }[] };

const COLS: Column<Person>[] = [
  { key: 'name', label: 'Employee', render: (p) => <strong className="n-strong">{p.name}</strong> },
  { key: 'position', label: 'Position', render: (p) => p.position || <span className="n-muted">—</span> },
  { key: 'department', label: 'Team', render: (p) => p.department || <span className="n-muted">—</span> },
  { key: 'covers', label: 'Properties the team covers', sortValue: (p) => p.covers.join(', '),
    render: (p) => (p.covers.length ? p.covers.join(', ') : <span className="n-muted">—</span>) },
  { key: 'worked', label: 'Worked this period', sortValue: (p) => p.worked.reduce((t, w) => t + w.hours, 0),
    render: (p) => (p.worked.length ? p.worked.map((w) => `${w.name} ${w.hours} h`).join(', ') : <span className="n-muted">No hours yet</span>) },
];

export default function PortfolioReference({ people }: { people: Person[] }) {
  const [q, setQ] = useSticky('payroll.reference.q', '');
  const [onlyWorked, setOnlyWorked] = useSticky<'all' | 'worked'>('payroll.reference.who', 'all');
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return people.filter((p) => (onlyWorked === 'all' || p.worked.length)
      && (!t || [p.name, p.position, p.department, ...p.covers, ...p.worked.map((w) => w.name)]
        .some((s) => String(s).toLowerCase().includes(t))));
  }, [people, q, onlyWorked]);
  if (!people.length) return null;

  return (
    <Fold title="Who covers what" summary={`${people.length} employees\u00a0· reference only`}>
      <p className="n-sub n-measure n-m0">
        Each person’s team, the properties that team looks after, and where their hours have gone so far this period.
        Only the SBM teams are tied to a set of properties; for the rest the hours say where the work was, by property
        or by the job code on the line. Nothing here to answer.
      </p>
      <Toolbar end={<span className="n-sub">{shown.length} shown</span>}>
        <label className="n-search"><Icon name="search" /><span className="n-sr">Find a name, team or property</span>
          <input type="search" className="n-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a name, team or property" /></label>
        <Seg label="Who" value={onlyWorked} onChange={setOnlyWorked} items={[{ key: 'all', label: 'Everyone' }, { key: 'worked', label: 'Worked this period' }]} />
      </Toolbar>
      <DataTable caption="Who covers what" columns={COLS} rows={shown} rowKey={(p) => p.emp} stickyKey="payroll.reference" />
    </Fold>
  );
}
