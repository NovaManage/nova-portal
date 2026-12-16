'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useRun } from '@/lib/useRun';
import { PAGE_BY_KEY } from '@/lib/permissions/pages';
import { rank, SETTABLE_KEYS } from '@/lib/permissions/resolve';
import { applyDraft, saveRoleFromPerson, type ScopeItem } from '@/lib/permission-actions';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, Confirm, DL, Dialog, Drawer, Empty, Field, Menu, RegList,
  SaveBar, SettingRow, Tabs, TextButton, Timeline, fmtDate, fmtDateTime, fmtTime, useSticky, type RegItem,
} from '@/components/ui';
import PropertyScope, { describeScope, type ScopeChoices } from './PropertyScope';
import AccessEditor from './AccessEditor';
import AccessSwitches from './AccessSwitches';
import {
  JOB_LABEL, SHOWN, deltaOf, keyLabel, levelWord, levelsFor, opensLine, summarise,
  type Audit, type Delta, type Grant, type Job, type Override, type Person, type ScopeRow, type Template,
} from './perm-view';

/** A pending change: a level, or null for "back to the role". The property limit is null while
    untouched ([] means every property); the reviewer switch is null while untouched. */
type Draft = { template: string | null; set: Map<string, string | null>; scope: ScopeItem[] | null; reviewer: boolean | null };
const CLEAN: Draft = { template: null, set: new Map(), scope: null, reviewer: null };

export { REVIEWER_LINE } from './AccessSwitches';

/** Phones get a view-only page: one mis-tap here changes who sees payroll. */
export function usePhone() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(max-width: 760px)');
    const on = () => setPhone(m.matches);
    on(); m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}

/**
 * While a draft is open, leaving the page (a link anywhere, or closing the tab) asks first: `ask`
 * receives where the link was going, for a Confirm that discards and goes.
 */
export function useLeaveGuard(dirty: boolean, ask: (to: string) => void) {
  useEffect(() => {
    if (!dirty) return;
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.closest('[data-n-dialog]')) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname + url.search === window.location.pathname + window.location.search) return;
      e.preventDefault(); e.stopPropagation();
      ask(url.pathname + url.search);
    };
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    document.addEventListener('click', click, true);
    window.addEventListener('beforeunload', unload);
    return () => { document.removeEventListener('click', click, true); window.removeEventListener('beforeunload', unload); };
  }, [dirty, ask]);
}

/**
 * One person's access, beside the list of people: their role and a summary (what it opens, their
 * properties, whether they manage permissions, the jobs they hold) at the head, then one section at a
 * time in tabs: Pages (each module folded to one line, opened to set its pages), Switches (Pay and rates,
 * tenant identity, the time-card reviewer, the module switches), Properties (their property limit), where
 * they differ from the role, and History. Where they differ from their role it says so, with the way back.
 * Changes are a draft across every section until reviewed and applied, from the bar at the foot.
 */
export default function PermissionEditor({ meId, people, selectedId, templates, grants, overrides, recent,
  scopes, scopeChoices, jobs }: {
  meId: string; people: Person[]; selectedId: string | null; templates: Template[];
  grants: Grant[]; overrides: Override[]; recent: Audit[];
  scopes: ScopeRow[]; scopeChoices: ScopeChoices; jobs: Job[];
}) {
  const router = useRouter();
  const { run, busy } = useRun();
  const phone = usePhone();
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [saveAs, setSaveAs] = useState(false);
  const [draft, setDraft] = useState<Draft>(CLEAN);
  // "Only some properties" picked with nothing ticked yet: can't be applied.
  const [scopeEmpty, setScopeEmpty] = useState(false);
  // Which section of their access shows; kept while moving from person to person, so the next one opens on the same.
  const [section, setSection] = useSticky<'pages' | 'switches' | 'properties' | 'differs' | 'history'>('perm.section', 'pages');

  const person = people.find((x) => x.id === selectedId) ?? null;
  // A new person (or a fresh load after applying) starts with a clean draft.
  useEffect(() => { setDraft(CLEAN); setScopeEmpty(false); setReviewing(false); }, [selectedId, overrides, scopes, people]);

  const savedScope = useMemo<ScopeItem[]>(() => scopes.filter((x) => x.profile_id === person?.id)
    .map((x) => ({ kind: x.kind, ref: x.ref })), [scopes, person?.id]);
  const draftScope = draft.scope ?? savedScope;
  const scopeKey = (xs: ScopeItem[]) => xs.map((x) => `${x.kind}:${x.ref}`).sort().join(',');
  const scopeChanged = draft.scope !== null && scopeKey(draft.scope) !== scopeKey(savedScope);
  const limited = draftScope.length > 0 || scopeEmpty;

  const savedReviewer = !!person?.time_card_reviewer;
  const draftReviewer = draft.reviewer ?? savedReviewer;
  const reviewerChanged = draft.reviewer !== null && draft.reviewer !== savedReviewer;

  // Only pages, parts, actions and Pay and rates are anyone's own settings now; anything older is worked out.
  const ownSaved = useMemo(() => new Map(overrides.filter((o) => o.profile_id === person?.id && SHOWN.has(o.perm_key))
    .map((o) => [o.perm_key, o.level])), [overrides, person?.id]);

  const savedTpl = person?.perm_template ?? null;
  const draftTpl = draft.template ?? savedTpl;
  const tplChange = draft.template && draft.template !== savedTpl ? draft.template : null;
  const ownDraft = useMemo(() => {
    const m = new Map(ownSaved);
    for (const [k, l] of draft.set) { if (l === null) m.delete(k); else m.set(k, l); }
    return m;
  }, [ownSaved, draft]);

  const before = useMemo(() => levelsFor(templates, grants, savedTpl, ownSaved), [savedTpl, ownSaved, templates, grants]);
  const after = useMemo(() => levelsFor(templates, grants, draftTpl, ownDraft), [draftTpl, ownDraft, templates, grants]);
  /** What the role alone gives, ignoring this person's own settings. */
  const roleOnly = useMemo(() => levelsFor(templates, grants, draftTpl, new Map()), [draftTpl, templates, grants]);
  const delta = useMemo(() => deltaOf(before, after), [before, after]);

  const pending = draft.set.size + (tplChange ? 1 : 0) + (scopeChanged ? 1 : 0) + (reviewerChanged ? 1 : 0);

  useLeaveGuard(pending > 0, setLeaveTo);

  /** Records one key in the draft: null for "back to the role", undone entirely when it is what is saved. */
  const put = (set: Map<string, string | null>, key: string, want: string | null) => {
    if (want === (ownSaved.get(key) ?? null)) set.delete(key); else set.set(key, want);
  };

  /** Pick a level. Picking what the role already gives clears the person's own setting. */
  const pick = (key: string, level: string) => {
    setDraft((d) => {
      const set = new Map(d.set);
      const own = new Map(ownSaved);
      for (const [k, l] of d.set) { if (l === null) own.delete(k); else own.set(k, l); }
      own.delete(key);
      const fromRole = levelsFor(templates, grants, d.template ?? savedTpl, own)[key]?.level ?? 'none';
      put(set, key, level === fromRole ? null : level);
      // A page lowered below a part of their own takes that part back to the role, so no part is
      // ever saved above its page (the database refuses one).
      const pg = PAGE_BY_KEY.get(key);
      if (pg) for (const x of pg.parts) {
        if (x.kind === 'part' && own.has(x.key) && rank(own.get(x.key)) > rank(level)) put(set, x.key, null);
      }
      return { ...d, set };
    });
  };
  const back = (key: string) => setDraft((d) => { const set = new Map(d.set); put(set, key, null); return { ...d, set }; });
  const backAll = () => setDraft((d) => {
    const set = new Map(d.set);
    for (const k of new Set([...ownSaved.keys(), ...d.set.keys()])) put(set, k, null);
    return { ...d, set };
  });
  const discard = () => { setDraft(CLEAN); setScopeEmpty(false); };

  const apply = async () => {
    if (!person) return;
    const r = await run(() => applyDraft(person.id, tplChange, Object.fromEntries(draft.set),
      scopeChanged ? draftScope : null, reviewerChanged ? draftReviewer : null));
    if (r.ok) setReviewing(false);
  };

  const readOnly = phone || busy;
  const nameOf = (id: string | null) => people.find((x) => x.id === id)?.full_name ?? 'someone no longer listed';
  const tplLabel = (k: string | null) => templates.find((t) => t.key === k)?.label;
  const roleName = tplLabel(draftTpl) ?? 'No role';
  const role = templates.find((t) => t.key === draftTpl);

  /* One line of a person's access history, in words. The log stores keys and ids (a job's holder
     is a person's id or an outside email); each kind is said here instead. */
  const holder = (v: string | null) => !v ? 'nobody' : people.find((x) => x.id === v)?.full_name ?? (v.includes('@') ? v : 'someone no longer listed');
  const historyLine = (r: Audit): React.ReactNode => {
    if (r.what === 'template') return <>Role {r.before ? `${tplLabel(r.before) ?? 'a deleted role'} → ` : 'set to '}{tplLabel(r.after) ?? 'a deleted role'}</>;
    if (r.what === 'reviewer') return <>Time-card reviewer turned {r.after === 'on' ? 'on' : 'off'}</>;
    if (r.what === 'job') return <>{JOB_LABEL[r.perm_key ?? ''] ?? 'A job'}: {r.after ? `given to ${holder(r.after)}` : 'set back to nobody'}</>;
    if (r.what === 'scope') return <>Properties: {r.after === 'all' || !r.after ? 'all properties' : 'only some properties'}</>;
    const key = r.perm_key ?? '';
    const name = SHOWN.has(key) ? keyLabel(key) : 'A setting from before pages and parts';
    return <>{name}: {r.what === 'override_cleared' || r.after === null ? 'back to the role'
      : `${r.before ? levelWord(key, r.before) : 'the role'} → ${levelWord(key, r.after)}`}</>;
  };

  const items: RegItem[] = people.map((x) => {
    const n = overrides.filter((o) => o.profile_id === x.id && SHOWN.has(o.perm_key)).length;
    const lim = scopes.some((sc) => sc.profile_id === x.id);
    return {
      id: x.id, href: `/users/permissions?p=${x.id}`,
      a: x.full_name, b: x.id === meId ? 'You' : undefined,
      c: [tplLabel(x.perm_template) ?? 'No role', x.time_card_reviewer && 'Time-card reviewer', lim && 'Some properties']
        .filter(Boolean).join(' · '),
      d: n > 0 ? `${n} difference${n === 1 ? '' : 's'}` : undefined,
      text: `${x.full_name} ${x.email}`, group: x.active ? 'active' : 'off',
    };
  });
  const offCount = people.filter((x) => !x.active).length;
  const ch = <Badge tone="warn">Changed</Badge>;
  const manages = after['admin.permissions']?.level === 'edit';
  const held = person ? jobs.filter((j) => j.profile_id === person.id).map((j) => JOB_LABEL[j.job_key] ?? 'A job') : [];

  return (
    <div className="n-beside">
      <RegList title="People" items={items} currentId={person?.id ?? ''} stickyKey="perm-people" label="People"
        pills={offCount ? [{ key: 'active', label: 'Active' }, { key: 'off', label: 'Access removed' }] : undefined} />

      <div className="n-stack loose">
        <div className="n-narrow-only">
          <Field label="Person" htmlFor="perm-person">
            <select id="perm-person" className="n-select" value={person?.id ?? ''}
              onChange={(e) => { const href = `/users/permissions?p=${e.target.value}`; if (pending) setLeaveTo(href); else router.push(href); }}>
              {people.map((x) => <option key={x.id} value={x.id}>{x.full_name}{x.active ? '' : ' (access removed)'}</option>)}
            </select>
          </Field>
        </div>

        {phone && <Alert tone="info">This page is view only on a phone. Make changes at a desk, where you can review them first.</Alert>}

        {!person ? (
          <Card><Empty title="Nobody to show yet">Invite someone from People, then set what they can see and do here.</Empty></Card>
        ) : (
          <>
            <Card aria-label={`Access for ${person.full_name}`}>
              <CardHead
                title={<>{person.full_name} {person.id === meId && <Badge>You</Badge>} {!person.active && <Badge>Access removed</Badge>}</>}
                sub={person.email}
                actions={!phone && <Menu label={`More for ${person.full_name}`} items={[
                  { label: 'Save as a new role…', onSelect: () => setSaveAs(true), disabled: busy },
                ]} />} />
              <CardBody>
                <SettingRow title={<>Role {tplChange && ch}</>}
                  hint={role?.all_access ? 'Everything, including pages added later.' : role?.description ?? 'Choose the role closest to their job.'}
                  meta={ownDraft.size > 0 && <Badge tone="warn">{ownDraft.size} difference{ownDraft.size === 1 ? '' : 's'} from {roleName}</Badge>}
                  control={
                    <select id="perm-tpl" className="n-select" aria-label="Role" value={draftTpl ?? ''} disabled={readOnly}
                      onChange={(e) => setDraft((d) => ({ ...d, template: e.target.value === savedTpl ? null : e.target.value }))}>
                      {!draftTpl && <option value="">Choose a role</option>}
                      {templates.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                    </select>
                  } />
              </CardBody>
              <CardBody>
                <DL items={[
                  { label: 'Opens', value: opensLine(after) },
                  { label: 'Properties', value: <>{scopeEmpty && !draftScope.length ? 'Only some (none chosen yet)' : describeScope(draftScope, scopeChoices)}
                    {scopeChanged && <> {ch}</>}</> },
                  { label: 'Manages permissions', value: manages
                    ? 'Yes: Edit on Permissions and roles, so they can change anyone’s access and the roles.' : 'No' },
                  { label: 'Jobs', value: <>{held.length ? held.join(', ') : 'None'} · <Link href="/users/permissions?tab=jobs">Jobs</Link></> },
                ]} />
              </CardBody>
            </Card>

            {/* One section at a time instead of one long page (owner, Dec 16 2026: "not have to scroll so
                much"). Every section stays on the page while hidden, so a module opened or a search typed
                is still there on coming back, and the draft spans them all. */}
            <Tabs label={`Access for ${person.full_name}`} idPrefix="perm-sec" value={section} onChange={setSection}
              items={[
                { key: 'pages', label: 'Pages' },
                { key: 'switches', label: <>Switches {reviewerChanged && ch}</> },
                { key: 'properties', label: <>Properties {scopeChanged && ch}</> },
                { key: 'differs', label: 'Differences from the role', count: ownDraft.size || null },
                { key: 'history', label: 'History' },
              ]} />

            <div role="tabpanel" id="perm-sec-panel-pages" aria-labelledby="perm-sec-pages" hidden={section !== 'pages'}>
              <AccessEditor idPrefix="perm" resetKey={person.id} title="Pages they can open"
                sub={<>Open a module to set its pages, or set every page in it at once. Each page is None, View or Edit, and its
                  parts follow it; fine-tune a page only to set a part lower or allow an action. Roles are set
                  on <Link href="/users/roles">Roles</Link>.</>}
                levels={after} roleLevels={roleOnly} roleLabel={roleName} differs={(k) => ownDraft.has(k)}
                pick={pick} pickMany={(cs) => cs.forEach(([k, l]) => pick(k, l))} back={back} readOnly={readOnly} limited={limited} />
            </div>

            <div role="tabpanel" id="perm-sec-panel-switches" aria-labelledby="perm-sec-switches" hidden={section !== 'switches'}>
              <Card aria-labelledby="perm-switches-h">
                <CardHead id="perm-switches-h" title="Switches"
                  sub="The settings most often changed. A module switch sets that module’s actions together; each can still be fine-tuned under its page." />
                <CardBody>
                  <AccessSwitches levels={after} roleLevels={roleOnly} roleLabel={roleName} differs={(k) => ownDraft.has(k)}
                    pick={(cs) => cs.forEach(([k, l]) => pick(k, l))} back={(ks) => ks.forEach(back)} readOnly={readOnly}
                    reviewer={{ on: draftReviewer, changed: reviewerChanged,
                      onChange: (v) => setDraft((d) => ({ ...d, reviewer: v === savedReviewer ? null : v })) }} />
                </CardBody>
              </Card>
            </div>

            <div role="tabpanel" id="perm-sec-panel-properties" aria-labelledby="perm-sec-properties" hidden={section !== 'properties'}>
              <PropertyScope key={person.id} value={draftScope} saved={savedScope} choices={scopeChoices} readOnly={readOnly}
                onChange={(next, lim) => {
                  setScopeEmpty(lim && next.length === 0);
                  setDraft((d) => ({ ...d, scope: next }));
                }} />
            </div>

            <div role="tabpanel" id="perm-sec-panel-differs" aria-labelledby="perm-sec-differs" hidden={section !== 'differs'}>
              <Card aria-labelledby="perm-diff-h">
                <CardHead id="perm-diff-h" title={ownDraft.size ? `Where ${person.full_name} differs from ${roleName}` : `Same as ${roleName}`}
                  sub={ownDraft.size ? 'Everything else comes from the role, and changes when the role does.'
                    : 'Everything comes from the role, and changes when the role does.'}
                  actions={ownDraft.size > 0 && <Button onClick={backAll} disabled={readOnly}>Everything back to the role</Button>} />
                {ownDraft.size > 0 && (
                  <CardBody>
                    {[...ownDraft.keys()].sort((a, b) => SETTABLE_KEYS.indexOf(a) - SETTABLE_KEYS.indexOf(b)).map((k) => (
                      <SettingRow key={k} sub title={keyLabel(k)} hint={`${roleName} gives ${levelWord(k, roleOnly[k]?.level)}.`}
                        control={<>
                          <TextButton disabled={readOnly} onClick={() => back(k)} aria-label={`${keyLabel(k)}: back to the role`}>Back to the role</TextButton>
                          <Badge tone="warn">{levelWord(k, after[k]?.level)}</Badge>
                        </>} />
                    ))}
                  </CardBody>
                )}
              </Card>
            </div>

            <div role="tabpanel" id="perm-sec-panel-history" aria-labelledby="perm-sec-history" hidden={section !== 'history'}>
              <Card>
                <CardHead title="Recent changes" sub="The last eight changes to this person’s access, newest first." />
                <CardBody>
                  {recent.length ? (
                    <Timeline items={recent.map((r) => ({
                      when: when(r.at),
                      what: historyLine(r),
                      who: `By ${r.actor ? nameOf(r.actor) : 'the move to pages and roles'}`,
                    }))} />
                  ) : <span className="n-sub">No changes recorded for this person yet.</span>}
                </CardBody>
              </Card>
            </div>

            {(pending > 0 || scopeEmpty) && (
              <SaveBar
                title={pending > 0 ? `${pending} change${pending === 1 ? '' : 's'} for ${person.full_name} not applied yet`
                  : `Choose which properties ${person.full_name} sees`}
                line={scopeEmpty ? 'Under Properties, choose at least one property, portfolio, group or location, or choose All properties.'
                  : [delta.length || (!scopeChanged && !reviewerChanged) ? summarise(delta) : '',
                    reviewerChanged ? `Time-card reviewer ${draftReviewer ? 'on' : 'off'}` : '',
                    scopeChanged ? `Properties: ${describeScope(draftScope, scopeChoices)}` : ''].filter(Boolean).join('. ')}
                actions={<>
                  <Button onClick={discard} disabled={busy}>Discard</Button>
                  <Button variant="primary" onClick={() => setReviewing(true)} disabled={busy || phone || scopeEmpty}>Review and apply</Button>
                </>} />
            )}
          </>
        )}
      </div>

      {reviewing && person && (
        <Drawer title={`Apply ${pending} change${pending === 1 ? '' : 's'} for ${person.full_name}`} context="Permissions"
          steps={['Make changes', 'Review and apply']} at={1}
          onClose={() => setReviewing(false)}
          note="They take effect the next time this person opens a page."
          footer={<>
            <Button onClick={() => setReviewing(false)} disabled={busy}>Keep editing</Button>
            <Button variant="primary" onClick={apply} busy={busy}>Apply {pending} change{pending === 1 ? '' : 's'}</Button>
          </>}>
          <ReviewList delta={delta}
            heads={[
              tplChange ? { label: 'Role', value: <>{tplLabel(savedTpl) ?? 'No role'} → <strong>{tplLabel(tplChange)}</strong></> } : null,
              reviewerChanged ? { label: 'Time-card reviewer', value: <>{savedReviewer ? 'On' : 'Off'} → <strong>{draftReviewer ? 'On' : 'Off'}</strong></> } : null,
              scopeChanged ? { label: 'Properties', value: <>{describeScope(savedScope, scopeChoices)} → <strong>{describeScope(draftScope, scopeChoices)}</strong></> } : null,
            ]}
            backToRole={[...draft.set].filter(([, v]) => v === null).length} />
        </Drawer>
      )}

      {saveAs && person && (
        <SaveAsRole person={person} pending={pending} busy={busy} onClose={() => setSaveAs(false)}
          onSave={async (label, description) => {
            const r = await run(() => saveRoleFromPerson(person.id, label, description));
            if (r.ok) setSaveAs(false);
          }} />
      )}

      {leaveTo && (
        <Confirm title="Leave without applying?" danger confirmLabel="Discard and leave"
          onClose={() => setLeaveTo(null)}
          onConfirm={() => { const to = leaveTo; discard(); setLeaveTo(null); router.push(to); }}>
          <p>{pending} change{pending === 1 ? '' : 's'} for {person?.full_name} will be thrown away.</p>
        </Confirm>
      )}
    </div>
  );
}

/** Every change in words, gains first, as it will be after applying. Shared with Roles. */
export function ReviewList({ delta, heads = [], backToRole = 0, who = 'they' }: {
  delta: Delta[]; heads?: Array<{ label: React.ReactNode; value: React.ReactNode } | null>; backToRole?: number; who?: string;
}) {
  const gains = delta.filter((d) => d.up), losses = delta.filter((d) => !d.up);
  const list = (xs: Delta[]) => (
    <DL items={xs.map((d) => ({ label: keyLabel(d.key), value: `${levelWord(d.key, d.from)} → ${levelWord(d.key, d.to)}` }))} />
  );
  const shownHeads = heads.filter(Boolean);
  return (
    <div className="n-stack">
      {shownHeads.length > 0 && <DL items={shownHeads} />}
      {!delta.length && <p>These changes don&rsquo;t alter which pages, parts or actions {who} have.</p>}
      {gains.length > 0 && <section className="n-stack tight"><h3 className="n-h3">Gains {gains.length}</h3>{list(gains)}</section>}
      {losses.length > 0 && <section className="n-stack tight"><h3 className="n-h3">Loses {losses.length}</h3>{list(losses)}</section>}
      {backToRole > 0 && <div className="n-sub">{backToRole} setting{backToRole === 1 ? '' : 's'} go{backToRole === 1 ? 'es' : ''} back to the role.</div>}
      <div className="n-sub">Parts not listed follow their page. Nothing changes until you apply.</div>
    </div>
  );
}

/** A person's saved settings become a new role, and they move onto it. */
function SaveAsRole({ person, pending, busy, onClose, onSave }: {
  person: Person; pending: number; busy: boolean; onClose: () => void; onSave: (label: string, description: string) => void;
}) {
  const [label, setLabel] = useState('');
  const [description, setDescription] = useState('');
  return (
    <Dialog title="Save as a new role" onClose={onClose}
      footer={<>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" form="save-as-role" busy={busy} disabled={pending > 0 || !label.trim()}>Save the role</Button>
      </>}>
      <form id="save-as-role" className="n-stack" onSubmit={(e) => { e.preventDefault(); if (!pending && label.trim()) onSave(label, description); }}>
        {pending > 0
          ? <Alert tone="warn">Apply or discard the {pending} change{pending === 1 ? '' : 's'} first. The role is made from what is saved for {person.full_name}.</Alert>
          : <p className="n-m0">{person.full_name}&rsquo;s pages, parts, actions and Pay and rates become a new role, and they move onto it
            with no differences. Their property limit and the time-card reviewer switch stay as they are.</p>}
        <Field label="Name of the role" htmlFor="save-as-name">
          <input id="save-as-name" className="n-input" value={label} onChange={(e) => setLabel(e.target.value)} autoFocus />
        </Field>
        <Field label="What it is for" htmlFor="save-as-desc" optional hint="One line, shown when someone chooses a role.">
          <input id="save-as-desc" className="n-input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}

/** "Nov 16, 3:26 PM", with the year only when it isn't this year. */
const when = (iso: string) => {
  const year = (d: string | Date) => fmtDate(d).slice(-4);
  return year(iso) === year(new Date()) ? fmtDateTime(iso) : `${fmtDate(iso)}, ${fmtTime(iso)}`;
};
