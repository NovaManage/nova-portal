'use client';

import { useId, useState } from 'react';
import { useRun } from '@/lib/useRun';
import { editLetters } from '@/lib/collections-actions';
import { Button, Drawer, Field } from '@/components/ui';

type Key = 'owner' | 'address' | 'occupants' | 'marshal' | 'signer' | 'issued_on' | 'quit_on';
const LINES: Array<{ key: Key; label: string; type?: string; many?: boolean }> = [
  { key: 'owner', label: 'Landlord (owner)' },
  { key: 'address', label: 'Address' },
  { key: 'occupants', label: 'Occupants', many: true },
  { key: 'marshal', label: 'State marshal' },
  { key: 'signer', label: 'Signed by' },
  { key: 'issued_on', label: 'Dated', type: 'date' },
  { key: 'quit_on', label: 'Quit by', type: 'date' },
];

/**
 * One correction to every NTQ letter ticked (owner, Dec 16 2026): tick the lines to change, fill
 * them in, say why. Only the ticked lines change; each letter is made again and the reason is kept
 * on every case. A line the letters already share starts filled in.
 */
export default function BulkEdit({ rows, onClose }: { rows: any[]; onClose: () => void }) {
  const { run, busy } = useRun();
  const id = useId();
  const factsOf = (c: any) => c.letters?.ntq?.facts ?? {};
  const shared = (k: Key) => {
    const vals = rows.map((c) => (k === 'occupants' ? (factsOf(c).occupants ?? []).join('\n') : String(factsOf(c)[k] ?? '')));
    return new Set(vals).size === 1 ? vals[0] : '';
  };
  const differs = (k: Key) => new Set(rows.map((c) => JSON.stringify(factsOf(c)[k] ?? ''))).size > 1;
  const [on, setOn] = useState<Set<Key>>(new Set());
  const [v, setV] = useState<Record<Key, string>>(() => Object.fromEntries(LINES.map((l) => [l.key, shared(l.key)])) as Record<Key, string>);
  const [why, setWhy] = useState('');
  const flip = (k: Key) => setOn((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const ready = on.size > 0 && [...on].every((k) => v[k].trim()) && why.trim().length >= 5;

  const save = async () => {
    const facts = Object.fromEntries([...on].map((k) => [k, k === 'occupants' ? v[k].split('\n').map((x) => x.trim()).filter(Boolean) : v[k]]));
    const r = await run(() => editLetters(rows.map((c) => c.id), facts, why));
    if (r.ok) onClose();
  };

  return (
    <Drawer context={`${rows.length} NTQ letter${rows.length === 1 ? '' : 's'}`} title="Change the letters together" onClose={onClose}
      note="Tick each line to change. Lines left unticked stay as each letter has them."
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!ready} onClick={save}>Change {rows.length} letter{rows.length === 1 ? '' : 's'}</Button></>}>
      <div className="n-stack">
        {LINES.map((l) => {
          const hint = !on.has(l.key) ? undefined : differs(l.key) ? 'The letters differ here now; all of them get this.' : l.many ? 'One per line. John Doe and Jane Doe are added.' : undefined;
          return <div key={l.key} className="n-stack tight">
            <label className="n-check"><input type="checkbox" checked={on.has(l.key)} onChange={() => flip(l.key)} /> Change {l.label.toLowerCase()}</label>
            {on.has(l.key) && <Field label={l.label} htmlFor={`${id}-${l.key}`} hint={hint}>
              {l.many
                ? <textarea id={`${id}-${l.key}`} className="n-textarea" rows={3} value={v[l.key]} onChange={(e) => setV({ ...v, [l.key]: e.target.value })} />
                : <input id={`${id}-${l.key}`} className="n-input" type={l.type ?? 'text'} value={v[l.key]} onChange={(e) => setV({ ...v, [l.key]: e.target.value })} />}
            </Field>}
          </div>;
        })}
        <Field label="Why" htmlFor={`${id}-why`} hint="Required. Kept in each case’s history.">
          <textarea id={`${id}-why`} className="n-textarea" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="What was wrong?" />
        </Field>
      </div>
    </Drawer>
  );
}
