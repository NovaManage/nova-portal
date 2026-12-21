import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadDocuments, loadPurchases } from '@/lib/inventory-data';
import { Page, PageHead, Card, CardHead, CardBody, QueueRow, Empty, Footnote } from '@/components/ui';
import { fmtDate, plural } from '@/components/ui/format';
import PurchasesTable from './PurchasesTable';
import UploadDocument from './UploadDocument';

export const dynamic = 'force-dynamic';

/**
 * Purchases (docs/inventory-plan.md 3.1): vendors' documents uploaded and read, each waiting for a person to
 * check it, and the purchases saved from them with what each piece cost.
 */
export default async function PurchasesPage() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.purchases', 'view')) notFound();
  const [docs, purchases, p] = await Promise.all([loadDocuments(sb), loadPurchases(sb), myPermissions()]);
  const canEdit = holds(p, 'inventory.purchases.purchases', 'edit');
  const { data: posts } = await sb.from('inventory_rm_postings').select('purchase_id, state').not('purchase_id', 'is', null);
  // A purchase's postings shown as the one that needs someone most (a failure before a pause before done).
  const rank = ['failed', 'unknown', 'closed_period', 'waiting_check', 'posting', 'posted'];
  const state = new Map<string, string>();
  for (const r of (posts ?? []) as { purchase_id: string; state: string }[]) {
    const was = state.get(r.purchase_id);
    if (!was || rank.indexOf(r.state) < rank.indexOf(was)) state.set(r.purchase_id, r.state);
  }

  return (
    <Page template="list">
      <PageHead title={plural(purchases.length, 'purchase')}
        lede="Upload a vendor’s sales order, bill or receipt: it is read, you check it, and its stock and appliances are added."
        short="Upload a document; check it; it becomes stock."
        actions={canEdit ? <UploadDocument /> : undefined} />
      {docs.length > 0 && (
        <Card>
          <CardHead title={`${plural(docs.length, 'document')} to check`} sub="Nothing is stock until a person saves it." />
          <CardBody flush>
            {docs.map((d) => (
              <QueueRow key={d.id} state={d.status === 'failed' ? 'blocked' : d.status === 'reading' ? 'now' : 'attention'}
                title={d.reading?.vendor ? `${d.reading.vendor}${d.reading.doc_number ? `\u00a0· ${d.reading.doc_number}` : ''}` : d.file_name}
                line={d.status === 'failed' ? `${d.problem ?? 'It couldn’t be read.'} Type its lines in instead.`
                  : d.status === 'reading' ? 'Being read now.' : `Uploaded ${fmtDate(d.uploaded_at)}\u00a0· ${plural(d.reading?.lines?.length ?? 0, 'line')} read`}
                href={`/inventory/purchases/review/${d.id}`} go={canEdit ? 'Check it' : 'Open'} />
            ))}
          </CardBody>
        </Card>
      )}
      {purchases.length === 0
        ? <Empty title="No purchases yet">Upload the first vendor’s document above.</Empty>
        : <PurchasesTable rows={purchases.map((r) => ({ id: r.id, vendor: r.vendor_name, number: r.doc_number ?? '', date: r.doc_date,
            total: r.total_cents / 100, status: r.status, posted: state.get(r.id) ?? null }))} />}
      <Footnote>Each piece’s cost includes its share of the document’s tax, shipping and fees, spread by amount to the penny.</Footnote>
    </Page>
  );
}
