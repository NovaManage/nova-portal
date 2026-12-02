'use client';

import { Button, Pills, Confirm, DataTable, fmtDateTime, type Column, type ConfirmSpec } from '@/components/ui';

import { useState } from 'react';
import { SOURCES, type ImportSource } from '@/lib/payroll-import';
import { editImportedRow, dropImportedRow } from '@/lib/payroll-run-actions';
import { readRowEdit, editApplies, dropApplies } from '@/lib/payroll';
import { Hidden, WithHidden } from '@/components/Hidden';

/** Which fields on an imported row are worth correcting by hand. */
const EDITABLE: Record<string, { key: string; label: string; wide?: boolean }[]> = {
  contractor: [
    { key: 'employee', label: 'Employee', wide: true }, { key: 'date', label: 'Date' },
    { key: 'code', label: 'Code' }, { key: 'item', label: 'Item' },
    { key: 'hours', label: 'Hours' }, { key: 'rate', label: 'Rate' },
  ],
  payroll_entry: [
    { key: 'employeeNumber', label: 'Number' },
    { key: 'employee', label: 'Contractor', wide: true },
    { key: 'baseRate', label: 'Base Rate' },
    { key: 'rg1', label: 'RG1' }, { key: 'rg2', label: 'RG2' },
    { key: 'ot1', label: 'OT1' }, { key: 'ot2', label: 'OT2' },
    { key: 'pto', label: 'PTO' }, { key: 'sick', label: 'Sick' },
    { key: 'holiday', label: 'Holiday' },
  ],
  department: [
    { key: 'code', label: 'Department' }, { key: 'description', label: 'Description', wide: true },
    { key: 'gross', label: 'Gross' }, { key: 'erTax', label: 'ER tax' },
    { key: 'total', label: 'Total' },
  ],
  property_manager: [
    { key: 'name', label: 'Manager', wide: true }, { key: 'gross', label: 'Gross' },
    { key: 'erTax', label: 'ER tax' }, { key: 'total', label: 'Total' },
  ],
  commission: [
    { key: 'employee', label: 'Employee', wide: true }, { key: 'jobCode', label: 'Job code' },
    { key: 'code1', label: 'Type' }, { key: 'amount', label: 'Amount' },
    { key: 'note', label: 'Note', wide: true },
  ],
};

const NUMERIC = new Set(['hours', 'rate', 'gross', 'erTax', 'total', 'amount',
  'baseRate', 'rg1', 'rg2', 'ot1', 'ot2', 'pto', 'sick', 'holiday']);

export default function SourceRows({ runId, inputs, adjustments, rowProblems = {},
  rowNotes = {}, canEdit, act, busy }: any) {
  const [open, setOpen] = useState<ImportSource | null>(
    (inputs[0]?.source as ImportSource) ?? null);
  const [q, setQ] = useState('');
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);

  /** The correction on a row, and what the row read when it was made. */
  const editOf = (source: string, i: number | string) => {
    const a = adjustments.find((x: any) => x.kind === 'row_edit' && x.key === `${source}|${i}`);
    if (!a?.value) return { set: {} as Record<string, any> };
    try { return readRowEdit(a.value); } catch { return { set: {} as Record<string, any> }; }
  };
  const patchOf = (source: string, i: number | string, row: any) => {
    const e = editOf(source, i);
    // A correction only shows as in force while it still matches the row.
    return editApplies(row, e.was) ? e.set : {};
  };
  /* Left out only while the row in that place still reads what it was left out against: one made
     on an earlier copy of the file is listed under the corrections as no longer applying. */
  const dropOn = (source: string, i: number | string) =>
    adjustments.find((x: any) => x.kind === 'row_drop' && x.key === `${source}|${i}` && x.value);
  const rowsOf = (source: string) => inputs.find((x: any) => x.source === source)?.rows ?? [];
  const rowIn = (source: string, i: number | string) =>
    rowsOf(source).find((r: any) => r?.rowKey != null && String(r.rowKey) === String(i)) ?? rowsOf(source)[Number(i)];
  const isDropped = (source: string, i: number | string) => {
    const d = dropOn(source, i);
    return !!d && dropApplies(rowIn(source, i), d.value);
  };

  const active = inputs.find((i: any) => i.source === open);
  const fields = open ? EDITABLE[open] ?? [] : [];
  /* A figure this person may not see came without its value (lib/permissions/redact) and
     shows as Hidden; one they may see but not change is shown, not offered for editing. */
  const hiddenIn = (row: any, key: string) => Boolean(row?.__hidden?.includes(key));
  const lockedIn = (source: string, key: string) =>
    Boolean(inputs.find((x: any) => x.source === source)?.locked?.includes(key));
  const rows: any[] = active?.rows ?? [];

  const shown = rows
    .map((row: any, i: number) => ({ row, i }))
    .filter(({ row }) => !q.trim()
      || JSON.stringify(row).toLowerCase().includes(q.trim().toLowerCase()));

  const edited = adjustments.filter((a: any) => a.kind === 'row_edit').length;
  const removed = adjustments.filter((a: any) => {
    if (a.kind !== 'row_drop' || !a.value) return false;
    const [source, idx] = String(a.key).split('|');
    return dropApplies(rowIn(source, idx), a.value);
  }).length;

  /* Every correction in force, gathered in one place. A correction is kept with
     the run and survives loading the file again, so one made on an earlier
     attempt and forgotten goes on changing the figures — and if it is what holds
     the export, the run gives no hint where to look. */
  const corrections = adjustments
    .filter((a: any) => (a.kind === 'row_edit' || a.kind === 'row_drop') && a.value !== null)
    .map((a: any) => {
      const [source, idx] = String(a.key).split('|');
      const i = Number(idx);
      const row = rowIn(source, idx);
      let patch: Record<string, any> = {};
      let was: Record<string, any> | undefined;
      if (a.kind === 'row_edit') {
        try { const e = readRowEdit(a.value); patch = e.set; was = e.was; } catch { patch = {}; }
      }
      const applies = a.kind === 'row_drop' ? dropApplies(row, a.value) : editApplies(row, was);
      return { a, source, i, row, patch, was, applies };
    })
    .filter((c: any) => c.row);

  return (
    <>
      <div className="n-card">
        <header className="n-card-head">
          <h2>What the files actually said</h2>
          <input className="n-input auto" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a row…"
            aria-label="Find a row" />
        </header>
        <div className="n-card-body n-stack">
          <p className="n-sub n-measure n-m0">
            Every row exactly as it was read, with the row number it came in on. Correct one
            where somebody typed the wrong unit, or leave a row out of the run entirely. The
            file itself is untouched, the correction is kept with the run, and loading the
            file again will not undo it. A row the run could not use is marked here, with the
            reason against it.
            {(edited > 0 || removed > 0) && (
              <> <strong>{edited} corrected, {removed} left out.</strong></>
            )}
          </p>

          {corrections.length > 0 && (
            <DataTable<any> compact stickyKey="payroll.run.corrections" caption="Corrections in force"
              rows={corrections} rowKey={(c) => c.a.key} rowClass={(c) => (c.applies ? undefined : 'dim')}
              columns={[
                { key: 'source', label: 'Correction in force', sortValue: (c) => SOURCES[c.source as ImportSource]?.label ?? c.source,
                  render: ({ source, applies }) => <span className="n-small">
                    {SOURCES[source as ImportSource]?.label ?? source}
                    {!applies && (
                      <div className="n-mt-4"><span className="n-badge"
                        title="The row no longer reads what this correction was written against, so the calculation ignores it">
                        no longer applies</span></div>
                    )}
                  </span> },
                { key: 'row', label: 'Row', kind: 'num', sortValue: (c) => c.row.sourceRow ?? c.i + 2 },
                { key: 'change', label: 'Change', sortValue: (c) => (c.a.kind === 'row_drop' ? 'Left out' : Object.keys(c.patch).join(' ')),
                  render: ({ a, source, row, patch, applies }) => <span className="n-small">
                    {a.kind === 'row_drop'
                      ? (applies ? 'Left out of the run'
                        : 'Was left out of an earlier copy of the file; the row now in that place is counted')
                      : Object.keys(patch).map((k) => (
                          <div key={k}>
                            {(EDITABLE[source] ?? []).find((f) => f.key === k)?.label ?? k}:{' '}
                            {hiddenIn(row, k) || a.hidden?.includes(k) ? <Hidden /> : (
                              <>
                                <span className="n-mono"><WithHidden text={String(row[k] ?? '(blank)')} /></span>
                                {' → '}
                                <span className="n-mono n-strong">
                                  <WithHidden text={String(patch[k] ?? '(blank)')} /></span>
                              </>
                            )}
                          </div>
                        ))}
                  </span> },
                { key: 'act', label: '', noSort: true, className: 'num', render: ({ a, source, i }) => (canEdit && (
                  <Button size="sm" disabled={busy}
                    onClick={() => act(() => a.kind === 'row_drop'
                      ? dropImportedRow(runId, source, i, false)
                      : editImportedRow(runId, source, i, {}))}>
                    Undo
                  </Button>
                )) },
              ]} />
          )}
          <Pills<string> label="Source" value={open} onChange={(k) => setOpen(k as any)}
            items={inputs.map((i: any) => ({ key: i.source, label: SOURCES[i.source as ImportSource]?.label ?? i.source, count: i.rows?.length ?? 0 }))} />
          {active && (
            <div className="n-sub">
              From <span className="n-tabular">{active.file_name ?? SOURCES[open as ImportSource]?.file}</span>,
              loaded {fmtDateTime(active.at ?? active.imported_at)}.
            </div>
          )}
        </div>

        {/* Keyed by source: two files share field names, and without a key that changes
            with the tab React hands the new tab the old tab's inputs, values and all. */}
        {active && (
          <DataTable<{ row: any; i: number }> key={active.source} stickyKey={`payroll.run.source.${active.source}`}
            caption={`Rows read from ${SOURCES[open as ImportSource]?.file ?? active.source}`} pageSize={400}
            rows={shown} rowKey={({ row, i }) => `${active.source}|${row.rowKey ?? i}`}
            rowClass={({ row, i }) => (isDropped(active.source, row.rowKey ?? i) ? 'gone' : undefined)}
            attention={({ row, i }) => !isDropped(active.source, row.rowKey ?? i) && !!rowProblems[`${active.source}|${row.rowKey ?? i}`]}
            columns={[
              { key: 'sourceRow', label: 'Row', kind: 'num', sortValue: ({ row, i }) => row.sourceRow ?? i + 2,
                render: ({ row, i }) => <span className="n-sub" title="The line this came from in the file">{row.sourceRow ?? i + 2}</span> },
              ...fields.map((f): Column<{ row: any; i: number }> => ({
                key: f.key, label: f.label,
                sortValue: ({ row, i }) => {
                  if (hiddenIn(row, f.key)) return null;
                  const patch = patchOf(active.source, row.rowKey ?? i, row);
                  return Object.prototype.hasOwnProperty.call(patch, f.key) ? patch[f.key] : row[f.key];
                },
                render: ({ row, i }) => {
                  // Fingercheck rows carry their own id; uploaded rows are known by place.
                  const id = row.rowKey ?? i;
                  const patch = patchOf(active.source, id, row);
                  const gone = isDropped(active.source, id);
                  const changed = Object.prototype.hasOwnProperty.call(patch, f.key);
                  const value = changed ? patch[f.key] : row[f.key];
                  if (hiddenIn(row, f.key)) return <Hidden />;
                  return canEdit && !gone && !lockedIn(active.source, f.key) ? (
                    <input
                      key={`${active.source}|${id}|${f.key}`}
                      className={['n-input cell', f.wide && 'wide', NUMERIC.has(f.key) && 'money', changed && 'changed'].filter(Boolean).join(' ')}
                      defaultValue={value ?? ''}
                      aria-label={`${f.label}, row ${row.sourceRow ?? i + 2}`}
                      title={changed ? `Was ${row[f.key] ?? '(blank)'}` : undefined}
                      onBlur={(e) => {
                        const raw = e.target.value;
                        const next = NUMERIC.has(f.key) ? Number(raw) : raw;
                        const original = row[f.key] ?? (NUMERIC.has(f.key) ? 0 : '');
                        const same = String(next) === String(original);
                        const merged = { ...patch };
                        /* A correction to a field they may not change stays as it is: the
                           server keeps it whatever is sent, and nothing is sent for it. */
                        for (const k of Object.keys(merged)) {
                          if (hiddenIn(row, k) || lockedIn(active.source, k)) delete merged[k];
                        }
                        if (same) delete merged[f.key]; else merged[f.key] = next;
                        act(() => editImportedRow(runId, active.source, id, merged, row.__id ?? null));
                      }} />
                  ) : (
                    <span className={NUMERIC.has(f.key) ? 'n-mono' : ''}>
                      <WithHidden text={String(value ?? '—')} />
                    </span>
                  );
                },
              })),
              { key: 'act', label: '', noSort: true, render: ({ row, i }) => {
                const id = row.rowKey ?? i;
                const gone = isDropped(active.source, id);
                return (
                  <div className="n-stack tight">
                    {!gone && rowProblems[`${active.source}|${id}`] && (
                      <div className="n-error n-measure">{rowProblems[`${active.source}|${id}`]}</div>
                    )}
                    {/* Worth knowing, nothing to fix: the card's own rate
                        against the rate payroll pays. */}
                    {!gone && rowNotes[`${active.source}|${id}`] && (
                      <div className="n-footnote n-measure"><WithHidden text={rowNotes[`${active.source}|${id}`]} /></div>
                    )}
                    {canEdit && (
                      gone ? (
                        <span><Button size="sm" disabled={busy}
                          onClick={() => act(() => dropImportedRow(runId, active.source, id, false))}>
                          Put back
                        </Button></span>
                      ) : (
                        <span><Button size="sm" disabled={busy}
                          onClick={() => setConfirmSpec({
                            title: `Leave row ${row.sourceRow ?? i + 2} out of this run`,
                            body: (<p className="n-m0">
                              It stays in the file and can be put back at any time; the
                              calculation simply will not see it.
                            </p>),
                            confirmLabel: 'Leave it out',
                            onConfirm: async () => {
                              const r = await act(() =>
                                dropImportedRow(runId, active.source, id, true));
                              if (r.ok) setConfirmSpec(null);
                            },
                          })}>Leave out</Button></span>
                      )
                    )}
                  </div>
                );
              } },
            ]} />
        )}
        {inputs.length === 0 && <div className="n-empty">No files loaded yet.</div>}
      </div>

      {confirmSpec && <Confirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onClose={() => setConfirmSpec(null)}
          onConfirm={() => { void confirmSpec.onConfirm(); }}>{confirmSpec.body}</Confirm>}
    </>
  );
}
