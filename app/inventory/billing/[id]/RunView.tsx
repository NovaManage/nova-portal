'use client';

import { useState } from 'react';
import { Page, PageHead, Card, CardHead, CardBody, DataTable, Badge, Button, Alert, Figures, Footnote, Empty, TextButton, type Column } from '@/components/ui';
import { fmtDate, fmtDateTime, fmtMoney, plural } from '@/components/ui/format';
import { postRunNow, checkPostingNow, confirmFirst, markDone } from '@/lib/inventory-billing-actions';
import { RUN_STATUS, POST_KIND, POST_STATE } from '../words';
import { plainError } from '@/lib/plain-error';

type Line = { id: string; item: string; unit: string; qty: number; each: number; total: number };
type Post = { id: string; kind: string; state: string; ref: string | null; error: string | null; paidAt: string | null; paidRef: string | null };
type Bill = { id: string; kind: string; place: string; owner: string; category: string; part: number; parts: number; total: number;
  doneRef: string | null; doneAt: string | null; lines: Line[]; posts: Post[];
  /** A refund that came with this run's bill (its id): the check that pays that bill is the refund. */
  paidBy?: string | null };

const BY_HAND: Record<string, { title: string; line: string }> = {
  credit: { title: 'Credit', line: 'More came back than was taken this week. Enter it in Rent Manager as a credit to the property, then type its reference here.' },
  refund: { title: 'Refund', line: 'An appliance billed to this owner moved to another unit. Refund it in Rent Manager, then type its reference here.' },
  over_cap: { title: 'Over the cap', line: 'One line costs more than a check may. Bill it by hand in Rent Manager, then type its reference here.' },
};

export default function RunView({ run, bills, canPost }: {
  run: { id: string; name: string; now: boolean; weekStart: string; weekEnd: string; status: string; postedAt: string | null; blocked: { moves: number; why: string }[] };
  bills: Bill[]; canPost: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [refs, setRefs] = useState<Record<string, string>>({});
  const act = async (key: string, f: () => Promise<{ ok: boolean; error?: string }>, done?: (r: any) => string | null) => {
    setBusy(key); setError(null); setNote(null);
    const r = await f();
    setBusy(null);
    if (!r.ok) setError(plainError(r.error ?? 'It didn’t work.')); else setNote(done?.(r) ?? null);
  };

  const checks = bills.filter((b) => b.kind === 'bill');
  const placeOf = (id: string) => { const o = bills.find((x) => x.id === id); return o ? o.owner || o.place : 'another unit'; };
  const byHand = bills.filter((b) => b.kind !== 'bill');
  const status = RUN_STATUS[run.status] ?? { label: run.status, tone: 'neutral' as const };
  const postable = canPost && ['prepared', 'posting', 'stopped'].includes(run.status) && checks.length > 0;
  const columns: Column<Line>[] = [
    { key: 'unit', label: 'Unit' },
    { key: 'item', label: 'Item' },
    { key: 'qty', label: 'Qty', kind: 'num' },
    { key: 'each', label: 'Each', kind: 'money', phoneHide: true },
    { key: 'total', label: 'Amount', kind: 'money', total: 'sum' },
  ];
  const postLine = (x: Post) => (
    <li key={x.id}>
      <div className="n-grow">
        <div><Badge tone={POST_STATE[x.state]?.tone ?? 'neutral'}>{x.paidAt ? 'Paid' : POST_STATE[x.state]?.label ?? x.state}</Badge> {POST_KIND[x.kind] ?? x.kind}
          {x.ref && <>&nbsp;· <span className="n-tabular">{x.ref}</span></>}
          {x.paidRef && <>&nbsp;· paid by check <span className="n-tabular">{x.paidRef}</span></>}</div>
        {x.state !== 'posted' && <div className="n-muted">{x.error ?? POST_STATE[x.state]?.line}</div>}
      </div>
      {canPost && x.state === 'unknown' && <TextButton disabled={!!busy} onClick={() => act(x.id, () => checkPostingNow(x.id),
        (r) => (r.found ? 'Found in Rent Manager and kept.' : 'Not in Rent Manager. It posts with the next click on Post.'))}>Look for it</TextButton>}
      {canPost && x.state === 'waiting_check' && <TextButton disabled={!!busy} onClick={() => act(x.id, () => confirmFirst(x.id),
        () => 'Confirmed. Post again to send the rest.')}>It’s right</TextButton>}
    </li>
  );

  return (
    <Page template="detail">
      <PageHead crumbs={[{ label: 'Weekly runs', href: '/inventory/billing' }]} title={run.name}
        badge={<Badge tone={status.tone}>{status.label}</Badge>}
        lede={`${run.now ? `Everything not billed yet, up to ${fmtDate(run.weekEnd)}` : `${fmtDate(run.weekStart)} to ${fmtDate(run.weekEnd)}`}${run.postedAt ? `. Posted ${fmtDateTime(run.postedAt)}.` : '.'}`}
        actions={postable ? <Button variant="primary" busy={busy === 'post'}
          onClick={() => act('post', () => postRunNow(run.id), (r) => r.message)}>Post to Rent Manager</Button> : undefined} />
      {error && <Alert tone="stop" slim title={error} />}
      {note && <Alert tone="info" slim title={note} />}
      <Figures label="The run" items={[
        { label: 'Checks', value: String(checks.length) },
        { label: 'Billed', value: fmtMoney(checks.reduce((s, b) => s + b.total, 0)) },
        { label: 'By hand', value: String(byHand.length), tone: byHand.some((b) => !b.doneAt) ? 'warn' : undefined },
        { label: 'Held back', value: plural(run.blocked.reduce((s, b) => s + b.moves, 0), 'entry', 'entries'), tone: run.blocked.length ? 'warn' : undefined },
      ]} />

      {run.blocked.length > 0 && (
        <Alert tone="warn" title="Held back until setup is done">
          <ul className="n-list">{run.blocked.map((b, i) => <li key={i}>{plural(b.moves, 'entry', 'entries')}: {b.why}</li>)}</ul>
          They stay unbilled and go with the next run once fixed.
        </Alert>
      )}

      {checks.length === 0 && byHand.length === 0 && <Empty title="Nothing to bill this week" ok />}

      {checks.map((b) => (
        <Card key={b.id}>
          <CardHead title={`${b.owner || b.place}\u00a0· ${b.category}${b.parts > 1 ? `\u00a0· check ${b.part} of ${b.parts}` : ''}`}
            sub={`${b.owner && b.owner !== b.place ? `${b.place}\u00a0· ` : ''}${fmtMoney(b.total)}\u00a0· ${plural(b.lines.length, 'line')}`} />
          <CardBody>
            {b.posts.length > 0 ? <ul className="n-list">{b.posts.map(postLine)}</ul> : <p className="n-muted">Not posted yet.</p>}
            <DataTable columns={columns} rows={b.lines} rowKey={(l) => l.id} defaultSort={{ key: 'unit', dir: 'asc' }} caption={`Lines for ${b.owner || b.place}`} />
          </CardBody>
        </Card>
      ))}

      {byHand.map((b) => (
        <Card key={b.id}>
          <CardHead title={`${BY_HAND[b.kind]?.title ?? b.kind}\u00a0· ${b.owner || b.place}\u00a0· ${b.category}`}
            sub={`${b.owner && b.owner !== b.place ? `${b.place}\u00a0· ` : ''}${fmtMoney(b.total)}`}
            actions={b.doneAt ? <Badge tone="ok">Done&nbsp;· {b.doneRef}</Badge> : <Badge tone="warn">To do by hand</Badge>} />
          <CardBody>
            {!b.doneAt && <p>{b.paidBy ? `An appliance billed to this owner went to ${placeOf(b.paidBy)} instead. The check that pays ${placeOf(b.paidBy)}’s bill on this run is the refund: its number fills in here once Rent Manager shows that bill paid. You can also type it.`
              : BY_HAND[b.kind]?.line}</p>}
            <DataTable columns={columns} rows={b.lines} rowKey={(l) => l.id} defaultSort={{ key: 'unit', dir: 'asc' }} caption={`${BY_HAND[b.kind]?.title ?? b.kind} lines`} />
            {canPost && !b.doneAt && (
              <form className="n-row" onSubmit={(e) => { e.preventDefault(); act(b.id, () => markDone(b.id, refs[b.id] ?? ''), () => 'Kept.'); }}>
                <label className="n-field"><span className="n-label">Rent Manager reference</span>
                  <input className="n-input" value={refs[b.id] ?? ''} onChange={(e) => setRefs({ ...refs, [b.id]: e.target.value })} /></label>
                <Button type="submit" busy={busy === b.id}>Mark done</Button>
              </form>
            )}
          </CardBody>
        </Card>
      ))}

      <Footnote>Each check goes to Rent Manager twice: an invoice to the property in Nova’s location, and the same bill in the property’s own location. The first of each kind in a location waits for someone to open it in Rent Manager and confirm it.</Footnote>
    </Page>
  );
}
