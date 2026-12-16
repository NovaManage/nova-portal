'use client';

import { useMemo, useState } from 'react';
import { isHiddenText, noteSeed } from '@/lib/permissions/redact';
import { Button, DataTable, Drawer as Modal, Confirm, PropertyFilter, type Column, type ConfirmSpec, Menu, Empty } from '@/components/ui';
import { usePayrollPick } from '@/components/payroll/usePayrollPick';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import {
  saveDepartment, setDepartmentActive, deleteDepartment, saveProperty,
} from '@/lib/payroll-actions';

const SLOTS: [string, string][] = [
  ['maintenance_dept', 'Maintenance'],
  ['janitor_dept', 'Janitor'],
  ['security_dept', 'Security'],
  ['add_maintenance_dept', 'Additional maintenance'],
];

/**
 * Maintenance, janitors and security.
 *
 * Each of these people is a department of one in Fingercheck. What the payroll
 * file gives is a single figure for the department; what turns it into a bill
 * is knowing which properties that person covers. The cost is then split over
 * those properties by how many units each has — so a department covering 100
 * units and a 40-unit property puts four tenths of its cost there.
 */
/** Does a department's name (a person's) match someone paid on it? Every word of three letters or more must be in their name. */
const tokens = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);
export const nameMatches = (label: string, person: string) => {
  const want = tokens(label);
  const have = new Set(tokens(person));
  return want.length > 0 && want.every((w) => have.has(w));
};

export default function TradesPanel({ departments, properties, groups, foundation, onDept = {}, onDeptPeriod = null }: any) {
  const { run, busy } = useRun();
  const canEdit = useCan('payroll.setup', 'edit');
  const [editing, setEditing] = useState<any | 'new' | null>(null);
  const [assigning, setAssigning] = useState<any | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  const live = properties.filter((p: any) => p.active);
  /* The shared property filter narrows "Who covers what" only, for showing. Each department's coverage
     and units (what its cost is split by, the SBM trades included) are worked out over every property. */
  const place = usePayrollPick('payroll.setup.coverage', foundation, properties);
  const covered = live.filter((p: any) => SLOTS.some(([k]) => p[k]));
  const coveredShown = covered.filter((p: any) => place.matches(p.short_name));

  /** Which properties name each department, and how many units they carry. */
  const coverage = useMemo(() => {
    const m = new Map<string, { units: number; props: string[]; slots: Set<string> }>();
    for (const p of live) {
      for (const [key, label] of SLOTS) {
        const code = p[key];
        if (!code) continue;
        const cur = m.get(code) ?? { units: 0, props: [], slots: new Set<string>() };
        cur.units += p.units ?? 0;
        cur.props.push(p.short_name);
        cur.slots.add(label);
        m.set(code, cur);
      }
    }
    return m;
  }, [live]);

  const known = new Set(departments.map((d: any) => d.code));
  const shown = departments.filter((d: any) => showHidden || d.active);
  const trades = shown.filter((d: any) => d.is_sbm_trade);
  const wholeGroups = shown.filter((d: any) => !d.is_sbm_trade);

  /* Something in a trade slot that is not a department: a note saying the
     maintenance man covers it too, which costs nothing extra. */
  const notDepartments = [...coverage.keys()].filter((c) => !known.has(c));

  /** The columns of a department table: the trades (one person each) or the whole-portfolio departments. */
  const deptColumns = (trade: boolean): Column<any>[] => [
    { key: 'code', label: 'Department', render: (d) => <>
      <div className="n-mono n-strong">{d.code}</div>
      <div className="n-small">{d.description ?? '—'}</div>
      {onDept[d.code]?.fcName && onDept[d.code].fcName !== d.description && (
        <div className="n-sub n-m0">Fingercheck calls it {onDept[d.code].fcName}</div>
      )}
    </> },
    ...(trade ? [{ key: 'paid', label: 'On it this period',
      sortValue: (d: any) => (onDept[d.code]?.paid ?? []).map((p: any) => p.name).join(', ') || null,
      render: (d: any) => {
        const o = onDept[d.code] ?? { paid: [], usual: [] };
        const named = d.description && /[a-z]/.test(d.description) && !/&/.test(d.description)
          ? o.paid.some((p: any) => nameMatches(d.description, p.name)) : true;
        return (
          <span className="n-small n-stack tight">
            <span>{o.paid.length ? o.paid.map((p: any) => `${p.name} (${p.hours} h)`).join(', ')
              : <span className="n-sub n-m0">nobody paid on it{o.usual.length ? `; usual for ${o.usual.join(', ')}` : ''}</span>}</span>
            {!named && <span><span className="n-badge warn"
              title="Rename it with Edit if the person has changed">{d.description} is not paid on it</span></span>}
            {/&/.test(d.description ?? '') && !o.paid.length && <span><span className="n-badge warn">
              nobody named is paid on it</span></span>}
          </span>
        );
      } } as Column<any>] : []),
    { key: 'slots', label: 'Covers as', sortValue: (d) => (d.is_sbm_trade ? [...(coverage.get(d.code)?.slots ?? [])].join(', ') : 'whole portfolio'),
      render: (d) => <span className="n-small">
        {d.is_sbm_trade
          ? [...(coverage.get(d.code)?.slots ?? [])].join(', ') || <span className="n-badge warn">covers nothing</span>
          : <span className="n-badge">whole portfolio</span>}
      </span> },
    { key: 'units', label: 'Units covered', kind: 'num', sortValue: (d) => (d.is_sbm_trade ? (coverage.get(d.code)?.units ?? 0) : null),
      render: (d) => (d.is_sbm_trade ? (coverage.get(d.code)?.units ?? 0) : '—') },
    { key: 'props', label: trade ? 'Properties' : 'Bill', sortValue: (d) => (d.is_sbm_trade
      ? (coverage.get(d.code)?.props.join(', ') ?? null)
      : (groups.find((g: any) => g.key === d.bill_group)?.label ?? null)),
      render: (d) => <span className="n-footnote">
        {d.is_sbm_trade
          ? (coverage.get(d.code)?.props.join(', ') ?? '—')
          : (groups.find((g: any) => g.key === d.bill_group)?.label ?? '—')}
      </span> },
    { key: 'wc_type', label: 'Comp class', render: (d) => <span className="n-small">{d.wc_type ?? '—'}</span> },
    { key: 'act', label: '', noSort: true, className: 'num n-nowrap', render: (d) => (canEdit && (
      <>
        {/* Edit, and the rare ones behind "⋯" (as on People and Properties). */}
        <span className="n-row nowrap n-push">
        <Button size="sm" onClick={() => setEditing(d)}>Edit</Button>
        <Menu label={`More for ${d.code}`} items={[
          { label: d.active ? 'Hide' : 'Restore', disabled: busy, onSelect: () => run(() => setDepartmentActive(d.code, !d.active)) },
          'divider',
          { label: 'Delete…', danger: true, disabled: busy, onSelect: () => setConfirmSpec({
            title: `Delete ${d.code}`, danger: true,
            body: (<p>Only possible while no property names it. Hiding keeps every run that used it readable; deleting does not.</p>),
            confirmLabel: 'Delete',
            onConfirm: async () => {
              const r = await run(() => deleteDepartment(d.code));
              if (r.ok) setConfirmSpec(null);
            },
          }) },
        ]} />
        </span>
      </>
    )) },
  ];

  /** A slot's text: the department's code, or who already covers it when it is not a department. */
  const slotText = (p: any, k: string) => (!p[k] ? null : known.has(p[k]) ? p[k]
    : `covered by ${/maintenance/i.test(p[k]) && p.maintenance_dept
      ? `${departments.find((d: any) => d.code === p.maintenance_dept)?.description ?? p.maintenance_dept} (maintenance)`
      : p[k]}`);

  return (
    <>
      <div className="n-card">
        <header className="n-card-head">
          <h2>Maintenance, janitors and security <span className="n-tabular n-sub">{trades.length}</span></h2>
          <div className="n-row">
            <label className="n-check">
              <input type="checkbox" checked={showHidden}
                onChange={(e) => setShowHidden(e.target.checked)} />
              Show hidden
            </label>
            {canEdit && (
              <Button variant="primary" onClick={() => setEditing('new')}>+ Add a department</Button>
            )}
          </div>
        </header>
        <div className="n-card-body n-stack tight">
          <p className="n-sub n-measure n-m0">
            Each of these people is their own department in Fingercheck, and the payroll file
            gives one figure for each. What turns that figure into a bill is which properties
            they look after: the cost is split across those properties by units, so a
            department covering 100 units puts two fifths of its cost on a 40-unit property.
            A department that covers nothing has nowhere to send its cost, and a run will
            refuse to export until it does.
          </p>
          <p className="n-sub n-measure n-m0">
            The name is the one the portal says everywhere — the time-card review, the reviewer&rsquo;s page and the
            emails — as &ldquo;SBM maintenance (name)&rdquo;. Change it with <em>Edit</em> when the person changes;
            Fingercheck&rsquo;s own name is shown under it when the two differ. <em>On it this period</em> is who has
            paid hours on the department in the latest pull{onDeptPeriod ? ` (${onDeptPeriod})` : ''}.
          </p>
        </div>
        <DataTable<any> stickyKey="payroll.setup.trades" caption="Maintenance, janitors and security"
          rows={trades} rowKey={(d) => d.code} onRowClick={(d) => setEditing(d)}
          rowClass={(d) => (d.active ? undefined : 'dim')}
          empty={<Empty title="No trade departments yet." />}
          columns={deptColumns(true)} />
      </div>

      <div className="n-card">
        <header className="n-card-head"><h2>Who covers what</h2>
          <div className="n-row">
            <PropertyFilter size="md" foundation={foundation} rows={covered.map((p: any) => place.idFor(p.short_name))}
              value={place.pick} onChange={place.setPick} />
          </div>
        </header>
        <div className="n-card-body">
          <p className="n-sub n-measure n-m0">
            The other side of the same thing, property by property. Additional maintenance is
            for a second person who also covers the property — it cannot repeat the first, or
            that department’s cost would land here twice.
          </p>
        </div>
        <DataTable<any> stickyKey="payroll.setup.coverage" caption="Who covers what"
          rows={coveredShown} rowKey={(p) => p.short_name}
          empty={covered.length ? <Empty title="Nothing at the properties chosen">Clear the property filter to see every property.</Empty> : undefined}
          columns={[
            { key: 'short_name', label: 'Property', render: (p) => <span className="n-strong">{p.short_name}</span> },
            { key: 'units', label: 'Units', kind: 'num', render: (p) => p.units ?? '—' },
            ...SLOTS.map(([k, label]): Column<any> => ({ key: k, label, sortValue: (p) => slotText(p, k),
              render: (p) => (!p[k] ? null : known.has(p[k])
                ? <span className="n-mono n-small">{p[k]}</span>
                : <span className="n-small" title="Not a department — nothing extra is charged">{slotText(p, k)}</span>) })),
            { key: 'act', label: '', noSort: true, className: 'num', render: (p) => (canEdit && (
              <Button size="sm" onClick={() => setAssigning(p)}>
                Change
              </Button>
            )) },
          ]} />
        {notDepartments.length > 0 && (
          <div className="n-card-body">
            <p className="n-footnote n-m0">
              <strong>{notDepartments.join(', ')}</strong>{' '}
              {notDepartments.length === 1 ? 'is' : 'are'} written in a slot but{' '}
              {notDepartments.length === 1 ? 'is' : 'are'} not a department — a note that
              someone already on the property covers it as well. Nothing extra is charged
              for {notDepartments.length === 1 ? 'it' : 'them'}.
            </p>
          </div>
        )}
      </div>

      <div className="n-card">
        <header className="n-card-head"><h2>Whole-portfolio departments</h2></header>
        <div className="n-card-body">
          <p className="n-sub n-measure n-m0">
            These are not split by who covers what — the whole department belongs to one
            bill, spread over every property on it by units.
          </p>
        </div>
        <DataTable<any> stickyKey="payroll.setup.whole-departments" caption="Whole-portfolio departments"
          rows={wholeGroups} rowKey={(d) => d.code} onRowClick={(d) => setEditing(d)}
          rowClass={(d) => (d.active ? undefined : 'dim')}
          columns={deptColumns(false)} />
      </div>

      {editing && (
        <Modal title={editing === 'new' ? 'Add a department' : editing.code}
          onClose={() => setEditing(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => saveDepartment(editing === 'new' ? null : editing.code, fd));
            if (r.ok) setEditing(null);
          }}>
            <div className="n-form-grid">
              <div className="n-field">
                <label>Code</label>
                <input name="code" required autoFocus className="n-input n-tabular"
                  defaultValue={editing === 'new' ? '' : editing.code} />
                <div className="n-sub">Exactly as the payroll export writes it.</div>
              </div>
              <div className="n-field">
                <label>Who or what it is</label>
                <input className="n-input" name="description"
                  defaultValue={editing === 'new' ? '' : editing.description ?? ''} />
              </div>
            </div>
            <div className="n-form-grid">
              <div className="n-field">
                <label>Workers comp class</label>
                <select className="n-select" name="wc_type" defaultValue={editing === 'new'
                  ? 'Maintenance or other' : editing.wc_type ?? ''}>
                  <option value="Maintenance or other">Maintenance or other</option>
                  <option value="Clerical Office">Clerical Office</option>
                </select>
                <div className="n-sub">Which comp rate its pay is charged at.</div>
              </div>
              <div className="n-field">
                <label>Bill it belongs to</label>
                <select className="n-select" name="bill_group"
                  defaultValue={editing === 'new' ? '' : editing.bill_group ?? ''}>
                  <option value="">—</option>
                  {groups.filter((g: any) => g.kind === 'payroll').map((g: any) => (
                    <option key={g.key} value={g.key}>{g.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <label className="n-check">
              <input type="checkbox" name="is_sbm_trade"
                defaultChecked={editing === 'new' ? true : !!editing.is_sbm_trade} />
              One person covering named properties, rather than a whole portfolio
            </label>
            <input type="hidden" name="sort_order"
              value={editing === 'new' ? 999 : editing.sort_order ?? 0} />
            <div className="n-row end">
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {editing === 'new' ? 'Add it' : 'Save'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {assigning && (
        <Modal title={`Who covers ${assigning.short_name}`} onClose={() => setAssigning(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => saveProperty(assigning.short_name, fd));
            if (r.ok) setAssigning(null);
          }}>
            {/* The note is carried as it is: over a hidden one, nothing is sent but "keep it". */}
            <input type="hidden" name="note" value={noteSeed(assigning.note)} />
            {isHiddenText(assigning.note) && <input type="hidden" name="note_kept" value="1" />}
            <div className="n-form-grid">
              {SLOTS.map(([key, label]) => (
                <div className="n-field" key={key}>
                  <label>{label}</label>
                  <select className="n-select" name={key} defaultValue={assigning[key] ?? ''}>
                    <option value="">— none —</option>
                    {assigning[key] && !known.has(assigning[key]) && (
                      <option value={assigning[key]}>{assigning[key]} (not a department)</option>
                    )}
                    {departments.filter((d: any) => d.active && d.is_sbm_trade)
                      .map((d: any) => (
                        <option key={d.code} value={d.code}>{d.code}&nbsp;· {d.description}</option>
                      ))}
                  </select>
                </div>
              ))}
            </div>
            <p className="n-sub n-m0">
              Additional maintenance is a second person who also covers this property. It
              cannot be the same as maintenance.
            </p>
            <div className="n-row end">
              <Button onClick={() => setAssigning(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>Save</Button>
            </div>
          </form>
        </Modal>
      )}

      {confirmSpec && <Confirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onClose={() => setConfirmSpec(null)}
          onConfirm={() => { void confirmSpec.onConfirm(); }}>{confirmSpec.body}</Confirm>}
    </>
  );
}
