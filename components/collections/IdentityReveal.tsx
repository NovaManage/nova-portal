'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { revealIdentity } from '@/lib/collections-actions';
import { SHOW_SECONDS } from '@/lib/collections-identity';
import { Alert, Button, Card, CardBody, CardHead, DL } from '@/components/ui';

type Shown = { ssn: string | null; dob: string | null };

/**
 * The tenant's SSN and date of birth for the attorney, on a legal case at its return date (owner,
 * Dec 10 2026). Hidden until Show is pressed; then read from Rent Manager, kept only in this card's
 * memory, and hidden again after SHOW_SECONDS, on Hide, or when the tab is left. Each Show is recorded
 * on the case. The page shows this only to someone with Cases › Tenant identity; the server checks it
 * again (revealIdentity, lib/collections-identity.ts).
 */
export default function IdentityReveal({ caseId, name }: { caseId: string; name: string }) {
  const router = useRouter();
  const [shown, setShown] = useState<Shown | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const hide = () => {
    setShown(null); setLeft(0); setCopied(null);
    if (timer.current) { clearInterval(timer.current); timer.current = null; }
  };
  // Hidden again when the tab is left or the page closes: nothing stays on an unattended screen.
  useEffect(() => {
    const away = () => { if (document.visibilityState === 'hidden') hide(); };
    document.addEventListener('visibilitychange', away);
    return () => { document.removeEventListener('visibilitychange', away); if (timer.current) clearInterval(timer.current); };
  }, []);

  // The minute is up: hidden again.
  useEffect(() => { if (shown && left <= 0) hide(); }, [shown, left]);

  const show = async () => {
    setBusy(true); setError(null);
    try {
      const r = await revealIdentity(caseId);
      if (!r.ok) { setError((r as { error?: string }).error ?? 'They couldn’t be read.'); return; }
      setShown({ ssn: r.ssn ?? null, dob: r.dob ?? null });
      setLeft(SHOW_SECONDS);
      if (timer.current) clearInterval(timer.current);
      timer.current = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
      // The look is now on the case's activity.
      router.refresh();
    } catch (e: any) { setError(String(e?.message ?? e)); }
    finally { setBusy(false); }
  };

  const copy = async (what: string, value: string) => {
    try { await navigator.clipboard.writeText(value); setCopied(what); } catch { setError('Your browser didn’t allow copying. Select the number instead.'); }
  };
  const line = (what: string, value: string | null) => (value
    ? <span className="n-row"><span className="n-tabular n-strong">{value}</span>
      <Button size="sm" variant="ghost" onClick={() => copy(what, value)} aria-label={`Copy ${name}’s ${what}`}>{copied === what ? 'Copied' : 'Copy'}</Button></span>
    : <span className="n-sub">Not in Rent Manager: ask the PM to add it on the tenant’s contact</span>);

  return (
    <Card>
      <CardHead title="For the attorney: SSN and date of birth" level={3}
        sub={shown ? `Hides again in ${left} second${left === 1 ? '' : 's'}.` : 'Read from Rent Manager when you press Show, never kept in the portal. Each look is recorded on the case.'}
        actions={shown ? <Button size="sm" onClick={hide}>Hide</Button> : <Button size="sm" busy={busy} onClick={show}>Show</Button>} />
      <CardBody>
        {error && <Alert tone="stop" title={error} />}
        <DL items={[
          { label: 'SSN', value: shown ? line('SSN', shown.ssn) : <span className="n-sub" aria-label="Hidden">•••-••-••••</span> },
          { label: 'Date of birth', value: shown ? line('date of birth', shown.dob) : <span className="n-sub" aria-label="Hidden">••/••/••••</span> },
        ]} />
      </CardBody>
    </Card>
  );
}
