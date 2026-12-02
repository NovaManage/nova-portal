'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRun } from '@/lib/useRun';
import { setUserActive, renameUser, inviteUser, revokeInvite,
  emailInvite, emailPasswordReset, inviteLink } from '@/lib/actions';
import { planInviteAccess } from '@/lib/permission-actions';
import InviteAccess, { describePlan, emptyPlan, planOf, type Plan, type Planner } from './InviteAccess';
import { useToast } from '@/components/Toast';
import {
  Alert, Badge, Button, Card, CardHead, Confirm, DataTable, Dialog, Drawer, Empty, Field, Icon, LinkButton, Menu,
  PageHead, Pills, Toolbar, fmtDate, fmtInt, useSticky, type Column, type MenuItem,
} from '@/components/ui';

/*
 * People's access is a role plus their own differences, and the time-card reviewer switch, all set on
 * Permissions (or planned on an invitation by someone who manages permissions). The old roles
 * (admin, editor, viewer, reviewer) and module ticks decide nothing any more, so none are shown here.
 */

type ConfirmSpec = { title: string; body: React.ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => Promise<void> };

export default function UserTable({ users, invites, title, lede, canEdit, canInvite, canDeactivate, canPermissions, meId, mail, roleLabels, planner, portal }: {
  users: any[]; invites: any[]; meId: string;
  /** The page head lives here so the page's one main action, Invite someone, sits in it. */
  title: string; lede: React.ReactNode;
  /** People at Edit: rename. */
  canEdit: boolean;
  /** Invite people: invitations and password resets. */
  canInvite: boolean;
  /** Deactivate people (with People at Edit). */
  canDeactivate: boolean;
  /** May open Permissions, where access is now set. */
  canPermissions: boolean;
  mail: { smtp: boolean; admin: boolean };
  /** Each role's name by its key, for the access an invitation plans. */
  roleLabels: Record<string, string>;
  /** For someone who manages permissions: what an invitation's access is planned from. Null otherwise:
      the invitation then plans no access, and someone who manages permissions sets it later. */
  planner: Planner | null;
  /** The portal's own address (portalUrl), which every invitation link is built on (ADM-11). */
  portal: string;
}) {
  const { run, busy } = useRun();
  const toast = useToast();
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [renaming, setRenaming] = useState<any | null>(null);
  // The invitation drawer: step 0 the details, step 1 the link to send.
  const [inviting, setInviting] = useState(false);
  const [madeLink, setMadeLink] = useState<{ email: string; url: string; id: string } | null>(null);
  // The access the invitation will apply when they accept (ADM-10), and an open invitation's, being changed.
  const [plan, setPlan] = useState<Plan>(emptyPlan());
  const [planning, setPlanning] = useState<{ invite: any; plan: Plan } | null>(null);
  // An error about one field of the invitation, shown on that field (ADM-01).
  const [inviteErr, setInviteErr] = useState<{ field: string; error: string } | null>(null);
  const [q, setQ] = useSticky('people.q', '');
  const [show, setShow] = useSticky<'active' | 'off' | 'all'>('people.show', 'active');

  /* On the portal's own address, never the one this page happens to be open at (a preview, a local
     copy): the link is sent to someone outside and must lead to the real portal (ADM-11). */
  const linkFor = (token: string) => `${portal.replace(/\/$/, '')}/join/${token}`;

  const copy = (text: string, what = 'Link copied.') =>
    navigator.clipboard.writeText(text)
      .then(() => toast(what))
      .catch(() => toast('Could not copy. Select the link and copy it yourself.', false));

  const offCount = users.filter((u) => !u.active).length;
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return users.filter((u) => (show === 'all' || (show === 'active') === !!u.active)
      && (!t || `${u.full_name} ${u.email}`.toLowerCase().includes(t)));
  }, [users, q, show]);
  const canAct = canEdit || canInvite || canDeactivate || canPermissions;

  /** A row's rarely needed actions, behind its "⋯", so the table isn't a wall of buttons. */
  const more = (u: any): MenuItem[] => [
    ...(canEdit ? [{ label: 'Rename…', onSelect: () => setRenaming(u) }] : []),
    ...(canInvite && mail.smtp && mail.admin ? [{ label: 'Email a password reset…', onSelect: () => setConfirm({
      title: `Send ${u.full_name} a password reset?`,
      body: <p>A link goes to <strong>{u.email}</strong> from Nova&rsquo;s own address. It lets them choose a new
        password and expires on its own. You will not see, and do not need, their password.</p>,
      confirmLabel: `Email the reset link to ${u.email}`,
      onConfirm: async () => {
        const r = await run(() => emailPasswordReset(u.email, window.location.origin), false);
        if (r.ok) toast(`Reset link sent to ${u.email}.`);
      },
    }) }] : []),
    ...(canDeactivate && u.id !== meId ? ['divider' as const, {
      label: u.active ? 'Remove access…' : 'Restore access…', danger: u.active, disabled: busy,
      onSelect: () => setConfirm({
        title: u.active ? `Remove ${u.full_name}’s access?` : `Restore ${u.full_name}’s access?`,
        danger: u.active,
        body: u.active
          ? <><p>{u.full_name} will no longer be able to sign in or read anything. Their account is kept, and
            everything they recorded stays exactly as it is.</p><p>Restoring access later is one click.</p></>
          : <p>{u.full_name} will be able to sign in again, with the access set for them on Permissions.</p>,
        confirmLabel: u.active ? `Remove ${u.full_name}’s access` : `Restore ${u.full_name}’s access`,
        onConfirm: async () => { await run(() => setUserActive(u.id, !u.active)); },
      }),
    }] : []),
  ].filter((x, i, xs) => x !== 'divider' || i > 0) as MenuItem[];

  const columns: Column<any>[] = [
    { key: 'full_name', label: 'Person', render: (u) => (
      <>
        <span className="n-row">
          <span className="n-strong">{u.full_name}</span>
          {u.id === meId && <Badge>You</Badge>}
          {!u.email_confirmed && <Badge tone="warn">Email not confirmed</Badge>}
          {!u.active && <Badge>Access removed</Badge>}
        </span>
        <span className="n-sub">{u.email}</span>
      </>
    ) },
    ...(canPermissions ? [{ key: 'access', label: 'Role', sortValue: (u: any) => u.access?.template ?? null,
      render: (u: any) => <>
        <span className="n-row tight">
          {u.access?.template ? <span>{u.access.template}</span> : <span className="n-muted">No role</span>}
          {u.access?.reviewer && <Badge tone="rose">Time-card reviewer</Badge>}
        </span>
        {u.access?.own > 0 && <span className="n-sub">{u.access.own} difference{u.access.own === 1 ? '' : 's'} from the role</span>}
      </> } as Column<any>] : []),
    { key: 'last_sign_in_at', label: 'Last signed in', kind: 'date', render: (u) => u.last_sign_in_at ? fmtDate(u.last_sign_in_at) : <span className="n-muted">Never</span> },
    { key: 'changes_made', label: 'Changes made', kind: 'num', sortValue: (u) => Number(u.changes_made ?? 0),
      render: (u) => fmtInt(u.changes_made) },
    ...(canAct ? [{ key: 'actions', label: '', noSort: true, className: 'actions', render: (u: any) => {
      const items = more(u);
      return (
        <span className="n-btn-group">
          {canPermissions && <LinkButton size="sm" href={`/users/permissions?p=${u.id}`}>Access</LinkButton>}
          {items.length > 0 && <Menu label={`More for ${u.full_name}`} items={items} />}
        </span>
      );
    } } as Column<any>] : []),
  ];

  const inviteColumns: Column<any>[] = [
    { key: 'email', label: 'Email', render: (i) => <><span className="n-strong">{i.email}</span>{i.full_name && <span className="n-sub">{i.full_name}</span>}</> },
    { key: 'role', label: 'Their access when they join',
      sortValue: (i) => (planOf(i) ? (planner ? describePlan(planOf(i)!, planner) : roleLabels[i.perm_template] ?? i.perm_template) : null),
      render: (i) => {
        const p = planOf(i);
        return (
          <>
            <span className="n-row tight">
              {p ? <span>{planner ? describePlan(p, planner) : roleLabels[p.template] ?? 'A role'}</span>
                : <span className="n-muted">No access yet</span>}
              {i.time_card_reviewer && <Badge tone="rose">Time-card reviewer</Badge>}
            </span>
            {!p && <span className="n-sub">Someone who manages permissions sets it{planner ? ': press Access' : ''}.</span>}
          </>
        );
      } },
    { key: 'created_at', label: 'Invited', kind: 'date', render: (i) => fmtDate(i.created_at) },
    { key: 'expires_at', label: 'Expires', kind: 'date', render: (i) => fmtDate(i.expires_at) },
    { key: 'actions', label: '', noSort: true, className: 'actions', render: (i) => (
      <span className="n-btn-group">
        {planner && (
          <Button size="sm" onClick={() => setPlanning({ invite: i, plan: planOf(i) ?? emptyPlan() })}
            aria-label={`Set ${i.email}’s access`}>Access</Button>
        )}
        {mail.smtp && (
          <Button size="sm" disabled={busy} onClick={() => setConfirm({
            title: `Email the invitation to ${i.email}?`,
            body: <p>It goes from Nova&rsquo;s own address, with the link that works once, only for that address.</p>,
            confirmLabel: `Email it to ${i.email}`,
            onConfirm: async () => {
              const r = await run(() => emailInvite(i.id, window.location.origin), false);
              if (r.ok) toast(`Invitation emailed to ${i.email}.`);
            },
          })}>Email it</Button>
        )}
        <Button size="sm" disabled={busy} onClick={async () => {
          // The link is asked for when it is wanted, never sent with the list (security review C3).
          const r = await inviteLink(i.id);
          if (!r.ok) { toast(('error' in r && r.error) || 'The link could not be read.', false); return; }
          copy(r.url!);
        }}>Copy link</Button>
        <Button size="sm" variant="quiet-danger" disabled={busy} onClick={() => setConfirm({
          title: `Withdraw the invitation to ${i.email}?`, danger: true,
          body: <p>The link stops working immediately. You can issue a new one at any time.</p>,
          confirmLabel: 'Withdraw the invitation',
          onConfirm: async () => { await run(() => revokeInvite(i.id)); },
        })}>Withdraw</Button>
      </span>
    ) },
  ];

  const closeInvite = () => { setInviting(false); setMadeLink(null); setPlan(emptyPlan()); setInviteErr(null); };

  return (
    <>
      <PageHead title={title} lede={lede}
        actions={canInvite && <Button variant="primary" onClick={() => setInviting(true)}><Icon name="plus" />Invite someone</Button>} />

      {canInvite && (!mail.smtp || !mail.admin) && (
        <Alert tone="warn" title="Email is not configured">
          Invitations still work: you copy the link and send it yourself. Password resets can&rsquo;t be delivered until it is.
        </Alert>
      )}

      <Card aria-label="People">
        <Toolbar>
          <div className="n-search">
            <Icon name="search" />
            <input className="n-input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
              placeholder="Find a person" aria-label="Find a person by name or email" />
          </div>
          <Pills label="Show" value={show} onChange={setShow} items={[
            { key: 'active', label: 'Active', count: users.length - offCount },
            { key: 'off', label: 'Access removed', count: offCount },
            { key: 'all', label: 'Everyone', count: users.length },
          ]} />
        </Toolbar>
        <DataTable columns={columns} rows={shown} rowKey={(u) => u.id} stickyKey="people" caption="People"
          defaultSort={{ key: 'full_name', dir: 'asc' }}
          empty={<Empty title={users.length ? 'Nobody matches' : 'Nobody has signed up yet'}>
            {users.length ? 'Clear the search or show everyone.' : 'Invite someone to start.'}</Empty>} />
      </Card>

      {canInvite && invites.length > 0 && (
        <Card aria-labelledby="invites-h">
          <CardHead id="invites-h" title={`${invites.length} invitation${invites.length === 1 ? '' : 's'} not used yet`}
            sub="Each link works once, only for its address, and expires on its own." />
          <DataTable columns={inviteColumns} rows={invites} rowKey={(i) => i.id} stickyKey="people-invites" caption="Invitations"
            empty={<Empty title="No invitations waiting">Every invitation sent has been used, withdrawn or has expired.</Empty>} />
        </Card>
      )}

      {confirm && (
        <Confirm title={confirm.title} danger={confirm.danger} confirmLabel={confirm.confirmLabel} busy={busy}
          onClose={() => setConfirm(null)}
          onConfirm={async () => { await confirm.onConfirm(); setConfirm(null); }}>
          {confirm.body}
        </Confirm>
      )}

      {inviting && (
        <Drawer title={madeLink ? 'Send this link' : 'Invite someone'} context="People" wide={!!planner && !madeLink}
          steps={['The details', 'Send the link']} at={madeLink ? 1 : 0} onClose={closeInvite}
          note={madeLink ? 'It works once, only for that address, and expires in fourteen days.' : 'Nothing is emailed until you choose to.'}
          footer={madeLink ? <>
            <Button onClick={closeInvite}>Done</Button>
            <Button variant={mail.smtp ? 'secondary' : 'primary'} onClick={() => copy(madeLink.url)}>Copy link</Button>
            {mail.smtp && (
              <Button variant="primary" busy={busy} onClick={async () => {
                const r = await run(() => emailInvite(madeLink.id, window.location.origin), false);
                if (r.ok) { toast(`Invitation emailed to ${madeLink.email}.`); closeInvite(); }
              }}>Email it to {madeLink.email}</Button>
            )}
          </> : <>
            <Button onClick={closeInvite}>Cancel</Button>
            <Button variant="primary" type="submit" form="invite-form" busy={busy}>Create the invitation</Button>
          </>}>
          {madeLink ? (
            <div className="n-stack">
              <p>Give this link to <strong>{madeLink.email}</strong>.</p>
              <Field label="Invitation link" htmlFor="invite-link">
                <input id="invite-link" className="n-input n-tabular" readOnly value={madeLink.url} onFocus={(e) => e.currentTarget.select()} />
              </Field>
              {!mail.smtp && <Alert tone="info">Email is not configured, so send this link yourself for now.</Alert>}
            </div>
          ) : (
            <form id="invite-form" className="n-stack" noValidate onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              setInviteErr(null);
              // Said on the field in the portal's words, not the browser's bubble (ADM-01).
              if (!String(fd.get('email') ?? '').trim()) { setInviteErr({ field: 'email', error: 'Enter their email address.' }); return; }
              if (planner && !plan.template) { setInviteErr({ field: 'access', error: 'Choose the role they start from.' }); return; }
              if (planner) fd.set('access', JSON.stringify(plan));
              const r: any = await run(() => inviteUser(fd));
              if (r.ok) setMadeLink({ email: String(fd.get('email')), url: linkFor(r.token), id: r.id });
              else if (r.field) setInviteErr({ field: r.field, error: r.error });
            }}>
              <div className="n-sub">This makes a single-use link tied to that email address. You send it yourself, or have the portal email it on the next step.</div>
              <div className="n-form-grid">
                <Field label="Email" htmlFor="inv-email" error={inviteErr?.field === 'email' ? inviteErr.error : undefined}>
                  <input id="inv-email" className="n-input" type="email" name="email" required autoFocus
                    aria-invalid={inviteErr?.field === 'email' ? true : undefined}
                    onChange={() => { if (inviteErr?.field === 'email') setInviteErr(null); }} />
                </Field>
                <Field label="Their name" htmlFor="inv-name" optional hint="Fills in the sign-up form for them.">
                  <input id="inv-name" className="n-input" name="full_name" />
                </Field>
              </div>
              {planner ? (
                <>
                  <p className="n-sub n-m0">What they can see and do from the moment they join. It is applied when they accept the
                    invitation, and can be changed here until then, or on Permissions afterwards.</p>
                  {inviteErr?.field === 'access' && <Alert tone="stop">{inviteErr.error}</Alert>}
                  <InviteAccess value={plan} onChange={(p) => { setPlan(p); if (inviteErr?.field === 'access') setInviteErr(null); }}
                    planner={planner} idPrefix="inv" />
                </>
              ) : (
                <Alert tone="info" title="They will have no access until it is set">
                  Only someone who manages permissions can choose what a person sees. Once you create the invitation,
                  ask them to set it; until then the person can sign in but opens no page.
                </Alert>
              )}
            </form>
          )}
        </Drawer>
      )}

      {planning && planner && (
        <Drawer title={`${planning.invite.email}’s access`} context="Invitation not used yet" wide
          onClose={() => setPlanning(null)}
          note="Applied when they accept. Nothing changes for them until then."
          footer={<>
            <Button onClick={() => setPlanning(null)}>Cancel</Button>
            <Button variant="primary" type="submit" form="plan-form" busy={busy} disabled={!planning.plan.template}>Save their access</Button>
          </>}>
          <form id="plan-form" className="n-stack" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() => planInviteAccess(planning.invite.id, planning.plan.template, planning.plan.changes,
              planning.plan.scope, planning.plan.reviewer));
            if (r.ok) setPlanning(null);
          }}>
            {!planOf(planning.invite) && (
              <Alert tone="info">No access is planned for this invitation yet. Choose it here, or they arrive with none.</Alert>
            )}
            <InviteAccess value={planning.plan} onChange={(p) => setPlanning({ ...planning, plan: p })} planner={planner}
              idPrefix="plan" />
          </form>
        </Drawer>
      )}

      {renaming && (
        <Dialog title={`Rename ${renaming.full_name}`} onClose={() => setRenaming(null)}
          footer={<>
            <Button onClick={() => setRenaming(null)}>Cancel</Button>
            <Button variant="primary" type="submit" form="rename-form" busy={busy}>Save the name</Button>
          </>}>
          <form id="rename-form" onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const r = await run(() => renameUser(renaming.id, String(fd.get('full_name'))));
            if (r.ok) setRenaming(null);
          }}>
            <Field label="Full name" htmlFor="rename-name" hint="This is the name shown against every change they make.">
              <input id="rename-name" className="n-input" name="full_name" defaultValue={renaming.full_name} required autoFocus />
            </Field>
          </form>
        </Dialog>
      )}
    </>
  );
}
