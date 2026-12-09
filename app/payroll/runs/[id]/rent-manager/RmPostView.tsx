'use client';

import { usePoll } from '@/lib/usePoll';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useCan } from '@/components/Session';
import { useRun } from '@/lib/useRun';
import { useToast } from '@/components/Toast';
import { rmEnvironmentWord } from '@/components/payroll/rmEnvironment';
import { TextButton, Alert, Badge, Button, Mark, Card, CardBody, CardHead, Confirm, DataTable, Empty, Issues, Issue, fmtMoney, fmtTime, type Tone, fmtDate } from '@/components/ui';
import { startPosting, postingStatus, recheckRentManager, setGlOverride, resetGlOverride } from '@/lib/rm-post-actions';

const money = (n: number) => fmtMoney(n);
type ConfirmSpec = { title: string; confirmLabel: string; body: React.ReactNode; onConfirm: () => void };
/** "Nov 14, 2026": the portal's own date, never Rent Manager's ISO string. */
const onDay = (d: string | null | undefined) => d && /^\d{4}-\d{2}-\d{2}/.test(d) ? fmtDate(d.slice(0, 10)) : (d ?? '');
const STATUS: Record<string, { label: string; chip: Tone }> = {
  posted: { label: 'Posted', chip: 'ok' },
  posting: { label: 'Posting…', chip: 'warn' },
  unknown: { label: 'Unclear: check Rent Manager', chip: 'stop' },
  closed_period: { label: 'Period closed', chip: 'stop' },
  failed: { label: 'Not posted', chip: 'warn' },
};

/**
 * A bill's lines, each with the expense account it posts to. An admin may move a
 * line — or several at once — to another account of the same location; the
 * amount never changes. Fixed once the bill is in Rent Manager.
 */
export function BillLines({ runId, doc, choices, canEdit, posted }: any) {
  const toast = useToast();
  /* Each line's account as changed here, kept on screen: a change shows at
     once and is saved behind it, and only the lines being saved wait — the
     rest of the bill stays free to change. */
  const [over, setOver] = useState<Map<string, number | null>>(
    () => new Map(doc.lines.map((l: any) => [l.key, l.override ? l.override.glId : null])));
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState('');
  const [open, setOpen] = useState(doc.lines.some((l: any) => l.override));

  const byKey = new Map<string, any>(doc.lines.map((l: any) => [l.key, l]));
  const glOf = (l: any) => over.get(l.key) ?? l.defaultGlId;
  const changed = doc.lines.filter((l: any) => over.get(l.key) != null).length;
  const label = (id: number | null) => {
    const g = choices.find((c: any) => c.id === id);
    return g ? `${g.ref} ${g.name}` : id != null ? `#${id}` : '—';
  };
  const toggle = (k: string) => {
    const next = new Set(picked);
    if (next.has(k)) next.delete(k); else next.add(k);
    setPicked(next);
  };
  const options = choices.map((c: any) => <option key={c.id} value={c.id}>{c.ref} {c.name}</option>);

  /** Set (or with null, reset) the account of these lines: on screen now, saved behind. */
  async function apply(keys: string[], glId: number | null) {
    if (!keys.length) return;
    const before = new Map(keys.map((k) => [k, over.get(k) ?? null]));
    setOver((m) => {
      const n = new Map(m);
      for (const k of keys) n.set(k, glId == null || glId === byKey.get(k)?.defaultGlId ? null : glId);
      return n;
    });
    setSaving((s) => new Set([...s, ...keys]));
    let r: any;
    try {
      r = glId == null ? await resetGlOverride(runId, doc.key, keys) : await setGlOverride(runId, doc.key, keys, glId);
    } catch (e: any) {
      r = { ok: false, error: e?.message ?? 'The change could not be saved.' };
    }
    setSaving((s) => { const n = new Set(s); keys.forEach((k) => n.delete(k)); return n; });
    if (!r?.ok) {
      setOver((m) => { const n = new Map(m); before.forEach((v, k) => n.set(k, v)); return n; });
      toast(r?.error ?? 'The change could not be saved.', false);
    } else toast(r.message ?? 'Saved.', true);
  }

  return (
    <div className="n-stack tight">
      <div className="n-row">
        <TextButton aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} the {doc.lines.length} lines</TextButton>
        {changed > 0 && <Badge tone="warn">{changed} account{changed === 1 ? '' : 's'} changed</Badge>}
        {saving.size > 0 && <span className="n-sub">Saving {saving.size}…</span>}
        {posted && <span className="n-sub">Accounts fixed: posted</span>}
      </div>
      {open && <>
      {canEdit && choices.length > 0 && (
        <div className="n-row">
          <TextButton onClick={() => setPicked(picked.size === doc.lines.length
            ? new Set() : new Set(doc.lines.map((l: any) => l.key)))}>
            {picked.size === doc.lines.length ? 'Select none' : 'Select all'}</TextButton>
          <span className="n-sub">{picked.size} selected</span>
          <select className="n-select" value={bulk} onChange={(e) => setBulk(e.target.value)} aria-label={`Account for the selected lines of ${doc.label}`}>
            <option value="">Account in {doc.locationName}</option>{options}
          </select>
          <Button size="sm" disabled={!picked.size || !bulk}
            onClick={() => { const keys = [...picked]; setPicked(new Set()); setBulk(''); apply(keys, Number(bulk)); }}>
            Change the account of the selected</Button>
          <Button size="sm" disabled={!picked.size}
            onClick={() => { const keys = [...picked]; setPicked(new Set()); apply(keys, null); }}>
            Reset the selected</Button>
        </div>
      )}
      <DataTable caption={`The lines of ${doc.label}`} compact stickyKey="rm.lines" rows={doc.lines} rowKey={(l: any) => l.key}
        attention={(l: any) => over.get(l.key) != null} totalsLabel={() => 'Total'}
        columns={[
          ...(canEdit ? [{ key: 'pick', label: '', noSort: true, render: (l: any) => <input type="checkbox" className="n-check" checked={picked.has(l.key)} onChange={() => toggle(l.key)}
            aria-label={`Select ${l.property}${l.unit ? ` ${l.unit}` : ''}, ${money(l.amount)}`} /> }] : []),
          { key: 'property', label: 'Property', render: (l: any) => <>{l.property} {l.propertyId != null && <span className="n-mono n-muted">#{l.propertyId}</span>}</> },
          { key: 'gl', label: 'Expense account', sortValue: (l: any) => label(glOf(l)), render: (l: any) => {
            const moved = over.get(l.key) != null;
            const busyLine = saving.has(l.key);
            return <div className="n-stack tight">
              {canEdit && choices.length > 0 ? (
                <select className="n-select" value={glOf(l) ?? ''} disabled={busyLine} aria-label={`Expense account for ${l.property}${l.unit ? ` ${l.unit}` : ''}`}
                  onChange={(e) => apply([l.key], Number(e.target.value))}>
                  {glOf(l) == null && <option value="">Not set</option>}{options}
                </select>
              ) : <span>{label(glOf(l))} <span className="n-mono n-muted">{glOf(l) != null ? `#${glOf(l)}` : ''}</span></span>}
              {busyLine && <span className="n-sub">Saving…</span>}
              {moved && <span className="n-sub">was {label(l.defaultGlId)}
                {canEdit && !busyLine && <>&nbsp;· <TextButton onClick={() => apply([l.key], null)}>Reset to default</TextButton></>}</span>}
            </div>;
          } },
          { key: 'unit', label: 'Unit', render: (l: any) => <>{l.unit ?? ''} {l.unitId != null && <span className="n-mono n-muted">#{l.unitId}</span>}</> },
          { key: 'amount', label: 'Amount', kind: 'money', total: 'sum' },
          { key: 'comment', label: 'Comment' },
        ]} />
      </>}
    </div>
  );
}

export default function RmPostView({ runId, status, gate, lookupError, docs, postings, glAccounts = {}, job: firstJob }: any) {
  const mayPost = useCan('payroll.post_rm', 'allow');
  const canChangeGl = useCan('payroll.override_rm_gl', 'allow');
  const { run: act, busy } = useRun();
  const toast = useToast();
  const router = useRouter();
  const [ask, setAsk] = useState<ConfirmSpec | null>(null);
  /* The posting job and the ledger, followed from the database while a post
     runs in the background — never by waiting on Rent Manager. */
  const [job, setJob] = useState<any>(firstJob);
  const [rows, setRows] = useState<any[]>(postings);
  useEffect(() => { setRows(postings); }, [postings]);
  /* A job whose heartbeat is over six minutes old has stopped answering (lib/rm-post-actions STALE_MS): it is
     not running, so the page stops saying "Posting…" for good, and posting again marks it failed first. */
  const stalled = job?.status === 'running' && Boolean(job.heartbeat_at) && Date.now() - Date.parse(job.heartbeat_at) > 6 * 60 * 1000;
  const running = job?.status === 'running' && !stalled;
  const wasRunning = useRef(running);
  // One question at a time while the post runs (lib/usePoll): a slow answer never stacks up more.
  usePoll(async () => {
    const s = await postingStatus(runId);
    setRows(s.postings);
    if (s.job) setJob(s.job);
  }, 2000, running, [runId]);
  useEffect(() => {
    if (wasRunning.current && !running && job) {
      toast(job.message ?? 'Posting finished.', job.status === 'done');
      router.refresh();
    }
    wasRunning.current = running;
  }, [running]);  // eslint-disable-line react-hooks/exhaustive-deps
  const ledger = new Map<string, any>(rows.map((p: any) => [p.doc_key, p]));

  const begin = async (keys: string[] | 'all') => {
    const r = await startPosting(runId, keys);
    if (!r.ok) { toast((r as any).error ?? 'Could not start posting.', false); return; }
    toast(r.message ?? 'Posting started.', true);
    setJob({ id: r.jobId, status: 'running', done: 0, total: keys === 'all' ? 0 : keys.length, started_at: new Date().toISOString() });
  };

  /** Post, after the portal's own confirmation: what goes where, on live data. */
  const confirmPost = (title: string, what: React.ReactNode, keys: string[], amount?: number) => setAsk({
    title, confirmLabel: amount != null ? `Post ${money(amount)} to Rent Manager` : 'Post to Rent Manager',
    body: (
      <>
        {what}
        <p className="n-m0 n-mt-6">
          {status.environment === 'live' && <><Badge tone="stop">Live data</Badge>{' '}</>}
          It is written to Rent Manager now, read back and tied line by line. A document is posted once.
        </p>
      </>
    ),
    onConfirm: async () => { setAsk(null); await begin(keys); },
  });
  const canPost = mayPost && status.posting && gate.length === 0 && !running;

  const bills = docs.filter((d: any) => d.kind === 'bill')
    .sort((a: any, b: any) => a.locationKey.localeCompare(b.locationKey) || a.amount - b.amount);
  const charges = docs.filter((d: any) => d.kind === 'charge');
  // A commission run's: one invoice per owner account for the total its owners are billed.
  const realInvoices = docs.some((d: any) => d.commission);
  const smallest = [...bills].sort((a: any, b: any) => a.amount - b.amount)[0]?.key;
  const open = (d: any) => d.ready && ledger.get(d.key)?.status !== 'posted';
  const chargesLeft = charges.filter(open);
  /* "Post all": the bills, smallest first within each location, then the invoices. */
  const leftBills = bills.filter(open);
  const leftCharges = chargesLeft;
  const left = [...leftBills, ...leftCharges];
  const notReady = docs.filter((d: any) => !d.ready && ledger.get(d.key)?.status !== 'posted').length;
  /* When every invoice not yet posted is held by the same first reason (Nova South's mapping not
     confirmed: all fourteen of them), it is said once above the table; each row's Rent Manager cell
     keeps only what differs (its state, a reason of its own). */
  /* A reason every bill not posted shares ("Nova's Rent Manager mapping is not confirmed") is said once over the
     bills, not under each of them (less noise, owner Dec 8 2026); each bill keeps only what is its own. */
  const openBills = bills.filter((d: any) => ledger.get(d.key)?.status !== 'posted');
  const sharedBill: string[] = openBills.length > 1
    ? (openBills[0].blockers ?? []).filter((b: string) => openBills.every((d: any) => (d.blockers ?? []).includes(b))) : [];
  const heldCharges = charges.filter((d: any) => ledger.get(d.key)?.status !== 'posted' && d.blockers?.[0]);
  const sharedReason: string | null = heldCharges.length > 1 && heldCharges.length === charges.filter((d: any) => ledger.get(d.key)?.status !== 'posted').length
    && heldCharges.every((d: any) => d.blockers[0] === heldCharges[0].blockers[0]) ? heldCharges[0].blockers[0] : null;

  const state = (d: any) => {
    const p = ledger.get(d.key);
    if (!p) return null;
    const s = STATUS[p.status] ?? { label: p.status, chip: 'warn' as Tone };
    return (
      <span className="n-row">
        <Badge tone={p.status === 'posted' && p.tie_ok === false ? 'stop' : s.chip}>
          {p.status === 'posted' && p.tie_ok === false ? 'Posted, doesn’t match' : s.label}</Badge>
        {p.rm_id && <span className="n-tabular">#{p.rm_id}</span>}
      </span>
    );
  };
  const button = (d: any) => {
    const p = ledger.get(d.key);
    if (p?.status === 'posted') return null;
    if (p && (p.status === 'unknown' || p.status === 'posting')) {
      return mayPost && (
        <Button size="sm" disabled={busy}
          onClick={() => act(() => recheckRentManager(runId, d.key))}>Check Rent Manager again</Button>
      );
    }
    return mayPost && (
      <Button size="sm" disabled={busy || !canPost || !d.ready}
        title={!status.posting ? 'Posting to Rent Manager is turned off' : gate[0] ?? d.blockers?.[0]}
        onClick={() => confirmPost(`Post ${d.label}?`, (
          <p className="n-m0">
            <strong>{d.label}</strong>, {money(d.amount)} — {d.lines.length} lines, dated {onDay(d.date)},
            to {d.vendor?.name ?? 'the vendor'} in <strong>{d.locationName}</strong> (location {d.locationId}).
          </p>
        ), [d.key], d.amount)}>Post this one</Button>
    );
  };

  return (
    <>
      {ask && (
        <Confirm title={ask.title} confirmLabel={ask.confirmLabel} busy={busy} onClose={() => { if (!busy) setAsk(null); }}
          onConfirm={ask.onConfirm}>{ask.body}</Confirm>
      )}
      <Card>
        <CardHead title="Before posting" actions={<>
          <Badge tone={status.environment === 'live' ? 'stop' : 'warn'}>{rmEnvironmentWord(status.environment)}</Badge>
          <Badge tone={status.posting ? 'stop' : 'neutral'}>Posting {status.posting ? 'on' : 'off'}</Badge>
        </>} />
        <CardBody>
          <div className="n-stack">
            {gate.length === 0
              ? <p className="n-m0">This run may be posted: Fingercheck has processed it and it matches.</p>
              /* Each reason by name, and the way to where it is put right: the run's posting step names every check and row. */
              : <Issues title="Nothing in this run can be posted yet">
                  {gate.map((g: string) => (
                    <Issue key={g} tone="stop" what={g.replace(/:.*$/s, '').replace(/\.\s.*$/s, '').replace(/\.$/, '')}
                      item={/:|\.\s/.test(g) ? g.slice(g.replace(/:.*$/s, '').replace(/\.\s.*$/s, '').length).replace(/^[:.]\s*/, '') : undefined}
                      fix={/ESTIMATE|PREVIEW|estimate|not processed/.test(g)
                        ? { label: 'Go to processing', href: `/payroll/runs/${runId}?step=process` }
                        : /file says/.test(g) ? { label: 'Open the run', href: `/payroll/runs/${runId}` }
                        : { label: 'Open the run’s posting step', href: `/payroll/runs/${runId}?step=post` }} />
                  ))}
                </Issues>}
            {!status.posting && (
              <p className="n-sub n-m0">Posting to Rent Manager is turned off. This page still shows exactly what would be
                posted; an administrator can turn posting on.</p>
            )}
            {lookupError && <Alert tone="warn">{lookupError}</Alert>}
            {running && (
              <Alert tone="info" role="status" title="Posting to Rent Manager…">
                {job.total ? `${job.done} of ${job.total} done.` : 'Working out what to post.'} You can keep working; this updates by itself.
                <div className="n-progress n-mt-4"><span style={{ '--w': `${job.total ? Math.round(100 * job.done / job.total) : 5}%` } as React.CSSProperties} /></div>
              </Alert>
            )}
            {stalled && (
              <Issues title="The last post did not finish">
                <Issue tone="stop" what={`Posting stopped answering at ${fmtTime(job.heartbeat_at)}`}
                  item="Anything it left half-done shows “Check Rent Manager again” below. Post again to carry on."
                  fix={canPost ? { label: 'Post again', onClick: () => begin(left.map((d: any) => d.key)) } : null} />
              </Issues>
            )}
            {!running && !stalled && job?.finished_at && job.message && (job.status === 'done'
              ? <Alert tone="ok" title={`Last post, ${fmtTime(job.finished_at)}`}>{job.message}</Alert>
              : <Issues title="The last post did not finish">
                  <Issue tone="stop" what={`It stopped at ${fmtTime(job.finished_at)}`} item={job.message}
                    fix={canPost && left.length ? { label: 'Post what is left', onClick: () => begin(left.map((d: any) => d.key)) } : null} />
                </Issues>)}
            {mayPost && left.length > 0 && (
              <div className="n-row">
                <Button variant="primary" disabled={!canPost}
                  title={!status.posting ? 'Posting to Rent Manager is turned off' : running ? 'A post is running' : gate[0]}
                  onClick={() => confirmPost('Post everything left?', (
                    <>
                      <p className="n-m0">In this order, stopping at the first that does not post cleanly:</p>
                      <ul className="n-bullets">
                        {leftBills.map((d: any) => <li key={d.key}><strong>{d.label}</strong>, {money(d.amount)} — {d.locationName}</li>)}
                        {leftCharges.length > 0 && <li><strong>{leftCharges.length} invoice charges</strong>, {money(leftCharges.reduce((t: number, d: any) => t + d.amount, 0))} — Nova South</li>}
                      </ul>
                    </>
                  ), left.map((d: any) => d.key), left.reduce((t: number, d: any) => t + d.amount, 0))}>
                  Post all ({leftBills.length} bill{leftBills.length === 1 ? '' : 's'}, {leftCharges.length} invoice{leftCharges.length === 1 ? '' : 's'})
                </Button>
                {notReady > 0 && <span className="n-sub">{notReady} not ready yet: see the reasons on each.</span>}
              </div>
            )}
          </div>
        </CardBody>
      </Card>

      <Card clip>
        <CardHead title="Bills" sub={realInvoices ? 'Commission, one per location, charged back to the owners' : 'Payroll and contractor, one per location'} />
        {bills.length === 0 && <Empty title="This run has no bills" />}
        {sharedBill.length > 0 && (
          <CardBody><Alert tone="warn" title={`None of the ${openBills.length} bills can be posted yet.`}>
            {sharedBill.length === 1 ? sharedBill[0] : <ul className="n-stack tight n-bullets">{sharedBill.map((b) => <li key={b}>{b}</li>)}</ul>}
          </Alert></CardBody>
        )}
        {bills.map((d: any) => (
          <CardBody key={d.key}>
            <div className="n-stack tight">
              <div className="n-row between">
                <div className="n-row">
                  <strong className="n-strong">{d.label}</strong>
                  <span className="n-tabular">{money(d.amount)}</span>
                  {d.key === smallest && <Badge tone="info">Smallest</Badge>}
                </div>
                <div className="n-row">{state(d)}{button(d)}</div>
              </div>
              <span className="n-sub">
                {d.locationName ?? d.locationKey}{d.locationId != null ? `\u00a0· location ${d.locationId}` : ''}
                {d.vendor ? `\u00a0· ${d.vendor.name}${d.vendor.id != null ? ` #${d.vendor.id}` : ''}` : ''}
                {`\u00a0· ${d.lines.length} lines\u00a0· dated ${onDay(d.date)}`}
              </span>
              {d.blockers.filter((b: string) => !sharedBill.includes(b)).length > 0 && (
                <ul className="n-marks">
                  {/* Every one, never "and 3 more" that cannot be opened. */}
                  {d.blockers.filter((b: string) => !sharedBill.includes(b)).map((b: string) => <li key={b}><Mark state="blocked" /><span>{b}</span><span /></li>)}
                </ul>
              )}
              {ledger.get(d.key)?.error && <p className="n-error n-m0">{ledger.get(d.key).error}</p>}
              {(ledger.get(d.key)?.read_back?.diffs ?? []).length > 0 && <span className="n-sub">{ledger.get(d.key).read_back.diffs.join('; ')}</span>}
              {d.notes?.length > 0 && <span className="n-sub">{d.notes.join(' ')}</span>}
              <BillLines runId={runId} doc={d} choices={glAccounts[d.locationId] ?? []}
                canEdit={canChangeGl && !['posted', 'posting', 'unknown'].includes(ledger.get(d.key)?.status)}
                posted={ledger.get(d.key)?.status === 'posted'} />
            </div>
          </CardBody>
        ))}
      </Card>

      <Card clip>
        <CardHead title="Invoices" sub={realInvoices ? 'The total billed to each location’s owners, charged to its account in Nova South' : 'Charges to accounts in Nova South'}
          actions={mayPost && chargesLeft.length > 0 ? (
            <Button size="sm" disabled={busy || !canPost}
              onClick={() => {
                const total = chargesLeft.reduce((t: number, d: any) => t + d.amount, 0);
                confirmPost(`Post ${chargesLeft.length} invoices?`, (
                  <p className="n-m0">
                    <strong>{chargesLeft.length} invoice charges</strong>, {money(total)} in all, to accounts in
                    {' '}<strong>Nova South</strong>. They go one at a time and stop at the first that does not post cleanly.
                  </p>
                ), chargesLeft.map((d: any) => d.key), total);
              }}>Post {chargesLeft.length} invoices</Button>
          ) : undefined} />
        {sharedReason && (
          <CardBody><Alert tone="warn" title={`None of the ${heldCharges.length} invoices can be posted yet.`}>{sharedReason}</Alert></CardBody>
        )}
        <DataTable caption="Invoices" stickyKey="rm.invoices" rows={charges} rowKey={(d: any) => d.key} totalsLabel={(rs) => `Total, ${rs.length} invoices`}
          empty={<Empty title="This run has no invoices" />}
          columns={[
            { key: 'account', label: 'Account', sortValue: (d: any) => d.charge.account, render: (d: any) => <>{d.charge.account || <span className="n-muted">No account yet</span>}{d.charge.accountId != null && <span className="n-mono n-muted"> #{d.charge.accountId}</span>}
              {d.charge.tenant && <span className="n-muted"> {d.charge.tenant}</span>}</> },
            { key: 'chargeType', label: 'Charge type', sortValue: (d: any) => d.charge.chargeType, render: (d: any) => <>{d.charge.chargeType}{d.charge.chargeTypeId != null && <span className="n-mono n-muted"> #{d.charge.chargeTypeId}</span>}</> },
            { key: 'date', label: 'Date', kind: 'date', render: (d: any) => onDay(d.date) },
            { key: 'amount', label: 'Amount', kind: 'money', total: 'sum' },
            { key: 'comment', label: 'Comment' },
            { key: 'rm', label: 'Rent Manager', noSort: true, render: (d: any) => <div className="n-stack tight">{state(d) ?? <span className="n-sub">Not posted yet</span>}
              {d.blockers[0] && d.blockers[0] !== sharedReason && <span className="n-sub">{d.blockers[0]}</span>}
              {/* What Rent Manager said when it did not take this invoice: it was kept and never shown. */}
              {ledger.get(d.key)?.error && <span className="n-error">{ledger.get(d.key).error}</span>}
              {ledger.get(d.key)?.status === 'unknown' && button(d)}</div> },
          ]} />
      </Card>
    </>
  );
}
