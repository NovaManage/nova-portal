'use client';

import { Badge, Button, Card, CardHead, DataTable, Drawer, Empty, Footnote, Icon, TextButton, Toolbar, useSticky, type Column } from '@/components/ui';
import { useAddSignal } from './addSignal';
import { categoryTone } from '../policies/tones';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/Toast';
import { saveRef, setRefActive, deleteRef, type RefTable } from '@/lib/actions';
import type { ConfirmSpec } from "@/components/ui";
import { Confirm as SysConfirm } from "@/components/ui";
import { CATEGORY_LABEL, CATEGORY_SHORT, CATEGORY_ORDER } from '@/lib/format';
import { useCan } from '@/components/Session';

type Field = { key: string; label: string; type?: string; options?: { id: string; name: string }[] };

type Tab = {
  table: RefTable;
  label: string;
  blurb: string;
  fields: Field[];
};

/** The page head's Add button for each list. */
export const ADD_LABEL: Record<string, string> = {
  carriers: 'Add a carrier', brokerages: 'Add a brokerage', broker_contacts: 'Add a contact',
  policy_types: 'Add a policy type', finance_companies: 'Add a finance company', entities: 'Add an entity', gl_accounts: 'Add an account',
};

export default function ManageLists({ data, brokerages, glAccounts, table, adding, headless }: {
  /** Inside a Setup section, which carries the list's name: the card says what it is for, not its name again. */
  headless?: boolean;
  data: Record<string, any[]>;
  /** Presses of the page head's Add button. */
  adding?: number;
  /** Which list: the page's tabs choose it. */
  table: RefTable;
  brokerages: { id: string; name: string }[];
  glAccounts: { number: string; name: string }[];
}) {
  const toast = useToast();
  const router = useRouter();
  const canLists = useCan('insurance.lists', 'edit');
  // Entities and the chart of accounts: Lists › Policy types and accounts (owner, Nov 2026).
  const canShared = useCan('insurance.lists.types', 'edit');
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<{ mode: 'new' | 'edit'; row?: any } | null>(null);
  useAddSignal(adding, () => setDialog({ mode: 'new' }));
  const [showHidden, setShowHidden] = useSticky('ins.lists.hidden', false);

  const TABS: Tab[] = useMemo(() => [
    { table: 'carriers', label: 'Carriers',
      blurb: 'The company on the dec page. Merge duplicates by renaming one and hiding the other — policies keep pointing at whichever they were entered under.',
      fields: [{ key: 'name', label: 'Carrier name' }] },
    { table: 'brokerages', label: 'Brokerages',
      blurb: 'Who placed the policy.',
      fields: [{ key: 'name', label: 'Brokerage name' }] },
    { table: 'broker_contacts', label: 'Broker contacts',
      blurb: 'The person you actually call. Contacts are filtered by brokerage on the policy form.',
      fields: [
        { key: 'brokerage_id', label: 'Brokerage', type: 'select', options: brokerages },
        { key: 'name', label: 'Name' },
        { key: 'email', label: 'Email', type: 'email' },
        { key: 'phone', label: 'Phone' },
        { key: 'extension', label: 'Ext' },
      ] },
    { table: 'policy_types', label: 'Policy types',
      blurb: 'What a policy type is drives the coverage check; the GL account drives where its accrual posts. Package types cover property and liability together, so a property with a package needs neither separately.',
      fields: [
        { key: 'code', label: 'Code' },
        { key: 'name', label: 'Description' },
        { key: 'category', label: 'What it is', type: 'category' },
        { key: 'gl_account_premium', label: 'GL — premium', type: 'gl' },
        { key: 'gl_account_finance', label: 'GL — finance charge', type: 'gl' },
        { key: 'gl_account_billing_fee', label: 'GL — billing fee', type: 'gl' },
      ] },

    { table: 'gl_accounts', label: 'Chart of accounts',
      blurb: 'The Rent Manager accounts an accrual can post to. Premium goes to its '
        + 'insurance account, the cost of borrowing to 6003, and a flat per-invoice '
        + 'charge to 5010 Bank Charges.',
      fields: [
        { key: 'number', label: 'Account' },
        { key: 'name', label: 'Name' },
        { key: 'parent', label: 'Subaccount of' },
        { key: 'postable', label: 'Can post to it', type: 'bool' },
      ] },
    { table: 'finance_companies', label: 'Finance companies',
      blurb: 'Premium finance lenders. Not carriers — the carrier writes the policy, the finance company lends you the premium.',
      fields: [{ key: 'name', label: 'Company name' }] },
    { table: 'entities', label: 'Entities',
      blurb: 'The LLCs that own the properties.',
      fields: [{ key: 'name', label: 'Entity name' }] },
  ], [brokerages, glAccounts]);

  const tab = table;
  const [q, setQ] = useSticky(`ins.lists.${table}.q`, '');
  const SINGULAR: Record<string, string> = {
    carriers: 'carrier', brokerages: 'brokerage', broker_contacts: 'contact',
    policy_types: 'policy type', finance_companies: 'finance company', entities: 'entity', gl_accounts: 'account',
  };
  const active = TABS.find((t) => t.table === tab)!;
  const singular = SINGULAR[tab];
  const canEdit = tab === 'entities' || tab === 'gl_accounts' ? canShared : canLists;
  const rows = (data[tab] ?? []).filter((r) => showHidden || r.active !== false);
  const shown = rows.filter((r) => !q.trim() || active.fields.map((f) => String(r[f.key] ?? '')).join(' ').toLowerCase().includes(q.trim().toLowerCase()));

  async function submit(e: React.FormEvent<HTMLFormElement>, id: string | null) {
    e.preventDefault();
    setBusy(true);
    const r = await saveRef(tab, id, new FormData(e.currentTarget));
    setBusy(false);
    toast(r.ok ? (r as any).message : (r as any).error, r.ok);
    if (r.ok) { setDialog(null); router.refresh(); }
  }

  async function toggle(id: string, nowActive: boolean) {
    setBusy(true);
    const r = await setRefActive(tab, id, !nowActive);
    setBusy(false);
    toast(r.ok ? (r as any).message : (r as any).error, r.ok);
    if (r.ok) router.refresh();
  }

  function fieldInput(f: Field, row?: any) {
    if (f.type === 'category') {
      return (
        <select id={`ref-${f.key}`} className="n-select" name={f.key} defaultValue={row?.[f.key] ?? ''} required>
          <option value="">—</option>
          {CATEGORY_ORDER.map((c) => (
            <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
          ))}
        </select>
      );
    }
    if (f.type === 'bool') {
      return (
        <select id={`ref-${f.key}`} className="n-select" name={f.key} defaultValue={row?.[f.key] === false ? 'no' : 'yes'}>
          <option value="yes">Yes — accruals can post here</option>
          <option value="no">No — heading only</option>
        </select>
      );
    }
    if (f.type === 'gl') {
      return (
        <select id={`ref-${f.key}`} className="n-select" name={f.key} defaultValue={row?.[f.key] ?? ''}>
          <option value="">— not assigned —</option>
          {glAccounts.map((a) => (
            <option key={a.number} value={a.number}>{a.number}&nbsp;· {a.name}</option>
          ))}
        </select>
      );
    }
    if (f.type === 'select') {
      return (
        <select id={`ref-${f.key}`} className="n-select" name={f.key} defaultValue={row?.[f.key] ?? ''} required>
          <option value="">—</option>
          {(f.options ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      );
    }
    return <input id={`ref-${f.key}`} name={f.key} type={f.type ?? 'text'} defaultValue={row?.[f.key] ?? ''}
      required={f.key === active.fields[0].key || f.key === 'name'} />;
  }

  const brokerageName = (id: string) => brokerages.find((b) => b.id === id)?.name ?? '—';

  /* Everything but a name, an email or a brokerage stays on one line: a badge or a code wrapping
     beside a half-empty column is what the layout check flags (and it reads badly). */
  const cell = (f: Field, r: any) => (['name', 'email', 'brokerage_id'].includes(f.key) ? cellOf(f, r)
    : <span className="n-nowrap">{cellOf(f, r)}</span>);
  const cellOf = (f: Field, r: any) => (
    f.key === 'postable' ? (r[f.key] === false ? <Badge>heading</Badge> : <Badge tone="ok">postable</Badge>)
    : f.key === 'category' ? <Badge tone={categoryTone(r[f.key])}>{CATEGORY_SHORT[r[f.key]] ?? r[f.key]}</Badge>
    : f.key.startsWith('gl_account') ? (r[f.key] ? <span className="n-tabular">{r[f.key]}</span> : <Badge tone="warn">not set</Badge>)
    : f.key === 'brokerage_id' ? brokerageName(r[f.key])
    : f.key === 'code' ? <Badge>{r[f.key]}</Badge>
    // Empty is left blank, not a dash on every row (an extension most contacts don't have).
    // Short codes and numbers stay on one line; names and emails wrap.
    : (r[f.key] ?? '')
  );
  /* A column empty on every row says nothing (no policy type has a billing-fee account yet):
     it is left out of the table, and stays on the form. */
  const filled = (f: Field) => ['name', 'postable', 'category', 'code'].includes(f.key)
    || shown.some((r: any) => r[f.key] != null && r[f.key] !== '');
  const cols: Column<any>[] = [
    ...active.fields.filter(filled).map((f) => ({
      // The name opens the record (as a click on the row does): no Edit button on every row.
      key: f.key, label: f.label, render: (r: any) => <>{f.key === 'name' && canEdit && r.name
        ? <TextButton onClick={() => setDialog({ mode: 'edit', row: r })}>{cell(f, r)}</TextButton> : cell(f, r)}{f === active.fields[0] && r.active === false && <> <Badge>hidden</Badge></>}</>,
      sortValue: (r: any) => (f.key === 'brokerage_id' ? brokerageName(r[f.key]) : r[f.key] == null ? null : String(r[f.key])),
    })),
  ];

  return (
    <>
      <Card clip>
        {headless ? <div className="n-card-body"><p className="n-sub n-measure n-m0">{active.blurb}</p></div>
          : <CardHead title={`${active.label}\u00a0· ${rows.length}`} sub={active.blurb} />}
        <Toolbar end={<label className="n-check"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Show hidden</label>}>
          <div className="n-search"><Icon name="search" />
            <input className="n-input sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Filter ${active.label.toLowerCase()}`} aria-label={`Filter ${active.label.toLowerCase()}`} />
          </div>
        </Toolbar>
        <DataTable columns={cols} rows={shown} rowKey={(r) => r.id} stickyKey={`ins.lists.${tab}`} caption={active.label}
          onRowClick={canEdit ? (r) => setDialog({ mode: 'edit', row: r }) : undefined}
          empty={<Empty title="Nothing here yet">{canEdit ? `Use “${ADD_LABEL[tab]}”${headless ? ' above' : ' at the top of the page'}.` : 'Nothing has been added.'}</Empty>} />
      </Card>
      <Footnote>Policies point at these records and the change log has to stay readable, so hiding is the usual way to retire one: a hidden record disappears from every picker but keeps every policy that already uses it. Delete works only for a record nothing points at.</Footnote>

      {confirmSpec && (
        <SysConfirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onConfirm={() => confirmSpec.onConfirm()}
          onClose={() => setConfirmSpec(null)}>{confirmSpec.body}</SysConfirm>
      )}

      {dialog && (
        <Drawer title={dialog.mode === 'new' ? `Add ${singular}` : `Edit ${singular}`} context={active.label}
          onClose={() => setDialog(null)} note="Recorded in the change log."
          footer={<>
            {dialog.mode === 'edit' && dialog.row && (
              <>
                <Button size="sm" disabled={busy} onClick={async () => { await toggle(dialog.row.id, dialog.row.active !== false); setDialog(null); }}>
                  {dialog.row.active === false ? 'Restore it' : 'Hide it'}
                </Button>
                <Button size="sm" variant="quiet-danger" disabled={busy} onClick={() => {
                  const r = dialog.row;
                  setDialog(null);
                  setConfirmSpec({
                    title: `Delete ${r[active.fields[0].key] ?? singular}`, danger: true,
                    body: <p>This removes the record outright. It only works if nothing points at it; anything still in use has to be hidden instead, and you will be told which.</p>,
                    confirmLabel: 'Delete it',
                    onConfirm: async () => {
                      setBusy(true);
                      const res = await deleteRef(tab, r.id);
                      setBusy(false);
                      toast(res.ok ? (res as any).message : (res as any).error, res.ok);
                      if (res.ok) { setConfirmSpec(null); router.refresh(); }
                    },
                  });
                }}>Delete…</Button>
              </>
            )}
            <Button onClick={() => setDialog(null)}>Cancel</Button>
            <Button type="submit" form="ref-form" variant="primary" busy={busy}>{dialog.mode === 'new' ? `Add ${singular}` : 'Save changes'}</Button>
          </>}>
          <form id="ref-form" className="n-stack" onSubmit={(e) => submit(e, dialog.row?.id ?? null)}>
            {active.fields.map((f) => (
              <div className="n-field" key={f.key}>
                <label htmlFor={`ref-${f.key}`}>{f.label}</label>
                {fieldInput(f, dialog.row)}
              </div>
            ))}
          </form>
        </Drawer>
      )}
    </>
  );
}
