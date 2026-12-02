'use client';

import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import { setJob, clearJob } from '@/lib/permission-actions';
import { Alert, Button, Card, CardBody, CardHead, Field, SettingRow } from '@/components/ui';
import { JOBS, type Job, type Person } from './perm-view';
import { usePhone } from './PermissionEditor';


/**
 * Who holds each job. A job is who does a step, not what they may see: screens and emails
 * name the job, and whoever holds it is set here. Changes save straight away (each is one
 * choice, and choosing again undoes it).
 */
export default function Jobs({ jobs, people }: { jobs: Job[]; people: Person[] }) {
  const readOnly = usePhone();
  const { run, busy } = useRun();
  const [outside, setOutside] = useState<Record<string, { name: string; email: string } | null>>({});
  const off = busy || readOnly;
  /* The exception reviewer is sent the morning email, but its link opens only for someone with the
     time-card reviewer switch on (or the office's own access to the run). A job does not grant
     access, so a holder without the switch would get an email whose link sends them away. */
  const reviewerJob = jobs.find((x) => x.job_key === 'exception_reviewer');
  const reviewer = people.find((x) => x.id === reviewerJob?.profile_id);
  const noSwitch = reviewer && !reviewer.time_card_reviewer ? reviewer : null;
  return (
    <Card>
      <CardHead title="Jobs" sub="Screens and emails name the job (“Waiting for the exception reviewer”); whoever holds it is set here. Changes save straight away." />
      {noSwitch && (
        <CardBody>
          <Alert tone="warn" title={`${noSwitch.full_name} is the exception reviewer but isn’t a time-card reviewer`}
            action={{ href: `/users/permissions?p=${noSwitch.id}`, label: `Open ${noSwitch.full_name}’s access` }}>
            The morning email goes to them, but its link opens only for someone with the time-card reviewer switch on.
            Turn the switch on for them under By person, or give the job to someone who has it.
          </Alert>
        </CardBody>
      )}
      <CardBody>
        {JOBS.map((j) => {
          const cur = jobs.find((x) => x.job_key === j.key);
          const ext = outside[j.key];
          const value = cur?.profile_id ?? (cur?.external_email ? 'ext' : '');
          return (
            <SettingRow key={j.key} title={j.label} hint={j.what}
              control={!ext && (
                <select className="n-select" disabled={off} aria-label={j.label} value={value}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'new-ext') setOutside((s) => ({ ...s, [j.key]: { name: '', email: '' } }));
                    else if (v === '') run(() => clearJob(j.key));
                    else if (v !== 'ext') run(() => setJob(j.key, { profileId: v }));
                  }}>
                  <option value="">Nobody</option>
                  {cur?.external_email && <option value="ext">{cur.external_name ?? cur.external_email}&nbsp;· no account</option>}
                  {people.map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}
                  {j.key === 'approver' && <option value="new-ext">Someone without an account…</option>}
                </select>
              )}
              more={ext && (
                <form className="n-stack" onSubmit={async (e) => {
                  e.preventDefault();
                  const r = await run(() => setJob(j.key, { name: ext.name, email: ext.email }));
                  if (r.ok) setOutside((s) => ({ ...s, [j.key]: null }));
                }}>
                  <div className="n-form-grid">
                    <Field label="Name" htmlFor={`job-${j.key}-n`}>
                      <input id={`job-${j.key}-n`} className="n-input" value={ext.name}
                        onChange={(e) => setOutside((s) => ({ ...s, [j.key]: { ...ext, name: e.target.value } }))} />
                    </Field>
                    <Field label="Email address" htmlFor={`job-${j.key}-e`}>
                      <input id={`job-${j.key}-e`} className="n-input" type="email" required value={ext.email}
                        onChange={(e) => setOutside((s) => ({ ...s, [j.key]: { ...ext, email: e.target.value } }))} />
                    </Field>
                  </div>
                  <div className="n-row end">
                    <Button onClick={() => setOutside((s) => ({ ...s, [j.key]: null }))}>Cancel</Button>
                    <Button type="submit" variant="primary" busy={busy}>Save the {j.label.toLowerCase()}</Button>
                  </div>
                </form>
              )} />
          );
        })}
      </CardBody>
    </Card>
  );
}
