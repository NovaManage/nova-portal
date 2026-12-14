'use client';

import { useEffect, useRef, useState } from 'react';
import { identityShown, loadIdentity } from '@/lib/collections-actions';
import { SHOW_SECONDS, occupantsText, ssnMasked } from '@/lib/collections-identity';
import { Button, Card, CardBody } from '@/components/ui';

type Person = { name: string; primary: boolean; ssn: string | null; dob: string | null };
type Got = Person[];

/**
 * The SSN and date of birth of everyone listed on the tenant in Rent Manager (the tenant, co-tenants,
 * occupants; owner, Dec 14 2026), for the attorney, on a legal case at its return date (owner,
 * Dec 10 2026), one line each. Read from Rent Manager as the page opens (owner: "I want it to be
 * instant") and kept only in this card's memory, masked until Show; shown again hides after
 * SHOW_SECONDS, on Hide, or when the tab is left. Copy all shows only while they are revealed, and puts
 * everyone in one paste for the email to the attorney. Each Show and Copy is recorded on the case. The page shows this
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
      if (r.ok) setGot((r.people ?? []).map((p) => ({ name: p.name, primary: p.primary, ssn: p.ssn ?? null, dob: p.dob ?? null })));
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
      await navigator.clipboard.writeText(occupantsText(got));
      setCopied(true); setTimeout(() => setCopied(false), 2000);
      identityShown(caseId, 'copied').catch(() => {});
    } catch { setError('Your browser didn’t allow copying. Press Show and select them instead.'); }
  };

  const value = (v: string | null | undefined, mask: string) => !shown || !got
    ? <span className="n-sub" aria-label="Hidden">{mask}</span>
    : v ? <span className="n-tabular n-strong">{v}</span> : <span className="n-sub">Not in Rent Manager</span>;

  const masked = Boolean(got?.some((p) => ssnMasked(p.ssn)));
  const note = error ? error
    : shown ? `Hides again in ${left} second${left === 1 ? '' : 's'}.${masked
      ? ' Only the last 4 digits for someone — Rent Manager didn’t give the whole SSN this time. Reload the page to try again, or see it in Rent Manager.' : ''}`
    : !got ? 'Reading from Rent Manager…' : got.length === 0 ? 'No one is listed on this tenant in Rent Manager.' : null;
  // Before Rent Manager answers, one masked line stands for the tenant.
  const rows: (Person | null)[] = got && got.length ? got : [null];

  return (
    <Card>
      <CardBody>
        <div className="n-row between">
          <span className="n-strong">For the attorney{got && got.length > 1 ? ` · ${got.length} people on the tenant` : ''}</span>
          <div className="n-row">
            {shown ? <Button key="hide" size="sm" onClick={hide}>Hide</Button>
              : <Button key="show" size="sm" busy={want && !got && !error} disabled={!!error || (got !== null && got.length === 0)} onClick={() => (got ? reveal() : setWant(true))}>Show</Button>}
            {shown && <Button size="sm" variant="ghost" disabled={!got} onClick={copyBoth} aria-label={`Copy the SSN and date of birth of everyone on ${name}’s tenancy`}>
              {copied ? 'Copied' : got && got.length > 1 ? 'Copy all' : 'Copy both'}</Button>}
          </div>
        </div>
        <ul className="n-list">
          {rows.map((p, i) => (
            <li key={i}>
              <span className="n-row"><span className="n-strong">{p ? p.name : name}</span>
                {p && !p.primary && <span className="n-sub">occupant</span>}</span>
              <span className="n-row"><span>SSN {value(p?.ssn, '•••-••-••••')}</span>
                <span>Date of birth {value(p?.dob, '••/••/••••')}</span></span>
            </li>))}
        </ul>
        {note && <span className={error ? 'n-error' : 'n-sub'}>{note}</span>}
      </CardBody>
    </Card>
  );
}
