import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadItems, loadPurchase, loadUnitsById, unitLabel } from '@/lib/inventory-data';
import { Page, PageHead, Detail, Card, CardHead, CardBody, DL, Figures, LinkButton, Badge, Footnote } from '@/components/ui';
import { fmtDate, fmtMoney, plural } from '@/components/ui/format';
import PurchaseLines from './PurchaseLines';
import PostPurchase from './PostPurchase';
import PurchasePieces from './PurchasePieces';
import PurchaseActions from './PurchaseActions';

export const dynamic = 'force-dynamic';

const KIND: Record<string, string> = { sales_order: 'Sales order', bill: 'Bill', invoice: 'Invoice', receipt: 'Receipt', estimate: 'Estimate', opening: 'Opening stock' };
const EXTRA: Record<string, string> = { tax: 'Sales tax', shipping: 'Shipping', delivery: 'Delivery', fee: 'Fee', discount: 'Discount', other: 'Other' };
const POSTING: Record<string, string> = { purchase_order: 'Purchase order', vendor_bill: 'Vendor bill', attachment: 'Document attached' };
const STATE: Record<string, string> = { posting: 'Posting', posted: 'Posted', unknown: 'Check in Rent Manager', failed: 'Not posted',
  closed_period: 'Period closed', waiting_check: 'Waiting for the first check' };
const STATUS: Record<string, string> = { ordered: 'Ordered', in_stock: 'In stock', installed: 'Installed', damaged: 'Damaged', returned: 'Returned' };

/** One saved purchase: its lines and what each piece cost, its appliances, the document and Rent Manager. */
export default async function PurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.purchases', 'view')) notFound();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const found = await loadPurchase(sb, id);
  if (!found) notFound();
  const { purchase: p, lines } = found;
  const [items, { data: pieces }, { data: doc }, { data: posts }, perms] = await Promise.all([
    loadItems(sb, { all: true }),
    sb.from('inventory_pieces').select('id, item_id, serial, status, purchase_line_id, intended_unit_id, created_at').in('purchase_line_id', lines.map((l) => l.id)).order('created_at').order('id'),
    p.document_id ? sb.from('inventory_documents').select('file_path, file_name').eq('id', p.document_id).maybeSingle() : Promise.resolve({ data: null }),
    sb.from('inventory_rm_postings').select('id, kind, state, rm_ref, error, posted_at, needs_update_at').eq('purchase_id', id).order('claimed_at'),
    myPermissions(),
  ]);
  // Why it can't be edited or deleted now, in words; null while nothing from it has gone anywhere.
  const [{ data: lock }, { data: editLock }] = await Promise.all([
    sb.rpc('inventory_purchase_lock', { pid: id }), sb.rpc('inventory_purchase_edit_lock', { pid: id }),
  ]);
  // Edited after it went to Rent Manager, and not carried there yet (Rent Manager refused, or nobody who may post saved it).
  const toUpdate = (posts ?? []).some((r: any) => r.needs_update_at);
  const lost = (posts ?? []).filter((r: any) => ['unknown', 'posting'].includes(r.state));
  const canPost = holds(perms, 'inventory.purchases.purchases', 'edit') && holds(perms, 'inventory.post_rm', 'allow');
  // Posted in full: the purchase order, its bill, and the document on the bill when there is one.
  const allPosted = ['purchase_order', 'vendor_bill', ...(p.document_id ? ['attachment'] : [])].every((k) => (posts ?? []).some((r: any) => r.kind === k && ['posted', 'waiting_check'].includes(r.state)));
  const name = new Map(items.map((i) => [i.id, i.name]));
  // Each appliance's planned unit, and which were billed to it early (a 'planned' entry not taken back).
  const pieceIds = (pieces ?? []).map((pc: any) => pc.id);
  const [units, { data: earlyMoves }] = await Promise.all([
    loadUnitsById(sb, [...new Set((pieces ?? []).map((pc: any) => pc.intended_unit_id).filter(Boolean))] as string[]),
    pieceIds.length ? sb.from('inventory_moves').select('piece_id').eq('kind', 'planned').is('voided_at', null).in('piece_id', pieceIds) : Promise.resolve({ data: [] }),
  ]);
  const billedEarly = new Set((earlyMoves ?? []).map((m: any) => m.piece_id));
  const canEditPieces = holds(perms, 'inventory.appliances.appliances', 'edit');
  const link = doc ? (await supabaseAdmin()!.storage.from('inventory-files').createSignedUrl(doc.file_path, 900)).data?.signedUrl : null;
  const extrasCents = (p.extras ?? []).reduce((s, e) => s + e.cents, 0) + lines.filter((l) => !l.stock).reduce((s, l) => s + l.cents, 0);

  const main = (
    <>
      <Figures label="The purchase" items={[
        { label: 'Total', value: fmtMoney(p.total_cents / 100) },
        { label: 'Extras spread', value: fmtMoney(extrasCents / 100) },
        { label: 'Stock lines', value: String(lines.filter((l) => l.stock).length) },
        (pieces?.length ?? 0) > 0 && { label: 'Appliances', value: String(pieces!.length) },
      ]} />
      <PurchaseLines rows={lines.map((l) => ({
        id: l.id, description: l.description, item: l.stock ? name.get(l.item_id!) ?? '' : 'Not inventory', qty: l.qty, amount: l.cents / 100,
        share: l.share_cents / 100, total: l.total_cents / 100,
        each: l.stock ? [l.hi_qty ? `${l.hi_qty} × ${fmtMoney(l.hi_cents! / 100)}` : '', l.lo_qty ? `${l.lo_qty} × ${fmtMoney(l.lo_cents! / 100)}` : '']
          .filter(Boolean).join(' + ') : '',
      }))} />
      {(pieces?.length ?? 0) > 0 && (
        <PurchasePieces canEdit={canEditPieces} canBillEarly={canEditPieces && holds(perms, 'inventory.bill_planned', 'allow')}
          pieces={pieces!.map((pc: any) => ({ id: pc.id, kind: name.get(pc.item_id) ?? '', serial: pc.serial, status: pc.status, status_label: STATUS[pc.status] ?? pc.status,
            planned: pc.intended_unit_id ? { id: pc.intended_unit_id, name: unitLabel(units.get(pc.intended_unit_id)) } : null, early: billedEarly.has(pc.id) }))} />
      )}
      <Footnote>Each line’s share of the extras is in proportion to its amount, to the penny; a line’s odd cents go one each to its first pieces.</Footnote>
    </>
  );
  const side = (
    <>
      <Card>
        <CardHead title="Document" />
        <CardBody>
          <DL items={[
            { label: 'Kind', value: KIND[p.doc_kind] ?? p.doc_kind },
            { label: 'Number', value: p.doc_number ?? 'None', mono: true },
            { label: 'Date', value: fmtDate(p.doc_date) },
            ...(p.extras ?? []).map((e: any) => ({ label: EXTRA[e.kind] ?? e.kind, value: fmtMoney(e.cents / 100) })),
          ]} />
          {link && <LinkButton href={link} target="_blank" rel="noreferrer">Open {doc!.file_name}</LinkButton>}
        </CardBody>
      </Card>
      <Card>
        <CardHead title="Rent Manager" />
        <CardBody>
          {(posts?.length ?? 0) > 0 ? <DL items={posts!.map((r: any) => ({
            label: POSTING[r.kind] ?? r.kind,
            value: `${STATE[r.state] ?? r.state}${r.rm_ref ? `\u00a0· ${r.rm_ref}` : ''}${r.needs_update_at ? '\u00a0· edited here, not updated there yet' : ''}${r.error ? `\u00a0· ${r.error}` : ''}`,
          }))} /> : <p className="n-muted">Not posted yet.</p>}
          {canPost && p.status !== 'void' && (!allPosted || toUpdate) && lost.length === 0 && <PostPurchase purchaseId={p.id} again={(posts?.length ?? 0) > 0} update={allPosted && toUpdate} editable={!lock} />}
          {canPost && lost.length > 0 && <p className="n-muted">Rent Manager’s answer was lost: look for it there before anything posts again.</p>}
        </CardBody>
      </Card>
      {p.status !== 'void' && <Card>
        <CardHead title="Change it" />
        <CardBody>
          <PurchaseActions purchaseId={p.id} lock={(lock as string | null) ?? null} editLock={(editLock as string | null) ?? null} canEdit={holds(perms, 'inventory.purchases.purchases', 'edit')}
            lost={canPost ? lost.map((r: any) => ({ id: r.id, label: POSTING[r.kind] ?? r.kind })) : []} />
        </CardBody>
      </Card>}
    </>
  );
  return (
    <Page template="detail">
      <PageHead crumbs={[{ label: 'Purchases', href: '/inventory/purchases' }]} title={`${p.vendor_name}${p.doc_number ? ` ${p.doc_number}` : ''}`}
        badge={p.status === 'void' ? <Badge tone="neutral">Void</Badge> : undefined}
        lede={`${KIND[p.doc_kind] ?? p.doc_kind} of ${fmtDate(p.doc_date)}\u00a0· ${fmtMoney(p.total_cents / 100)}`} />
      <Detail main={main} side={side} />
    </Page>
  );
}
