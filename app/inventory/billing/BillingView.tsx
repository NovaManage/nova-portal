'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Page, PageHead, Card, CardHead, CardBody, DataTable, Badge, Button, Alert, Empty, TextButton, Footnote, type Column } from '@/components/ui';
import { fmtDate, fmtDateTime, fmtMoney, plural } from '@/components/ui/format';
import { prepareNow, billNow, checkPostingNow, confirmFirst } from '@/lib/inventory-billing-actions';
import { RUN_STATUS, POST_KIND, POST_STATE } from './words';
import { plainError } from '@/lib/plain-error';

type RunRow = { id: string; name: string; now: boolean; weekStart: string; weekEnd: string; status: string; postedAt: string | null; bills: number; total: number; blocked: number; byHand: number };
type OpenRow = { id: string; kind: string; place: string; state: string; ref: string | null; amount: number | null; error: string | null; at: string; href: string | null };

export default function BillingView({ runs, open, due, missing, canPrepare, canPost }: {
  runs: RunRow[]; open: OpenRow[]; due: { start: string; end: string } | null; missing: string[]; canPrepare: boolean; canPost: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const act = async (key: string, f: () => Promise<{ ok: boolean; error?: string }>, done?: (r: any) => string | null) => {
    setBusy(key); setError(null); setNote(null);
    const r = await f();
    setBusy(null);
    if (!r.ok) setError(plainError(r.error ?? 'It didn’t work.')); else setNote(done?.(r) ?? null);
  };

  const columns: Column<RunRow>[] = [
    { key: 'weekStart', label: 'Run', kind: 'date', render: (r) => <Link href={`/inventory/billing/${r.id}`}>{r.now ? r.name : `${fmtDate(r.weekStart, { year: false })} to ${fmtDate(r.weekEnd)}`}</Link> },
    { key: 'status', label: 'Status', render: (r) => <Badge tone={RUN_STATUS[r.status]?.tone ?? 'neutral'}>{RUN_STATUS[r.status]?.label ?? r.status}</Badge> },
    { key: 'bills', label: 'Checks', kind: 'num' },
    { key: 'total', label: 'Billed', kind: 'money', total: 'sum' },
    // Nothing by hand or held back is a blank cell, not "None" on row after row (DESIGN.md: empty is blank or quiet).
    { key: 'byHand', label: 'By hand', kind: 'num', phoneHide: true, render: (r) => (r.byHand ? String(r.byHand) : '') },
    { key: 'blocked', label: 'Held back', kind: 'num', phoneHide: true, render: (r) => (r.blocked ? plural(r.blocked, 'entry', 'entries') : '') },
    { key: 'postedAt', label: 'Posted', kind: 'date', phoneHide: true, render: (r) => (r.postedAt ? fmtDateTime(r.postedAt) : 'Not yet') },
  ];

  return (
    <Page template="list">
      <PageHead title="Weekly runs" lede="Each Monday the week before is priced and cut into checks of up to the cap, one per location and type. Bill now does the same at once for everything not billed yet. Posting sends the invoices and bills to Rent Manager; the checks are printed there."
        short="The weekly runs and what Rent Manager still needs."
        actions={canPrepare ? <>
          {due && <Button busy={busy === 'prepare'}
            onClick={() => act('prepare', prepareNow, (r) => { router.push(`/inventory/billing/${r.runId}`); return null; })}>
            Prepare the week of {fmtDate(due.start)} now</Button>}
          <Button variant="primary" busy={busy === 'now'}
            onClick={() => act('now', billNow, (r) => (r.empty ? r.empty : (router.push(`/inventory/billing/${r.runId}`), null)))}>
            Bill now</Button>
        </> : undefined} />
      {error && <Alert tone="stop" slim title={error} />}
      {note && <Alert tone="ok" slim title={note} />}
      {missing.length > 0 && <Alert tone="info" slim title={<>No run was prepared for the week{missing.length > 1 ? 's' : ''} of {missing.map((w) => fmtDate(w)).join(', ')}.
        Nothing is lost: each run takes every earlier entry not yet billed, so they are in the next run.</>} />}

      {open.length > 0 && (
        <Card>
          <CardHead title={plural(open.length, 'posting needs', 'postings need') + ' someone'} sub="Nothing else posts in that location until each is settled." />
          <CardBody>
            <ul className="n-list">
              {open.map((o) => (
                <li key={o.id}>
                  <div className="n-grow">
                    <div><Badge tone={POST_STATE[o.state]?.tone ?? 'neutral'}>{POST_STATE[o.state]?.label ?? o.state}</Badge> {POST_KIND[o.kind] ?? o.kind}&nbsp;· {o.place}
                      {o.amount != null && <>&nbsp;· {fmtMoney(o.amount)}</>}{o.ref && <>&nbsp;· <span className="n-tabular">{o.ref}</span></>}</div>
                    <div className="n-muted">{o.error ?? POST_STATE[o.state]?.line} {fmtDateTime(o.at)}</div>
                  </div>
                  <span className="n-row">
                    {o.href && <Link href={o.href}>Open</Link>}
                    {canPost && o.state === 'unknown' && <TextButton disabled={!!busy} onClick={() => act(o.id, () => checkPostingNow(o.id),
                      (r) => (r.found ? 'Found in Rent Manager and kept.' : 'Not in Rent Manager. It posts again with the next click on Post.'))}>Look for it</TextButton>}
                    {canPost && o.state === 'waiting_check' && <TextButton disabled={!!busy} onClick={() => act(o.id, () => confirmFirst(o.id),
                      () => 'Confirmed. The rest of this kind post with the next click on Post.')}>It’s right</TextButton>}
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}

      {runs.length === 0 ? <Empty title="No run yet">The first is prepared the Monday after the first take is entered.</Empty> :
        <DataTable columns={columns} rows={runs} rowKey={(r) => r.id} defaultSort={{ key: 'weekStart', dir: 'desc' }} stickyKey="inventory-billing" caption="Weekly runs" />}
      <Footnote>Deposits are made through ePay; the portal posts no payments. A bill shows paid once Rent Manager marks it paid.</Footnote>
    </Page>
  );
}
