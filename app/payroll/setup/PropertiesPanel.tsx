'use client';

import { useState } from 'react';
import { Button, DataTable, Empty, Field, Menu, PropertyFilter, Drawer as Modal, Confirm, type ConfirmSpec } from '@/components/ui';
import { usePayrollPick } from '@/components/payroll/usePayrollPick';
import { NoteInput } from '@/components/Hidden';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import {
  saveProperty, setPropertyActive, deleteProperty, saveOption,
} from '@/lib/payroll-actions';

const TRADES: [string, string, string][] = [
  ['maintenance_dept', 'Maintenance', 'SP M'],
  ['janitor_dept', 'Janitor', 'SP J'],
  ['security_dept', 'Security', 'SP S'],
  ['add_maintenance_dept', 'Additional maintenance', 'SP M'],
];

export default function PropertiesPanel({ properties, departments, options, listingLocations, locations, foundation }: any) {
  const { run, busy } = useRun();
  const canEdit = useCan('payroll.setup', 'edit');
  // Only a property the listing brought in is edited here; none is added by hand (PAY-02).
  const [editing, setEditing] = useState<any | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [q, setQ] = useState('');

  const exclude = options.find((o: any) => o.key === 'unit_count_exclude');
  const known = new Set(departments.map((d: any) => d.code));
  const tradesFor = (prefix: string) =>
    departments.filter((d: any) => d.is_sbm_trade && String(d.code).startsWith(prefix));

  // The shared property filter, for showing only: what each property bills to and who covers it is unchanged.
  const place = usePayrollPick('payroll.setup.properties', foundation, properties);
  // Every filter but the property filter, which counts its own choices from what these leave.
  const others = properties.filter((p: any) => {
    if (!showHidden && !p.active) return false;
    if (!q.trim()) return true;
    return `${p.short_name} ${p.rm_property ?? ''} ${p.listing_location ?? ''}`
      .toLowerCase().includes(q.trim().toLowerCase());
  });
  const rows = others.filter((p: any) => place.matches(p.short_name));
  const totalUnits = properties.filter((p: any) => p.active && place.matches(p.short_name))
    .reduce((s: number, p: any) => s + (p.units ?? 0), 0);

  /* A trade slot holding something that is not a department is a note saying
     someone already on the property covers it — nothing extra is charged. */
  const descOf = new Map<string, string>(departments.map((d: any) => [d.code, d.description ?? '']));
  const tradeLabel = (v: string | null, p?: any) => {
    if (!v) return null;
    if (known.has(v)) return v;
    // "Alvaro - Maintenance": the property's maintenance man covers this too, at no separate cost.
    if (/maintenance/i.test(v) && p?.maintenance_dept && descOf.get(p.maintenance_dept)) {
      return `covered by ${descOf.get(p.maintenance_dept)} (maintenance)`;
    }
    return `covered by ${v.replace(/\s*-\s*/, ' ')}`;
  };
  /* Commission billing elsewhere is worth showing only when it is a different Rent Manager account. */
  const accountOf = new Map<string, string | null>((locations ?? []).map((l: any) => [l.key, l.rm_account ?? null]));
  const billsElsewhere = (p: any) => p.commission_location && p.commission_location !== p.payroll_location
    && accountOf.get(p.commission_location) !== accountOf.get(p.payroll_location);

  return (
    <>
      <div className="n-card">
        <header className="n-card-head">
          <h2>Properties <span className="n-tabular n-sub">
            {rows.length}&nbsp;· {totalUnits} units</span></h2>
          <div className="n-row">
            <input className="n-input auto" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find…"
              aria-label="Find a property" />
            <PropertyFilter size="md" foundation={foundation} rows={others.map((p: any) => place.idFor(p.short_name))}
              value={place.pick} onChange={place.setPick} />
            <label className="n-check n-nowrap">
              <input type="checkbox" checked={showHidden}
                onChange={(e) => setShowHidden(e.target.checked)} />
              Show hidden
            </label>
          </div>
        </header>
        <div className="n-card-body">
          <p className="n-sub n-measure n-m0">
            Every property here is a Rent Manager property, brought in by the listing above,
            which keeps them current. Here you set what the listing does not carry: where it
            bills and who covers it. SBM properties also name the departments
            that cover them: <span className="n-tabular">SP M</span> maintenance,{' '}
            <span className="n-tabular">SP J</span> janitor, <span className="n-tabular">SP S</span>{' '}
            security, plus a spare maintenance slot that is not in use.
          </p>
        </div>
        <DataTable<any> stickyKey="payroll.setup.properties" caption="Properties"
          rows={rows} rowKey={(p) => p.short_name} onRowClick={(p) => setEditing(p)}
          rowClass={(p) => (p.active ? undefined : 'dim')}
          empty={<Empty title="Nothing matches">Clear the search or the property filter, or tick Show hidden.</Empty>}
          totalsLabel={(rs) => `Total, ${rs.length} propert${rs.length === 1 ? 'y' : 'ies'}`}
          columns={[
            { key: 'short_name', label: 'Property', render: (p) => <>
              <div className="n-strong">{p.short_name}</div>
              <div className="n-sub">{p.rm_property}</div>
            </> },
            { key: 'listing_location', label: 'Location', render: (p) => <span className="n-small">{p.listing_location ?? '—'}</span> },
            { key: 'payroll_location', label: 'Bills to', render: (p) => (p.payroll_location
              ? (<>{p.payroll_location}
                  {billsElsewhere(p) && (
                    <span className="n-sub n-m0">{' '}commission: {p.commission_location}</span>
                  )}</>)
              : <span className="n-badge warn">not mapped</span>) },
            { key: 'units', label: 'Units', kind: 'num', total: 'sum', render: (p) => p.units ?? <span className="n-muted">Not recorded</span> },
            /* A property no department covers in a trade leaves its cell blank: most aren't SBM, and a dash on
               every row would read as missing data (the layout rules, Dec 16 2026). */
            { key: 'maintenance_dept', label: 'Maintenance', sortValue: (p) => tradeLabel(p.maintenance_dept, p),
              render: (p) => <span className="n-mono n-small">{tradeLabel(p.maintenance_dept, p)}</span> },
            { key: 'janitor_dept', label: 'Janitor', sortValue: (p) => tradeLabel(p.janitor_dept, p),
              render: (p) => <span className="n-small">{tradeLabel(p.janitor_dept, p)}</span> },
            { key: 'security_dept', label: 'Security', sortValue: (p) => tradeLabel(p.security_dept, p),
              render: (p) => <span className="n-mono n-small">{tradeLabel(p.security_dept, p)}</span> },
            { key: 'act', label: '', noSort: true, className: 'num n-nowrap', render: (p) => (canEdit && (
              <>
                {/* The row's one common action, and the rare ones behind "⋯" (as on People), so a
                    long register is not a wall of buttons and fits a tablet. */}
                <span className="n-row nowrap n-push">
                <Button size="sm" onClick={() => setEditing(p)}>Edit</Button>
                <Menu label={`More for ${p.short_name}`} items={[
                  { label: p.active ? 'Hide' : 'Restore', disabled: busy, onSelect: () => run(() => setPropertyActive(p.short_name, !p.active)) },
                  'divider',
                  { label: 'Delete…', danger: true, disabled: busy, onSelect: () => setConfirmSpec({
                    title: `Delete ${p.short_name}`, danger: true,
                    body: (<p>Only possible while no code points at it. Hiding keeps every run that used it readable; deleting does not.</p>),
                    confirmLabel: 'Delete',
                    onConfirm: async () => {
                      const r = await run(() => deleteProperty(p.short_name));
                      if (r.ok) setConfirmSpec(null);
                    },
                  }) },
                ]} />
                </span>
              </>
            )) },
          ]} />
      </div>

      <div className="n-card">
        <header className="n-card-head"><h2>What counts as a unit</h2></header>
        <div className="n-card-body n-stack">
          <p className="n-sub n-measure n-m0">
            The listing carries codes that are not rentable units — the superintendent
            apartments — and a payroll bill must not allocate to them. A code matching this is
            still a code, but is not counted as a unit.
          </p>
          <div className="n-field n-field-narrow">
            <label htmlFor="unit-exclude">Not a unit when the code matches</label>
            <input id="unit-exclude" className="n-input n-tabular" defaultValue={exclude?.value ?? ''} disabled={!canEdit}
              onBlur={(e) => {
                if (e.target.value === (exclude?.value ?? '')) return;
                run(() => saveOption('unit_count_exclude', e.target.value));
              }} />
            <div className="n-sub">A regular expression. Load the listing again to apply it.</div>
          </div>
        </div>
      </div>

      {editing && (
        <Modal title={editing.short_name} context="A Rent Manager property, from the listing"
          onClose={() => setEditing(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => saveProperty(editing.short_name, fd));
            if (r.ok) setEditing(null);
          }}>
            <div className="n-stack">
            {/* Its name and its Rent Manager property come from the listing and are not typed or sent
                here: saving changes only what the form edits (PAY-02, lib/payroll-actions saveProperty). */}
            <dl className="n-dl">
              <div><dt>Short name</dt><dd className="n-tabular">{editing.short_name}</dd></div>
              <div><dt>Rent Manager property</dt><dd>{editing.rm_property ?? <span className="n-muted">Not on the listing</span>}</dd></div>
            </dl>
            <div className="n-form-grid">
              <Field label="Units" htmlFor="pp-units" hint="Loading the listing recounts this.">
                <input id="pp-units" name="units" type="number" className="n-input" defaultValue={editing.units ?? ''} />
              </Field>
              <Field label="Location on the listing" htmlFor="pp-loc">
                <select id="pp-loc" className="n-select" name="listing_location" defaultValue={editing.listing_location ?? ''}>
                  <option value="">Not set</option>
                  {listingLocations.map((l: any) => (
                    <option key={l.listing_label} value={l.listing_label}>
                      {l.listing_label} → {l.payroll_location ?? 'not mapped'}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <h3 className="n-h3">Departments that cover it</h3>
            <div className="n-form-grid">
              {TRADES.map(([key, label, prefix]) => (
                <Field key={key} label={label} htmlFor={`pp-${key}`}>
                  <select id={`pp-${key}`} className="n-select" name={key} defaultValue={editing[key] ?? ''}>
                    <option value="">None</option>
                    {/* The value it has now is always offered, so saving never clears it unseen (a
                        department outside this trade's list, or a note that someone covers it). */}
                    {editing[key] && !tradesFor(prefix).some((d: any) => d.code === editing[key]) && (
                      <option value={editing[key]}>{known.has(editing[key]) ? `${editing[key]}\u00a0· ${descOf.get(editing[key]) ?? ''}` : `${editing[key]} (not a department)`}</option>
                    )}
                    {tradesFor(prefix).map((d: any) => (
                      <option key={d.code} value={d.code}>{d.code}&nbsp;· {d.description}</option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            <Field label="Note" htmlFor="pp-note">
              <NoteInput stored={editing.note} id="pp-note" />
            </Field>
            <div className="n-row end">
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>Save</Button>
            </div>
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
