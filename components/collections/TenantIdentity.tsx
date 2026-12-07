'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@/components/Toast';
import { readTenantIdentity } from '@/lib/collections-identity-actions';
import type { TenantIdentity as Id } from '@/lib/collections-identity';
import { Alert, Badge, Button, DL } from '@/components/ui';

/** How long the numbers stay on screen before they are put away again. */
const SHOWN_FOR_MS = 5 * 60 * 1000;

/**
 * The tenant's SSN and date of birth, to copy to the attorney (owner, Dec 7 2026). Only drawn for
 * someone with Tenant identity (the case page leaves it out otherwise, and the server checks again).
 * The numbers are read from Rent Manager on Show and live only in this component's state: they are
 * put away on Hide, after five minutes, or when the page is left.
 */
export default function TenantIdentity({ caseId, onFile, compact }: {
  caseId: string; onFile?: { ssn?: boolean; dob?: boolean }; compact?: boolean;
}) {
  const toast = useToast();
  const [id, setId] = useState<Id | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    const t = setTimeout(() => setId(null), SHOWN_FOR_MS);
    return () => clearTimeout(t);
  }, [id]);

  const show = async () => {
    setBusy(true); setError(null);
    try {
      const r = await readTenantIdentity(caseId);
      if (r.ok && r.identity) setId(r.identity); else setError(r.error ?? 'It was not read.');
    } catch { setError('It was not read. Try again in a minute.'); }
    finally { setBusy(false); }
  };
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text)
    .then(() => toast(`${what} copied.`))
    .catch(() => toast('Could not copy. Select it and copy it yourself.', false));

  const flag = (v: boolean | undefined) => v === undefined ? 'Not read' : v ? 'On file' : <Badge tone="stop">Empty in Rent Manager</Badge>;
  const value = (v: string | null, what: string) => v
    ? <span className="n-row tight"><span className="n-tabular">{v}</span><Button size="sm" variant="ghost" onClick={() => copy(v, what)}>Copy</Button></span>
    : <Badge tone="stop">Empty in Rent Manager</Badge>;

  return (
    <div className="n-stack tight" role="group" aria-label="Tenant SSN and date of birth">
      {!compact && <h3 className="n-h3">SSN and date of birth for the attorney</h3>}
      {id ? <>
        <DL items={[
          id.name ? { label: 'Tenant', value: id.name } : null,
          { label: 'SSN', value: value(id.ssn, 'SSN') },
          { label: 'Date of birth', value: value(id.dob, 'Date of birth') },
        ]} />
        <div className="n-row tight">
          {id.ssn && id.dob && <Button size="sm" onClick={() => copy(`SSN: ${id.ssn}\nDate of birth: ${id.dob}`, 'SSN and date of birth')}>Copy both</Button>}
          <Button size="sm" variant="ghost" onClick={() => setId(null)}>Hide</Button>
        </div>
        <p className="n-sub">Read from Rent Manager just now. Not saved in the portal; hidden again after five minutes.</p>
      </> : <>
        {onFile && <DL items={[{ label: 'SSN', value: flag(onFile.ssn) }, { label: 'Date of birth', value: flag(onFile.dob) }]} />}
        <div><Button size="sm" busy={busy} onClick={show}>Show SSN and date of birth</Button></div>
        {!compact && <p className="n-sub">Read from Rent Manager when you click, to copy to the attorney. Nothing is saved.</p>}
      </>}
      {error && <Alert slim tone="stop" title="Not read." action={{ label: 'Dismiss', onClick: () => setError(null) }}>{error}</Alert>}
    </div>
  );
}
