'use client';

import { todayNY } from '@/lib/dates';
import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import { useCan } from '@/components/Session';
import { setPayrollSetting, setEmployeeSetting, setOffHoursExclusion, setCtsRequired } from '@/lib/payroll-review-actions';
import { Alert, Badge, Button, DL, Field, SetupCard, TextButton, DataTable, Drawer as Modal, fmtDate, orNotSet, useSetupOpen } from '@/components/ui';
import { Hidden, WithHidden } from '@/components/Hidden';
import { plainHidden } from '@/lib/permissions/redact';

const is1099 = (tax: string) => tax.toUpperCase().startsWith('NEC');

/**
 * The run notices: which kinds go, and to whom. One Setup card (components/ui/Setup.tsx): read as words
 * until Edit, then the boxes and the addresses together, saved with the card's Save (a ticked box used to
 * save at once; nothing on a Setup page saves without Save, owner Dec 15 2026).
 */
function Notices({ notices, settings, canSettings, adminEmails = [], preparerJob = null }: any) {
  const get = (k: string) => settings.find((s: any) => s.key === k)?.value ?? null;
  const words = (raw: unknown) => String(raw ?? '').split(/[\s,;]+/).filter(Boolean);
  const startOn = Object.fromEntries(notices.map((n: any) => [n.key, get(n.key) !== 'off'])) as Record<string, boolean>;
  const startTo = words(get('notify_email')).join('\n');
  const [was, setWas] = useState({ on: startOn, to: startTo });
  const [on, setOn] = useState(startOn);
  const [to, setTo] = useState(startTo);
  const list = words(was.to);
  // The Run preparer job's holder gets every run notice too (owner, Dec 16 2026), shown with the list.
  const preparer: string | null = preparerJob?.email ?? null;
  const preparerExtra = preparer && !list.some((a) => a.toLowerCase() === preparer.toLowerCase()) ? preparer : null;
  const sentTo = [...list, ...(preparerExtra ? [`${preparerExtra} (Run preparer)`] : [])];
  const anAdmin = [...list, ...(preparer ? [preparer] : [])]
    .some((a) => adminEmails.map((x: string) => x.toLowerCase()).includes(a.toLowerCase()));
  const preparerNote = preparer
    ? <>Whoever holds the Run preparer job on <a className="n-link" href="/users/permissions?tab=jobs">Permissions › Jobs</a> gets every notice too: now {preparerJob?.name ?? preparer}.</>
    : <>Nobody holds the Run preparer job on <a className="n-link" href="/users/permissions?tab=jobs">Permissions › Jobs</a>; whoever does will get every notice too.</>;
  const dirty = to !== was.to || JSON.stringify(on) !== JSON.stringify(was.on);
  const offList = notices.filter((n: any) => !was.on[n.key]);
  const save = async () => {
    for (const n of notices) {
      if (on[n.key] === was.on[n.key]) continue;
      const r = await setPayrollSetting(n.key, on[n.key] ? 'on' : 'off');
      if (!r.ok) return r;
    }
    const r = to !== was.to ? await setPayrollSetting('notify_email', to) : { ok: true as const, message: 'Saved.' };
    if (r.ok) setWas({ on, to });
    return r;
  };
  return (
    <SetupCard id="notices" title="Run notices" sub="Who the portal tells what happened on a run. The packet to the approver is never sent from here, and each event is sent once per run."
      canEdit={canSettings} word={list.length ? 'Edit' : 'Add'} dirty={dirty} onSave={save} onCancel={() => { setOn(was.on); setTo(was.to); }}
      view={<div className="n-stack">
        {(list.length > 0 || preparer) && !anAdmin && (
          <Alert tone="warn">No admin’s own address is on the list ({adminEmails.join(', ')}), so no admin gets these notices directly.</Alert>
        )}
        <DL items={[
          { label: 'Sent to', value: sentTo.length ? sentTo.join(', ') : orNotSet(null, 'Nobody') },
          // A count, and only the ones switched off by name: the full list, one per line, is under Edit.
          { label: 'Notices sent', value: offList.length === 0 ? `All ${notices.length}` : offList.length === notices.length ? orNotSet(null, 'None')
            : `${notices.length - offList.length} of ${notices.length}` },
          offList.length > 0 && offList.length < notices.length ? { label: 'Not sent', value: <ul className="n-bullets">{offList.map((n: any) => <li key={n.key}>{n.label}</li>)}</ul> } : null,
        ]} />
        <p className="n-m0">{preparerNote}</p>
      </div>}>
      <div className="n-stack">
        {/* One notice per line: as a run of inline checkboxes they wrapped mid-sentence. */}
        <div className="n-checks" role="group" aria-label="Which notices are sent">
          {notices.map((n: any) => (
            <label key={n.key} className="n-check">
              <input className="n-check" type="checkbox" checked={on[n.key]} onChange={(e) => setOn({ ...on, [n.key]: e.target.checked })} /> {n.label}
            </label>
          ))}
        </div>
        <Field label="Addresses, one per line" htmlFor="notify-to" hint="Whoever holds the Run preparer job gets every notice too, without being listed here.">
          <textarea id="notify-to" className="n-textarea" rows={Math.max(2, to.split('\n').length)} value={to} placeholder="name@example.com"
            onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
    </SetupCard>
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
  /* The two choices in the employees table change only while its card is open, and are saved together with
     its Save (each select used to save the moment it changed; nothing on a Setup page saves without Save). */
  const editing = useSetupOpen().open === 'people';
  type Pick = 'billAs' | 'gasEligible';
  const [picks, setPicks] = useState<Record<string, string>>({});
  const pickOf = (id: string, k: Pick, saved: string) => picks[`${id}|${k}`] ?? saved;
  const pick = (id: string, k: Pick, value: string, saved: string) => setPicks((x) => {
    const n = { ...x };
    if (value === saved) delete n[`${id}|${k}`]; else n[`${id}|${k}`] = value;
    return n;
  });
  const savePicks = async () => {
    const changes = Object.entries(picks);
    for (const [key, value] of changes) {
      const [id, k] = key.split('|') as [string, Pick];
      const r = await setEmployeeSetting(id, k === 'billAs' ? { billAs: value || null } : { gasEligible: (value || null) as any });
      if (!r.ok) return r;
    }
    setPicks({});
    return { ok: true as const, message: changes.length === 1 ? 'Saved.' : `${changes.length} changes saved.` };
  };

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

      {part === 'contacts' && (<>
        {/* The reviewer, the approver and the notice list (owner, Nov 23 2026), each its own Setup card. */}
        <SetupCard id="reviewer" title="Exception reviewer" sub="Gets the day’s exceptions and the sign-off; the morning pull sends them by itself."
          canEdit={canSettings} word={reviewEmail ? 'Edit' : 'Add'} dirty={email !== (reviewEmail ?? '')} onCancel={() => setEmail(reviewEmail ?? '')}
          onSave={() => setPayrollSetting('review_email', email)}
          view={<div className="n-stack tight">
            <JobHolder job={reviewerJob} label="Exception reviewer" />
            <DL items={[{ label: 'Address while nobody holds the job', value: orNotSet(reviewEmail) }]} />
          </div>}>
          <div className="n-stack tight">
            <JobHolder job={reviewerJob} label="Exception reviewer" />
            <Field label="Exception reviewer’s address, while nobody holds the job" htmlFor="review-email"
              hint="They sign in with a Payroll reviewer account (People, under Administration).">
              <input id="review-email" className="n-input" type="email" value={email} placeholder="name@example.com" onChange={(e) => setEmail(e.target.value)} />
            </Field>
          </div>
        </SetupCard>
        <SetupCard id="approver" title="Approver" sub="Step 7 sends the approval link. No account is needed: the link opens the run’s figures and has the Approve button, and stops if the figures change."
          canEdit={canSettings} word={approverEmail ? 'Edit' : 'Add'} dirty={tEmail !== (approverEmail ?? '') || tName !== (approverName ?? '')}
          onCancel={() => { setTEmail(approverEmail ?? ''); setTName(approverName ?? ''); }}
          onSave={async () => { const r = await setPayrollSetting('tovi_email', tEmail); return r.ok ? setPayrollSetting('tovi_name', tName) : r; }}
          view={<div className="n-stack tight">
            <JobHolder job={approverJob} label="Approver" />
            <DL items={[{ label: 'Address while nobody holds the job', value: orNotSet(approverEmail) }, { label: 'How to greet them', value: orNotSet(approverName) }]} />
          </div>}>
          <div className="n-stack tight">
            <JobHolder job={approverJob} label="Approver" />
            <div className="n-form-grid">
              <Field label="Approver’s address, while nobody holds the job" htmlFor="tovi-email">
                <input id="tovi-email" className="n-input" type="email" value={tEmail} placeholder="name@example.com" onChange={(e) => setTEmail(e.target.value)} />
              </Field>
              <Field label="How to greet them" htmlFor="tovi-name">
                <input id="tovi-name" className="n-input" value={tName} onChange={(e) => setTName(e.target.value)} />
              </Field>
            </div>
          </div>
        </SetupCard>
        <Notices notices={notices} settings={allSettings} canSettings={canSettings} adminEmails={adminEmails} preparerJob={preparerJob} />
      </>)}

      {part === 'people' && <div id="excluded"><SetupCard id="people" clip canEdit={canSettings}
        title={<>Employees <span className="n-tabular n-sub">{people.length}</span></>}
        sub={<>People as of the latest Fingercheck pull.{' '}
          {excluded.length ? `${excluded.length} left out of the early/late punch check (Early/late column); ` : 'Nobody is left out of the early/late punch check; '}
          security is left out by position. Every change here is kept on the Change log.</>}
        meta={<input className="n-input auto" type="search" placeholder="Find" aria-label="Find a person" value={filter} onChange={(e) => setFilter(e.target.value)} />}
        dirty={Object.keys(picks).length > 0} onCancel={() => setPicks({})} onSave={savePicks}>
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
                <select className="n-select" value={pickOf(p.id, 'billAs', s.bill_as_position ?? '')} disabled={!editing}
                  aria-label={`Always bill ${p.name} as`}
                  onChange={(e) => pick(p.id, 'billAs', e.target.value, s.bill_as_position ?? '')}>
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
                <select className="n-select" value={pickOf(p.id, 'gasEligible', s.gas_eligible ?? '')} disabled={!editing || !canGas}
                  aria-label={`Gas eligible, ${p.name}`}
                  title={ten99 ? 'On a 1099, gas is flagged every run unless it is agreed here' : undefined}
                  onChange={(e) => pick(p.id, 'gasEligible', e.target.value, s.gas_eligible ?? '')}>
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
      </SetupCard></div>}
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
