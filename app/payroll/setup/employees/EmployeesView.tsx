'use client';

import { todayNY } from '@/lib/dates';
import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { setPayrollSetting, setEmployeeSetting, setOffHoursExclusion, setCtsRequired } from '@/lib/payroll-review-actions';
import { Alert, Badge, Button, Card, CardBody, CardHead, Field, TextButton, DataTable, Drawer as Modal, fmtDate } from '@/components/ui';
import { Hidden, WithHidden } from '@/components/Hidden';
import { plainHidden } from '@/lib/permissions/redact';

const is1099 = (tax: string) => tax.toUpperCase().startsWith('NEC');

/** The email notices: a list of addresses, each kind on or off. */
function Notices({ notices, settings, canSettings, act, busy, adminEmails = [], preparerJob = null }: any) {
  const get = (k: string) => settings.find((s: any) => s.key === k)?.value ?? null;
  const [to, setTo] = useState(String(get('notify_email') ?? '').split(/[\s,;]+/).filter(Boolean).join('\n'));
  const list = String(get('notify_email') ?? '').split(/[\s,;]+/).filter(Boolean);
  // The Run preparer job's holder gets every run notice too (owner, Dec 16 2026), shown with the list.
  const preparer: string | null = preparerJob?.email ?? null;
  const preparerExtra = preparer && !list.some((a) => a.toLowerCase() === preparer.toLowerCase()) ? preparer : null;
  const anAdmin = [...list, ...(preparer ? [preparer] : [])]
    .some((a) => adminEmails.map((x: string) => x.toLowerCase()).includes(a.toLowerCase()));
  /* Which notices go is saved as each box is ticked; the addresses are saved with the card's button,
     so the boxes come first and the addresses sit right above the button that saves them. */
  return (
    <div className="n-stack">
        <h3 className="n-h3">Run notices</h3>
        <div className="n-stack">
          <div className="n-row">
            <strong className="n-strong">Sent to:</strong>
            {list.map((a) => <Badge key={a} tone="info">{a}</Badge>)}
            {preparerExtra && <Badge tone="info">{preparerExtra} (Run preparer)</Badge>}
            {!list.length && !preparer && <Badge tone="stop">Nobody</Badge>}
          </div>
          <p className="n-m0">
            {preparer
              ? <>Whoever holds the Run preparer job on <a className="n-link" href="/users/permissions?tab=jobs">Permissions › Jobs</a> gets every notice too: now {preparerJob?.name ?? preparer}.</>
              : <>Nobody holds the Run preparer job on <a className="n-link" href="/users/permissions?tab=jobs">Permissions › Jobs</a>; whoever does will get every notice too.</>}
          </p>
          {(list.length > 0 || preparer) && !anAdmin && (
            <Alert tone="warn">No admin’s own address is on the list ({adminEmails.join(', ')}), so no admin gets these notices directly.</Alert>
          )}
          <p className="n-m0">Who the portal tells what happened on a run. The packet to the approver is never sent from here,
            and each event is sent once per run.</p>
          {/* One notice per line: as a run of inline checkboxes they wrapped mid-sentence. */}
          <div className="n-checks" role="group" aria-label="Which notices are sent">
            {notices.map((n: any) => (
              <label key={n.key} className="n-check">
                <input className="n-check" type="checkbox" disabled={!canSettings || busy} checked={get(n.key) !== 'off'}
                  onChange={(e) => act(() => setPayrollSetting(n.key, e.target.checked ? 'on' : 'off'))} /> {n.label}
              </label>
            ))}
          </div>
          <Field label="Addresses, one per line" htmlFor="notify-to" hint="A ticked notice is saved at once; the addresses with their button.">
            <textarea id="notify-to" className="n-textarea" rows={Math.max(2, to.split('\n').length)} value={to} disabled={!canSettings} placeholder="name@example.com"
              onChange={(e) => setTo(e.target.value)} />
          </Field>
          {canSettings && <div><Button size="sm" disabled={busy} onClick={() => act(() => setPayrollSetting('notify_email', to))}>Save the addresses</Button></div>}
        </div>
    </div>
  );
}

/**
 * Payroll setup's people: `contacts` is who the review, the approval and the notices go to; `people`
 * is each employee's defaults. They sit in two sections of the one setup page (owner, Nov 23 2026).
 */
export default function EmployeesView({ people, positions, settings, reviewEmail, approverEmail = '', approverName = '',
  reviewerJob = null, approverJob = null, preparerJob = null, notices = [], allSettings = [], states = [], adminEmails = [], part }: any) {
  // Every setting here, the run's and each employee's, is Change payroll settings.
  const canSettings = useCan('payroll.manage_settings', 'allow');
  const canGas = useCan('payroll.people.payroll_employee_settings.gas_eligible', 'edit');
  const { run: act, busy } = useRun();
  const [email, setEmail] = useState(reviewEmail ?? '');
  const [tEmail, setTEmail] = useState(approverEmail ?? '');
  const [tName, setTName] = useState(approverName ?? '');
  const [filter, setFilter] = useState('');
  const by = new Map<string, any>(settings.map((s: any) => [String(s.employee_id), s]));
  const shown = people.filter((p: any) => !filter || p.name.toLowerCase().includes(filter.toLowerCase()));
  const [excluding, setExcluding] = useState<any>(null);
  const [reason, setReason] = useState('');
  const [from, setFrom] = useState(() => todayNY());
  const excluded = settings.filter((s: any) => s.offhours_excluded);
  const stateOf = new Map<string, any>(states.map((s: any) => [String(s.employee_id), s]));
  const [ctsFor, setCtsFor] = useState<any>(null);
  const [ctsValue, setCtsValue] = useState<'required' | 'not_required'>('required');
  const [ctsReason, setCtsReason] = useState('');

  return (
    <>
      {ctsFor && (
        <Modal title={`MyCTSavings for ${ctsFor.name}`} onClose={() => setCtsFor(null)}
          footer={<>
            <Button onClick={() => setCtsFor(null)}>Cancel</Button>
            <Button variant="primary" disabled={busy || !ctsReason.trim()}
              onClick={async () => { const r = await act(() => setCtsRequired(ctsFor.id, ctsValue, ctsReason)); if (r.ok) setCtsFor(null); }}>Save</Button>
          </>}>
          <p className="n-m0">This beats the work state on their checks. Logged with the reason.</p>
          <label className="n-check"><input className="n-check" type="radio" checked={ctsValue === 'required'} onChange={() => setCtsValue('required')} /> Required to be in MyCTSavings</label>
          <label className="n-check"><input className="n-check" type="radio" checked={ctsValue === 'not_required'} onChange={() => setCtsValue('not_required')} /> Not required</label>
          <Field label="Reason (required)" htmlFor="cts-reason"><input id="cts-reason" className="n-input" value={ctsReason} onChange={(e) => setCtsReason(e.target.value)} /></Field>
        </Modal>
      )}
      {excluding && (
        <Modal title={`Exclude ${excluding.name} from the early/late check`} onClose={() => setExcluding(null)}
          footer={<>
            <Button onClick={() => setExcluding(null)}>Cancel</Button>
            <Button variant="primary" disabled={busy || !reason.trim() || !from}
              onClick={async () => { const r = await act(() => setOffHoursExclusion(excluding.id, true, reason, from));
                if (r.ok) { setExcluding(null); setReason(''); } }}>Exclude</Button>
          </>}>
          <p className="n-m0">Their punches are never flagged early or late from this date. Every other rule still applies.</p>
          <Field label="Reason (required)" htmlFor="ex-reason"><input id="ex-reason" className="n-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. works the early shift by arrangement" /></Field>
          <Field label="From" htmlFor="ex-from"><input id="ex-from" className="n-input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        </Modal>
      )}

      {part === 'contacts' && (
        /* Every address in one card (owner, Nov 23 2026): the reviewer, the approver and the notice list,
           each saved with its own button, then which notices go. */
        <Card>
          <CardBody>
            <div className="n-stack loose">
              <div className="n-stack tight">
                <JobHolder job={reviewerJob} label="Exception reviewer" />
                <Field label="Exception reviewer’s address, while nobody holds the job" htmlFor="review-email"
                  hint="The day’s exceptions and the sign-off go to the exception reviewer; the morning pull sends them by itself. They sign in with a Payroll reviewer account (People, under Administration).">
                  <span className="n-row">
                    <input id="review-email" className="n-input" type="email" value={email} disabled={!canSettings} placeholder="name@example.com"
                      onChange={(e) => setEmail(e.target.value)} />
                    {canSettings && <Button size="sm" disabled={busy} onClick={() => act(() => setPayrollSetting('review_email', email))}>Save</Button>}
                  </span>
                </Field>
              </div>
              <div className="n-stack tight">
                <JobHolder job={approverJob} label="Approver" />
                <Field label="Approver’s address, while nobody holds the job" htmlFor="tovi-email"
                  hint="Step 7 sends the approval link here. No account is needed: the link opens the run’s figures and has the Approve button, and stops if the figures change.">
                  <input id="tovi-email" className="n-input" type="email" value={tEmail} disabled={!canSettings} placeholder="name@example.com"
                    onChange={(e) => setTEmail(e.target.value)} />
                </Field>
                <Field label="How to greet them" htmlFor="tovi-name">
                  <span className="n-row">
                    <input id="tovi-name" className="n-input" value={tName} disabled={!canSettings} onChange={(e) => setTName(e.target.value)} />
                    {canSettings && <Button size="sm" disabled={busy} onClick={() => act(async () => {
                      const r = await setPayrollSetting('tovi_email', tEmail);
                      return r.ok ? setPayrollSetting('tovi_name', tName) : r;
                    })}>Save</Button>}
                  </span>
                </Field>
              </div>
              <Notices notices={notices} settings={allSettings} canSettings={canSettings} act={act} busy={busy} adminEmails={adminEmails} preparerJob={preparerJob} />
            </div>
          </CardBody>
        </Card>
      )}

      {part === 'people' && <div className="n-card" id="excluded">
        <header className="n-card-head">
          <h2>Employees <span className="n-tabular n-sub">{people.length}</span></h2>
          <input className="n-input auto" type="search" placeholder="Find" aria-label="Find a person" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </header>
        <div className="n-card-body">
          <p className="n-sub n-m0">People as of the latest Fingercheck pull.{' '}
            {excluded.length ? `${excluded.length} left out of the early/late punch check (Early/late column); ` : 'Nobody is left out of the early/late punch check; '}
            security is left out by position. Every change here is kept on the Change log.</p>
        </div>
        {/* A person billed as another position than Fingercheck has them is tinted. */}
        <DataTable<any> compact stickyKey="payroll.setup.people" caption="People"
          rows={shown} rowKey={(p) => p.id} attention={(p) => Boolean(by.get(p.id)?.bill_as_position)}
          columns={[
            { key: 'name', label: 'Employee' },
            // Fingercheck may send no employee numbers at all: then the column is left out rather than drawn empty.
            ...(people.some((p: any) => String(p.number ?? '').trim()) ? [{ key: 'number', label: 'No.', className: 'n-mono' }] : []),
            { key: 'tax', label: 'Tax type', sortValue: (p) => (is1099(p.tax) ? '1099' : (p.tax || 'W2')),
              render: (p) => (is1099(p.tax) ? '1099' : (p.tax || 'W2')) },
            // Department / position, without a dangling slash when one of them is blank ("200 /").
            { key: 'dept', label: 'Default', sortValue: (p) => [p.dept, p.position].filter(Boolean).join(' / '),
              render: (p) => [p.dept, p.position].filter(Boolean).join(' / ') },
            { key: 'billAs', label: 'Always bill as position', sortValue: (p) => by.get(p.id)?.bill_as_position ?? null, render: (p) => {
              const s = by.get(p.id) ?? {};
              return (
                <select className="n-select" value={s.bill_as_position ?? ''} disabled={!canSettings || busy}
                  aria-label={`Always bill ${p.name} as`}
                  onChange={(e) => act(() => setEmployeeSetting(p.id, { billAs: e.target.value || null }))}>
                  <option value="">— as Fingercheck has it —</option>
                  {positions.map((c: string) => <option key={c} value={c}>{c}</option>)}
                </select>
              );
            } },
            { key: 'gas', label: 'Gas eligible', sortValue: (p) => {
              const s = by.get(p.id) ?? {};
              return s.__hidden?.includes('gas_eligible') ? null : s.gas_eligible ?? null;
            }, render: (p) => {
              const s = by.get(p.id) ?? {};
              const ten99 = is1099(p.tax);
              /* A 1099 can be marked eligible, but only one by one and on purpose:
                 gas on a 1099 is flagged every run until somebody says Yes here.
                 Gas eligibility is a field of its own: hidden from someone who may not see it,
                 read-only for someone who may see it but not change it. */
              return s.__hidden?.includes('gas_eligible') ? <Hidden /> : (
                <select className="n-select" value={s.gas_eligible ?? ''} disabled={!canSettings || !canGas || busy}
                  aria-label={`Gas eligible, ${p.name}`}
                  title={ten99 ? 'On a 1099, gas is flagged every run unless it is agreed here' : undefined}
                  onChange={(e) => act(() => setEmployeeSetting(p.id,
                    { gasEligible: (e.target.value || null) as any }))}>
                  <option value="">Not set</option>
                  <option value="yes">{ten99 ? 'Yes — agreed for them' : 'Yes'}</option>
                  <option value="no">No</option>
                </select>
              );
            } },
            { key: 'offhours', label: 'Early/late check', sortValue: (p) => (by.get(p.id)?.offhours_excluded ? `Excluded ${by.get(p.id)?.offhours_from ?? ''}` : 'Checked'),
              render: (p) => {
                const s = by.get(p.id) ?? {};
                return s.offhours_excluded ? (
                  <span className="n-stack tight">
                    <span className="n-badge" title={plainHidden(s.offhours_reason)}>Excluded from {fmtDate(s.offhours_from)}</span>
                    <span className="n-sub n-m0"><WithHidden text={s.offhours_reason} /></span>
                    {canSettings && <span><TextButton disabled={busy}
                      onClick={() => act(() => setOffHoursExclusion(p.id, false, null, null))}>Include again</TextButton></span>}
                  </span>
                ) : canSettings ? (
                  <TextButton onClick={() => setExcluding(p)}>Exclude…</TextButton>
                ) : <span className="n-sub">Checked</span>;
              } },
            { key: 'state', label: 'Works in', sortValue: (p) => {
              const st = stateOf.get(p.id);
              return st && !st.__hidden?.includes('state') ? st.state : null;
            }, render: (p) => {
              const st = stateOf.get(p.id);
              // The state says the SUI code, so it is hidden with it (and so is what follows from it).
              const stateHidden = Boolean(st?.__hidden?.includes('state'));
              const disagrees = st && !stateHidden && (p.position === 'NY Office') !== (st.state === 'NY');
              return (
                <span className="n-stack tight" title={st ? `${st.__hidden?.includes('sui_code') ? 'SUI code hidden' : st.sui_code} on the check of ${st.check_date}` : 'No check in the last six months'}>
                  <span>{st ? (stateHidden ? <Hidden title="You don’t have access to the work state (it is read from the SUI code)." /> : <span className={disagrees ? 'n-badge warn' : ''}>{st.state}</span>) : <span className="n-sub">unknown</span>}</span>
                  {disagrees && <span className="n-sub n-m0">position says {p.position}</span>}
                </span>
              );
            } },
            { key: 'cts', label: 'MyCTSavings', sortValue: (p) => {
              const s = by.get(p.id) ?? {};
              const st = stateOf.get(p.id);
              if (is1099(p.tax)) return 'never';
              if (s.cts_required) return s.cts_required;
              return st?.__hidden?.includes('state') ? null : st?.state === 'CT' ? 'required' : st?.state ? 'not required' : 'unknown';
            }, render: (p) => {
              const s = by.get(p.id) ?? {};
              const ten99 = is1099(p.tax);
              const st = stateOf.get(p.id);
              const stateHidden = Boolean(st?.__hidden?.includes('state'));
              const derived = ten99 ? 'never (1099)' : stateHidden ? 'hidden' : st?.state === 'CT' ? 'required' : st?.state ? 'not required' : 'unknown';
              return ten99 ? <span className="n-sub">never (1099)</span> : s.cts_required ? (
                <span className="n-stack tight">
                  <span className="n-badge gold" title={plainHidden(s.cts_reason)}>{s.cts_required === 'required' ? 'Required' : 'Not required'} (set)</span>
                  <span className="n-sub n-m0"><WithHidden text={s.cts_reason} /></span>
                  {canSettings && <span><TextButton disabled={busy}
                    onClick={() => act(() => setCtsRequired(p.id, null, null))}>Back to work state</TextButton></span>}
                </span>
              ) : (
                <span>
                  <span className="n-sub n-m0">{derived === 'hidden' ? <Hidden /> : derived}</span>{' '}
                  {canSettings && <TextButton onClick={() => { setCtsFor(p); setCtsValue(derived === 'required' ? 'not_required' : 'required'); setCtsReason(''); }}>Set…</TextButton>}
                </span>
              );
            } },
          ]} />
      </div>}
    </>
  );
}

/**
 * Who holds a payroll job on Permissions › Jobs, said above the address that stands in for it. The emails go
 * to the job's holder; the address typed here is used only while nobody holds the job (consistency plan B2).
 */
function JobHolder({ job, label }: { job: { email: string | null; name: string | null } | null; label: string }) {
  const action = { href: '/users/permissions?tab=jobs', label: 'Permissions › Jobs' };
  return job?.email
    ? <Alert tone="info" title={`${job.name ?? job.email} is the ${label.toLowerCase()}`} action={action}>
        The emails go to {job.email}. The address below is not used while someone holds the job.
      </Alert>
    : <Alert tone="warn" title={`Nobody is the ${label.toLowerCase()}`} action={action}>
        Until someone holds the {label} job, the emails go to the address below.
      </Alert>;
}
