'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Page, PageHead, Detail, Card, CardHead, CardBody, Field, Button, Alert, Figures, Badge, LinkButton, TextButton, Confirm, UnitPicker,
  type PickUnit } from '@/components/ui';
import { fmtMoney } from '@/components/ui/format';
import { costDocument, type ExtraKind } from '@/lib/inventory-money';
import { toCents } from '@/lib/inventory-classify';
import { discardDocument, findUnits, savePurchase } from '@/lib/inventory-actions';
import { addApplianceItem } from '@/lib/inventory-office';
import { applianceNames } from '@/lib/inventory-classify';
import { plainError } from '@/lib/plain-error';

type Line = { description: string; model: string | null; sku: string | null; qty: number; cents: number; itemId: string | null;
  stock: boolean; how: 'learned' | 'class' | 'fee' | 'none'; serials: string[]; brand: string | null;
  /** Each appliance's own planned unit, in order (owner, Dec 23 2026); a gap takes the delivery unit, null is none. */
  planned?: (PickUnit | null | undefined)[];
  /** Typed in on this page (the reader found nothing, or missed it): its words can be edited and it can be taken out. */
  hand?: boolean;
  /** An appliance of a size the catalog doesn't have (owner, Dec 29 2026): flagged, never matched to another size. */
  missing?: { kind: string; size: string } };
type Extra = { kind: ExtraKind; label: string; cents: number };
export type Draft = {
  documentId: string | null; vendor: string;
  /** An edit keeps the Rent Manager vendor the purchase had. */
  rmVendorId?: number | null; docKind: string; docNumber: string; docDate: string; total: number; payBankId: number | null;
  /** The unit the document says it was delivered to: every appliance's planned unit until changed. */
  extras: Extra[]; lines: Line[]; intendedUnit: PickUnit | null;
};

const KINDS = [['sales_order', 'Sales order'], ['bill', 'Bill'], ['invoice', 'Invoice'], ['receipt', 'Receipt'], ['estimate', 'Estimate']];
const EXTRA_KINDS: [ExtraKind, string][] = [['tax', 'Sales tax'], ['shipping', 'Shipping'], ['delivery', 'Delivery'], ['fee', 'Fee'],
  ['discount', 'Discount'], ['other', 'Other']];
const HOW: Record<Line['how'], string | null> = { learned: 'Matched as before', class: 'Matched by type and size', fee: 'Looks like a fee', none: null };
const money = (c: number) => fmtMoney(c / 100);

/** Dollars typed as text, kept as cents; what can't be read stays as typed and is flagged. */
function MoneyInput({ cents, onChange, label, id }: { cents: number; onChange: (c: number) => void; label: string; id: string }) {
  const [text, setText] = useState((cents / 100).toFixed(2));
  const [bad, setBad] = useState(false);
  return <input id={id} className="n-input n-tabular" inputMode="decimal" aria-label={label} aria-invalid={bad || undefined} value={text}
    onChange={(e) => setText(e.target.value)}
    onBlur={() => { const c = toCents(text); setBad(c === null); if (c !== null) { onChange(c); setText((c / 100).toFixed(2)); } }} />;
}

const KIND_WORD: Record<string, string> = { fridge: 'fridge', range_electric: 'electric range', range_gas: 'gas range' };
const sizeWords = (m: { kind: string; size: string }) => (m.kind === 'fridge' ? `${m.size} cu ft fridge` : `${m.size}" ${KIND_WORD[m.kind] ?? m.kind}`);

export default function ReviewForm({ draft, fileName, fileUrl, doubts, problem, paidWith, banks, items: startItems, canEdit, canPlanNoSerial, canCatalog = false,
  replaceId = null, inRm = false }: {
  draft: Draft; fileName: string; fileUrl: string | null; doubts: string[]; problem: string | null; paidWith: string | null;
  banks: { id: number; name: string }[]; items: { id: string; name: string; tracked: boolean; category: string }[]; canEdit: boolean;
  /** Given "Bill an appliance to its planned unit": may plan an appliance whose serial isn't in yet. */
  canPlanNoSerial: boolean;
  /** May add a new appliance size to the catalog (and Rent Manager) from here. */
  canCatalog?: boolean;
  /** Editing a saved purchase: saving replaces it (owner, Dec 29 2026). */
  replaceId?: string | null;
  /** An edit of a purchase already in Rent Manager: saving changes its order and bill there too. */
  inRm?: boolean;
}) {
  const router = useRouter();
  const [d, setD] = useState(draft);
  const [items, setItems] = useState(startItems);
  const [adding, setAdding] = useState<number | null>(null);
  const [newSize, setNewSize] = useState<{ kind: string; size: string }>({ kind: 'fridge', size: '' });
  const [note, setNote] = useState<string | null>(null);
  // A new appliance size, made in the catalog and Rent Manager, then picked on the line it was made for.
  async function addSize(i: number, m: { kind: string; size: string }) {
    setBusy(true); setError(null); setNote(null);
    const r = await addApplianceItem(m);
    setBusy(false);
    if (!r.ok) { setError(plainError(r.error)); return; }
    setItems((xs) => (xs.some((x) => x.id === r.id) ? xs : [...xs, { id: r.id, name: r.name, tracked: true, category: 'appliances' }]));
    setLine(i, { stock: true, itemId: r.id, missing: undefined });
    setAdding(null); setNote(r.message);
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discard, setDiscard] = useState(false);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const setLine = (i: number, patch: Partial<Line>) => setD((x) => ({ ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const setExtra = (i: number, patch: Partial<Extra>) => setD((x) => ({ ...x, extras: x.extras.map((e, j) => (j === i ? { ...e, ...patch } : e)) }));
  const tracked = (id: string | null) => !!items.find((i) => i.id === id)?.tracked;
  const [picking, setPicking] = useState<string | null>(null);
  // The serials typed for a line, in order: the first ones go on its first appliances.
  const serialsOf = (l: Line) => l.serials.map((s) => s.trim()).filter(Boolean);
  // Without the early-bill action an appliance with no serial waits for its serial (owner, Dec 23 2026).
  const mayPlan = (l: Line, k: number) => canPlanNoSerial || k < serialsOf(l).length;
  const plannedAt = (l: Line, k: number): PickUnit | null => {
    if (!mayPlan(l, k)) return null;
    const v = l.planned?.[k];
    return v === undefined ? d.intendedUnit : v;
  };
  const setPlanned = (i: number, k: number, u: PickUnit | null) => setD((x) => ({ ...x, lines: x.lines.map((l, j) => {
    if (j !== i) return l;
    const planned = [...(l.planned ?? [])];
    while (planned.length < k) planned.push(undefined);
    planned[k] = u;
    return { ...l, planned };
  }) }));
  const appliances = d.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.stock && tracked(l.itemId) && l.qty > 0);

  // The same rule the save uses: the review shows exactly what will be stored.
  const costed = useMemo(() => {
    try {
      return costDocument({ lines: d.lines.map((l, i) => ({ key: String(i), qty: l.qty, cents: l.cents, stock: l.stock })),
        extras: d.extras.map((e) => ({ kind: e.kind, cents: e.cents })), totalCents: d.total });
    } catch (e: any) {
      return { ok: false as const, lines: [] as [], extrasCents: 0, differenceCents: 0, problem: String(e.message) };
    }
  }, [d.lines, d.extras, d.total]);
  const byKey = new Map(costed.ok ? costed.lines.map((c) => [c.key, c]) : []);
  const unmatched = d.lines.filter((l) => l.stock && !l.itemId).length;

  async function save() {
    setBusy(true); setError(null);
    const r = await savePurchase({
      documentId: d.documentId, vendor: d.vendor, docKind: d.docKind, docNumber: d.docNumber || null, docDate: d.docDate,
      totalCents: d.total, payBankId: d.payBankId, rmVendorId: d.rmVendorId ?? null, extras: d.extras, replaceId,
      lines: d.lines.map((l) => ({ ...l, itemId: l.stock ? l.itemId : null, serials: tracked(l.itemId) ? l.serials : [],
        intendedUnitIds: tracked(l.itemId) ? Array.from({ length: Math.min(l.qty, 500) }, (_, k) => plannedAt(l, k)?.id ?? null) : [] })),
    });
    setBusy(false);
    if (!r.ok) { setError(plainError(r.error)); return; }
    router.push(`/inventory/purchases/${r.id}`);
  }

  const side = (
    <>
      <Card>
        <CardHead title="Does it add up?" />
        <CardBody>
          <Figures label="The document’s figures" items={[
            { label: 'Lines', value: money(d.lines.reduce((s, l) => s + l.cents, 0)) },
            { label: 'Extras', value: money(d.extras.reduce((s, e) => s + e.cents, 0)) },
            { label: 'Document total', value: money(d.total) },
            !costed.ok && costed.differenceCents !== 0 && { label: 'Difference', value: money(costed.differenceCents), tone: 'stop' },
          ]} />
          {costed.ok
            ? <Alert tone="ok" slim title={<>It adds up to the penny. Extras of {money(costed.extrasCents)} are spread over the stock lines.</>} />
            : <Alert tone="warn" slim title={costed.problem} />}
          {unmatched > 0 && <Alert tone="warn" slim title={<>{unmatched === 1 ? 'One line needs' : `${unmatched} lines need`} an item, or “Not inventory”.</>} />}
          {note && <Alert tone="ok" slim title={note} />}
          {error && <Alert tone="stop" title="Not saved">{error}</Alert>}
          {replaceId && inRm && <Alert tone="info" slim title="It is in Rent Manager: saving changes its purchase order and bill there too. A received order stays as it is in Rent Manager; only the bill changes." />}
          {canEdit && <Button variant="primary" block busy={busy} disabled={!costed.ok || unmatched > 0} onClick={save}>
            {replaceId ? 'Save the changes' : 'Save the purchase'}</Button>}
          {replaceId && <LinkButton block href={`/inventory/purchases/${replaceId}`}>Cancel, keep it as it was</LinkButton>}
        </CardBody>
      </Card>
      <Card>
        <CardHead title="The document" />
        <CardBody>
          <p>{fileName}</p>
          {fileUrl && <LinkButton href={fileUrl} target="_blank" rel="noreferrer">Open it</LinkButton>}
          {paidWith && <p className="n-muted">Paid with: {paidWith}</p>}
          {canEdit && !replaceId && d.documentId && <TextButton onClick={() => setDiscard(true)}>It isn’t a purchase: set it aside</TextButton>}
        </CardBody>
      </Card>
    </>
  );

  const main = (
    <>
      {problem && <Alert tone="warn" title="It couldn’t be read">{problem}{/by hand/i.test(problem) ? '' : ' Type the lines in from the document.'} Use “Add a line” for each one.</Alert>}
      {doubts.length > 0 && <Alert tone="info" title="The reader wasn’t sure about">{doubts.join(' ')}</Alert>}
      <Card>
        <CardHead title="Vendor and document" />
        <CardBody>
          <div className="n-form-grid">
            <Field label="Vendor" htmlFor="v"><input id="v" className="n-input" value={d.vendor} onChange={(e) => set({ vendor: e.target.value })} /></Field>
            <Field label="Kind" htmlFor="k"><select id="k" className="n-select" value={d.docKind} onChange={(e) => set({ docKind: e.target.value })}>
              {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Number" htmlFor="n" optional><input id="n" className="n-input" value={d.docNumber} onChange={(e) => set({ docNumber: e.target.value })} /></Field>
            <Field label="Date" htmlFor="dt"><input id="dt" type="date" className="n-input" value={d.docDate} onChange={(e) => set({ docDate: e.target.value })} /></Field>
            <Field label="Total" htmlFor="tot"><MoneyInput id="tot" label="Total" cents={d.total} onChange={(c) => set({ total: c })} /></Field>
            {banks.length > 0 && <Field label="Paid from" htmlFor="pb">
              <select id="pb" className="n-select" value={d.payBankId ?? ''} onChange={(e) => set({ payBankId: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Not paid yet</option>
                {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select></Field>}
          </div>
        </CardBody>
      </Card>

      {d.lines.map((l, i) => {
        const c = byKey.get(String(i));
        const isAppliance = tracked(l.itemId);
        return (
          <Card key={i}>
            <CardHead title={`Line ${i + 1}`} sub={l.hand ? undefined : l.description}
              actions={l.hand ? (canEdit ? <TextButton onClick={() => set({ lines: d.lines.filter((_, j) => j !== i) })}>Take it out</TextButton> : undefined)
                : HOW[l.how] ? <Badge tone="neutral">{HOW[l.how]}</Badge> : undefined} />
            <CardBody>
              <div className="n-stack tight">
              <div className="n-form-grid">
                {l.hand && <Field className="span-2" label="Description" htmlFor={`d${i}`} hint="As it is written on the document.">
                  <input id={`d${i}`} className="n-input" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
                </Field>}
                <Field className="span-2" label="What it is" htmlFor={`it${i}`}>
                  <select id={`it${i}`} className="n-select" value={l.stock ? l.itemId ?? '' : 'not'}
                    onChange={(e) => setLine(i, e.target.value === 'not' ? { stock: false, itemId: null } : { stock: true, itemId: e.target.value || null })}>
                    <option value="">Pick the item…</option>
                    {items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
                    <option value="not">Not inventory (a fee: spread like an extra)</option>
                  </select>
                </Field>
                <Field label="Quantity" htmlFor={`q${i}`}>
                  <input id={`q${i}`} className="n-input n-tabular" inputMode="numeric" value={String(l.qty)}
                    onChange={(e) => setLine(i, { qty: Number(e.target.value.replace(/[^\d.]/g, '')) || 0 })} />
                </Field>
                <Field label="Amount on the document" htmlFor={`a${i}`}>
                  <MoneyInput id={`a${i}`} label="Amount" cents={l.cents} onChange={(v) => setLine(i, { cents: v })} />
                </Field>
                {isAppliance && <Field className="span-2" label="Serial numbers (one a line)" htmlFor={`s${i}`} optional
                  hint="From the document; the rest are read from the box sticker when it arrives.">
                  <textarea id={`s${i}`} className="n-textarea" rows={Math.min(4, Math.max(2, l.qty))} value={l.serials.join('\n')}
                    onChange={(e) => setLine(i, { serials: e.target.value.split(/\n/).map((s) => s.trim()).filter(Boolean) })} />
                </Field>}
              </div>
              {l.stock && !l.itemId && l.missing && (() => {
                const names = applianceNames(l.missing.kind, l.missing.size);
                return <Alert tone="warn" slim title={<>The catalog has no {sizeWords(l.missing)}, so nothing was picked.</>}
                  tools={canCatalog && canEdit && names ? <Button size="sm" busy={busy} onClick={() => addSize(i, l.missing!)}>Add “{names.name}”</Button> : undefined}>
                  {canCatalog ? 'Adding it puts it in the catalog and in Rent Manager, set up like the other appliances. Or pick another item if it is one.'
                    : 'Ask someone who looks after the catalog to add it, or pick another item if it is one.'}
                </Alert>;
              })()}
              {/* Also on a line already matched to an appliance: the match can be the wrong size (owner, Dec 29 2026:
                  an edited purchase's 8.6 cu ft fridge was on the 9.8, and nothing offered to add the 8.6). */}
              {l.stock && (!l.itemId || isAppliance) && !l.missing && canCatalog && canEdit && (adding === i ? (
                <div className="n-form-grid">
                  <Field label="Type" htmlFor={`nk${i}`}><select id={`nk${i}`} className="n-select" value={newSize.kind} onChange={(e) => setNewSize({ ...newSize, kind: e.target.value })}>
                    <option value="fridge">Fridge</option><option value="range_electric">Electric range</option><option value="range_gas">Gas range</option></select></Field>
                  <Field label={newSize.kind === 'fridge' ? 'Size (cubic feet)' : 'Width (inches)'} htmlFor={`ns${i}`}>
                    <input id={`ns${i}`} className="n-input n-tabular" inputMode="decimal" value={newSize.size} onChange={(e) => setNewSize({ ...newSize, size: e.target.value })} /></Field>
                  <div className="span-2 n-row">
                    <Button size="sm" busy={busy} disabled={!applianceNames(newSize.kind, newSize.size)} onClick={() => addSize(i, newSize)}>
                      Add {applianceNames(newSize.kind, newSize.size) ? `“${applianceNames(newSize.kind, newSize.size)!.name}”` : 'it'}</Button>
                    <TextButton onClick={() => setAdding(null)}>Cancel</TextButton>
                  </div>
                </div>
              ) : <div><TextButton onClick={() => { setAdding(i); setNewSize({ kind: 'fridge', size: '' }); }}>{l.itemId
                ? 'Wrong size? Add an appliance size the catalog doesn’t have' : 'It’s an appliance size the catalog doesn’t have: add it'}</TextButton></div>)}
              {c && <p className="n-muted">
                With {money(c.shareCents)} of the extras: {money(c.totalCents)}, so {c.pieces.map((p) => `${p.qty} × ${money(p.cents)}`).join(' + ')}.
              </p>}
              </div>
            </CardBody>
          </Card>
        );
      })}

      {canEdit && <div><TextButton onClick={() => set({ lines: [...d.lines, { description: '', model: null, sku: null, qty: 1, cents: 0, itemId: null,
        stock: true, how: 'none', serials: [], brand: null, hand: true }] })}>Add a line</TextButton></div>}

      <Card>
        <CardHead title="Extras" sub="Tax, shipping, delivery, fees and discounts: spread over the stock lines by amount."
          actions={canEdit ? <TextButton onClick={() => set({ extras: [...d.extras, { kind: 'tax', label: '', cents: 0 }] })}>Add an extra</TextButton> : undefined} />
        <CardBody>
          {d.extras.length === 0 && <p className="n-muted">None on this document.</p>}
          <div className="n-stack">{d.extras.map((e, i) => (
            <div key={i} className="n-form-grid">
              <Field label="Kind" htmlFor={`ek${i}`}><select id={`ek${i}`} className="n-select" value={e.kind}
                onChange={(ev) => setExtra(i, { kind: ev.target.value as ExtraKind })}>
                {EXTRA_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
              <Field label="Amount (a discount is negative)" htmlFor={`ea${i}`}>
                <MoneyInput id={`ea${i}`} label="Amount" cents={e.cents} onChange={(v) => setExtra(i, { cents: v })} /></Field>
              <div className="span-2"><TextButton onClick={() => set({ extras: d.extras.filter((_, j) => j !== i) })}>Remove this extra</TextButton></div>
            </div>
          ))}</div>
        </CardBody>
      </Card>

      {appliances.length > 0 && (
        <Card>
          <CardHead title="Planned units" sub="Optional. Where each appliance is meant to go; the charge follows where it’s installed." />
          <CardBody>
            <ul className="n-list">
              {appliances.flatMap(({ l, i }) => Array.from({ length: Math.min(l.qty, 500) }, (_, k) => {
                const key = `${i}-${k}`;
                const u = plannedAt(l, k);
                const name = items.find((it) => it.id === l.itemId)?.name ?? l.description;
                return (
                  <li key={key}>
                    <div className="n-stack">
                      <span>{name}{l.qty > 1 && <span className="n-muted">&nbsp;· {k + 1} of {l.qty}</span>}</span>
                      {picking === key
                        ? <UnitPicker label="Planned unit" recent={[]} recentLabel="" placeholder="Type the unit, like 73-C06" empty="No unit matches."
                            onSearch={async (q) => { const r = await findUnits(q); return r.ok ? r.units.map((x) => ({ id: x.id, name: x.name, where: x.address ?? x.property })) : []; }}
                            onPick={(x) => { setPlanned(i, k, x); setPicking(null); }} />
                        : <span className="n-sub">{!mayPlan(l, k) ? 'Planned once its serial number is in'
                          : u ? <><strong>{u.name}</strong> {u.where}</> : 'No planned unit'}</span>}
                    </div>
                    {canEdit && mayPlan(l, k) && <span className="n-row">
                      {picking === key ? <TextButton onClick={() => setPicking(null)}>Cancel</TextButton> : <>
                        <Button size="sm" onClick={() => setPicking(key)}>{u ? 'Change' : 'Set'}</Button>
                        {u && <TextButton onClick={() => setPlanned(i, k, null)}>Clear</TextButton>}
                      </>}
                    </span>}
                  </li>
                );
              }))}
            </ul>
          </CardBody>
        </Card>
      )}
    </>
  );

  return (
    <Page template="detail">
      <PageHead crumbs={[{ label: 'Purchases', href: '/inventory/purchases' }, ...(replaceId ? [{ label: d.vendor || fileName, href: `/inventory/purchases/${replaceId}` }] : [])]}
        title={replaceId ? `Edit ${d.vendor || fileName}${d.docNumber ? ` ${d.docNumber}` : ''}` : d.vendor || fileName}
        lede={replaceId ? (inRm ? 'Change anything, then save. The purchase is replaced by what is saved here, and its purchase order and bill in Rent Manager are changed to match.' : 'Change anything, then save. The purchase is replaced by what is saved here; nothing from it has gone anywhere yet.')
          : 'Check what was read against the document, then save it. Nothing is stock until it’s saved.'} />
      <Detail main={main} side={side} />
      {discard && <Confirm title="Set this document aside?" confirmLabel="Set it aside"
        onClose={() => setDiscard(false)} onConfirm={async () => {
          const r = await discardDocument(d.documentId!);
          setDiscard(false);
          if (!r.ok) setError(plainError(r.error)); else router.push('/inventory/purchases');
        }} />}
    </Page>
  );
}
