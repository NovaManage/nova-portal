'use client';

import {
  Alert, Badge, Button, Card, CardHead, Disclosure, FileDrop, LinkButton, TextButton, fmtDate, fmtDateTime, fmtMoney, type Tone,
} from '@/components/ui';
import { Hidden, WithHidden } from '@/components/Hidden';
import Link from 'next/link';
import { useCan } from '@/components/Session';
import { pullFromFingercheck, setRunInputSource, uploadPreviewRegister, clearPreviewRegister }
  from '@/lib/fingercheck-run-actions';
import { MODE_LABEL, pullSummary } from '@/lib/fingercheck-classify';

/* The figures this panel shows: money through the portal's own formatter (brackets, cents). */
const usd = (n: number | null | undefined) => fmtMoney(n, { missing: 'not given' });
/* The shared label ("MIXED — BLOCKED") in sentence case for the badge ("Mixed: blocked"). */
const modeWord = (m: string) => {
  const l = (MODE_LABEL as Record<string, string>)[m];
  return l ? l[0] + l.slice(1).toLowerCase().replace(' — ', ': ') : m;
};

/**
 * The Preview check register: Fingercheck's own figures for a payroll that is
 * computed but not processed, which its API does not return. Loaded, it makes
 * the run exact until the processed checks are pulled.
 */
function RegisterSlot({ run, fc, act, busy, canEdit }: any) {
  const reg = fc?.register;
  return (
    <div className="n-boxed">
      <div className="n-row n-small">
        <strong className="n-strong">Preview register</strong>
        {reg ? (
          <>
            <span>{reg.fileName ?? 'register'}&nbsp;· {reg.checks} checks&nbsp;· gross {usd(reg.totals?.gross)}&nbsp;· ER {usd(reg.totals?.erTax)}</span>
            <Badge tone={reg.ties.ok ? 'ok' : 'stop'}>{reg.ties.ok ? 'Adds up to its totals row' : 'Does not add up'}</Badge>
            {reg.unmatchedNumbers.length > 0 && <Badge tone="stop">{reg.unmatchedNumbers.length} not in Fingercheck</Badge>}
            {!reg.used && <Badge>Kept for comparison: the checks are in</Badge>}
            {canEdit && <TextButton disabled={busy}
              onClick={() => act(() => clearPreviewRegister(run.id))}>Remove the register</TextButton>}
          </>
        ) : <span className="n-sub">None loaded</span>}
      </div>
      {reg?.splits?.length > 0 && (
        <p className="n-sub n-m0 n-mt-4">
          Register pay split by hours: {reg.splits.map((x: any) =>
            `${x.name} (${x.parts.map((p: any) => `${p.dept} ${p.hours} h`).join(', ')})`).join('; ')}.
        </p>
      )}
      {canEdit && fc?.mode !== 'actual' && (
        <div className="n-mt-4">
          <FileDrop compact busy={busy} accept=".pdf,.xls,.xlsx,.csv"
            label="Preview register (Fingercheck Preview → Payroll Preview Register, PDF)"
            hint="Download it at Fingercheck's Preview step: every check and each person's pay types. The Check Register (.xls) still reads, without the pay types."
            onFile={async (b64, name) => { await act(() => uploadPreviewRegister(run.id, b64, name)); }} />
        </div>
      )}
    </div>
  );
}

const MODE_CHIP: Record<string, Tone> = {
  estimate: 'warn', preview: 'gold', actual: 'ok', mixed: 'stop',
};

const stamp = (iso: string) => fmtDateTime(iso);

/**
 * Where this run's figures come from, and how fresh they are.
 *
 * For a run on Fingercheck: when the data was pulled, whether the figures are
 * an estimate or what the checks actually paid, and what the estimate had to
 * assume. Fixes are made in Fingercheck and pulled again — nothing here writes
 * back to it.
 */
export default function FingercheckBar({ run, fc, act, busy }: any) {
  const canPull = useCan('payroll.pull_fingercheck', 'allow');
  const canEdit = useCan('payroll.runs', 'edit') && run.status !== 'closed';
  const api = run.input_source === 'api';
  // Commission comes from a file Fingercheck's API does not offer.
  if (run.run_type !== 'regular') return null;

  return (
    <Card>
      {/* On the API the fallback to files sits under "If Fingercheck's API is down", below; here only for a run on files. */}
      <CardHead title={<>{api ? 'Fingercheck' : 'Uploaded files'}
          {api && fc && <>{' '}<Badge tone={MODE_CHIP[fc.mode] ?? 'warn'}>
            {fc.previewSource === 'register' ? 'Preview (register)' : modeWord(fc.mode)}</Badge></>}</>}
        actions={run.run_type === 'regular' && canEdit && !api
          ? <Button size="sm" disabled={busy} onClick={() => act(() => setRunInputSource(run.id, 'api'))}>Read from the Fingercheck API instead</Button>
          : undefined} />
      <div className="n-card-body n-stack">
        {!api ? (
          <p className="n-sub n-m0">
            This run reads the four Fingercheck exports uploaded below. Switch to Fingercheck
            API to pull the period instead; the files are kept either way.
            {canPull && run.run_type === 'regular' && (
              <> <Link className="n-link" href={"/payroll/runs/" + run.id + "/compare"}>Compare these
                files with Fingercheck</Link> first, without changing anything.</>
            )}
          </p>
        ) : (
          <>
            <div className="n-row">
              {canPull && canEdit && (
                <Button variant="primary" disabled={busy}
                  onClick={() => act(() => pullFromFingercheck(run.id))}>
                  {busy ? 'Pulling…' : 'Pull from Fingercheck'}
                </Button>
              )}
              <span className="n-small">
                {fc
                  ? <>Fingercheck data as of <strong>{stamp(fc.pulledAt)}</strong>
                      {fc.trigger === 'cron' ? ' (pulled automatically)' : ''}
                      {fc.checkDate ? <>&nbsp;· check date {fc.checkDate}</> : null}</>
                  : 'Nothing pulled yet. The 7:00 AM weekday pull reads every open run once its period has started.'}
              </span>
              {fc && (
                <span className="n-row n-push">
                  <LinkButton size="sm" href={`/payroll/runs/${run.id}?step=review`}>Exceptions</LinkButton>
                  <LinkButton size="sm" href={`/payroll/runs/${run.id}/compare`}>Compare</LinkButton>
                  <LinkButton size="sm" href={`/payroll/runs/${run.id}?step=tovi&open=packet`}>Approval packet</LinkButton>
                  <LinkButton size="sm" href={`/payroll/runs/${run.id}?step=post&open=documents`}>Review the Rent Manager posting</LinkButton>
                </span>
              )}
            </div>

            {fc?.lastPull && (
              <p className="n-small n-m0">{pullSummary(fc.lastPull, run.payroll_periods)}</p>
            )}

            <RegisterSlot run={run} fc={fc} act={act} busy={busy} canEdit={canEdit} />

            {fc?.remap && (
              <p className="n-sub n-m0">
                {fc.remap.moves.map((m: any) => `${m.from} → ${m.to}`).join(', ')} by setting:{' '}
                {fc.remap.employees} employee{fc.remap.employees === 1 ? '' : 's'},{' '}
                {fc.remap.hours.toFixed(2)} h
                {fc.remap.amount == null ? <>, <Hidden /> paid</> : fc.remap.amount ? `, ${fmtMoney(fc.remap.amount)} paid` : ''}. Property managers{' '}
                {fc.remap.pmWith == null || fc.remap.pmWithout == null ? <><Hidden /> with it and without.</>
                  : `${fmtMoney(fc.remap.pmWith)} with it, ${fmtMoney(fc.remap.pmWithout)} without.`}{' '}
                <Link className="n-link" href="/payroll/setup#employees">The setting</Link>.
              </p>
            )}

            {fc?.mode === 'estimate' && (
              <>
                <Alert tone="warn" title="Not in this estimate: pay typed in at Payroll Entry">
                  Pay entered by hand at Payroll Entry (on-call, holiday, bonus, flat 1099 payments)
                  isn&rsquo;t on time cards and isn&rsquo;t in this estimate. Load the Preview register
                  for exact figures.
                  {(fc.notInEstimate?.length ?? 0) > 0 && (
                    <ul className="n-bullets n-mt-4">
                      {fc.notInEstimate.map((n: string) => <li key={n}>Not in estimate: {n}</li>)}
                    </ul>
                  )}
                </Alert>
                <p className="n-sub n-m0">
                  An estimate: hours from the time cards at the Base rate in effect on each day
                  worked, and employer tax at each person&rsquo;s ratio on their last check. The run
                  moves itself to actual once the checks for the check date exist.
                </p>
              </>
            )}
            {fc?.mode === 'preview' && fc.previewSource === 'register' && (
              <Alert tone="warn" title="Preview (register): exact figures, payroll not yet processed.">
                Departments and property managers are from the Preview register; contractors are
                from their punches. Closing, posting to Rent Manager and the import files wait for
                the processed checks: process the payroll in Fingercheck and pull again.
              </Alert>
            )}
            {fc?.mode === 'preview' && fc.previewSource !== 'register' && (
              <Alert tone="warn" title="Preview: exact figures, payroll not yet processed.">
                Fingercheck has computed these {fc.classification?.checksCount ?? ''} checks but they
                have not been processed, so they can still change. The bills below are exact as of
                this pull; the run cannot be closed or exported until it is processed and pulled
                again.
              </Alert>
            )}
            {fc?.mode === 'mixed' && (
              <Alert tone="stop" title="Blocked: processed and preview checks are mixed.">
                {fc.classification?.processedChecks} checks are processed and
                {' '}{fc.classification?.previewChecks} are not. Nothing is summed until they
                agree — pull again once Fingercheck has finished processing.
              </Alert>
            )}
            {(fc?.mode === 'actual' || fc?.mode === 'preview') && fc.estimate && (
              <p className="n-sub n-m0">
                {fc.mode === 'preview' ? 'On the checks as Fingercheck computed them.'
                  : 'On the checks as paid.'} The estimate from {stamp(fc.estimate.pulledAt)} is kept
                and shown beside each bill.
              </p>
            )}

            <CarriedIn carried={fc?.carried} />

            {(fc?.errors?.length ?? 0) > 0 && (
              <Alert tone="stop" title="Some calls did not answer">
                {fc.errors.join('; ')}. Pull again once Fingercheck is back.
              </Alert>
            )}
            {(fc?.unmatched?.length ?? 0) > 0 && (
              <Disclosure summary={`${fc.unmatched.length} thing${fc.unmatched.length === 1 ? '' : 's'} could not be placed`}>
                <ul className="n-bullets n-small">
                  {fc.unmatched.map((u: string, i: number) => <li key={i}>{u}</li>)}
                </ul>
              </Disclosure>
            )}
            {(fc?.assumptions?.length ?? 0) > 0 && (
              <Disclosure summary={`What the estimate assumed (${fc.assumptions.length - 1})`}>
                <ul className="n-bullets n-small">
                  {fc.assumptions.map((u: string, i: number) => <li key={i}><WithHidden text={u} /></li>)}
                </ul>
              </Disclosure>
            )}
            {canEdit && (
              <Disclosure summary="If Fingercheck’s API is down">
                <p className="n-sub n-m0">
                  If Fingercheck&rsquo;s API is down on payroll day, this run can read the four exports uploaded
                  by hand instead. Nothing pulled is deleted, and it can be switched back.
                </p>
                <Button size="sm" disabled={busy}
                  onClick={() => act(() => setRunInputSource(run.id, 'upload'))}>Read uploaded files instead</Button>
              </Disclosure>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

/**
 * Earlier punches this run pays: adjustments to a past period marked in Fingercheck to be paid with
 * this payroll. They are billed with the run, on the day they were worked; listed so the office sees
 * each one, and how the portal found them.
 */
function CarriedIn({ carried }: { carried?: { meta: any; rows: any[] } | null }) {
  if (!carried?.meta) return null;
  const { meta, rows } = carried;
  if (meta.basis === 'failed') return (
    <Alert tone="warn" title="Earlier punches paid with this payroll: not read">
      {meta.error ?? 'The earlier hours could not be read.'} Pull again to bring in any adjustment marked “Pay with payroll” for this run.
    </Alert>
  );
  if (!rows.length) return null;
  const how = meta.basis === 'pay_with_payroll'
    ? 'marked “Pay with payroll” for this payroll in Fingercheck'
    : `worked in the three months before the period (${fmtDate(meta.from, { year: false })} to ${fmtDate(meta.to, { year: false })}) and paid on no check yet; Fingercheck sent no “Pay with payroll” field to read`;
  const hours = rows.reduce((t: number, r: any) => t + r.hours, 0);
  return (
    <Disclosure summary={`${rows.length} earlier punch${rows.length === 1 ? '' : 'es'} paid with this payroll, ${hours.toFixed(2)} h`}>
      <p className="n-sub n-m0">Brought in and billed with this run on the day worked: {how}.</p>
      <ul className="n-bullets n-small">
        {rows.map((r: any, i: number) => (
          <li key={i}>{r.employee}: {fmtDate(r.date, { year: false })}, {r.hours.toFixed(2)} h {r.code}{r.job ? ` at ${r.job}` : ''}{r.position ? ` (${r.position})` : ''}</li>
        ))}
      </ul>
    </Disclosure>
  );
}
