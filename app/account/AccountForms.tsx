'use client';

import { useState } from 'react';
import { useRun } from '@/lib/useRun';
import { useMyModules } from '@/components/Session';
import PasswordField, { passwordProblem } from '@/components/PasswordField';
import { updateOwnName, changeOwnPassword } from '@/lib/actions';
import { Alert, Badge, Button, Card, CardBody, CardFoot, CardHead, DL, Field, fmtDate, fmtDateTime } from '@/components/ui';

/** My account, on the form template: details and name, the password, and how signing in works.
    The three cards stand alone, so on a wide screen they sit side by side (n-form-cols); the
    password card is the tall one, so it takes two rows and Signing in tucks under the details. */
export default function AccountForms({ profile, idleMinutes }: { profile: any; idleMinutes: number }) {
  // What someone can open comes from their permissions now, not the role on their profile.
  const mods = useMyModules();
  const { run, busy } = useRun();
  const [name, setName] = useState(profile?.full_name ?? '');
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [tried, setTried] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  // An error the server gave for one field (ADM-01): shown on that field.
  const [pwErr, setPwErr] = useState<{ field: string; error: string } | null>(null);
  const [which, setWhich] = useState<'name' | 'pw' | null>(null);

  return (
    <div className="n-form-page n-form-cols">
      <Card aria-labelledby="acct-details">
        <CardHead id="acct-details" title="Your details" sub={profile?.email} />
        <form onSubmit={async (e) => {
          e.preventDefault();
          setWhich('name');
          await run(() => updateOwnName(name));
        }}>
          <CardBody>
            <div className="n-stack">
              <DL items={[
                { label: 'Sections you can open', value: mods.length
                  ? <span className="n-row">{mods.map((m) => <Badge key={m.key}>{m.label}</Badge>)}</span>
                  : <span className="n-muted">None yet</span> },
                profile?.last_sign_in_at ? { label: 'Last signed in', value: fmtDateTime(profile.last_sign_in_at) } : null,
                profile?.created_at ? { label: 'Account since', value: fmtDate(profile.created_at) } : null,
              ]} />
              <div className="n-sub n-measure">
                What you can see and change inside each section is set on Permissions by whoever manages
                access. Ask them if something you need is missing.
              </div>
              <Field label="Your name" htmlFor="acct-name" hint="Shown against every change you make.">
                <input id="acct-name" className="n-input" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" />
              </Field>
            </div>
          </CardBody>
          <CardFoot>
            <span className="n-sub">Saved straight away; you can change it again at any time.</span>
            <Button type="submit" busy={busy && which === 'name'} disabled={busy || !name.trim() || name.trim() === (profile?.full_name ?? '')}>Save your name</Button>
          </CardFoot>
        </form>
      </Card>

      <Card aria-labelledby="acct-pw" className="n-tall">
        <CardHead id="acct-pw" title="Change your password" sub="You need your current password to choose a new one." />
        <form onSubmit={async (e) => {
          e.preventDefault();
          setTried(true);
          const problem = passwordProblem(pw)
            ?? (pw !== pw2 ? 'The two passwords do not match. Retype the second one.' : null);
          setWhy(problem);
          if (problem) return;
          setWhich('pw');
          setPwErr(null);
          const r = await run(() => changeOwnPassword(cur, pw), false);
          if (r.ok) { setCur(''); setPw(''); setPw2(''); setTried(false); setWhy(null); }
          // A wrong current password or a refused new one is said on that field, not in a toast (ADM-01).
          else if (r.field) setPwErr({ field: r.field, error: r.error ?? '' });
        }}>
          <CardBody>
            <div className="n-stack">
              <PasswordField label="Current password" value={cur} autoComplete="current-password"
                onChange={(v) => { setCur(v); if (pwErr?.field === 'current') setPwErr(null); }}
                error={pwErr?.field === 'current' ? pwErr.error : null} />
              <PasswordField label="New password" value={pw} showRules flagUnmet={tried}
                onChange={(v) => { setPw(v); if (pwErr?.field === 'new') setPwErr(null); }}
                error={pwErr?.field === 'new' ? pwErr.error : null} />
              <PasswordField label="Confirm new password" value={pw2} onChange={setPw2} />
              {pw2 && pw !== pw2 && !why && <Alert tone="warn" role="status">The two passwords do not match yet.</Alert>}
              {why && <Alert tone="stop">{why}</Alert>}
            </div>
          </CardBody>
          <CardFoot>
            <span className="n-sub">Nobody else ever sees it, including whoever manages access.</span>
            <Button type="submit" variant="primary" busy={busy && which === 'pw'} disabled={busy || !cur}>Change password</Button>
          </CardFoot>
        </form>
      </Card>

      <Card aria-labelledby="acct-session">
        <CardHead id="acct-session" title="Signing in" />
        <CardBody>
          <div className="n-measure">
            The portal signs you out after <strong>{idleMinutes} minutes</strong> without any activity, in every tab at once,
            and warns you two minutes before. Working in one tab keeps the others open. A tab left closed and reopened later
            asks you to sign in again. Forgot your password? Use &ldquo;Forgot your password?&rdquo; on the sign-in page, or ask
            whoever manages access to send you a reset link.
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
