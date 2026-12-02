/**
 * The frame of every signed-out page (Direction A): on the left, on paper, what the portal
 * is for: one headline and the four modules in a hairline grid. On the right, the door: a
 * white panel holding the page's one form. On a phone only the door shows, with the logo.
 */
const MODULES: Array<[string, string]> = [
  ['Insurance', 'Policies, renewals, claims and accruals'],
  ['Payroll', 'Pay runs, approval and owner bills'],
  ['Collections', 'The monthly review, NTQs and court'],
  ['Compliance', 'Move-out inspections and technicians'],
];

/** `specimen` draws the frame inside another page (the /design gallery): no landmarks of its own. */
export default function AuthLayout({ children, specimen }: { children: React.ReactNode; specimen?: boolean }) {
  const Door = specimen ? 'div' : 'main';
  return (
    <div className="n-auth" data-template="signed-out">
      <section className="n-auth-place" aria-label="Nova Management portal">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="n-auth-logo" src="/nova-logo.png" alt="Nova Management" />
        <div className="n-auth-pitch">
          {/* Not a heading: the form beside it carries the page's one h1. */}
          <p className="n-auth-headline">One place for the work behind every Nova property.</p>
          <ul className="n-auth-modules">
            {MODULES.map(([t, s]) => <li key={t}><div className="t">{t}</div><div className="s">{s}</div></li>)}
          </ul>
        </div>
        <p className="n-auth-foot">Nova Realty Management&nbsp;· Hartford, Connecticut</p>
      </section>
      <Door className="n-auth-door">
        <div className="n-auth-card">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="n-auth-mark" src="/nova-logo.png" alt="Nova Management" />
          {children}
        </div>
      </Door>
    </div>
  );
}

/** The lock note under a sign-in form. */
export function AuthNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="n-auth-note">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </svg>
      <span>{children}</span>
    </div>
  );
}

/** A page opened from outside the portal (the approval link, a shared page): Nova's header, then the page. */
/** `reading` keeps the page to a readable column (the approval link); otherwise it uses the frame's width. */
export function Standalone({ label, children, reading, specimen }: { label: string; children: React.ReactNode; reading?: boolean; specimen?: boolean }) {
  const Top = specimen ? 'div' : 'header';
  const Main = specimen ? 'div' : 'main';
  return (
    <div className={reading ? 'n-standalone reading' : 'n-standalone'} data-template="standalone">
      <Top className="n-standalone-top">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/nova-logo.png" alt="Nova Management" />
          <span>{label}</span>
        </div>
      </Top>
      <Main className="n-standalone-main">{children}</Main>
    </div>
  );
}
