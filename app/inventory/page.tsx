import { notFound, redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { refusal, myPermissions, holds } from '@/lib/permissions/server';
import { loadDocuments, loadItems, loadOnHand, loadOpenFlags, loadRuns, loadSettings, loadOpenCount, CATEGORY_LABEL } from '@/lib/inventory-data';
import { weekToBill } from '@/lib/inventory-money';
import { todayNY } from '@/lib/dates';
import { Badge, Band, Card, CardHead, Empty, Kpi, LinkButton, Page, PageHead, QueueRow, fmtDate, fmtMoney, plural } from '@/components/ui';

export const dynamic = 'force-dynamic';

const FLAG: Record<string, string> = { unknown_appliance: 'An appliance the portal doesn’t know', unexpected_box: 'A box nobody ordered',
  other_unit: 'Installed in another unit than planned' };
const DOC: Record<string, string> = { purchase_order: 'Purchase order', vendor_bill: 'Vendor bill', invoice: 'Invoice', location_bill: 'Location bill', attachment: 'Attachment' };
const POSTING: Record<string, string> = { unknown: 'look for it in Rent Manager', failed: 'not posted', closed_period: 'period closed', waiting_check: 'check the first one' };
const DAY = 86400000;

/**
 * Inventory today (plan 3.1): what needs someone, each row with the one place that fixes it. Someone with
 * only the field pages is sent to them: this page is the office's.
 */
export default async function InventoryToday() {
  const sb = await supabaseServer();
  if (await refusal(sb, 'inventory.today', 'view')) {
    if (!(await refusal(sb, 'inventory.field', 'view'))) redirect('/inventory/field');
    notFound();
  }
  const p = await myPermissions();
  const sees = (part: string) => holds(p, part, 'view');
  const today = todayNY();
  const [docs, flags, items, onHand, settings, runs, count, { data: posts }, { data: waiting }] = await Promise.all([
    loadDocuments(sb, ['read', 'failed']), loadOpenFlags(sb), loadItems(sb), loadOnHand(sb), loadSettings(sb), loadRuns(sb), loadOpenCount(sb),
    sb.from('inventory_rm_postings').select('id, kind, state, run_id, purchase_id, error').neq('state', 'posted').neq('state', 'posting').limit(100),
    sb.from('inventory_pieces').select('id, item_id, status, serial, created_at, received_at').in('status', ['ordered', 'in_stock']).limit(1000),
  ]);
  const name = new Map(items.map((i) => [i.id, i.name]));
  const low = items.filter((i) => !i.tracked && i.reorder_point != null && (onHand.get(i.id)?.on_hand ?? 0) <= i.reorder_point);
  const stale = (waiting ?? []).filter((x: any) => Date.parse(x.received_at ?? x.created_at) < Date.now() - settings.stale_days * DAY);
  const due = weekToBill(today);
  const run = runs.find((r) => r.week_start === due.start);
  const toPost = runs.filter((r) => ['prepared', 'stopped'].includes(r.status));
  const value = [...onHand.values()].reduce((s, v) => s + v.value_cents, 0);
  const total = docs.length + flags.length + low.length + stale.length + (posts?.length ?? 0) + toPost.length;

  return (
    <Page template="dashboard">
      <PageHead title="Inventory today" short="What needs someone."
        lede="Documents to check, appliances to sort out, stock running low, and the week’s billing. Each row opens the place that fixes it."
        actions={<LinkButton href="/inventory/purchases">Upload a document</LinkButton>} />
      <div className="n-dash">
        <div>
          <Card aria-label="What needs someone">
            <CardHead title={total ? `${plural(total, 'thing needs', 'things need')} someone` : 'Nothing needs anyone'} />
            {total === 0 && <Empty ok title="All caught up">Every document is saved, every appliance is where it should be, and the runs are posted.</Empty>}

            {toPost.length > 0 && sees('inventory.billing.runs') && <>
              <Band>Billing</Band>
              {toPost.map((r) => <QueueRow key={r.id} state={r.status === 'stopped' ? 'blocked' : 'now'}
                title={`Week of ${fmtDate(r.week_start)}`} line={r.status === 'stopped' ? 'It stopped part way. Open it to see why, then post again.' : 'Ready. Check the checks, then press Post.'}
                badge={<Badge tone={r.status === 'stopped' ? 'stop' : 'info'}>{fmtMoney((r.summary?.total_cents ?? 0) / 100)}</Badge>}
                href={`/inventory/billing/${r.id}`} go="Open" />)}
            </>}
            {(posts?.length ?? 0) > 0 && sees('inventory.billing.runs') && <>
              <Band>Rent Manager</Band>
              {posts!.map((x: any) => <QueueRow key={x.id} state={x.state === 'waiting_check' ? 'attention' : 'blocked'} title={`${DOC[x.kind] ?? x.kind}: ${POSTING[x.state] ?? x.state}`}
                line={x.error ?? (x.state === 'waiting_check' ? 'Open it in Rent Manager; if it’s right, confirm it on Billing.' : 'Settle it on Billing before anything else posts.')}
                href={x.run_id ? `/inventory/billing/${x.run_id}` : x.purchase_id ? `/inventory/purchases/${x.purchase_id}` : '/inventory/billing'} go="Open" />)}
            </>}
            {docs.length > 0 && sees('inventory.purchases.purchases') && <>
              <Band>Documents</Band>
              {docs.map((d) => <QueueRow key={d.id} state={d.status === 'failed' ? 'blocked' : 'now'} title={d.reading?.vendor ?? d.file_name}
                line={d.status === 'failed' ? d.problem ?? 'It couldn’t be read. Enter it by hand or discard it.' : 'Read. Check the lines and save it.'}
                where={[d.file_name, `uploaded ${fmtDate(d.uploaded_at)}`]} href={`/inventory/purchases/review/${d.id}`} go="Check it" />)}
            </>}
            {flags.length > 0 && sees('inventory.appliances.appliances') && <>
              <Band>Appliances</Band>
              {flags.map((f) => <QueueRow key={f.id} state="attention" title={FLAG[f.kind] ?? f.kind}
                line={f.reason ?? 'Find out what happened, then clear it.'} where={[f.serial ? `serial ${f.serial}` : null, fmtDate(f.at)]}
                href={f.piece_id ? `/inventory/appliances/${f.piece_id}` : '/inventory/appliances'} go="Open" />)}
            </>}
            {stale.length > 0 && sees('inventory.appliances.appliances') && <>
              <Band>{`Waiting more than ${plural(settings.stale_days, 'day')}`}</Band>
              {stale.slice(0, 10).map((x: any) => <QueueRow key={x.id} state="todo" title={name.get(x.item_id) ?? 'Appliance'}
                line={x.status === 'ordered' ? 'Ordered and not arrived. Ask the vendor.' : 'In the warehouse. Plan a unit for it.'}
                where={[x.serial ? `serial ${x.serial}` : 'no serial yet', `since ${fmtDate(x.received_at ?? x.created_at)}`]}
                href={`/inventory/appliances/${x.id}`} go="Open" />)}
            </>}
            {low.length > 0 && sees('inventory.stock.stock') && <>
              <Band>Running low</Band>
              {low.map((i) => <QueueRow key={i.id} state="todo" title={i.name} line={`${onHand.get(i.id)?.on_hand ?? 0} on hand; reorder at ${i.reorder_point}.`}
                where={[CATEGORY_LABEL[i.category]]} href="/inventory/stock" go="Stock" />)}
            </>}
          </Card>
        </div>
        <div>
          <Kpi label="Stock at cost" value={fmtMoney(value / 100, { whole: true })} sub={<>{plural(low.length, 'item')} low. <a href="/inventory/stock">Stock</a></>} />
          <Kpi label={`Week of ${fmtDate(due.start, { year: false })}`} value={run ? fmtMoney((run.summary?.total_cents ?? 0) / 100) : 'Not prepared'}
            sub={run ? `${plural(run.summary?.bills ?? 0, 'check')}; ${run.status === 'posted' ? 'posted' : 'not posted yet'}.` : 'Prepared Monday morning.'} />
          <Kpi label="Appliances waiting" value={String((waiting ?? []).length)} sub="Ordered or in the warehouse, not installed." />
          {count && <Kpi label="Monthly count" value="Open" sub={<>The count for {fmtDate(count.month)} is open. <a href="/inventory/stock">Close it on Stock</a></>} />}
        </div>
      </div>
    </Page>
  );
}
