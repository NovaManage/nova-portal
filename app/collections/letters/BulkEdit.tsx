'use client';

import { useId, useState } from 'react';
import { useRun } from '@/lib/useRun';
import { editLetters } from '@/lib/collections-actions';
import { Badge, Button, Drawer, Field, Switch, TextButton, fmtDate } from '@/components/ui';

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
/** At most this many different values are listed for a line; the rest are counted. */
const SHOW = 4;

/** What a letter says on a line now: its corrected facts, else what the letter was made with. */
function valueOf(c: any, k: Key): string {
  const l = c.letters?.ntq ?? {};
  const f = l.facts ?? {};
  if (k === 'occupants') return ((f.occupants ?? l.occupants ?? []) as string[]).join('\n');
  if (k === 'owner') return String(f.owner ?? l.owner ?? '');
  if (k === 'issued_on') return String(f.issued_on ?? l.issued_on ?? c.issued_on ?? '');
  if (k === 'quit_on') return String(f.quit_on ?? l.quit_on ?? c.quit_on ?? '');
  return String(f[k] ?? '');
}
const shown = (k: Key, v: string) => (!v ? 'Not on the letter' : k === 'issued_on' || k === 'quit_on' ? fmtDate(v) : k === 'occupants' ? v.split('\n').join(', ') : v);
const nameOf = (c: any) => `${c.name}${c.unit ? ` (${c.property_short ?? ''} ${c.unit})` : ''}`;

/**
 * One correction to every NTQ letter ticked (owner, Dec 16 2026). Each line shows what the letters
 * say now: one value when they agree; when they differ, each value with how many letters say it
 * and whose, any of which can be taken as the new line. Switch a line on to change it; lines left
 * off stay as each letter has them. Each letter is made again and the reason is kept on every case.
 */
export default function BulkEdit({ rows, onClose }: { rows: any[]; onClose: () => void }) {
  const { run, busy } = useRun();
  const id = useId();
  const groups = (k: Key) => {
    const by = new Map<string, any[]>();
    for (const c of rows) { const v = valueOf(c, k); by.set(v, [...(by.get(v) ?? []), c]); }
    return [...by.entries()].sort((a, b) => b[1].length - a[1].length);
  };
  const [on, setOn] = useState<Set<Key>>(new Set());
  // A line starts with the value most letters have, so a small fix is a small edit.
  const [v, setV] = useState<Record<Key, string>>(() => Object.fromEntries(LINES.map((l) => [l.key, groups(l.key)[0]?.[0] ?? ''])) as Record<Key, string>);
  const [why, setWhy] = useState('');
  const flip = (k: Key, to: boolean) => setOn((s) => { const n = new Set(s); to ? n.add(k) : n.delete(k); return n; });
  const ready = on.size > 0 && [...on].every((k) => v[k].trim()) && why.trim().length >= 5;
  const n = rows.length;
  const letters = (x: number) => `${x} letter${x === 1 ? '' : 's'}`;

  const save = async () => {
    const facts = Object.fromEntries([...on].map((k) => [k, k === 'occupants' ? v[k].split('\n').map((x) => x.trim()).filter(Boolean) : v[k]]));
    const r = await run(() => editLetters(rows.map((c) => c.id), facts, why));
    if (r.ok) onClose();
  };

  return (
    <Drawer wide context={letters(n)} title="Change the letters together" onClose={onClose}
      note={on.size ? `Changing ${[...on].map((k) => LINES.find((l) => l.key === k)!.label.toLowerCase()).join(', ')} on ${letters(n)}.` : 'Switch on each line to change. Lines left off stay as each letter has them.'}
      footer={<><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!ready} onClick={save}>Change {letters(n)}</Button></>}>
      <div className="n-stack">
        <p className="n-sub">{rows.slice(0, 6).map(nameOf).join(' · ')}{n > 6 ? ` and ${n - 6} more` : ''}</p>
        <ul className="n-list">
          {LINES.map((l) => {
            const g = groups(l.key);
            const same = g.length === 1;
            const isOn = on.has(l.key);
            return <li key={l.key}>
              <div className="n-stack tight n-grow">
                {/* The switch sits on the line's own heading, so on a phone it is not left below the values. */}
                <span className="n-row between nowrap"><span className="n-row"><b>{l.label}</b>{!same && <Badge tone="warn">{g.length} different</Badge>}</span>
                  <Switch on={isOn} onChange={(to) => flip(l.key, to)} label={`Change ${l.label.toLowerCase()}`} /></span>
                {same
                  ? <span className="n-sub">{n === 1 ? 'Now' : `All ${n} now`}: {shown(l.key, g[0][0])}</span>
                  : <div className="n-stack tight">
                      {g.slice(0, SHOW).map(([val, cs]) => <span key={val} className="n-sub">
                        <b>{shown(l.key, val)}</b>{' — '}{letters(cs.length)}{cs.length <= 3 ? ` (${cs.map((c: any) => c.name).join(', ')})` : ''}
                        {isOn && val && v[l.key] !== val && <>{' '}<TextButton onClick={() => setV({ ...v, [l.key]: val })}>Use this</TextButton></>}
                      </span>)}
                      {g.length > SHOW && <span className="n-sub">and {g.length - SHOW} other value{g.length - SHOW === 1 ? '' : 's'}</span>}
                    </div>}
                {isOn && <Field label={`New ${l.label.toLowerCase()}`} htmlFor={`${id}-${l.key}`}
                  hint={!same ? `Every one of the ${letters(n)} gets this.` : l.many ? 'One per line. John Doe and Jane Doe are added.' : undefined}>
                  {l.many
                    ? <textarea id={`${id}-${l.key}`} className="n-textarea" rows={3} value={v[l.key]} onChange={(e) => setV({ ...v, [l.key]: e.target.value })} />
                    : <input id={`${id}-${l.key}`} className="n-input" type={l.type ?? 'text'} value={v[l.key]} onChange={(e) => setV({ ...v, [l.key]: e.target.value })} />}
                </Field>}
              </div>
            </li>;
          })}
        </ul>
        <Field label="Why" htmlFor={`${id}-why`} hint="Required. Kept in each case’s history.">
          <textarea id={`${id}-why`} className="n-textarea" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="What was wrong?" />
        </Field>
      </div>
    </Drawer>
  );
}
