'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useRun } from '@/lib/useRun';
import { PAGE_BY_KEY, PART_BY_KEY, PAY, PAY_LABEL, PAY_WHAT } from '@/lib/permissions/pages';
import { rank, resolveAll, type Resolved } from '@/lib/permissions/resolve';
import { deleteRole, peopleOnRole, saveRole } from '@/lib/permission-actions';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, Confirm, Dialog, Drawer, Empty, Field, Levels, Menu, RegList,
  SaveBar, SettingRow, type RegItem,
} from '@/components/ui';
import AccessEditor from '../permissions/AccessEditor';
import AccessSwitches from '../permissions/AccessSwitches';
import { ReviewList, useLeaveGuard, usePhone } from '../permissions/PermissionEditor';
import { deltaOf, grantsOf, opensLine, optionsFor, summarise, type Grant } from '../permissions/perm-view';

type Role = { key: string; label: string; description: string | null; all_access: boolean; is_system: boolean };
type Who = { id: string; full_name: string; perm_template: string | null; active: boolean };

/** A role's levels from its settings alone: what someone on it with no differences has. */
const levelsOf = (all: boolean, g: Record<string, string>): Resolved =>
  resolveAll({ all_access: all }, new Map(Object.entries(g)), new Map());

const same = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);

/**
 * The roles beside the one being changed: its name, what it is for, Pay and rates, and every page with
 * its parts and actions. A role stores only what it gives: a page it leaves out is None, a part it
 * leaves out follows its page, an action it leaves out is not allowed. Saving lists the people on it
 * first, because editing a role changes everyone on it (owner, answer 2).
 */
export default function RolesEditor({ roles, grants, people, selectedKey }: {
  roles: Role[]; grants: Grant[]; people: Who[]; selectedKey: string | null;
}) {
  const router = useRouter();
  const { run, busy } = useRun();
  const phone = usePhone();
  const role = roles.find((r) => r.key === selectedKey) ?? null;
  const saved = useMemo(() => (role ? grantsOf(grants, role.key) : {}), [grants, role]);

  const [draft, setDraft] = useState<Record<string, string>>(saved);
  const [label, setLabel] = useState(role?.label ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [adding, setAdding] = useState<null | { from: string }>(null);
  const [deleting, setDeleting] = useState(false);
  const [review, setReview] = useState<null | { names: string[] }>(null);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  // Another role, or a fresh load after saving, starts clean.
  useEffect(() => { setDraft(saved); setLabel(role?.label ?? ''); setDescription(role?.description ?? ''); setReview(null); },
    [saved, role]);

  const on = (key: string) => people.filter((p) => p.perm_template === key);
  const nameChanged = !!role && (label.trim() !== role.label || (description.trim() || null) !== (role.description || null));
  const levelsChanged = !!role && !same(draft, saved);
  const dirty = nameChanged || levelsChanged;
  useLeaveGuard(dirty, setLeaveTo);

  const before = useMemo(() => levelsOf(!!role?.all_access, saved), [role, saved]);
  const after = useMemo(() => levelsOf(!!role?.all_access, draft), [role, draft]);
  const delta = useMemo(() => deltaOf(before, after), [before, after]);

  /** Sets one key on the role, storing only what differs from what the role would give without it. */
  const pick = (key: string, level: string) => setDraft((d) => {
    const g = { ...d };
    const x = PART_BY_KEY.get(key);
    if (key === PAY || x?.kind === 'action' || PAGE_BY_KEY.has(key)) {
      if (level === 'none') delete g[key]; else g[key] = level;
    } else if (x) {
      const follows = x.defaultOff ? 'none' : g[x.page] ?? 'none';
      if (level === follows) delete g[key]; else g[key] = level;
    }
    // A page lowered below a part the role sets takes the part down with it: never above its page.
    const pg = PAGE_BY_KEY.get(key);
    if (pg) for (const p of pg.parts) {
      if (p.kind !== 'part' || !(p.key in g) || rank(g[p.key]) <= rank(level)) continue;
      if (p.defaultOff && level !== 'none') g[p.key] = level; else delete g[p.key];
    }
    return g;
  });

  const startSave = async () => {
    if (!role) return;
    const r = await peopleOnRole(role.key);
    if (!r.ok) { await run(async () => r); return; }
    setReview({ names: r.people.map((p) => p.name + (p.active ? '' : ' (access removed)')) });
  };
  const save = async () => {
    if (!role) return;
    const r = await run(() => saveRole(role.key, label, description, role.all_access ? {} : draft));
    if (r.ok) setReview(null);
  };

  const items: RegItem[] = roles.map((r) => {
    const n = on(r.key).length;
    return {
      id: r.key, href: `/users/roles?r=${r.key}`, a: r.label, b: r.is_system ? 'Built-in' : undefined,
      c: r.all_access ? 'Everything' : opensLine(levelsOf(false, grantsOf(grants, r.key))),
      d: `${n} ${n === 1 ? 'person' : 'people'}`, text: `${r.label} ${r.description ?? ''}`,
    };
  });
  const readOnly = phone || busy;
  const count = role ? on(role.key).length : 0;

  return (
    <div className="n-beside">
      <RegList title="Roles" items={items} currentId={role?.key ?? ''} stickyKey="perm-roles" label="Roles"
        newAction={!phone && <Button size="sm" onClick={() => setAdding({ from: '' })}>Add a role</Button>} />

      <div className="n-stack loose">
        <div className="n-narrow-only">
          <Field label="Role" htmlFor="role-pick">
            <select id="role-pick" className="n-select" value={role?.key ?? ''}
              onChange={(e) => { const href = `/users/roles?r=${e.target.value}`; if (dirty) setLeaveTo(href); else router.push(href); }}>
              {roles.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
          </Field>
        </div>

        {phone && <Alert tone="info">This page is view only on a phone. Change roles at a desk, where you can review them first.</Alert>}

        {!role ? (
          <Card><Empty title="No roles yet" action={<Button onClick={() => setAdding({ from: '' })}>Add a role</Button>}>
            A role is a set of pages, parts and actions people start from.</Empty></Card>
        ) : (
          <>
            <Card aria-label={`The ${role.label} role`}>
              <CardHead
                title={<>{role.label} {role.is_system && <Badge>Built-in</Badge>}</>}
                sub={`${count} ${count === 1 ? 'person is' : 'people are'} on this role`}
                actions={!phone && <Menu label={`More for ${role.label}`} items={[
                  { label: 'Copy as a new role…', onSelect: () => setAdding({ from: role.key }), disabled: busy },
                  ...(!role.is_system ? ['divider' as const,
                    { label: 'Delete this role…', danger: true, onSelect: () => setDeleting(true), disabled: busy }] : []),
                ]} />} />
              <CardBody>
                <div className="n-form-grid">
                  <Field label="Name" htmlFor="role-label">
                    <input id="role-label" className="n-input" value={label} disabled={readOnly} onChange={(e) => setLabel(e.target.value)} />
                  </Field>
                  <Field label="What it is for" htmlFor="role-desc" optional hint="One line, shown when someone chooses a role.">
                    <input id="role-desc" className="n-input" value={description} disabled={readOnly}
                      onChange={(e) => setDescription(e.target.value)} />
                  </Field>
                </div>
              </CardBody>
              {role.is_system && (
                <CardBody><span className="n-sub">A built-in role can be renamed and changed, never deleted.</span></CardBody>
              )}
            </Card>

            {role.all_access ? (
              <Card>
                <CardHead title="Everything, including pages added later" />
                <CardBody>
                  <p className="n-m0 n-measure">{role.label} opens every page at Edit, with every part and action and {PAY_LABEL},
                    and any page added to the portal later, so the people who run it can never be locked out of something new.
                    It isn&rsquo;t set page by page. To give someone less, move them to another role, or give them their own
                    differences on Permissions.</p>
                </CardBody>
              </Card>
            ) : (
              <>
                <Card aria-labelledby="role-switches-h">
                  <CardHead id="role-switches-h" title="Switches" sub={<>Opens: {opensLine(after)}. A module switch sets that module’s actions together;
                    each can still be fine-tuned under its page.</>} />
                  <CardBody>
                    <AccessSwitches levels={after} pick={(cs) => cs.forEach(([k, l]) => pick(k, l))} readOnly={readOnly} />
                  </CardBody>
                </Card>
                <AccessEditor idPrefix="role" resetKey={role.key} title="Pages on this role"
                  sub="Each page is None, View or Edit, and its parts follow it. Fine-tune a page only to set a part lower or allow an action: an action is off unless the role allows it."
                  levels={after} isSet={(k) => PART_BY_KEY.get(k)?.kind === 'part' && k in draft} pick={pick} readOnly={readOnly} />
              </>
            )}

            {dirty && (
              <SaveBar title={`Changes to ${role.label} not saved yet`}
                line={[nameChanged ? 'Name or description' : '', levelsChanged ? summarise(delta) : ''].filter(Boolean).join('. ')}
                actions={<>
                  <Button disabled={busy} onClick={() => { setDraft(saved); setLabel(role.label); setDescription(role.description ?? ''); }}>Discard</Button>
                  <Button variant="primary" busy={busy} disabled={phone || !label.trim()} onClick={startSave}>Review and save</Button>
                </>} />
            )}
          </>
        )}
      </div>

      {review && role && (
        <Drawer title={`Save ${label.trim() || role.label}`} context="Roles" steps={['Make changes', 'Review and save']} at={1}
          onClose={() => setReview(null)}
          note="It takes effect for everyone on the role the next time they open a page."
          footer={<>
            <Button onClick={() => setReview(null)} disabled={busy}>Keep editing</Button>
            <Button variant="primary" onClick={save} busy={busy}>
              {review.names.length ? `Save for ${review.names.length} ${review.names.length === 1 ? 'person' : 'people'}` : 'Save the role'}
            </Button>
          </>}>
          <div className="n-stack">
            {review.names.length > 0 ? (
              <Alert tone="warn" title={`This changes access for ${review.names.length} ${review.names.length === 1 ? 'person' : 'people'}`}>
                {review.names.join(', ')}. Their own differences from the role stay as they are.
              </Alert>
            ) : <Alert tone="info">Nobody is on this role yet, so this changes nobody&rsquo;s access today.</Alert>}
            <ReviewList delta={delta} who="people on it"
              heads={[
                label.trim() !== role.label ? { label: 'Name', value: <>{role.label} → <strong>{label.trim()}</strong></> } : null,
                (description.trim() || null) !== (role.description || null)
                  ? { label: 'What it is for', value: description.trim() || 'No description' } : null,
              ]} />
          </div>
        </Drawer>
      )}

      {adding && (
        <AddRole roles={roles} from={adding.from} busy={busy} onClose={() => setAdding(null)}
          onAdd={async (name, desc, from) => {
            const src = roles.find((r) => r.key === from);
            // A copy of Administrator can't carry "everything": it becomes every page at Edit with Pay and rates.
            const g = !src ? {} : src.all_access ? fullGrants() : grantsOf(grants, src.key);
            const r = await run(() => saveRole(null, name, desc, g));
            if (r.ok && (r as any).key) { setAdding(null); router.push(`/users/roles?r=${(r as any).key}`); }
          }} />
      )}

      {deleting && role && (
        <DeleteRole role={role} roles={roles} people={on(role.key).length} busy={busy} onClose={() => setDeleting(false)}
          onDelete={async (moveTo) => {
            const r = await run(() => deleteRole(role.key, moveTo));
            if (r.ok) { setDeleting(false); router.push('/users/roles'); }
          }} />
      )}

      {leaveTo && (
        <Confirm title="Leave without saving?" danger confirmLabel="Discard and leave" onClose={() => setLeaveTo(null)}
          onConfirm={() => { const to = leaveTo; setDraft(saved); setLeaveTo(null); router.push(to); }}>
          <p>The changes to {role?.label} will be thrown away.</p>
        </Confirm>
      )}
    </div>
  );
}

/** Every page at Edit, every action allowed, and Pay and rates: what Administrator gives today, as settings. */
function fullGrants(): Record<string, string> {
  const g: Record<string, string> = { [PAY]: 'allow' };
  for (const [k] of PAGE_BY_KEY) g[k] = 'edit';
  for (const [k, x] of PART_BY_KEY) {
    if (x.kind === 'action') g[k] = 'allow';
    else if (x.defaultOff) g[k] = 'edit';
  }
  return g;
}

/** A new role: empty, or a copy of another. */
function AddRole({ roles, from, busy, onClose, onAdd }: {
  roles: Role[]; from: string; busy: boolean; onClose: () => void; onAdd: (label: string, description: string, from: string) => void;
}) {
  const src = roles.find((r) => r.key === from);
  const [label, setLabel] = useState(src ? `${src.label} (copy)` : '');
  const [description, setDescription] = useState(src?.description ?? '');
  const [start, setStart] = useState(from);
  return (
    <Dialog title="Add a role" onClose={onClose}
      footer={<>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" form="add-role" busy={busy} disabled={!label.trim()}>Add the role</Button>
      </>}>
      <form id="add-role" className="n-stack" onSubmit={(e) => { e.preventDefault(); if (label.trim()) onAdd(label, description, start); }}>
        <Field label="Name" htmlFor="add-role-name">
          <input id="add-role-name" className="n-input" value={label} onChange={(e) => setLabel(e.target.value)} autoFocus />
        </Field>
        <Field label="What it is for" htmlFor="add-role-desc" optional hint="One line, shown when someone chooses a role.">
          <input id="add-role-desc" className="n-input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Starts as" htmlFor="add-role-from"
          hint={start ? 'Every setting is copied; change any of them once it is added. Nobody is moved onto it.'
            : 'Opens nothing until you give it pages. Nobody is moved onto it.'}>
          <select id="add-role-from" className="n-select" value={start} onChange={(e) => setStart(e.target.value)}>
            <option value="">Empty</option>
            {roles.map((r) => <option key={r.key} value={r.key}>A copy of {r.label}</option>)}
          </select>
        </Field>
      </form>
    </Dialog>
  );
}

/** Deleting a role made here; anyone on it moves to another role first. */
function DeleteRole({ role, roles, people, busy, onClose, onDelete }: {
  role: Role; roles: Role[]; people: number; busy: boolean; onClose: () => void; onDelete: (moveTo: string | null) => void;
}) {
  const others = roles.filter((r) => r.key !== role.key);
  const [moveTo, setMoveTo] = useState(people ? (others.find((r) => r.key === 'no_access')?.key ?? '') : '');
  return (
    <Dialog title={`Delete ${role.label}?`} onClose={onClose}
      footer={<>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="danger" busy={busy} disabled={people > 0 && !moveTo} onClick={() => onDelete(moveTo || null)}>
          {people ? `Move ${people} ${people === 1 ? 'person' : 'people'} and delete` : 'Delete the role'}
        </Button>
      </>}>
      <div className="n-stack">
        {people > 0 ? (
          <>
            <p className="n-m0">{people} {people === 1 ? 'person is' : 'people are'} on {role.label}. Choose the role they move to;
              their own differences stay. Invitations not used yet that plan {role.label} move too.</p>
            <Field label="Move them to" htmlFor="del-move">
              <select id="del-move" className="n-select" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                <option value="" disabled>Choose a role</option>
                {others.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
              </select>
            </Field>
          </>
        ) : <p className="n-m0">Nobody is on {role.label}. It is removed for good; invitations not used yet that plan it arrive with no role.</p>}
      </div>
    </Dialog>
  );
}
