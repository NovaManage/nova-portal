'use client';

import { useState } from 'react';
import { Button, DataTable, Drawer as Modal, Confirm, type ConfirmSpec, Menu } from '@/components/ui';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { GL_ROLES } from '@/lib/payroll';
import {
  saveGlAccount, saveInvoiceTarget, setInvoiceTargetActive, deleteInvoiceTarget,
  setInvoiceAccountForAll,
} from '@/lib/payroll-actions';

/**
 * Where the money posts.
 *
 * Two separate things that both used to be written into the calculation: the
 * general ledger account each kind of bill line goes to, and the Rent Manager
 * account each group of properties is invoiced on. Both are numbers that change
 * when a chart of accounts changes, so both belong here.
 */
export default function AccountsPanel({ glAccounts, targets, properties, groups }: any) {
  const { run, busy } = useRun();
  const canEdit = useCan('payroll.setup', 'edit');
  const [editingGl, setEditingGl] = useState<any | null>(null);
  const [editingTarget, setEditingTarget] = useState<any | 'new' | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [bulk, setBulk] = useState('');

  const byRole = new Map(glAccounts.map((g: any) => [g.role, g]));
  const live = properties.filter((p: any) => p.active);
  const regular = targets.filter((t: any) => t.run_type === 'regular');

  /* A property on a payroll bill that no invoice target picks up is billed to
     an owner and never invoiced to them, which is the one failure here that
     costs real money. */
  const namedAnywhere = new Set(regular.flatMap((t: any) => t.short_names ?? []));
  const catchAllGroups = new Set(regular.filter((t: any) => t.catch_all && t.active)
    .map((t: any) => t.source_group));
  const billable = live.filter((p: any) => (p.units ?? 0) > 0
    && groups.some((g: any) => g.kind === 'payroll' && g.location_key === p.payroll_location));
  const groupOf = (p: any) => groups.find((g: any) => g.kind === 'payroll'
    && g.location_key === p.payroll_location)?.key;
  const orphans = billable.filter((p: any) =>
    !namedAnywhere.has(p.short_name) && !catchAllGroups.has(groupOf(p)));
  const ghosts = regular.flatMap((t: any) => (t.short_names ?? [])
    .filter((n: string) => !live.some((p: any) => p.short_name === n))
    .map((n: string) => `${n} (on ${t.label})`));
  const accountsUsed: string[] = [...new Set(regular
    .map((t: any) => t.account_number).filter(Boolean))] as string[];

  return (
    <>
      <div className="n-card">
        <header className="n-card-head"><h2>What each kind of line posts to</h2></header>
        <div className="n-card-body">
          <p className="n-sub n-measure n-m0">
            The calculation decides what kind of line something is; this decides the account
            number that kind of line carries. Changing one here changes every run from the
            next time it is opened, including runs already on file — so a run that has already
            been exported should be re-exported if these move.
          </p>
        </div>
        <DataTable<any> stickyKey="payroll.setup.gl" caption="What each kind of line posts to"
          rows={GL_ROLES as any[]} rowKey={(r) => r.role}
          columns={[
            { key: 'label', label: 'Kind of line', render: (r) => <span className="n-strong">{r.label}</span> },
            { key: 'code', label: 'Account', sortValue: (r) => (byRole.get(r.role) as any)?.code ?? null,
              render: (r) => <span className="n-fig">{(byRole.get(r.role) as any)?.code ?? <span className="n-badge stop">not set</span>}</span> },
            { key: 'what', label: 'What lands on it', render: (r) => <span className="n-footnote">{r.what}</span> },
            { key: 'act', label: '', noSort: true, className: 'num', render: (r) => (canEdit && (
              <Button size="sm" onClick={() => setEditingGl({ ...r, ...((byRole.get(r.role) as any) ?? {}) })}>
                Change
              </Button>
            )) },
          ]} />
      </div>

      <div className="n-card">
        <header className="n-card-head">
          <h2>Where payroll is invoiced</h2>
          {canEdit && (
            <Button variant="primary" onClick={() => setEditingTarget('new')}>+ Add an invoice</Button>
          )}
        </header>
        <div className="n-card-body">
          <p className="n-sub n-measure n-m0">
            A bill charges the owner; an invoice records the same money against the account it
            is collected on. Every property on a payroll bill has to belong to exactly one of
            these, or it is billed and never invoiced — which is the one mistake here that
            quietly loses money. An invoice that takes the rest of its bill picks up anything
            no other invoice names, so a new property needs no change.
          </p>
        </div>

        {orphans.length > 0 && (
          <div className="n-card-body">
            <div className="n-alert stop n-m0">
              <strong>{orphans.length} propert{orphans.length === 1 ? 'y is' : 'ies are'} on a
              payroll bill but on no invoice:</strong>{' '}
              {orphans.slice(0, 10).map((p: any) => p.short_name).join(', ')}
              {orphans.length > 10 && `, and ${orphans.length - 10} more`}. Add them to an
              invoice, or mark their bill’s invoice as taking the rest.
            </div>
          </div>
        )}
        {ghosts.length > 0 && (
          <div className="n-card-body">
            <div className="n-alert warn n-m0">
              <strong>Named on an invoice but not a property:</strong> {ghosts.join(', ')}.
              Nothing will be invoiced for those names.
            </div>
          </div>
        )}

        <DataTable<any> stickyKey="payroll.setup.invoices" caption="Where payroll is invoiced"
          rows={regular} rowKey={(t) => t.id} onRowClick={canEdit ? (t) => setEditingTarget(t) : undefined}
          rowClass={(t) => (t.active ? undefined : 'dim')}
          columns={[
            { key: 'label', label: 'Invoice', render: (t) => <span className="n-strong">{t.label}</span> },
            { key: 'account_number', label: 'Rent Manager account',
              render: (t) => <span className="n-mono">{t.account_number ?? <span className="n-badge stop">not set</span>}</span> },
            { key: 'charge_prefix', label: 'Charge codes',
              render: (t) => <span className="n-mono n-small">{t.charge_prefix}W&nbsp;· {t.charge_prefix}T&nbsp;· {t.charge_prefix}WC</span> },
            { key: 'covers', label: 'Covers', sortValue: (t) => (t.catch_all ? `~${t.source_group}` : (t.short_names ?? []).join(', ')),
              render: (t) => <span className="n-small">
                {t.catch_all
                  ? <span className="n-badge gold">the rest of {
                    groups.find((g: any) => g.key === t.source_group)?.label ?? t.source_group
                  }</span>
                  : (t.short_names ?? []).join(', ') || '—'}
              </span> },
            { key: 'act', label: '', noSort: true, className: 'num n-nowrap', render: (t) => (canEdit && (
              <>
                {/* Edit, and the rare ones behind "⋯" (as on People and Properties). */}
                <span className="n-row nowrap n-push">
                <Button size="sm" onClick={() => setEditingTarget(t)}>Edit</Button>
                <Menu label={`More for ${t.label ?? t.code ?? ''}`} items={[
                  { label: t.active ? 'Hide' : 'Restore', disabled: busy, onSelect: () => run(() => setInvoiceTargetActive(t.id, !t.active)) },
                  'divider',
                  { label: 'Delete…', danger: true, disabled: busy, onSelect: () => setConfirmSpec({
                    title: `Delete ${t.label}`, danger: true,
                    body: (<p>
                      Whatever it covers will then be billed and not invoiced, and
                      runs will refuse to export until something else covers it.
                    </p>),
                    confirmLabel: 'Delete',
                    onConfirm: async () => {
                      const r = await run(() => deleteInvoiceTarget(t.id));
                      if (r.ok) setConfirmSpec(null);
                    },
                  }) },
                ]} />
                </span>
              </>
            )) },
          ]} />

        {canEdit && (
          <div className="n-card-body n-ruled n-stack tight">
            <h3 className="n-h3 n-m0">
              Put every payroll invoice on one account
            </h3>
            <p className="n-footnote n-measure n-m0">
              Where every payroll invoice posts to the same Rent Manager account, set it once
              here rather than on each line above.{' '}
              {accountsUsed.length === 1
                ? `They are all on ${accountsUsed[0]} today.`
                : accountsUsed.length
                  ? `They are on ${accountsUsed.length} different accounts today: `
                    + `${accountsUsed.join(', ')}.`
                  : 'None of them has an account against it.'}
            </p>
            <div className="n-toolbar-form">
              <div className="n-field n-field-narrow">
                <label htmlFor="bulk-account">Account number or name</label>
                <input id="bulk-account" className="n-input n-tabular" value={bulk} onChange={(e) => setBulk(e.target.value)}
                  placeholder={accountsUsed[0] ?? 'Fingercheck'} />
              </div>
              <Button disabled={busy || !bulk.trim()}
                onClick={async () => {
                  const r = await run(() => setInvoiceAccountForAll('regular', bulk));
                  if (r.ok) setBulk('');
                }}>Set them all</Button>
            </div>
          </div>
        )}
      </div>

      {editingGl && (
        <Modal title={editingGl.label} onClose={() => setEditingGl(null)}>
          <p className="n-sub n-m0">{editingGl.what}</p>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => saveGlAccount(editingGl.role, fd));
            if (r.ok) setEditingGl(null);
          }}>
            <div className="n-form-grid">
              <div className="n-field">
                <label>Account number</label>
                <input name="code" className="n-input n-tabular" required autoFocus
                  defaultValue={editingGl.code ?? ''} />
              </div>
              <div className="n-field">
                <label>What to call it</label>
                <input className="n-input" name="label" defaultValue={editingGl.label ?? ''} />
              </div>
              <div className="n-field">
                <label>Note</label>
                <input className="n-input" name="used_for" defaultValue={editingGl.used_for ?? ''} />
                <div className="n-sub">Only for whoever reads this page next.</div>
              </div>
            </div>
            <div className="n-row end">
              <Button onClick={() => setEditingGl(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>Save</Button>
            </div>
          </form>
        </Modal>
      )}

      {editingTarget && (
        <Modal title={editingTarget === 'new' ? 'Add an invoice' : editingTarget.label}
          onClose={() => setEditingTarget(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() =>
              saveInvoiceTarget(editingTarget === 'new' ? null : editingTarget.id, fd));
            if (r.ok) setEditingTarget(null);
          }}>
            <div className="n-form-grid">
              <div className="n-field">
                <label>Name</label>
                <input className="n-input" name="label" required autoFocus
                  defaultValue={editingTarget === 'new' ? '' : editingTarget.label} />
              </div>
              <div className="n-field">
                <label>Rent Manager account</label>
                <input name="account_number" className="n-tabular"
                  defaultValue={editingTarget === 'new' ? ''
                    : editingTarget.account_number ?? ''} />
              </div>
            </div>
            <div className="n-form-grid">
              <div className="n-field">
                <label>Charge prefix</label>
                <input name="charge_prefix" className="n-input n-tabular" required
                  defaultValue={editingTarget === 'new' ? '' : editingTarget.charge_prefix} />
                <div className="n-sub">
                  Three charges are written: prefix + W for wages, T for tax, WC for comp.
                </div>
              </div>
              <div className="n-field">
                <label>Which bill it draws from</label>
                <select className="n-select" name="source_group"
                  defaultValue={editingTarget === 'new' ? '' : editingTarget.source_group ?? ''}>
                  <option value="">—</option>
                  {groups.filter((g: any) => g.kind === 'payroll').map((g: any) => (
                    <option key={g.key} value={g.key}>{g.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="n-field">
              <label>Properties it covers</label>
              <input name="short_names" className="n-tabular"
                defaultValue={editingTarget === 'new' ? ''
                  : (editingTarget.short_names ?? []).join(', ')} />
              <div className="n-sub">
                Short names, comma separated. Leave empty and tick the box below to take
                everything on that bill no other invoice names.
              </div>
            </div>
            <label className="n-check">
              <input type="checkbox" name="catch_all"
                defaultChecked={editingTarget === 'new' ? false : !!editingTarget.catch_all} />
              Take the rest of that bill — anything no other invoice names
            </label>
            <input type="hidden" name="run_type"
              value={editingTarget === 'new' ? 'regular' : editingTarget.run_type} />
            <input type="hidden" name="sort_order"
              value={editingTarget === 'new' ? 99 : editingTarget.sort_order ?? 99} />
            <div className="n-row end">
              <Button onClick={() => setEditingTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {editingTarget === 'new' ? 'Add it' : 'Save'}
              </Button>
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
