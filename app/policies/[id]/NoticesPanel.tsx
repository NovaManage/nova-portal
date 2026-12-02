'use client';

import { Badge, Button, Card, CardHead, DataTable, Drawer, Empty, Fold, Menu, type Tone, fmtDate } from '@/components/ui';

/* The urgency word lib/notices gives each notice, as a badge tone. */
const TONE: Record<string, Tone> = { stop: 'stop', warn: 'warn', ok: 'ok', info: 'info', mute: 'neutral' };
import { todayNY } from '@/lib/dates';
import { useState } from 'react';
import { useCan } from '@/components/Session';
import type { ConfirmSpec } from "@/components/ui";
import { Confirm as SysConfirm } from "@/components/ui";
import { useRun } from '@/lib/useRun';
import {
  saveNotice, resolveNotice, reopenNotice, deleteNotice,
  recordNoticeReinstatement, recordNoticeExtension,
} from '@/lib/actions';
import { NOTICE_LABEL, noticeUrgency, noticeDeadline } from '@/lib/notices';

/**
 * The letters that run a clock against a policy.
 *
 * Kept apart from documents on purpose: a document is a thing on file, a notice
 * is a thing owed by a date. The panel sorts by what is owed soonest and says
 * how late it already is, because that is the only question being asked of it.
 */

export { NOTICE_LABEL };

/** Closed, or how close the deadline is — counting to the extended date if any. */
export function noticeState(n: any) {
  return n.resolved_at ? 'closed' : noticeUrgency(noticeDeadline(n)).level;
}

export default function NoticesPanel({
  policyId, notices, allocations, documents, recs = [], conditions = [],
}: {
  policyId: string;
  notices: any[];
  allocations: any[];
  documents: any[];
  /** This policy's recommendations, for an extension that depends on them. */
  recs?: any[];
  conditions?: any[];
}) {
  const canEdit = useCan('insurance.notices', 'edit');
  const canDelete = useCan('insurance.delete_notice', 'allow');
  const { run, busy } = useRun();
  const [editing, setEditing] = useState<any | null>(null);
  const [resolving, setResolving] = useState<any | null>(null);
  const [extending, setExtending] = useState<any | null>(null);
  const [reinstating, setReinstating] = useState<any | null>(null);

  const conditionsFor = (noticeId: string) =>
    conditions.filter((c: any) => c.notice_id === noticeId);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [showClosed, setShowClosed] = useState(false);

  const open = notices.filter((n) => !n.resolved_at)
    .sort((a, b) => (a.deadline_date ?? '9999').localeCompare(b.deadline_date ?? '9999'));
  const closed = notices.filter((n) => n.resolved_at)
    .sort((a, b) => b.resolved_at.localeCompare(a.resolved_at));

  const properties = allocations
    .filter((a: any) => a.property_id)
    .map((a: any) => ({ id: a.property_id, name: a.properties?.name ?? 'property' }));

  return (
    <>
      <Card clip aria-labelledby="notices-h">
        <CardHead id="notices-h" title="Notices" sub="Letters with a date attached"
          actions={canEdit ? <Button variant="primary" size="sm" onClick={() => setEditing({})}>Record a notice</Button> : undefined} />
        <DataTable rows={open} rowKey={(n: any) => n.id} stickyKey="ins.policy.notices" caption="Open notices"
          onRowClick={canEdit ? (n: any) => setEditing(n) : undefined}
          attention={(n: any) => ['overdue', 'final'].includes(noticeUrgency(noticeDeadline(n)).level)}
          columns={[
            { key: 'kind', label: 'Notice', render: (n: any) => (<>
              <Badge tone={TONE[noticeUrgency(noticeDeadline(n)).chip] ?? 'neutral'}>{NOTICE_LABEL[n.kind] ?? n.kind}</Badge>
              {n.summary && <div className="n-sub">{n.summary.length > 90 ? `${n.summary.slice(0, 90)}…` : n.summary}</div>}
              {(n.source || n.reference) && <div className="n-sub">{[n.source, n.reference].filter(Boolean).join('\u00a0· ')}</div>}
            </>) },
            { key: 'property', label: 'Property', sortValue: (n: any) => n.properties?.name ?? null,
              render: (n: any) => n.properties?.name ?? <span className="n-sub">Whole policy</span> },
            { key: 'received_date', label: 'Arrived', render: (n: any) => fmtDate(n.received_date) },
            { key: 'effective_date', label: 'Takes effect', render: (n: any) => (n.effective_date ? fmtDate(n.effective_date) : '—') },
            { key: 'deadline', label: 'Answer by', sortValue: (n: any) => noticeDeadline(n) ?? null, render: (n: any) => {
              const d = noticeDeadline(n); const u = noticeUrgency(d); const conds = conditionsFor(n.id);
              return d ? (<>
                <strong>{fmtDate(d)}</strong>
                <div className="n-sub">{u.phrase}</div>
                {n.extended_to && <div className="n-sub">Extended&nbsp;· was {fmtDate(n.deadline_date)}</div>}
                {conds.length > 0 && <div className="n-sub">Conditional on {conds.length} item{conds.length === 1 ? '' : 's'}</div>}
                {n.reinstated_at && <div className="n-sub">Reinstated {fmtDate(n.reinstated_at)}</div>}
              </>) : '—';
            } },
            { key: 'act', label: 'Actions', noSort: true, render: (n: any) => (canEdit ? (
              <span className="n-row nowrap">
                <Button size="sm" onClick={() => setResolving(n)}>Close it…</Button>
                <Menu label={`More for this ${NOTICE_LABEL[n.kind] ?? 'notice'}`} items={[
                  { label: 'Extend the answer date…', onSelect: () => setExtending(n) },
                  { label: 'Record it reinstated…', onSelect: () => setReinstating(n) },
                ]} />
              </span>
            ) : null) },
          ]}
          empty={<Empty ok title="Nothing outstanding">A cancellation, non-renewal, lender letter, audit or reservation of rights recorded here shows on the Overview until it is dealt with.</Empty>} />
      </Card>

      {closed.length > 0 && (
        <Fold title="Dealt with" summary={`${closed.length} closed`} open={showClosed} onToggle={setShowClosed}>
          <DataTable rows={closed} rowKey={(n: any) => n.id} stickyKey="ins.policy.notices-closed" caption="Notices dealt with"
            columns={[
              { key: 'kind', label: 'Notice', render: (n: any) => <Badge>{NOTICE_LABEL[n.kind] ?? n.kind}</Badge> },
              { key: 'received_date', label: 'Arrived', render: (n: any) => fmtDate(n.received_date) },
              { key: 'resolved_at', label: 'Closed', render: (n: any) => fmtDate(n.resolved_at.slice(0, 10)) },
              { key: 'resolution', label: 'What was done' },
              { key: 'act', label: 'Actions', noSort: true, render: (n: any) => (<span className="n-row nowrap">
                {canEdit && <Button size="sm" disabled={busy} onClick={() => run(() => reopenNotice(policyId, n.id))}>Reopen</Button>}
                {canDelete && <Button size="sm" variant="quiet-danger"
                  onClick={() => setConfirmSpec({
                    title: 'Delete this notice',
                    danger: true,
                    typeToConfirm: 'DELETE',
                    body: (<p className="n-m0">
                      Only for something recorded in error. The change log keeps
                      what it said, but it comes off the policy for good.
                    </p>),
                    confirmLabel: 'Delete notice',
                    onConfirm: async () => {
                      await run(() => deleteNotice(policyId, n.id));
                      setConfirmSpec(null);
                    },
                  })}>Delete…</Button>}
              </span>) },
            ]} />
        </Fold>
      )}

      {editing && (
        <Drawer title={editing.id ? 'Edit the notice' : 'Record a notice'}
          onClose={() => setEditing(null)}>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() =>
              saveNotice(policyId, editing.id ?? null, new FormData(e.currentTarget)));
            if (r.ok) setEditing(null);
          }}>
            <div className="n-grid c2">
              <div className="n-field">
                <label htmlFor="ntc-kind">What arrived</label>
                <select id="ntc-kind" className="n-select" name="kind" defaultValue={editing.kind ?? 'cancellation'}>
                  {Object.entries(NOTICE_LABEL).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
              </div>
              <div className="n-field">
                <label htmlFor="ntc-property-id">Which property</label>
                <select id="ntc-property-id" className="n-select" name="property_id" defaultValue={editing.property_id ?? ''}>
                  <option value="">The whole policy</option>
                  {properties.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="n-grid c3">
              <div className="n-field">
                <label htmlFor="ntc-received-date">Arrived</label>
                <input id="ntc-received-date" type="date" name="received_date"
                  defaultValue={editing.received_date
                    ?? todayNY()} />
              </div>
              <div className="n-field">
                <label htmlFor="ntc-effective-date">Takes effect</label>
                <input id="ntc-effective-date" type="date" name="effective_date"
                  defaultValue={editing.effective_date ?? ''} />
                <div className="n-hint">When cover stops, or the audit period ends.</div>
              </div>
              <div className="n-field">
                <label htmlFor="ntc-deadline-date">Answer by</label>
                <input id="ntc-deadline-date" type="date" name="deadline_date"
                  defaultValue={editing.deadline_date ?? ''} />
                <div className="n-hint">What the Overview counts down to.</div>
              </div>
            </div>

            <div className="n-grid c2">
              <div className="n-field">
                <label htmlFor="ntc-source">Who sent it</label>
                <input id="ntc-source" name="source" defaultValue={editing.source ?? ''}
                  placeholder="carrier, broker, lender" />
              </div>
              <div className="n-field">
                <label htmlFor="ntc-reference">Their reference</label>
                <input id="ntc-reference" name="reference" defaultValue={editing.reference ?? ''} />
              </div>
            </div>

            <div className="n-field">
              <label htmlFor="ntc-summary">What it says</label>
              <textarea id="ntc-summary" name="summary" rows={3} defaultValue={editing.summary ?? ''}
                placeholder="Cancellation for non-payment, effective 14 Oct unless paid." />
            </div>

            <div className="n-field">
              <label htmlFor="ntc-document-id">The letter itself</label>
              <select id="ntc-document-id" className="n-select" name="document_id" defaultValue={editing.document_id ?? ''}>
                <option value="">Not attached</option>
                {documents.map((d: any) => (
                  <option key={d.id} value={d.id}>{d.file_name}</option>
                ))}
              </select>
              <div className="n-hint">
                Upload it on the Documents tab first, then pick it here.
              </div>
            </div>

            <div className="n-row end">
              <Button
                onClick={() => setEditing(null)}>Close</Button>
              <Button variant="primary" type="submit" disabled={busy}>
                {editing.id ? 'Save the notice' : 'Record it'}
              </Button>
            </div>
          </form>
        </Drawer>
      )}

      {resolving && (
        <Drawer title="Close this notice" onClose={() => setResolving(null)}>
          <p className="n-sub">
            {NOTICE_LABEL[resolving.kind] ?? resolving.kind} received{' '}
            {fmtDate(resolving.received_date)}
            {resolving.deadline_date && <>&nbsp;· answer by {fmtDate(resolving.deadline_date)}</>}
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() =>
              resolveNotice(policyId, resolving.id, String(fd.get('resolution') ?? '')));
            if (r.ok) setResolving(null);
          }}>
            <div className="n-field">
              <label htmlFor="ntc-resolution">What was done about it</label>
              <textarea id="ntc-resolution" name="resolution" rows={3} autoFocus
                placeholder="Paid 12 Oct, carrier rescinded the cancellation in writing." />
              <div className="n-hint">
                A year from now this is the only record of how it ended.
              </div>
            </div>
            <div className="n-row end">
              <Button
                onClick={() => setResolving(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Close the notice</Button>
            </div>
          </form>
        </Drawer>
      )}

      {extending && (
        <Drawer title="The carrier has given more time" onClose={() => setExtending(null)}
         >
          <p className="n-sub">
            From here everything counts down to the new date — this panel, the Overview and
            the daily digest. The original stays on the record as what it was.
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() =>
              recordNoticeExtension(policyId, extending.id, new FormData(e.currentTarget)));
            if (r.ok) setExtending(null);
          }}>
            <div className="n-grid c2">
              <div className="n-field">
                <label htmlFor="ntc-extended-to">New date</label>
                <input id="ntc-extended-to" type="date" name="extended_to"
                  defaultValue={extending.extended_to ?? ''} />
                <div className="n-hint">
                  Was {extending.deadline_date ? fmtDate(extending.deadline_date) : 'not set'}.
                </div>
              </div>
              <div className="n-field">
                <label htmlFor="ntc-extension-note">What they said</label>
                <input id="ntc-extension-note" name="extension_note" defaultValue={extending.extension_note ?? ''}
                  placeholder="Extending contingent on compliance." />
              </div>
            </div>

            <div className="n-field">
              <label>Conditional on which recommendations</label>
              <div className="n-boxed n-scroll">
                {recs.filter((r: any) => !r.resolution_kind && r.status !== 'completed')
                  .length === 0 ? (
                  <div className="n-sub">
                    No outstanding recommendations on this policy.
                  </div>
                ) : recs
                  .filter((r: any) => !r.resolution_kind && r.status !== 'completed')
                  .map((r: any) => (
                    <label key={r.id} className="n-check">
                      <input type="checkbox" name="condition_ids" value={r.id}
                        defaultChecked={conditionsFor(extending.id)
                          .some((c: any) => c.recommendation_id === r.id)} />
                      <span className="n-small">
                        {r.rec_number ? `${r.rec_number}. ` : ''}
                        {(r.rec_text ?? '').length > 90
                          ? `${r.rec_text.slice(0, 90)}…` : r.rec_text}
                      </span>
                    </label>
                  ))}
              </div>
              <div className="n-hint">
                Leave empty if the extension is unconditional. Naming them keeps the link
                between the notice and the work the carrier is waiting on.
              </div>
            </div>

            <div className="n-row end">
              <Button
                onClick={() => setExtending(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Record the extension</Button>
            </div>
          </form>
        </Drawer>
      )}

      {reinstating && (
        <Drawer title="Cover has been reinstated" onClose={() => setReinstating(null)}>
          <p className="n-sub">
            {NOTICE_LABEL[reinstating.kind] ?? reinstating.kind} received{' '}
            {fmtDate(reinstating.received_date)}
            {reinstating.effective_date && <>&nbsp;· cover was to stop{' '}
              {fmtDate(reinstating.effective_date)}</>}
          </p>
          <form className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() => recordNoticeReinstatement(
              policyId, reinstating.id, new FormData(e.currentTarget)));
            if (r.ok) setReinstating(null);
          }}>
            <div className="n-grid c2">
              <div className="n-field">
                <label htmlFor="ntc-reinstated-at">Reinstated on</label>
                <input id="ntc-reinstated-at" type="date" name="reinstated_at"
                  defaultValue={todayNY()} />
              </div>
              <div className="n-field">
                <label htmlFor="ntc-reinstatement-note">What the carrier said</label>
                <input id="ntc-reinstatement-note" name="reinstatement_note"
                  placeholder="31 Vine reinstated; payment cleared." />
              </div>
            </div>
            <label className="n-check">
              <input type="checkbox" name="close_notice" defaultChecked />
              <span>
                Close the notice as well
                <small className="n-sub n-block">
                  Leave it open if the reinstatement came with conditions still to meet.
                </small>
              </span>
            </label>
            <div className="n-row end">
              <Button
                onClick={() => setReinstating(null)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={busy}>Record it</Button>
            </div>
          </form>
        </Drawer>
      )}

      {confirmSpec && (
        <SysConfirm title={confirmSpec.title} confirmLabel={confirmSpec.confirmLabel} danger={confirmSpec.danger}
          typeToConfirm={confirmSpec.typeToConfirm} busy={busy} onConfirm={() => confirmSpec.onConfirm()}
          onClose={() => setConfirmSpec(null)}>{confirmSpec.body}</SysConfirm>
      )}
    </>
  );
}
