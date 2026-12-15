'use client';

import { useCan } from '@/components/Session';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Badge, Band, Button, Card, CardBody, CardHead, DataTable, Disclosure, DL, Drawer, Field, LinkButton, Skeleton, type Column } from '@/components/ui';
import { useRun, type Res } from '@/lib/useRun';
import {
  startTestCase, setTestTenant, searchTenants, previewCollectionsEmail, sendCollectionsTestEmail,
} from '@/lib/collections-actions';

type Mail = { key: string; title: string; when: string; how: 'sent' | 'draft' };
type Start = 'ntq' | 'court' | 'stipulation';

/**
 * Every path a case can take, as checklists. Each starts a test case on the
 * test tenant at the right point; the case's clock moves forward on demand;
 * every email goes to the tester. Ticks are kept in this browser.
 */
const SCENARIOS: { id: string; group: 'NTQ' | 'Legal' | 'Stipulation' | 'Monthly'; title: string; start?: Start; steps: string[] }[] = [
  { id: 'ntq-attorney', group: 'NTQ', title: 'NTQ all the way to the attorney', start: 'ntq', steps: [
    'Start: the NTQ is issued in Rent Manager (eviction at Notice To Quit, the fee, the note) and the letter is made',
    'Open the letter: view, print, edit (with a reason)',
    'Email the NTQ to the marshal — arrives to you with the NTQ attached',
    'Mark it signed and sent to the marshal',
    'Upload a served NTQ (a PDF made out to the test tenant) — checked, read, posted to Rent Manager',
    'Move the clock to the next due date → the PM call list: Email the call list (arrives to you)',
    'Move the clock to the quit date → the quit-day review: audit, balance',
    'Send to the attorney → Prepare in Rent Manager (U&O, late fees off)',
    'Email the attorney — arrives to you with the served NTQ, the NTQ and the ledger attached',
    'Record "Sent to the attorney" → the case moves to Legal',
    'Finish and clean up',
  ] },
  { id: 'ntq-paid', group: 'NTQ', title: 'Tenant pays before the quit date', start: 'ntq', steps: [
    'Start a test NTQ', 'Change course → Close the case → Paid in full (with a reason)',
    'Check: the Rent Manager eviction is closed as Paid', 'Undo the close from the case (Rent Manager steps listed)', 'Finish and clean up',
  ] },
  { id: 'ntq-invalid', group: 'NTQ', title: 'NTQ not valid → reinstatement → new NTQ', start: 'ntq', steps: [
    'Start a test NTQ', 'Change course → NTQ not valid (with a reason)',
    'Ask the PM to send the reinstatement letter — arrives to you', 'Record that the PM emailed it → the RM eviction closes as Withdrawal',
    'Move the clock past the wait → Reissue a new NTQ', 'Finish and clean up (both test cases)',
  ] },
  { id: 'ntq-expired', group: 'NTQ', title: 'NTQ expires before it goes to the attorney', start: 'ntq', steps: [
    'Start a test NTQ and record the served date', 'Move the clock past the NTQ’s validity (+7 days a few times)',
    'The morning run closes it as NTQ expired and closes the RM eviction (or Read Rent Manager)', 'Finish and clean up',
  ] },
  { id: 'ntq-hold', group: 'NTQ', title: 'Hold, undo, change course', start: 'ntq', steps: [
    'Start a test NTQ', 'Change course → Hold until a date (with a reason)', 'Take it off hold early', 'Undo the last step', 'Finish and clean up',
  ] },
  { id: 'court-full', group: 'Legal', title: 'Appearance → court → judgment → execution → eviction', start: 'court', steps: [
    'Start a test legal case', 'Enter the docket number — it becomes the court-site link', 'Summons & complaint filed (date)', 'Return date (date)',
    'Appearance: Yes', 'Court date', 'What happened: Judgment for possession', 'Execution obtained', 'Eviction date set',
    'Close: Evicted → the RM eviction closes, rent and late fees are put back', 'Finish and clean up',
  ] },
  { id: 'court-default', group: 'Legal', title: 'No appearance → default judgment', start: 'court', steps: [
    'Start a test legal case', 'Filed, return date', 'Appearance: No', 'Default judgment filed (with the affidavit tick)', 'Judgment entered → straight to execution', 'Finish and clean up',
  ] },
  { id: 'court-motion', group: 'Legal', title: 'Motions: denied, then granted (back to court)', start: 'court', steps: [
    'Start a test legal case and take it to judgment', 'The tenant filed a motion… → hearing date', 'Order: Denied → the case carries on',
    'File another motion → Order: Granted → back to court with a new court date (earlier dates kept)', 'Finish and clean up',
  ] },
  { id: 'court-continued', group: 'Legal', title: 'Continued, extended, withdrawn', start: 'court', steps: [
    'Start a test legal case, take it to a court date', 'What happened: Continued → new court date', 'Extend the follow-up (with a reason) — shows in the activity',
    'What happened: Withdrawn or dismissed → the case closes', 'Finish and clean up',
  ] },
  { id: 'court-register', group: 'Legal', title: 'The register', start: 'court', steps: [
    'Start a test legal case', 'Legal register: sort by each column, filter by status', 'Advance from the register', 'Open the case from the row; RM and docket links open in a new tab', 'Finish and clean up',
  ] },
  { id: 'stip-kept', group: 'Stipulation', title: 'Stipulation kept to the end', start: 'stipulation', steps: [
    'Start a test stipulation (three payments)', 'Move the clock past each payment and Check Rent Manager now — unpaid ones are flagged missed; mark one paid by hand (with a reason)', 'Kept to the end → close: Stipulation completed', 'Finish and clean up',
  ] },
  { id: 'stip-broken', group: 'Stipulation', title: 'Stipulation broken → non-compliance → execution', start: 'stipulation', steps: [
    'Start a test stipulation', 'Move the clock past a payment; leave it unpaid — the tracker flags it missed the day after', 'The tenant broke it — non-compliance filed', 'Execution obtained, eviction date', 'Finish and clean up',
  ] },
  { id: 'monthly', group: 'Monthly', title: 'The 15th and the daily emails', steps: [
    'Preview the 15th: who it would list today, and why (button below)', 'Emails below: preview and send each to yourself',
    'Collections today: each tenant name links to its case', 'Call list and review email: links only appear for portal users',
  ] },
];

export default function SetupTesting({ testTenant, testCase, mails, canEdit, myEmail }: {
  testTenant: { location_id: number; tenant_id: number; name?: string } | null;
  testCase: { id: string; name: string; stage?: string } | null; mails: Mail[]; canEdit: boolean; myEmail: string | null;
}) {
  const router = useRouter();
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const run = (fn: () => Promise<Res>) => runIt(fn).then((r) => r.ok);
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<any[] | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  useEffect(() => { try { setTicks(JSON.parse(localStorage.getItem('coll-test-ticks') ?? '{}')); } catch {} }, []);
  const tick = (k: string) => { const n = { ...ticks, [k]: !ticks[k] }; setTicks(n); try { localStorage.setItem('coll-test-ticks', JSON.stringify(n)); } catch {} };
  const resetSc = (id: string) => { const n = Object.fromEntries(Object.entries(ticks).filter(([k]) => !k.startsWith(`${id}:`))); setTicks(n); try { localStorage.setItem('coll-test-ticks', JSON.stringify(n)); } catch {} };

  // Test cases write to Rent Manager (on the test tenant) and test emails are real emails.
  const canTestRm = useCan('collections.write_rm', 'allow');
  const canEmail = useCan('collections.send_email', 'allow');
  const start = async (from: Start) => {
    let id: string | undefined;
    const ok = await run(async () => { const r = await startTestCase(from); id = r.caseId; return r; });
    if (ok && id) router.push(`/collections/cases/${id}`);
  };
  const find = async () => { const r = await searchTenants(q, true); setHits(r.rows ?? []); };
  const open = async (key: string) => { setPreview({ key, loading: true }); setPreview({ key, ...(await previewCollectionsEmail(key)) }); };
  const mailCols: Column<Mail>[] = [
    { key: 'title', label: 'Email', render: (m) => <><span className="n-strong">{m.title}</span><span className="n-sub">{m.when}</span></> },
    { key: 'how', label: 'Sent', render: (m) => <Badge tone={m.how === 'sent' ? 'info' : 'neutral'}>{m.how === 'sent' ? 'Automatic' : 'From a case'}</Badge> },
    { key: 'act', label: '', noSort: true, render: (m) => <span className="n-btn-group">
      <Button size="sm" onClick={() => open(m.key)}>Preview</Button>
      <Button size="sm" variant="ghost" disabled={busy || !canEmail} onClick={() => run(() => sendCollectionsTestEmail(m.key))}>Send me a test</Button></span> },
  ];

  return (
    <>
      <Card>
        <CardHead title="Test collections end to end" sub={`Real cases on the test tenant, through every path, with the real Rent Manager writes. Every email comes only to you${myEmail ? ` (${myEmail})` : ''}, and each test case has its own clock you move forward, so nothing waits days.`} />
        <CardBody>
          <div className="n-stack loose">
            <Field label="Test tenant" hint="The only tenant test cases run on.">
              <div className="n-stack tight">
                <div className="n-row"><b>{testTenant?.name ?? 'Not set'}</b>{testTenant && <span className="n-sub">RM #{testTenant.tenant_id}&nbsp;· location {testTenant.location_id}</span>}
                  {canEdit && <Button size="sm" variant="ghost" onClick={() => setPicking(!picking)}>Change…</Button>}</div>
                {picking && <form className="n-row" onSubmit={(e) => { e.preventDefault(); find(); }}>
                  <input className="n-input sm auto" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tenant name" aria-label="Tenant name" />
                  <Button size="sm" type="submit">Find</Button>
                </form>}
                {picking && hits && (hits.length === 0 ? <span className="n-sub">No one found.</span> : <div className="n-stack tight">{hits.map((h) => (
                  <Button key={`${h.location_id}:${h.tenant_id}`} size="sm" variant="ghost" disabled={busy}
                    onClick={() => run(() => setTestTenant(h.location_id, h.tenant_id, h.name)).then((ok) => ok && setPicking(false))}>
                    {h.name}&nbsp;· {h.location_name}&nbsp;· {h.property}&nbsp;· {h.status}</Button>))}</div>)}
              </div>
            </Field>
            <Field label="Test case" hint="One at a time: finish it (on the case) to start another.">
              {testCase
                ? <div className="n-row"><LinkButton href={`/collections/cases/${testCase.id}`}>Open the test case →</LinkButton><span className="n-sub">{testCase.stage}</span></div>
                : <div className="n-row">
                    <Button variant="primary" disabled={busy || !testTenant || !canTestRm} onClick={() => start('ntq')}>Start at the NTQ</Button>
                    <Button disabled={busy || !testTenant || !canTestRm} onClick={() => start('court')}>Start at court</Button>
                    <Button disabled={busy || !testTenant || !canTestRm} onClick={() => start('stipulation')}>Start in a stipulation</Button>
                  </div>}
            </Field>
            <Field label="The 15th" hint="Who the monthly review would list today, and how it decides.">
              <div><LinkButton href="/collections/review/preview">Preview the 15th</LinkButton></div>
            </Field>
          </div>
        </CardBody>
      </Card>

      <Card clip>
        <CardHead title="Scenarios" sub="Every path a case can take. Tick the steps as you go (kept in this browser)." />
        {(['NTQ', 'Legal', 'Stipulation', 'Monthly'] as const).map((g) => (
          <div key={g}>
            <Band>{g}</Band>
            {SCENARIOS.filter((x) => x.group === g).map((sc) => {
              const done = sc.steps.filter((_, i) => ticks[`${sc.id}:${i}`]).length;
              return (
                <Disclosure row key={sc.id} summary={<span className="n-row between n-grow"><span>{sc.title}</span>
                  <Badge tone={done === sc.steps.length ? 'ok' : 'neutral'}>{done} of {sc.steps.length}</Badge></span>}>
                  <div className="n-stack">
                    <ol className="n-stack tight">{sc.steps.map((t, i) => (
                      <li key={i}><label className="n-check"><input type="checkbox" checked={Boolean(ticks[`${sc.id}:${i}`])} onChange={() => tick(`${sc.id}:${i}`)} /> {t}</label></li>))}</ol>
                    <div className="n-row">
                      {sc.start && !testCase && <Button size="sm" variant="primary" disabled={busy || !testTenant} onClick={() => start(sc.start!)}>Start this test</Button>}
                      {sc.start && testCase && <LinkButton size="sm" href={`/collections/cases/${testCase.id}`}>Go to the test case →</LinkButton>}
                      <Button size="sm" variant="ghost" onClick={() => resetSc(sc.id)}>Clear the ticks</Button>
                    </div>
                  </div>
                </Disclosure>
              );
            })}
          </div>
        ))}
      </Card>

      <Card clip>
        <CardHead title="Emails" sub="Every email collections sends. Preview one, or send it to yourself: it never goes to the real people. On a test case, the marshal, attorney and PM emails go to you with their real attachments." />
        <DataTable columns={mailCols} rows={mails} rowKey={(m) => m.key} stickyKey="coll.setup.mails" caption="Collections emails" />
      </Card>

      {preview && <Drawer wide context="An email collections sends" title={mails.find((m) => m.key === preview.key)?.title ?? 'Email'} onClose={() => setPreview(null)}
        note="A test goes only to you."
        footer={<><Button onClick={() => setPreview(null)}>Close</Button>
          <Button variant="primary" disabled={busy || preview.loading || !canEmail} onClick={() => run(() => sendCollectionsTestEmail(preview.key))}>Send me a test</Button></>}>
        {preview.loading ? <Skeleton lines={4} /> : preview.ok === false ? <Alert tone="stop" title="This email could not be built.">{preview.error}</Alert> : <>
          <DL items={[{ label: 'To', value: preview.to }, { label: 'Copy', value: preview.cc || 'Nobody (Setup › People)' }, { label: 'Subject', value: preview.subject }]} />
          {preview.sample && <p className="n-sub">Filled with sample data: there are no real cases for it yet.</p>}
          <iframe className="n-docframe" title="Email preview" sandbox="" srcDoc={String(preview.html).replace(/cid:novalogo/g, '/nova-logo-reversed.png')} />
        </>}
      </Drawer>}
    </>
  );
}
