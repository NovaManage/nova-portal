'use client';

import { Hidden } from '@/components/Hidden';
import { useMemo } from 'react';
import { readCallsNow } from '@/lib/collections-actions';
import { callRules, stageAt, STAGE_GUIDE, STAGE_LABEL, type CallStage } from '@/lib/collections-call-guide';
import { Alert, Badge, Button, Disclosure, Empty, Figures, Footnote, fmtDateTime } from '@/components/ui';
import { useRmRead, lastRead } from '@/components/collections/useRmRead';

const phone = (n: string | null | undefined) => {
  const d = String(n ?? '').replace(/\D/g, '').slice(-10);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(n ?? '');
};
const mins = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);
const answered = (c: any) => /answer/i.test(c.status) && Number(c.talk_sec) > 0;

/* The tenant's number is a field of its own: hidden from someone who may not see it. */
const tenantNo = (x: any) => (x.__hidden?.includes('tenant_number') ? <Hidden /> : phone(x.tenant_number));

/**
 * A tenant's calls with the office, from Telebroad, read for where the case
 * was when each was made: the stage's script (what to say now), the rules
 * (calling hours, how often, spacing) and, when transcribed, what was said:
 * Telebroad's summary, the points covered or missed, anything to flag, what
 * the tenant promised, and the conversation itself.
 */
export default function Calls({ calls, kind, rowId, canEdit, syncedAt, compact, c, today }: {
  calls: any[]; kind: 'case' | 'review'; rowId: string; canEdit: boolean; syncedAt?: string | null; compact?: boolean;
  /** The case, to read each call for its stage. */
  c?: any; today?: string;
}) {
  const reader = useRmRead(() => readCallsNow(kind, rowId), 'Telebroad');
  const talked = calls.filter(answered);
  const last = calls[0];
  const noAccess = calls.some((x) => x.transcript === 'no_access');
  const rules = useMemo(() => callRules(calls, c ?? {}), [calls, c]);
  const now: CallStage | null = c && today ? stageAt(c, today) : null;
  const flagged = calls.filter((x) => (rules.get(String(x.call_id)) ?? []).some((r) => !r.ok) || x.review?.flags?.length);
  const promise = calls.find((x) => x.review?.promise);

  return (
    <div className="n-stack">
      {now && (
        <Disclosure summary={<>What to say now ({STAGE_LABEL[now]}): <span className="n-muted">{STAGE_GUIDE[now].say[0]}</span></>}>
          <div className="n-grid c2">
            <div><h3 className="n-h3">Say</h3><ul className="n-sub">{STAGE_GUIDE[now].say.map((x) => <li key={x}>{x}</li>)}</ul></div>
            {STAGE_GUIDE[now].avoid.length > 0 && <div><h3 className="n-h3">Avoid</h3><ul className="n-sub">{STAGE_GUIDE[now].avoid.map((x) => <li key={x}>{x}</li>)}</ul></div>}
          </div>
          <Footnote>Calls only between 8 AM and 9 PM, no more than 7 in 7 days, and the balance discussed only with the tenant. Log every call in Rent Manager.</Footnote>
        </Disclosure>
      )}

      {calls.length > 0 && <Figures label="Calls" items={[
        { label: 'Calls', value: calls.length },
        { label: 'Answered', value: talked.length },
        { label: 'From the tenant', value: calls.filter((x) => x.direction === 'in').length },
        { label: 'Talked', value: mins(talked.reduce((a, x) => a + Number(x.talk_sec ?? 0), 0)) },
        { label: flagged.length ? 'To look at' : 'By the rules', value: flagged.length ? flagged.length : 'All', tone: flagged.length ? 'warn' : undefined },
        last ? { label: 'Last contact', value: fmtDateTime(last.at), word: true } : null,
      ]} />}
      {promise && <Alert tone="info" title="The tenant’s last promise">{promise.review.promise} ({fmtDateTime(promise.at)})</Alert>}

      {calls.length === 0 ? <Empty title={syncedAt ? 'No calls with this tenant in Telebroad for this period.' : 'Calls not read yet.'} /> : (
        <div className="n-card">{calls.map((x) => {
          const k = `${x.call_id}`;
          const rs = rules.get(k) ?? [];
          const bad = rs.filter((r) => !r.ok);
          const rv = x.review;
          const stage = c ? stageAt(c, String(x.at).slice(0, 10)) : null;
          const who = x.staff_name || phone(x.staff_number) || 'office';
          return (
            <Disclosure row key={k} summary={
              <span className="n-grow n-stack tight">
                <span className="n-row between">
                  <span className="n-strong">{x.direction === 'in' ? 'Tenant called' : `${x.staff_name || 'Office'} called`}</span>
                  <span className="n-row">
                    {stage && <Badge tone="slate">{STAGE_LABEL[stage]}</Badge>}
                    {answered(x) ? <Badge tone="ok">{mins(Number(x.talk_sec))}</Badge> : <Badge>{x.status || 'No answer'}</Badge>}
                    {x.purpose && <Badge>{x.purpose}</Badge>}
                    {bad.length > 0 && <Badge tone="stop">{bad[0].text}</Badge>}
                    {rv?.flags?.length > 0 && <Badge tone="stop">{rv.flags.length} flag{rv.flags.length === 1 ? '' : 's'}</Badge>}
                    {rv && !rv.flags?.length && (rv.covered?.length || rv.missed?.length) ? <Badge>Script {rv.covered.length}/{rv.covered.length + rv.missed.length}</Badge> : null}
                    {x.action_required && <Badge tone="warn">Action needed</Badge>}
                  </span>
                </span>
                <span className="n-sub">{fmtDateTime(x.at)}&nbsp;· {x.direction === 'in' ? <>{tenantNo(x)} to {who}</> : <>{who} to {tenantNo(x)}</>}</span>
                {x.summary && <span>{x.summary}</span>}
              </span>}>
              <div className="n-stack tight">
                {!x.summary && <p className="n-sub">{x.transcript === 'pending' ? 'Telebroad has not finished the transcript yet.' : answered(x) ? (x.__hidden?.includes('recorded') ? 'No transcript to show.' : x.recorded === false ? 'This call was not recorded, so there is no transcript.' : 'No transcript for this call.') : 'Not answered: nothing to transcribe.'}</p>}
                {(bad.length > 0 || rv?.flags?.length > 0) && <Alert tone="warn" title="To look at">
                  <ul>{bad.map((r) => <li key={r.key}>{r.text}</li>)}{(rv?.flags ?? []).map((f: string) => <li key={f}>{f}</li>)}</ul></Alert>}
                {rv && <dl className="n-dl">
                  {rv.promise && <div><dt>Promised</dt><dd>{rv.promise}</dd></div>}
                  {rv.covered?.length > 0 && <div><dt>Covered</dt><dd>{rv.covered.join('\u00a0· ')}</dd></div>}
                  {rv.missed?.length > 0 && <div><dt>Missed</dt><dd>{rv.missed.join('\u00a0· ')}</dd></div>}
                  {rv.next && <div><dt>Next call</dt><dd>{rv.next}</dd></div>}
                </dl>}
                {!compact && x.bullets?.length > 0 && <ul className="n-sub">{x.bullets.slice(0, 8).map((b: string, i: number) => <li key={i}>{b}</li>)}</ul>}
                {!compact && x.transcript_text && <Disclosure summary="The conversation"><pre className="n-pre n-sub">{x.transcript_text}</pre></Disclosure>}
                {!compact && x.__hidden?.includes('transcript_text') && <p className="n-sub">The conversation: <Hidden title="You don’t have access to call transcripts." /></p>}
              </div>
            </Disclosure>
          );
        })}</div>
      )}
      {noAccess && <Footnote>Some calls could not be transcribed. Use Setup, Phone calls, Test Telebroad.</Footnote>}
      {reader.alert}
      <div className="n-row between">
        <span className="n-sub">{lastRead(reader.readAt ?? syncedAt, 'Calls last read')}</span>
        {canEdit && <Button size="sm" busy={reader.reading} onClick={(e) => { e.stopPropagation(); reader.read(); }}>Read calls now</Button>}
      </div>
    </div>
  );
}
