'use client';

import { useState } from 'react';
import { Button, DataTable, Drawer as Modal, Confirm, type ConfirmSpec, Menu } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { Hidden, WithHidden } from '@/components/Hidden';
import {
  savePayrollRate, deletePayrollRate, savePayrollRateKind, setRateKindActive,
} from '@/lib/payroll-actions';
import {
  showRate, rateToInput, day, todayISO, UNITS, WEEKDAYS,
  type RateKind, type Rate,
} from '@/lib/payroll';

export default function RatesPanel({ kinds, rates }: { kinds: RateKind[]; rates: Rate[] }) {
  const { run, busy } = useRun();
  // A rate's value is a field of its own: hidden without it, and changed only with Edit on it.
  const canValue = useCan('payroll.setup.payroll_rates.value', 'edit');
  const canEdit = useCan('payroll.setup', 'edit') && canValue;
  const show = (r: any, unit: string) => (r.value == null ? <Hidden /> : showRate(r.value, unit as any));
  const [open, setOpen] = useState<string | null>(null);
  const [changing, setChanging] = useState<RateKind | null>(null);
  const [editing, setEditing] = useState<RateKind | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  const today = todayISO();
  const shown = kinds.filter((k) => showHidden || k.active);

  /** Every value for a rate, newest first. */
  const historyOf = (key: string) =>
    rates.filter((r) => r.kind_key === key)
      .sort((a, b) => b.effective_from.localeCompare(a.effective_from));

  /** The one a run dated today would read. */
  const inForce = (key: string) =>
    historyOf(key).find((r) => r.effective_from <= today) ?? null;

  const combined = (() => {
    const tax = inForce('employer_tax_pct')?.value;
    const fee = inForce('management_fee_pct')?.value;
    if (tax === undefined || fee === undefined || tax === null || fee === null) return null;
    return Number(tax) + Number(fee);
  })();

  const history = open ? kinds.find((k) => k.key === open) ?? null : null;

  return (
    <>
      <div className="n-card">
        <header className="n-card-head">
          <h2>Rates in force today</h2>
          <label className="n-check">
            <input type="checkbox" checked={showHidden}
              onChange={(e) => setShowHidden(e.target.checked)} />
            Show hidden
          </label>
        </header>
        <div className="n-card-body n-stack tight">
          <p className="n-sub n-measure n-m0">
            These are the numbers the calculation reads. Any of them can be changed from a
            date forward, and every run keeps reading the value that was in force when its
            period ended — so correcting a rate today never quietly restates a bill that has
            already gone out.
          </p>
          <p className="n-sub n-measure n-m0">
            The list itself is fixed. A rate here is not just a number: each one is wired into
            a particular step of the calculation, so a new one would have no effect until the
            step that uses it is written. If a run needs a figure that is not on this list,
            that is a change to the calculation, not a row to add — ask for it and it can be
            built and appear here.
          </p>
        </div>

        <DataTable<RateKind> stickyKey="payroll.setup.rates" caption="Rates in force today"
          rows={shown} rowKey={(k) => k.key} rowClass={(k) => (k.active ? undefined : 'dim')}
          empty={<div className="n-empty">No rates yet.</div>}
          columns={[
            { key: 'label', label: 'Rate', render: (k) => {
              const future = historyOf(k.key).filter((r) => r.effective_from > today);
              return <>
                <div className="n-strong">{k.label}</div>
                {k.blurb && <div className="n-footnote n-measure">{k.blurb}</div>}
                {future.length > 0 && (
                  <div className="n-mt-4"><span className="n-badge info">
                    changes {day(future[future.length - 1].effective_from)}
                  </span></div>
                )}
              </>;
            } },
            { key: 'value', label: 'In force', kind: 'num', sortValue: (k) => {
              const v = inForce(k.key)?.value;
              return v == null ? null : Number(v);
            }, render: (k) => {
              const cur = inForce(k.key);
              return <span className="n-fig">{cur ? show(cur, k.unit) : <span className="n-badge stop">none set</span>}</span>;
            } },
            { key: 'since', label: 'Since', kind: 'date', sortValue: (k) => inForce(k.key)?.effective_from ?? null,
              render: (k) => <span className="n-sub">{inForce(k.key) ? day(inForce(k.key)!.effective_from) : '—'}</span> },
            { key: 'hist', label: 'Values on file', kind: 'num', sortValue: (k) => historyOf(k.key).length,
              render: (k) => (
                <Button size="sm" aria-haspopup="dialog"
                  onClick={() => setOpen(k.key)}>
                  {historyOf(k.key).length} &rarr;
                </Button>
              ) },
            { key: 'act', label: '', noSort: true, className: 'num n-nowrap', render: (k) => (canEdit && (
              <>
                {/* Change is the common job; renaming and hiding a rate are rare, behind "⋯". */}
                <span className="n-row nowrap n-push">
                <Button size="sm" onClick={() => setChanging(k)}>Change</Button>
                <Menu label={`More for ${k.label}`} items={[
                  { label: 'Rename…', onSelect: () => setEditing(k) },
                  { label: k.active ? 'Hide' : 'Restore', disabled: busy, onSelect: () => run(() => setRateKindActive(k.key, !k.active)) },
                ]} />
                </span>
              </>
            )) },
          ]} />
      </div>

      {/* Every value a rate has had, newest first, in a panel beside the list. */}
      {history && (
        <Modal title={`${history.label}: every value on file`} onClose={() => setOpen(null)}>
          <DataTable<Rate> compact stickyKey="payroll.setup.rate-history" caption={`Every value of ${history.label}`}
            rows={historyOf(history.key)} rowKey={(r) => r.id}
            columns={[
              { key: 'effective_from', label: 'From', kind: 'date', render: (r) => <span className="n-mono n-small">
                {day(r.effective_from)}
                {r.id === inForce(history.key)?.id && <>{' '}<span className="n-badge gold">in force</span></>}
              </span> },
              { key: 'value', label: 'Value', kind: 'num', sortValue: (r) => (r.value == null ? null : Number(r.value)),
                render: (r) => show(r, history.unit) },
              { key: 'note', label: 'Why', render: (r) => <span className="n-sub">{r.note == null ? '—' : <WithHidden text={r.note} />}</span> },
              { key: 'act', label: '', noSort: true, className: 'num', render: (r) => (canEdit && (
                <Button size="sm" disabled={busy}
                  onClick={() => setConfirmSpec({
                    title: `Remove the ${history.label} value from ${day(r.effective_from)}`,
                    danger: true,
                    body: (<p>
                      Any run dated on or after {day(r.effective_from)}{' '}
                      will fall back to whichever value came before it.
                      Use this to undo a value entered by mistake, not
                      to change one that was right at the time.
                    </p>),
                    confirmLabel: 'Remove it',
                    onConfirm: async () => {
                      const res = await run(() => deletePayrollRate(r.id));
                      if (res.ok) setConfirmSpec(null);
                    },
                  })}>Remove</Button>
              )) },
            ]} />
        </Modal>
      )}

      {combined !== null && (
        <div className="n-card">
          <div className="n-card-body n-row">
            <div>
              <div className="n-label">Combined load</div>
              <div className="n-fig">
                {showRate(combined, 'percent')}
              </div>
            </div>
            <p className="n-sub n-measure n-m0 n-grow">
              Employer tax plus our fee. This is what a contractor's pay and gas are marked
              up by on the bill. It is worked out from the two rates above rather than kept
              separately, so it cannot drift out of step with them.
            </p>
          </div>
        </div>
      )}

      {changing && (
        <Modal title={`Change ${changing.label}`} onClose={() => setChanging(null)}>
          <p className="n-sub n-m0">
            This adds a value from a date forward. The current one is kept, so every run
            already on file goes on reading the rate it was calculated with.
          </p>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => savePayrollRate(changing.key, fd));
            if (r.ok) setChanging(null);
          }}>
            <div className="n-form-grid">
              <div className="n-field">
                <label>New value</label>
                {changing.unit === 'weekday' ? (
                  <select className="n-select" name="value"
                    defaultValue={rateToInput(inForce(changing.key)?.value ?? 0, changing.unit)}>
                    {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                  </select>
                ) : (
                  <input name="value" className="n-input money" required autoFocus
                    defaultValue={inForce(changing.key)
                      ? rateToInput(inForce(changing.key)!.value, changing.unit) : ''} />
                )}
                <div className="n-sub">{UNITS[changing.unit]?.hint ?? ''}</div>
              </div>
              <div className="n-field">
                <label>In force from</label>
                <input className="n-input" type="date" name="effective_from" required defaultValue={today} />
                <div className="n-sub">Runs whose period ends on or after this read it.</div>
              </div>
            </div>
            <div className="n-field">
              <label>Why it changed</label>
              <input className="n-input" name="note" placeholder="optional, but the next person will thank you" />
            </div>
            <div className="n-row end">
              <Button onClick={() => setChanging(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? 'Saving…' : 'Set the new rate'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {editing && (
        <Modal title={`Rename ${editing.label}`} onClose={() => setEditing(null)}>
          <p className="n-sub n-m0">
            The wording only. What this rate does, and where the calculation reads it, is
            fixed.
          </p>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => savePayrollRateKind(editing.key, fd));
            if (r.ok) setEditing(null);
          }}>
            <div className="n-field">
              <label>Name</label>
              <input className="n-input" name="label" required autoFocus defaultValue={editing.label} />
            </div>
            <div className="n-field">
              <label>What it means</label>
              <input className="n-input" name="blurb" defaultValue={editing.blurb ?? ''} />
              <div className="n-sub">Shown beside the rate, so nobody has to guess.</div>
            </div>
            <div className="n-form-grid">
              <div className="n-field">
                <label>How the number reads</label>
                <select className="n-select" name="unit" defaultValue={editing.unit} disabled>
                  {Object.entries(UNITS).map(([k, u]) => (
                    <option key={k} value={k}>{u.label}</option>
                  ))}
                </select>
                <div className="n-sub">
                  Fixed — changing it would restate every value on file.
                </div>
              </div>
              <div className="n-field">
                <label>Order</label>
                <input name="sort_order" type="number" className="n-input"
                  defaultValue={editing.sort_order} />
              </div>
            </div>
            <input type="hidden" name="unit" value={editing.unit} />
            <div className="n-row end">
              <Button onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>Save changes</Button>
            </div>
          </form>
        </Modal>
      )}

      {confirmSpec && (
        <Confirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onClose={() => setConfirmSpec(null)}
          onConfirm={() => { void confirmSpec.onConfirm(); }}>{confirmSpec.body}</Confirm>
      )}
    </>
  );
}
