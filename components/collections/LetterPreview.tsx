'use client';

import { useEffect, useId, useState } from 'react';
import { useRun, type Res } from '@/lib/useRun';
import { caseAction, caseFileUrl } from '@/lib/collections-actions';
import { Alert, Button, Drawer, Field } from '@/components/ui';

type Facts = {
  owner?: string; address?: string; occupants?: string[]; issued_on?: string; quit_on?: string;
  marshal?: string; signer?: string; dated_at?: string;
};

/**
 * The NTQ letter beside the case: read it, print it, or correct a line. A correction
 * remakes the letter and needs a reason, kept in the case history.
 */
export default function LetterPreview({ caseId, name, letter, canEdit, onClose, startEditing }: {
  caseId: string; name: string; letter: any; canEdit: boolean; onClose: () => void; startEditing?: boolean;
}) {
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const run = (fn: () => Promise<Res>) => runIt(fn).then((r) => r.ok);
  const id = useId();
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState(Boolean(startEditing));
  const f0: Facts = letter?.facts ?? { owner: letter?.owner, occupants: letter?.occupants, issued_on: letter?.issued_on, quit_on: letter?.quit_on };
  const [f, setF] = useState<Facts>(f0);
  const [people, setPeople] = useState((f0.occupants ?? []).join('\n'));
  const [why, setWhy] = useState('');

  useEffect(() => {
    let live = true;
    setUrl(null);
    caseFileUrl(caseId, 'ntq').then((r) => { if (!live) return; if (r.url) setUrl(r.url); else setErr(r.error ?? 'Could not open the letter.'); });
    return () => { live = false; };
  }, [caseId, letter?.path]);

  const save = async () => {
    const ok = await run(() => caseAction(caseId, { a: 'edit_letter', facts: { ...f, occupants: people.split('\n').map((x) => x.trim()).filter(Boolean) } }, why));
    if (ok) { setEditing(false); setWhy(''); }
  };
  const field = (k: keyof Facts, label: string, type = 'text') => (
    <Field label={label} htmlFor={`${id}-${k}`}>
      <input id={`${id}-${k}`} className="n-input" type={type} value={String(f[k] ?? '')} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </Field>
  );

  return (
    <Drawer wide context={name} title={editing ? 'Correct the Notice to Quit' : 'Notice to Quit'} onClose={onClose}
      note={editing ? 'The letter is made again with these lines; the reason is kept on the case.' : 'Print it, sign it, and send it to the marshal. Opening it to print records all three for today.'}
      footer={editing
        ? <><Button onClick={() => { setEditing(false); setF(f0); setPeople((f0.occupants ?? []).join('\n')); }}>Cancel</Button>
            <Button variant="primary" busy={busy} disabled={why.trim().length < 5} onClick={save}>Save and remake the letter</Button></>
        : <>{canEdit && letter?.source === 'portal' && <Button onClick={() => setEditing(true)}>Correct a line…</Button>}
            {url && <a className="n-btn" href={`${url}&download=${encodeURIComponent(`NTQ - ${name}.pdf`)}`}>Download</a>}
            {url && <a className="n-btn primary" href={url} target="_blank" rel="noreferrer"
              onClick={() => { if (canEdit) void run(() => caseAction(caseId, { a: 'printed' })); }}>Open to print</a>}</>}>
      {editing && (
        <div className="n-stack">
          <div className="n-form-grid">
            {field('owner', 'Landlord (owner)')}
            {field('address', 'Address')}
            <Field label="Occupants" htmlFor={`${id}-occ`} hint="One per line. John Doe and Jane Doe are added.">
              <textarea id={`${id}-occ`} className="n-textarea" rows={3} value={people} onChange={(e) => setPeople(e.target.value)} />
            </Field>
            <div className="n-stack">{field('marshal', 'State marshal')}{field('signer', 'Signed by')}</div>
            {field('issued_on', 'Dated', 'date')}
            {field('quit_on', 'Quit by', 'date')}
          </div>
          <Field label="Why" htmlFor={`${id}-why`} hint="Required. Kept in the case history.">
            <textarea id={`${id}-why`} className="n-textarea" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="What was wrong?" />
          </Field>
        </div>
      )}
      {url ? <iframe className="n-docframe" title="The NTQ letter" src={`${url}#toolbar=0&view=FitH`} />
        : err ? <Alert tone="stop" title="The letter could not be opened.">{err}</Alert> : <span className="n-skel block doc" aria-hidden="true" />}
    </Drawer>
  );
}
