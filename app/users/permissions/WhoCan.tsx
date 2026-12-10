'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { PAGES, PAGE_BY_KEY, PART_BY_KEY, PAY, PAY_LABEL, PAY_WHAT } from '@/lib/permissions/pages';
import { capFor, rank } from '@/lib/permissions/resolve';
import {
  Badge, Card, CardBody, CardFoot, CardHead, DataTable, Empty, Field, Figures, useSticky, type Column,
} from '@/components/ui';
import {
  MODULES, MODULE_LABEL, SHOWN, isSwitchKey, keyLabel, levelWord, levelsFor,
  type Grant, type Override, type Person, type ScopeRow, type Template,
} from './perm-view';
import { REVIEWER_LINE } from './PermissionEditor';

type Can = 'edit' | 'view' | 'none';
type Row = { id: string; name: string; email: string; role: string; level: string; can: Can; why: string; limited: boolean; active: boolean };

/** The time-card reviewer switch: a choice of its own here, though it is not a page. */
const REVIEWER = 'time_card_reviewer';

/**
 * The other way round: pick a page, a part, an action, Pay and rates or the time-card reviewer switch,
 * and see everyone's level and why. Read only, and worked out from what the page already loads (each
 * person's role, their own settings and their property limit), the same way the database works it out
 * (lib/permissions/resolve; test:permissions keeps them in step).
 */
export default function WhoCan({ people, templates, grants, overrides, scopes }: {
  people: Person[]; templates: Template[]; grants: Grant[]; overrides: Override[]; scopes: ScopeRow[];
}) {
  const [picked, setKey] = useSticky('perm.who.key2', 'payroll.runs');
  const [show, setShow] = useSticky<'all' | Can>('perm.who.show', 'all');
  const k = picked === REVIEWER || SHOWN.has(picked) ? picked : 'payroll.runs';
  const isSwitch = k === REVIEWER || isSwitchKey(k);
  const part = PART_BY_KEY.get(k);
  const page = PAGE_BY_KEY.get(part?.page ?? k);

  const rows = useMemo<Row[]>(() => people.map((p) => {
    const tpl = templates.find((t) => t.key === p.perm_template);
    const role = tpl?.label ?? 'No role';
    const limited = scopes.some((s) => s.profile_id === p.id);
    const base = { id: p.id, name: p.full_name, email: p.email, role, limited, active: p.active };
    if (k === REVIEWER) {
      const on = p.active && !!p.time_card_reviewer;
      return { ...base, level: on ? 'allow' : 'none', can: (on ? 'edit' : 'none') as Can,
        why: !p.active ? 'Access removed: can’t sign in' : on ? 'Switched on for this person' : 'The switch is off' };
    }
    const own = new Map(overrides.filter((o) => o.profile_id === p.id && SHOWN.has(o.perm_key)).map((o) => [o.perm_key, o.level]));
    const raw = levelsFor(templates, grants, p.perm_template, own)[k];
    const eff = limited ? levelsFor(templates, grants, p.perm_template, own, true)[k] : raw;
    const fromRole = levelsFor(templates, grants, p.perm_template, new Map())[k];
    const can: Can = !p.active ? 'none' : rank(eff.level) === 2 ? 'edit' : rank(eff.level) === 1 ? 'view' : 'none';
    const all = levelsFor(templates, grants, p.perm_template, own);
    const pageLevel = page ? all[page.key]?.level : undefined;
    // An action allowed for them (own or role) that their page level doesn't reach yet.
    const roleGrant = grants.find((g) => g.template_key === tpl?.key && g.perm_key === k)?.level;
    const setAllow = (own.get(k) ?? roleGrant ?? (tpl?.all_access ? 'allow' : 'none')) === 'allow';
    const why = !p.active ? 'Access removed: can’t sign in'
      : eff.level !== raw.level ? `Lowered by their property limit (would be ${levelWord(k, raw.level)})`
      : part?.kind === 'action' && rank(pageLevel) < rank(part.needs ?? 'view') && setAllow
        ? `Allowed, but needs ${part.needs === 'edit' ? 'Edit' : 'View'} on ${page!.label}`
      : part?.sensitive && all[PAY]?.level !== 'allow' && raw.level === 'none' ? `Needs ${PAY_LABEL}`
      : raw.from === 'own' ? `Set for this person (the role gives ${levelWord(k, fromRole?.level)})`
      : raw.from === 'page' ? `Follows ${page?.label ?? 'its page'}`
      : raw.from === 'module' ? 'Seen by anyone with an Insurance page'
      : tpl?.all_access ? `Everything, from the ${role} role`
      : tpl ? `From the ${role} role` : 'No role';
    return { ...base, level: eff.level, can, why };
  }), [people, overrides, templates, grants, scopes, k, page, part]);

  const counts = { edit: rows.filter((r) => r.can === 'edit').length, view: rows.filter((r) => r.can === 'view').length,
    none: rows.filter((r) => r.can === 'none').length };
  const shown = show === 'all' ? rows : rows.filter((r) => r.can === show);
  const word = (c: Can) => isSwitch ? (c === 'edit' ? (k === REVIEWER ? 'On' : 'Allowed') : (k === REVIEWER ? 'Off' : 'Not allowed'))
    : c === 'edit' ? 'Edit' : c === 'view' ? 'View' : 'None';
  const filter = (c: Can) => () => setShow(show === c ? 'all' : c);
  const sensitive = k === PAY || part?.sensitive;

  const columns: Column<Row>[] = [
    { key: 'name', label: 'Person', render: (r) => <><Link href={`/users/permissions?p=${r.id}`}>{r.name}</Link><span className="n-sub">{r.email}</span></> },
    { key: 'can', label: k === REVIEWER ? 'Switch' : isSwitch ? 'Allowed' : 'Level', sortValue: (r) => (r.can === 'edit' ? 0 : r.can === 'view' ? 1 : 2),
      render: (r) => <Badge tone={r.can === 'edit' ? 'slate' : r.can === 'view' ? 'info' : 'neutral'}>{word(r.can)}</Badge> },
    { key: 'why', label: 'Why' },
    { key: 'role', label: 'Role' },
    { key: 'limited', label: 'Properties', sortValue: (r) => (r.limited ? 1 : 0), render: (r) => (r.limited ? 'Only some' : 'All') },
  ];

  const cap = k === REVIEWER || k === PAY ? null : capFor(k);
  const what = k === REVIEWER ? REVIEWER_LINE : k === PAY ? PAY_WHAT : part ? part.what : page?.what;

  return (
    <Card aria-labelledby="who-h">
      <CardHead id="who-h" title="Who can see or change something"
        sub="Pick a page, a part or action of it, Pay and rates or the time-card reviewer switch, to see everyone’s level and why. Read only: change a person’s access on the By person tab." />
      <CardBody>
        <div className="n-form-grid">
          <Field className="span-2" label="Show everyone’s level for" htmlFor="who-key">
            <select id="who-key" className="n-select" value={k} onChange={(e) => setKey(e.target.value)}>
              <optgroup label="Across every page">
                <option value={PAY}>{PAY_LABEL}</option>
                <option value={REVIEWER}>Time-card reviewer (the switch)</option>
              </optgroup>
              {MODULES.map((m) => (
                <optgroup key={m} label={MODULE_LABEL[m]}>
                  {PAGES.filter((p) => p.module === m).flatMap((p) => [
                    <option key={p.key} value={p.key}>{p.label}: the page</option>,
                    ...p.parts.map((x) => (
                      <option key={x.key} value={x.key}>{p.label} › {x.label}{x.kind === 'action' ? ' (action)' : ''}</option>
                    )),
                  ])}
                </optgroup>
              ))}
            </select>
          </Field>
        </div>
      </CardBody>
      <CardBody><div className="n-stack">
        <div className="n-stack tight">
          <div className="n-row">
            <span className="n-strong">{k === REVIEWER ? 'Time-card reviewer' : keyLabel(k)}</span>
            {sensitive && <Badge tone="outline">Needs {PAY_LABEL}</Badge>}
            {page && <span className="n-sub">{MODULE_LABEL[page.module]}</span>}
          </div>
          {what && <span className="n-sub">{what}</span>}
        </div>
        <Figures label="Filter by level" items={isSwitch ? [
          { label: word('edit'), value: counts.edit, onClick: filter('edit'), pressed: show === 'edit' },
          { label: word('none'), value: counts.none, onClick: filter('none'), pressed: show === 'none' },
        ] : [
          { label: 'Edit', value: counts.edit, onClick: filter('edit'), pressed: show === 'edit' },
          { label: 'View', value: counts.view, onClick: filter('view'), pressed: show === 'view' },
          { label: 'None', value: counts.none, onClick: filter('none'), pressed: show === 'none' },
        ]} />
      </div></CardBody>
      <DataTable columns={columns} rows={shown} rowKey={(r) => r.id} rowHref={(r) => `/users/permissions?p=${r.id}`}
        stickyKey="perm-who" defaultSort={{ key: 'can', dir: 'asc' }}
        empty={<Empty title="Nobody here">Nobody has that level. Press the figure again to show everyone.</Empty>} />
      <CardFoot>
        <span className="n-sub">
          Someone whose access is removed can&rsquo;t sign in, so counts as None.
          {cap && cap !== 'open' && <> A person limited to some properties {cap === 'none' || isSwitch ? 'doesn’t have this while limited'
            : cap === 'part' ? 'sees only their properties’ part of this, and can’t change it, while limited'
            : 'can see this but not change it while limited'}.</>}
        </span>
      </CardFoot>
    </Card>
  );
}
