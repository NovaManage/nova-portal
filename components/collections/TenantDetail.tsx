'use client';

import { useEffect, useState } from 'react';
import { ledgerFor } from '@/lib/collections-actions';
import { rmTenantLink, promiseLine, fmtDay } from '@/lib/collections';
import { Alert, Badge, DL, Empty, Skeleton, Tabs, Timeline, fmtDate, fmtMoney, type Tone } from '@/components/ui';
import { LedgerTable } from '@/components/collections/CaseExtras';

/* The four choices are categories, not states, so they take the category tones: red and amber
   mean late and needs attention everywhere else (DESIGN.md), and an NTQ in red read as an alarm.
   Slate stays for Section 8, which sits beside these badges. */
export const REC: Record<string, { label: string; tone: Tone }> = {
  ntq: { label: 'NTQ', tone: 'rose' }, intake: { label: 'Attorney intake', tone: 'plum' },
  wait: { label: 'Wait', tone: 'teal' }, skip: { label: 'Skip', tone: 'neutral' },
};

/** A promise checked against the payments: how it reads at a glance. */
const KEPT: Record<string, { label: string; tone: Tone }> = {
  kept: { label: 'Kept', tone: 'ok' }, late: { label: 'Not kept on time', tone: 'stop' }, partly: { label: 'Not kept', tone: 'stop' },
  broken: { label: 'Not kept', tone: 'stop' }, open: { label: 'Not due yet', tone: 'info' }, undated: { label: 'No date', tone: 'neutral' },
};

/**
 * One tenant on the review, with everything the suggestion stands on: the figures, the
 * open eviction, the PM's notes, the ledger read live and the calls. It sits beside the
 * list (or in a drawer on a narrow screen); `decide` is the decision, put first so the
 * review stays fast.
 */
export default function TenantDetail({ r, rmUrl, decide, calls }: {
  r: any; rmUrl?: string | null; decide?: React.ReactNode; calls?: React.ReactNode;
}) {
  const [tab, setTab] = useState<'why' | 'notes' | 'files' | 'ledger' | 'calls'>('why');
  const [ledger, setLedger] = useState<{ loading: boolean; data?: any; error?: string } | null>(null);
  // The ledger is read live from Rent Manager, only once someone asks for it.
  useEffect(() => {
    if (tab !== 'ledger' || ledger) return;
    let live = true;
    setLedger({ loading: true });
    ledgerFor(r.location_id, r.tenant_id).then((x) => live && setLedger(x.ok ? { loading: false, data: x.data } : { loading: false, error: x.error }));
    return () => { live = false; };
  }, [tab, ledger, r.location_id, r.tenant_id]);
  const rec = REC[r.recommendation] ?? REC.skip;
  const months = r.rent > 0 ? (Number(r.owed) / Number(r.rent)) : null;
  const rm = rmTenantLink(rmUrl, r.location_id, r.tenant_id, r.tenant_display_id);
  const flag = (on: boolean, v: React.ReactNode) => on ? <Badge tone="warn">{v}</Badge> : v;
  const checks: any[] = r.promise_checks ?? [];
  const files: any[] = r.attachments ?? [];
  const relevant = files.filter((f) => f.relevant);
  const sk = r.skipped_before;
  const life = r.life_event;

  return (
    <div className="n-stack">
      <div className="n-stack tight">
        <div className="n-row between">
          <h2 className="n-h2">{r.name}</h2>
          <span className="n-tabular n-h3">{fmtMoney(r.owed)}</span>
        </div>
        <div className="n-sub">{[r.property_name || r.property_short, r.unit, r.manager_name ? `PM ${r.manager_name}` : null, r.location_name].filter(Boolean).join('\u00a0· ')}
          {rm && <>&nbsp;· <a target="_blank" rel="noreferrer" href={rm}>Open in Rent Manager ↗</a></>}</div>
        <div className="n-row"><Badge tone={rec.tone}>Suggested: {rec.label}</Badge>{r.s8_tenant && <Badge tone="slate">Section 8</Badge>}
          {r.left_on && <Badge>Left the list</Badge>}<span className="n-sub">{r.rec_reason}</span></div>
      </div>
      {life?.kind === 'deceased' && <Alert tone="stop" title="The notes say the tenant died.">
        No NTQ: record the move-out in Rent Manager instead.{life.noted_on ? ` Noted ${fmtDate(life.noted_on)}.` : ''}{life.text ? ` “${String(life.text).slice(0, 160)}”` : ''}</Alert>}
      {life?.kind === 'moved_out' && <Alert tone="warn" title="The notes say the tenant has moved out.">
        Nova has the unit back: record the move-out in Rent Manager instead of a NTQ.{life.on ? ` Out ${fmtDate(life.on)}.` : ''}{life.text ? ` “${String(life.text).slice(0, 160)}”` : ''}</Alert>}
      {life?.kind === 'notice_to_vacate' && <Alert tone="info" title={`Gave notice to vacate${life.on ? `, out by ${fmtDate(life.on)}` : ''}.`}>
        A notice gives Nova no right to the unit until the tenant has actually moved out, so the review goes on as usual.{life.text ? ` “${String(life.text).slice(0, 160)}”` : ''}</Alert>}
      {sk && <Alert tone="warn" title={`Skipped last month${sk.by ? ` by ${sk.by}` : ''}${sk.at ? `, ${fmtDate(String(sk.at).slice(0, 10))}` : ''}.`}>
        {sk.note ? `Why: ${sk.note}` : 'No reason was written.'} They still owe, so they are back on the list.</Alert>}
      {decide}
      <Tabs label="About this tenant" idPrefix={`td-${r.id}`} value={tab} onChange={setTab} items={[
        { key: 'why', label: 'Why' }, { key: 'notes', label: 'History notes', count: (r.notes ?? []).length },
        ...(files.length ? [{ key: 'files' as const, label: 'Attached files', count: relevant.length }] : []),
        { key: 'ledger', label: 'Ledger' }, ...(calls ? [{ key: 'calls' as const, label: 'Phone calls' }] : []),
      ]} />
      <div role="tabpanel" id={`td-${r.id}-panel-${tab}`} aria-labelledby={`td-${r.id}-${tab}`} className="n-stack">
        {tab === 'why' && <>
          <DL items={[
            { label: 'Owes (without Section 8)', value: fmtMoney(r.owed), mono: true },
            { label: 'Monthly rent', value: fmtMoney(r.rent), mono: true },
            { label: 'That is', value: months != null ? `${months.toFixed(1)} months of rent` : 'No rent on file' },
            { label: 'Section 8 left out', value: r.section8 ? fmtMoney(r.section8) : 'None' },
            { label: 'Paid this month', value: flag(!(r.paid_this_month > 0), r.paid_this_month > 0 ? `${fmtMoney(r.paid_this_month)} in ${r.payments_this_month} payment${r.payments_this_month === 1 ? '' : 's'}` : 'Nothing') },
            { label: 'Last 6 months', value: `${r.paid_months_6 ?? 0}/6 paid in full\u00a0· ${r.on_time_6 ?? 0}/6 by the 5th` },
            { label: 'Promise to pay', value: r.promise?.date ? `${r.promise.text ? r.promise.text : r.promise.amount ? fmtMoney(r.promise.amount) : 'Payment'} by ${fmtDate(r.promise.date)}` : 'None in the notes' },
            { label: 'Section 8 tenant', value: r.s8_tenant ? 'Yes: the attorney does it, from an intake' : 'No' },
            { label: 'PM contact, last 30 days', value: `${r.contacts_30 ?? 0}${r.last_contact_on ? `\u00a0· last ${fmtDate(r.last_contact_on)}` : ''}` },
            { label: 'PM “Do NOT issue NTQ” note', value: flag(Boolean(r.do_not_ntq), r.do_not_ntq ? 'Yes' : 'No') },
            { label: 'Eviction open in Rent Manager', value: flag(Boolean(r.rm_eviction), r.rm_eviction ? `Yes${r.rm_eviction.start_on ? `, since ${fmtDate(r.rm_eviction.start_on)}` : ''}` : 'No') },
            { label: 'Open NTQ case in the portal', value: flag(Boolean(r.in_case), r.in_case ? 'Yes' : 'No') },
            r.ai?.tenant_tone && r.ai.tenant_tone !== 'unknown' ? { label: 'Tone in the notes', value: r.ai.tenant_tone } : null,
          ]} />
          {r.ai?.summary && <Alert tone="info" title="The notes say">{r.ai.summary}</Alert>}
          <div className="n-stack tight">
            <h3 className="n-h3">Promises in the notes, checked against the payments</h3>
            {checks.length ? <ul className="n-stack tight" aria-label="Promises">
              {checks.map((c, i) => <li key={i} className="n-row"><Badge tone={(KEPT[c.status] ?? KEPT.undated).tone}>{(KEPT[c.status] ?? KEPT.undated).label}</Badge>
                <span>{promiseLine(c)}<span className="n-sub">{c.noted_on ? `\u00a0· noted ${fmtDay(c.noted_on)}` : ''}{c.text ? `\u00a0· “${String(c.text).slice(0, 140)}”` : ''}</span></span></li>)}
            </ul> : <p className="n-sub">No promise to pay in the last three months of notes.</p>}
          </div>
          <p className="n-footnote">The suggestion follows these rules, in order: a death or a move-out in the notes, Skip and move them out in Rent Manager; a PM’s “Do NOT issue NTQ”, Wait; a dated promise still ahead, Wait, unless an earlier promise was not kept on time (paid late counts); this month’s rent paid, NTQ if still owing over the threshold in Setup, else Wait; otherwise NTQ. A Section 8 tenant’s NTQ is always an attorney intake. Earlier promises not kept are said beside it. A promise counts as kept only when Rent Manager shows the payment from the day of the note to the promised date. Tenants with an open case, an open eviction in Rent Manager or an eviction closed as Evicted are not listed.</p>
        </>}
        {tab === 'notes' && ((r.notes ?? []).length
          ? <Timeline items={(r.notes ?? []).map((n: any) => ({ when: fmtDate(String(n.at).slice(0, 10)), what: n.text, who: n.category }))} />
          : <Empty title="No history notes in the last 3 months." />)}
        {tab === 'files' && <div className="n-stack">
          <p className="n-sub">Files attached to the history notes in the last three months. Each is read once; the ones that bear on what is owed are brought into the notes and the suggestion.</p>
          <ul className="n-stack tight" aria-label="Attached files">
            {files.map((f) => <li key={f.file_id} className="n-stack tight">
              <span className="n-row"><b>{f.name}</b>
                {f.pending ? <Badge>Not read yet</Badge> : f.relevant ? <Badge tone="info">Brought in</Badge> : <Badge tone="neutral">Not relevant</Badge>}
                <span className="n-sub">{fmtDate(String(f.at).slice(0, 10))}</span></span>
              {f.summary && <span className="n-sub">{f.summary}</span>}
            </li>)}
          </ul>
        </div>}
        {tab === 'ledger' && (!ledger || ledger.loading ? <Skeleton lines={5} />
          : ledger.error ? <Alert tone="stop" title="Rent Manager was not read.">{ledger.error}</Alert>
          : <LedgerTable data={ledger.data} stickyKey="coll.review.ledger" />)}
        {tab === 'calls' && calls}
      </div>
    </div>
  );
}
