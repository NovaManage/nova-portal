'use client';

import { docTooBig } from '@/lib/doc-limit';
import { todayNY } from '@/lib/dates';
import { useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/Toast';
import { useCan } from '@/components/Session';
import type { ConfirmSpec } from "@/components/ui";
import { Confirm as SysConfirm, Alert, Badge, Button, Card, CardBody, CardHead, DataTable, Empty, Field, TextButton, fmtDate, fmtMoney } from "@/components/ui";
import { useRun } from '@/lib/useRun';
import { supabaseBrowser } from '@/lib/supabase/client';
import {
  saveAllocations, saveInstallmentPlan, recordDocument, supersedeDocument, signedDocumentUrl,
} from '@/lib/actions';

const addMonths = (iso: string, n: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, d)).toISOString().slice(0, 10);
};

/* ------------------------------------------------------------- allocations */

export function Allocations({ policyId, rows, totalPremium, editing, onDone }: {
  editing: boolean; onDone: () => void;
  policyId: string;
  rows: { id: string; premium: string | null;
    properties: { name: string; unit_count: number | null } | null;
    entities: { name: string } | null }[];
  totalPremium: number;
}) {
  const { run, busy } = useRun();
  const [vals, setVals] = useState<Record<string, string>>(
    Object.fromEntries(rows.map((r) => [r.id, r.premium ?? '']))
  );

  const sum = Object.values(vals).reduce((s, v) => s + (parseFloat(v) || 0), 0);
  const diff = totalPremium - sum;
  const totalUnits = rows.reduce((s, r) => s + (r.properties?.unit_count ?? 0), 0);

  function splitByUnits() {
    if (!totalUnits) return;
    const next: Record<string, string> = {};
    let running = 0;
    rows.forEach((r, i) => {
      const units = r.properties?.unit_count ?? 0;
      let v = Math.round((totalPremium * units) / totalUnits * 100) / 100;
      if (i === rows.length - 1) v = Math.round((totalPremium - running) * 100) / 100;
      running += v;
      next[r.id] = v.toFixed(2);
    });
    setVals(next);
  }

  return (
    <>
      <div className="n-table-wrap">
        <table className="n-table">
          <thead>
            <tr><th>Property</th><th>Entity</th><th className="num">Units</th>
              <th className="num n-col-md">Premium</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.properties?.name ?? <em className="n-sub">entity level</em>}</td>
                <td className="n-small">{r.entities?.name}</td>
                <td className="num n-mono">{r.properties?.unit_count ?? '—'}</td>
                {/* The figure sits in the cell itself, on the row's baseline: wrapped in a padded
                    block it stood about 8px below the property name beside it. */}
                {editing ? (
                  <td>
                    <input className="n-input money" inputMode="decimal" value={vals[r.id] ?? ''}
                      placeholder="0.00"
                      onChange={(e) => setVals({ ...vals, [r.id]: e.target.value })} />
                  </td>
                ) : (
                  <td className="num">
                    {vals[r.id] ? fmtMoney(parseFloat(vals[r.id])) : <Badge tone="warn">Not set</Badge>}
                  </td>
                )}
              </tr>
            ))}
            <tr className="strong">
              {/* Words in the body font: mono is for the figures down a column only. */}
              <td colSpan={3}>Total allocated</td>
              <td className="num">
                {fmtMoney(sum)}
                <span className={`n-sub ${Math.abs(diff) < 0.005 ? 'n-tone-ok' : 'n-tone-warn'}`}>
                  {Math.abs(diff) < 0.005 ? 'Matches the premium' : `${fmtMoney(diff)} to allocate`}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {editing && (
        <div className="n-row">
          <div >
            <Button variant="primary" disabled={busy} onClick={async () => {
              const fd = new FormData();
              for (const [k, v] of Object.entries(vals)) fd.append(`alloc_${k}`, v);
              const r = await run(() => saveAllocations(policyId, fd));
              if (r.ok) onDone();
            }}>{busy ? 'Saving…' : 'Save breakdown'}</Button>
          </div>
          <div >
            <Button onClick={onDone}>Cancel</Button>
          </div>
          {rows.length > 1 && totalUnits > 0 && (
            <div >
              <Button onClick={splitByUnits}>
                Split by unit count
              </Button>
            </div>
          )}
          <div className="n-sub n-grow">
            Splitting by units is a fallback. A breakdown from the carrier is a defensible
            number; a formula is not.
          </div>
        </div>
      )}
    </>
  );
}

/* --------------------------------------------------------------- documents */

export function Documents({ policyId, docs }: { policyId: string; docs: any[] }) {
  const toast = useToast();
  const canEdit = useCan('insurance.policies', 'edit');
  const { run } = useRun();
  const [uploading, setUploading] = useState(false);
  const [kind, setKind] = useState('policy');
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [check, setCheck] = useState<any | null>(null);
  const [checking, setChecking] = useState(false);

  /* A finance agreement is the document the office reconciles by hand, so it
     is read as soon as it arrives and held against the terms already entered.
     Nothing is changed by this: it only says where the two disagree. */
  async function readAgreement(storagePath: string, fileName: string) {
    setChecking(true); setCheck(null);
    try {
      const res = await fetch('/api/doc-read', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ policyId, storagePath, fileName, kind: 'finance_agreement' }),
      });
      const data = await res.json();
      setCheck(res.ok ? { ...data, fileName } : { error: data.error ?? 'Could not read it.' });
    } catch (e: any) {
      setCheck({ error: String(e?.message ?? e) });
    } finally { setChecking(false); }
  }

  async function upload(file: File) {
    const big = docTooBig(file);
    if (big) { toast(big, false); return; }
    setUploading(true);
    const safe = file.name.replace(/[^\w.\-]+/g, '_');
    const path = `${policyId}/${Date.now()}_${safe}`;
    const { error } = await supabaseBrowser().storage
      .from('policy-documents').upload(path, file, { upsert: false });
    if (error) { setUploading(false); toast(error.message, false); return; }

    const fd = new FormData();
    fd.append('kind', kind);
    fd.append('file_name', file.name);
    fd.append('storage_path', path);
    fd.append('mime_type', file.type || 'application/octet-stream');
    fd.append('byte_size', String(file.size));
    await run(() => recordDocument(policyId, fd));
    setUploading(false);
    if (kind === 'finance_agreement') await readAgreement(path, file.name);
  }

  async function open(path: string) {
    const url = await signedDocumentUrl(path);
    if (url) window.open(url, '_blank');
    else toast('Could not open that file.', false);
  }

  const kindWord = (k: string) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  return (
    <Card clip aria-labelledby="pdocs-h">
      <CardHead id="pdocs-h" title="Documents" sub={`${docs.length} attached`} />
        {docs.length > 0 && (
          <DataTable rows={docs} rowKey={(d: any) => d.id} stickyKey="ins.policy.docs" caption="Documents on this policy"
            onRowClick={(d: any) => open(d.storage_path)}
            columns={[
              { key: 'file_name', label: 'File', render: (d: any) => <TextButton onClick={() => open(d.storage_path)}>{d.file_name}</TextButton> },
              { key: 'kind', label: 'Kind', render: (d: any) => <Badge>{kindWord(d.kind)}</Badge> },
              { key: 'byte_size', label: 'Size', kind: 'num', render: (d: any) => (d.byte_size ? `${Math.round(d.byte_size / 1024)} KB` : '—') },
              { key: 'uploaded_at', label: 'Added', render: (d: any) => fmtDate(d.uploaded_at) },
              { key: 'act', label: 'Actions', noSort: true, render: (d: any) => (<span className="n-row nowrap">
                {d.kind === 'finance_agreement' && (
                  <Button size="sm" busy={checking}
                    onClick={() => readAgreement(d.storage_path, d.file_name)}>
                    Check against the record
                  </Button>
                )}
                {canEdit && (
                <Button size="sm" variant="quiet-danger" onClick={() => setConfirmSpec({
                  title: 'Remove this document',
                  danger: true,
                  typeToConfirm: 'REMOVE',
                  body: (<>
                    <p>
                      <strong>{d.file_name}</strong>
                      <span className="n-block n-footnote">
                        {kindWord(d.kind)}&nbsp;· added {fmtDate(d.uploaded_at)}
                      </span>
                    </p>
                    <p>
                      It comes off the policy and stops appearing anywhere in the
                      portal. The file itself stays in storage and the change log
                      records the removal, so it can be put back if this was a mistake.
                    </p>
                    {d.kind === 'refund_evidence' && (
                      <p className="n-tone-stop">
                        This is refund evidence: the proof a refund actually arrived.
                        Be sure before removing it.
                      </p>
                    )}
                  </>),
                  confirmLabel: 'Remove document',
                  onConfirm: async () => {
                    await run(() => supersedeDocument(policyId, d.id));
                    setConfirmSpec(null);
                  },
                })}>Remove…</Button>
                )}
              </span>) },
            ]} />
        )}

      <CardBody>
        {canEdit && (
        <div className="n-stack">
          <Field label="Document kind" htmlFor="pdoc-kind">
            <select id="pdoc-kind" className="n-select" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="policy">Policy / dec pages</option>
              <option value="quote">Quote</option>
              <option value="binder">Binder</option>
              <option value="loss_runs">Loss runs</option>
              <option value="invoice">Invoice</option>
              <option value="finance_agreement">Finance agreement</option>
              <option value="endorsement">Endorsement</option>
              <option value="cancellation_notice">Cancellation notice</option>
              <option value="refund_evidence">Refund evidence</option>
              <option value="other">Other</option>
            </select>
          </Field>
          {/* The file goes straight to storage as it is (FileDrop hands over base64), so the drop
              area is drawn with the system's .n-drop rather than the component. */}
          <div className="n-drop" aria-busy={uploading || undefined}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) upload(f);
            }}>
            {uploading ? 'Uploading…' : (
              <span>Drop a file here, or <TextButton onClick={() => fileRef.current?.click()}>choose one</TextButton>. Up to 25 MB.</span>
            )}
            <input ref={fileRef} type="file" hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
          </div>
          <div className="n-hint">
            Attach the refund check or credit memo under “Refund evidence”: that is what proves
            a refund arrived when someone asks a year from now.
          </div>
        </div>
        )}
        {!canEdit && docs.length === 0 && (
          <Empty title="No documents attached" />
        )}

        {checking && !check && (
          <div className="n-hint">Reading the agreement…</div>
        )}
        {check && <AgreementCheck check={check} onClose={() => setCheck(null)} />}
      </CardBody>
      {confirmSpec && (
        <SysConfirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} onConfirm={() => confirmSpec.onConfirm()}
          onClose={() => setConfirmSpec(null)}>{confirmSpec.body}</SysConfirm>
      )}
    </Card>
  );
}

/**
 * The finance agreement against the terms that were typed in.
 *
 * Every line here was compared in code, not by the reader: a cent of
 * difference on a finance charge is a real difference, and the whole point of
 * reading the paper is to catch a digit that went in wrong.
 */
function AgreementCheck({ check, onClose }: { check: any; onClose: () => void }) {
  if (check.error) {
    return (
      <Alert tone="stop" title="The agreement could not be read." action={{ label: 'Dismiss', onClick: onClose }}>
        {check.error}
      </Alert>
    );
  }
  const r = check.reading ?? {};
  const checks: any[] = check.checks ?? [];
  const off = checks.filter((c) => c.agrees === false);
  const unknown = checks.filter((c) => c.agrees === null
    && (c.document === '—' || c.portal === '—'));

  return (
    /* Inside the Documents card: a section between hairlines, since cards never nest. */
    <section className="n-stack n-mt-6" aria-labelledby="agr-h">
      <div className="n-section-title">
        <h2 id="agr-h">What the agreement says</h2>
        <span className="n-sub">
          {check.cached ? 'Read before, no charge'
            : check.cost == null ? ''
            : check.cost < 0.01 ? 'Under a cent to read'
            : fmtMoney(check.cost) + ' to read'}
        </span>
      </div>
      <div className="n-stack">
        {check.scanned && (
          <Alert tone="warn" title="This file is a scan.">
            There was no text in it, so the pages themselves were read. Check the figures against the paper.
          </Alert>
        )}
        {r.summary && <p>{r.summary}</p>}

        {checks.length > 0 ? (
          <>
            <Alert tone={off.length ? 'stop' : 'ok'} title={off.length
                ? `${off.length} figure${off.length === 1 ? '' : 's'} on the agreement `
                  + `${off.length === 1 ? 'does' : 'do'} not match what is entered.`
                : 'Every figure on the agreement matches what is entered.'}>
              {unknown.length > 0 ? `${unknown.length} could not be compared.` : null}
            </Alert>
            <DataTable rows={checks.map((c, i) => ({ ...c, i }))} rowKey={(c: any) => String(c.i)} caption="The agreement against the portal"
              defaultSort={null} attention={(c: any) => c.agrees === false}
              columns={[
                { key: 'item', label: 'Figure' },
                { key: 'document', label: 'The agreement', render: (c: any) => <span className="n-mono">{c.document}</span> },
                { key: 'portal', label: 'The portal', render: (c: any) => <span className="n-mono">{c.portal}</span> },
                { key: 'agrees', label: 'Agrees', sortValue: (c: any) => (c.agrees === true ? 1 : c.agrees === false ? 0 : null),
                  render: (c: any) => (c.agrees === true ? <Badge tone="ok">Agrees</Badge>
                    : c.agrees === false ? <Badge tone="stop">Differs</Badge> : <Badge>Not compared</Badge>) },
              ]} />
          </>
        ) : (
          <Alert tone="warn" title="No finance terms are entered on this policy to hold the agreement against.">
            What it says is below.
          </Alert>
        )}

        {(r.policies ?? []).length > 0 && (
          <div>
            <div className="n-label">
              Policies on the note
            </div>
            {r.policies.map((p: any, i: number) => (
              <div key={i} className="n-pair">
                <span className="n-tabular">{p.policy_number}
                  {p.carrier && <span className="n-sub">&nbsp;· {p.carrier}</span>}
                </span>
                <span className="n-tabular">{p.premium == null ? '—' : fmtMoney(p.premium)}</span>
              </div>
            ))}
          </div>
        )}

        {(r.not_stated ?? []).length > 0 && (
          <div>
            <div className="n-label">
              What it does not say
            </div>
            <ul className="n-bullets">
              {r.not_stated.map((q: string, i: number) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <Button size="sm" onClick={onClose}>Close the reading</Button>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------- payment schedule */

/**
 * One editor for both financed notes and carrier installments. Generate a
 * schedule from a count and a start date, then edit any amount — carrier
 * installments are frequently irregular and the first one often differs.
 */
export function InstallmentPlan({ policyId, premium, existing, payType }: {
  policyId: string; premium: number; existing: any[]; payType: string;
}) {
  const canEdit = useCan('insurance.policies', 'edit');
  const [editing, setEditing] = useState(canEdit && existing.length === 0);
  const { run, busy } = useRun();
  const [count, setCount] = useState(existing.length || 10);
  const [first, setFirst] = useState(
    existing[0]?.due_date ?? todayNY()
  );
  const [down, setDown] = useState('');
  const [rows, setRows] = useState<{ due: string; amt: string; kind: string; fee: string }[]>(
    existing.filter((e: any) => e.kind !== 'fee').map((e: any) => ({
      due: e.due_date, amt: String(e.amount), kind: e.kind,
      // a fee row shares the due date of the payment it belongs to
      fee: String(existing.find((f: any) => f.kind === 'fee' && f.due_date === e.due_date)?.amount ?? ''),
    }))
  );

  const total = rows.reduce((s, r) => s + (parseFloat(r.amt) || 0), 0);
  const feeTotal = rows.reduce((s, r) => s + (parseFloat(r.fee) || 0), 0);
  const diff = premium - total;

  function generate() {
    const d = parseFloat(down) || 0;
    const rest = Math.round((premium - d) * 100);
    const per = Math.floor(rest / count);
    const out: { due: string; amt: string; kind: string; fee: string }[] = [];
    if (d > 0) out.push({ due: first, amt: d.toFixed(2), kind: 'down_payment', fee: '' });
    let placed = 0;
    for (let i = 0; i < count; i++) {
      const cents = i === count - 1 ? rest - placed : per;
      placed += cents;
      out.push({
        due: addMonths(first, d > 0 ? i + 1 : i),
        amt: (cents / 100).toFixed(2),
        kind: 'installment',
        fee: '',
      });
    }
    setRows(out);
  }

  return (
    <div className="n-card">
      <div className="n-card-head">
        <h2>{payType === 'financed' ? 'Note payment schedule' : 'Carrier installment schedule'}</h2>
        <div className="n-row">
          <span className={`n-badge ${Math.abs(diff) < 0.005 ? 'ok' : 'mute'}`}>
            {fmtMoney(total)} scheduled
          </span>
          {canEdit && !editing && (
            <Button size="sm" onClick={() => setEditing(true)}>Edit</Button>
          )}
        </div>
      </div>
      <div className="n-card-body">
        {editing && (
        <>
        <p className="n-sub">
          {payType === 'financed'
            ? 'Generated from the finance terms, then editable — if the finance company restates the note, correct it here.'
            : 'Carrier schedules are irregular. Generate evenly, then edit each row to match the invoice. Nothing here is computed behind your back.'}
        </p>

        <div className="n-row">
          <div>
            <label>Payments</label>
            <input className="n-input money" type="number" min={1} max={24} value={count}
              onChange={(e) => setCount(parseInt(e.target.value || '1', 10))} />
          </div>
          <div>
            <label>First due</label>
            <input type="date" value={first} onChange={(e) => setFirst(e.target.value)} />
          </div>
          <div>
            <label>Down payment</label>
            <input className="n-input money" value={down} placeholder="0.00"
              onChange={(e) => setDown(e.target.value)} />
          </div>
          <div >
            <Button onClick={generate}>Generate</Button>
          </div>
        </div>
        </>
        )}

        {rows.length > 0 && (
          <>
            <div className="n-table-wrap">
              <table className="n-table">
                <thead><tr><th className="n-col-xs">#</th><th>Due</th><th>Kind</th>
                  <th className="num n-col-md">Amount</th>
                  <th className="num n-col-sm">Fee</th><th></th></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      <td className="n-mono" >{i + 1}</td>
                      <td>
                        {editing ? (
                          <input type="date" value={r.due} onChange={(e) => {
                            const n = [...rows]; n[i] = { ...n[i], due: e.target.value }; setRows(n);
                          }} />
                        ) : fmtDate(r.due)}
                      </td>
                      <td>
                        {editing ? (
                          <select className="n-select" value={r.kind} onChange={(e) => {
                            const n = [...rows]; n[i] = { ...n[i], kind: e.target.value }; setRows(n);
                          }}>
                            <option value="installment">Installment</option>
                            <option value="down_payment">Down payment</option>
                            <option value="full_payment">Full payment</option>
                            <option value="refund">Refund</option>
                          </select>
                        ) : <span className="n-badge">{r.kind.replace('_', ' ')}</span>}
                      </td>
                      <td>
                        {editing ? (
                          <input className="n-input money" inputMode="decimal" value={r.amt}
                            onChange={(e) => {
                              const n = [...rows]; n[i] = { ...n[i], amt: e.target.value }; setRows(n);
                            }} />
                        ) : <div className="num n-mono">{fmtMoney(parseFloat(r.amt) || 0)}</div>}
                      </td>
                      <td>
                        {editing ? (
                          <input className="n-input money" inputMode="decimal" value={r.fee} placeholder="0.00"
                            onChange={(e) => {
                              const n = [...rows]; n[i] = { ...n[i], fee: e.target.value }; setRows(n);
                            }} />
                        ) : <div className="num n-mono">
                              {fmtMoney(r.fee ? parseFloat(r.fee) : 0)}</div>}
                      </td>
                      <td className="num">
                        {editing && (
                          <Button size="sm"
                            onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                  <tr className="strong">
                    <td colSpan={3} className="num">
                      Scheduled / policy premium
                    </td>
                    <td className={`num n-mono ${Math.abs(diff) < 0.005 ? 'n-tone-ok' : 'n-tone-warn'}`}>
                      {fmtMoney(total)}<br />
                      <span className="n-note">
                        {Math.abs(diff) < 0.005 ? 'matches premium'
                          : diff > 0 ? `${fmtMoney(diff)} unscheduled`
                          : `${fmtMoney(-diff)} over premium`}
                      </span>
                    </td>
                    <td className="num n-mono" >
                      {fmtMoney(feeTotal)}
                    </td>
                    <td></td>
                  </tr>
                </tbody>
              </table>
            </div>
            {editing && (
            <div className="n-row">
              <div >
                <Button variant="primary" disabled={busy} onClick={async () => {
                  const fd = new FormData();
                  rows.forEach((r, i) => {
                    fd.append(`due_${i}`, r.due);
                    fd.append(`amt_${i}`, r.amt);
                    fd.append(`kind_${i}`, r.kind);
                    fd.append(`fee_${i}`, r.fee);
                  });
                  const res = await run(() => saveInstallmentPlan(policyId, fd));
                  if (res.ok) setEditing(false);
                }}>{busy ? 'Saving…' : 'Save schedule'}</Button>
              </div>
              {existing.length > 0 && (
                <div >
                  <Button
                    onClick={() => setEditing(false)}>Cancel</Button>
                </div>
              )}
              <div >
                <Button
                  onClick={() => setRows([...rows,
                  { due: first, amt: '', kind: 'installment', fee: '' }])}>
                  Add a row
                </Button>
              </div>
              <div className="n-sub n-grow">
                Payments should add up to the premium. Per-invoice billing fees go in the Fee
                column — they are the cost of paying over time, so they accrue as finance
                charge over the billing term rather than as premium.
              </div>
            </div>
            )}
          </>
        )}
        {!editing && rows.length === 0 && (
          <div className="n-empty">
            {canEdit ? 'No schedule yet. Press Edit to build one.' : 'No schedule recorded.'}
          </div>
        )}
      </div>
    </div>
  );
}
