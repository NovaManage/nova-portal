'use client';

import { useEffect, useRef, useState } from 'react';
import { identityShown, loadIdentity } from '@/lib/collections-actions';
import { SHOW_SECONDS, identityText, ssnMasked } from '@/lib/collections-identity';
import { Button, Card, CardBody } from '@/components/ui';

type Got = { ssn: string | null; dob: string | null };

/**
 * The tenant's SSN and date of birth for the attorney, on a legal case at its return date (owner,
 * Dec 10 2026), on one line. Read from Rent Manager as the page opens (owner: "I want it to be
 * instant") and kept only in this card's memory, masked until Show; shown again hides after
 * SHOW_SECONDS, on Hide, or when the tab is left. Copy both shows only while they are revealed, and puts
 * the two in one paste for the email to the attorney. Each Show and Copy is recorded on the case. The page shows this
 * only to someone with Cases › Tenant identity; the server checks it again (lib/collections-identity.ts).
 */
export default function IdentityReveal({ caseId, name }: { caseId: string; name: string }) {
  const [got, setGot] = useState<Got | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [want, setWant] = useState(false);
  const [left, setLeft] = useState(0);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let live = true;
    loadIdentity(caseId).then((r) => {
      if (!live) return;
      if (r.ok) setGot({ ssn: r.ssn ?? null, dob: r.dob ?? null });
      else setError((r as { error?: string }).error ?? 'They couldn’t be read from Rent Manager.');
    }).catch((e) => live && setError(String(e?.message ?? e)));
    return () => { live = false; };
  }, [caseId]);

  const hide = () => {
    setShown(false); setWant(false); setLeft(0);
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

  const reveal = () => {
    setShown(true); setWant(false); setLeft(SHOW_SECONDS);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    // Recorded on the case without making the person wait for it.
    identityShown(caseId, 'shown').catch(() => {});
  };
  // Pressed before Rent Manager answered: shown the moment it does.
  useEffect(() => { if (want && got) reveal(); }, [want, got]);

  const copyBoth = async () => {
    // Only while they are on screen: a hidden card copies nothing, so no one copies without showing (and
    // being recorded), and someone without Tenant identity — who never gets the values — has nothing to copy.
    if (!shown || !got) return;
    try {
      await navigator.clipboard.writeText(identityText(name, got));
      setCopied(true); setTimeout(() => setCopied(false), 2000);
      identityShown(caseId, 'copied').catch(() => {});
    } catch { setError('Your browser didn’t allow copying. Press Show and select them instead.'); }
  };

  const value = (v: string | null | undefined, mask: string) => !shown || !got
    ? <span className="n-sub" aria-label="Hidden">{mask}</span>
    : v ? <span className="n-tabular n-strong">{v}</span> : <span className="n-sub">Not in Rent Manager</span>;

  const note = error ? error
    : shown ? `Hides again in ${left} second${left === 1 ? '' : 's'}.${got && ssnMasked(got.ssn)
      ? ' Only the last 4 digits — Rent Manager didn’t give the whole SSN this time. Reload the page to try again, or see it in Rent Manager.' : ''}`
    : !got ? 'Reading from Rent Manager…' : null;

  return (
    <Card>
      <CardBody>
        <div className="n-row between">
          <div className="n-row">
            <span className="n-strong">For the attorney</span>
            <span>SSN {value(got?.ssn, '•••-••-••••')}</span>
            <span>Date of birth {value(got?.dob, '••/••/••••')}</span>
          </div>
          <div className="n-row">
            {shown ? <Button key="hide" size="sm" onClick={hide}>Hide</Button>
              : <Button key="show" size="sm" busy={want && !got && !error} disabled={!!error} onClick={() => (got ? reveal() : setWant(true))}>Show</Button>}
            {shown && <Button size="sm" variant="ghost" disabled={!got} onClick={copyBoth} aria-label={`Copy ${name}’s SSN and date of birth`}>
              {copied ? 'Copied' : 'Copy both'}</Button>}
          </div>
        </div>
        {note && <span className={error ? 'n-error' : 'n-sub'}>{note}</span>}
      </CardBody>
    </Card>
  );
}
