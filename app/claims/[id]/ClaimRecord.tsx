'use client';

import { docTooBig } from '@/lib/doc-limit';
import { Attention, Button, Card, CardBody, CardHead, DL, Detail, Drawer, Empty, Joined, Money, fmtDate, Field, Menu, RowButton, TextButton } from '@/components/ui';
import { Hidden } from '@/components/Hidden';
import { todayNY } from '@/lib/dates';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useCan } from '@/components/Session';
import { useToast } from '@/components/Toast';
import type { ConfirmSpec } from "@/components/ui";
import { Confirm as SysConfirm } from "@/components/ui";
import { useRun } from '@/lib/useRun';
import { supabaseBrowser } from '@/lib/supabase/client';
import {
  saveClaimComm, deleteClaimComm, recordClaimDocument, removeClaimDocument,
  deleteClaim, signedDocumentUrl,
} from '@/lib/actions';
import ClaimForm from '../ClaimForm';

const PARTY: Record<string, string> = {
  carrier:    'The carrier',
  adjuster:   'The adjuster',
  attorney:   'An attorney',
  tenant:     'The tenant',
  broker:     'The broker',
  contractor: 'A contractor',
  other:      'Someone else',
};

/**
 * One claim, and the argument about it.
 *
 * The log is the reason this page exists: a claim is settled or denied on what
 * was said and when it was said, and that record is usually in somebody's
 * inbox. Anything attached to an exchange is filed against it, so the letter
 * and the note about the letter stay together.
 */
export default function ClaimRecord({ claim, comms, docs, properties, carriers }: {
  claim: any; comms: any[]; docs: any[]; properties: any[]; carriers: any[];
}) {
  const canEdit = useCan('insurance.claims', 'edit');
  const canDelete = useCan('insurance.delete_claim', 'allow');
  const toast = useToast();
  const router = useRouter();
  const { run, busy } = useRun();
  const [editing, setEditing] = useState(false);
  const [logging, setLogging] = useState<any | null>(null);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [uploading, setUploading] = useState(false);
  const [attachTo, setAttachTo] = useState<string>('');
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(file: File) {
    const big = docTooBig(file);
    if (big) { toast(big, false); return; }
    setUploading(true);
    const safe = file.name.replace(/[^\w.\-]+/g, '_');
    const path = `claims/${claim.id}/${Date.now()}_${safe}`;
    const { error } = await supabaseBrowser().storage
      .from('policy-documents').upload(path, file, { upsert: false });
    if (error) { setUploading(false); toast(error.message, false); return; }

    const fd = new FormData();
    fd.append('file_name', file.name);
    fd.append('storage_path', path);
    fd.append('mime_type', file.type || 'application/octet-stream');
    fd.append('byte_size', String(file.size));
    if (attachTo) fd.append('communication_id', attachTo);
    await run(() => recordClaimDocument(claim.id, fd));
    setUploading(false);
    setAttachTo('');
    if (fileRef.current) fileRef.current.value = '';
  }

  async function open(path: string) {
    const url = await signedDocumentUrl(path);
    if (url) window.open(url, '_blank');
    else toast('Could not open that file.', false);
  }

  const loose = docs.filter((d) => !d.communication_id);
  const docsFor = (commId: string) => docs.filter((d) => d.communication_id === commId);

  const attention = [
    ...(claim.is_open !== false && claim.status !== 'closed' && comms.length === 0
      ? [{ title: 'Nothing logged on this open claim', line: 'Every call with the adjuster and every letter is what the claim is argued from later.', tone: 'warn' as const }] : []),
    ...(claim.reserve_amount == null && !['closed', 'denied', 'settled'].includes(claim.status)
      ? [{ title: 'No reserve recorded', line: 'Ask the carrier what it is holding against the loss.', tone: 'warn' as const }] : []),
  ];

  return (
    <>
      <Detail
        main={<>
          <Card aria-labelledby="claim-title">
            <CardHead id="claim-title" title="The claim" actions={canEdit ? <Button size="sm" onClick={() => setEditing(true)}>Edit the claim</Button> : undefined} />
            <CardBody>
              <DL items={[
                { label: 'Date of loss', value: fmtDate(claim.date_of_loss) },
                { label: 'Reported', value: claim.reported_date ? fmtDate(claim.reported_date) : <span className="n-muted">not recorded</span> },
                { label: 'Cause', value: claim.cause ?? <span className="n-muted">not set</span> },
                { label: 'Deductible', value: claim.deductible != null ? <Money value={claim.deductible} /> : <span className="n-muted">not set</span> },
                // No Reserve here: the page head and the figure strip already say it.
                { label: 'Paid', value: <Money value={claim.paid_amount ?? 0} /> },
                { label: 'Adjuster', value: <>
                  {claim.adjuster_name ?? <span className="n-muted">not named</span>}
                  {(claim.adjuster_email || claim.adjuster_phone) && (
                    // Joined keeps the dot with the end of the email, so a phone never starts a line with it (#113).
                    <div className="n-sub"><Joined items={[claim.adjuster_email, claim.adjuster_phone]} /></div>
                  )}
                  {/* Their email and phone are fields of their own (lib/permissions/redact). */}
                  {claim.__hidden?.length > 0 && <div className="n-sub">Contact details: <Hidden /></div>}
                </> },
                { label: 'Outcome', value: claim.outcome ?? <span className="n-muted">still running</span> },
              ]} />
              {claim.description && <p className="n-measure">{claim.description}</p>}
            </CardBody>
          </Card>

          <Card aria-labelledby="said-title">
            <CardHead id="said-title" title="What was said" sub={`${comms.length} logged`}
              actions={canEdit ? <Button size="sm" variant="primary" onClick={() => setLogging({})}>Log a call or email</Button> : undefined} />
            {comms.length === 0 ? (
              <Empty title="Nothing logged">Every call with the adjuster, every letter from an attorney: this is what the claim is argued from later.</Empty>
            ) : (
              <CardBody>
                <ol className="n-timeline">
                  {comms.map((c) => (
                    <li key={c.id}>
                      <span className="n-timeline-when">{fmtDate(c.occurred_on, { year: false })}</span>
                      <span className="n-stack tight">
                        {/* An entry's actions sit behind one "⋯" beside who it was with: written out
                            under every entry, Edit · Attach a file · Remove repeated down the whole log. */}
                        <span className="n-row between">
                          <span className="n-strong">{PARTY[c.party] ?? c.party}{c.who ? `\u00a0· ${c.who}` : ''}</span>
                          {canEdit && (
                            <Menu label={`More for the ${fmtDate(c.occurred_on)} entry`} items={[
                              { label: 'Edit', onSelect: () => setLogging(c) },
                              { label: 'Attach a file', onSelect: () => { setAttachTo(c.id); fileRef.current?.click(); } },
                              ...(canDelete ? ['divider' as const, { label: 'Remove…', danger: true, onSelect: () => setConfirmSpec({
                                title: 'Remove this log entry', danger: true,
                                body: <p>It comes off the claim for good. The change log keeps what it said.</p>,
                                confirmLabel: 'Remove the entry',
                                onConfirm: async () => { await run(() => deleteClaimComm(claim.id, c.id)); setConfirmSpec(null); },
                              }) }] : []),
                            ]} />
                          )}
                        </span>
                        <span className="n-measure">{c.summary}</span>
                        <span className="n-timeline-who">{c.channel ?? 'note'}{c.profiles?.full_name && `\u00a0· logged by ${c.profiles.full_name}`}</span>
                        {docsFor(c.id).length > 0 && (
                          <span className="n-row">
                            {docsFor(c.id).map((d) => (
                              <TextButton key={d.id} onClick={() => open(d.storage_path)}>{d.file_name}</TextButton>
                            ))}
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
              </CardBody>
            )}
          </Card>
        </>}
        side={<>
          {attention.length ? <Attention items={attention} /> : (
            <Card className="n-attention clear"><CardHead title="Nothing needs attention" /></Card>
          )}
          <Card clip aria-labelledby="docs-title">
            <CardHead id="docs-title" title="Documents" sub={loose.length ? `${loose.length} attached` : undefined} />
            <input ref={fileRef} type="file" className="n-sr" tabIndex={-1} aria-hidden="true"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
            {loose.length === 0 ? (
              <CardBody><p className="n-sub">Photographs, the estimate, the denial letter. Files attached to a log entry sit with that entry instead.</p></CardBody>
            ) : (
              <ul className="n-linklist">
                {loose.map((d) => (
                  <li key={d.id} className="n-row between">
                    <RowButton onClick={() => open(d.storage_path)}>{d.file_name}</RowButton>
                    {canEdit && <span className="n-pad-r"><TextButton onClick={() => run(() => removeClaimDocument(claim.id, d.id))}>Remove</TextButton></span>}
                  </li>
                ))}
              </ul>
            )}
            {canEdit && (
              <div className="n-card-foot">
                <Button size="sm" block busy={uploading} onClick={() => { setAttachTo(''); fileRef.current?.click(); }}>
                  {uploading ? 'Uploading…' : 'Attach a file'}
                </Button>
              </div>
            )}
          </Card>
          {/* Edit and Log sit on the cards they change; this card holds only the rare one. */}
          {canDelete && (
            <Card aria-labelledby="claim-actions">
              <CardHead id="claim-actions" title="Recorded in error?" />
              <div className="n-actions-list">
                {canDelete && (
                  <>
                    <Button size="sm" variant="quiet-danger" onClick={() => setConfirmSpec({
                      title: 'Delete this claim', danger: true, typeToConfirm: 'DELETE',
                      body: <p>The claim, its whole log and its documents come off the register. Only for something entered by mistake: a claim that went nowhere should be closed, not deleted.</p>,
                      confirmLabel: 'Delete the claim',
                      onConfirm: async () => {
                        const r = await run(() => deleteClaim(claim.id));
                        setConfirmSpec(null);
                        if (r.ok) router.push('/claims');
                      },
                    })}>Delete this claim…</Button>
                  </>
                )}
              </div>
            </Card>
          )}
        </>} />

      {editing && (
        <ClaimForm claim={claim} policyId={claim.policy_id} properties={properties}
          carriers={carriers} onClose={() => setEditing(false)} />
      )}

      {logging && (
        <Drawer title={logging.id ? 'Edit the entry' : 'Log a call or email'}
          onClose={() => setLogging(null)}
          note="Write it as though the reader has no memory of the call: in two years nobody will."
          footer={<>
            <Button onClick={() => setLogging(null)}>Cancel</Button>
            <Button variant="primary" type="submit" form="claim-log-form" busy={busy}>
              {logging.id ? 'Save the entry' : 'Add to the log'}
            </Button>
          </>}>
          <form id="claim-log-form" className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() =>
              saveClaimComm(claim.id, logging.id ?? null, new FormData(e.currentTarget)));
            if (r.ok) setLogging(null);
          }}>
            <div className="n-grid c3">
              <Field label="When" htmlFor="log-when">
                <input id="log-when" className="n-input" type="date" name="occurred_on"
                  defaultValue={logging.occurred_on ?? todayNY()} />
              </Field>
              <Field label="With whom" htmlFor="log-party">
                <select id="log-party" className="n-select" name="party" defaultValue={logging.party ?? 'carrier'}>
                  {Object.entries(PARTY).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
              </Field>
              <Field label="How" htmlFor="log-channel">
                <select id="log-channel" className="n-select" name="channel" defaultValue={logging.channel ?? 'call'}>
                  <option value="call">Call</option>
                  <option value="email">Email</option>
                  <option value="letter">Letter</option>
                  <option value="meeting">Meeting</option>
                  <option value="portal">Carrier portal</option>
                </select>
              </Field>
            </div>
            <Field label="Their name" htmlFor="log-who">
              <input id="log-who" className="n-input" name="who" defaultValue={logging.who ?? ''}
                placeholder="the person you dealt with" />
            </Field>
            <Field label="What was said" htmlFor="log-summary">
              <textarea id="log-summary" className="n-textarea" name="summary" rows={4} defaultValue={logging.summary ?? ''}
                placeholder="Adjuster confirmed coverage, asked for the plumber's invoice by Oct 30." />
            </Field>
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
