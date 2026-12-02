'use client';

import { useMemo } from 'react';
import type { ScopeItem } from '@/lib/permission-actions';
import { PAGE_BY_KEY } from '@/lib/permissions/pages';
import { rank } from '@/lib/permissions/resolve';
import { Card, CardBody, Field, SettingRow, Switch } from '@/components/ui';
import PropertyScope, { describeScope, type ScopeChoices } from './permissions/PropertyScope';
import AccessEditor from './permissions/AccessEditor';
import AccessSwitches, { REVIEWER_LINE } from './permissions/AccessSwitches';
import { levelsFor, opensLine, type Grant, type Template } from './permissions/perm-view';

/** What an invitation will give the person when they accept: the same draft Permissions applies. */
export type Plan = { template: string; changes: Record<string, string>; scope: ScopeItem[]; reviewer: boolean };
export type Planner = { templates: Template[]; grants: Grant[]; scopeChoices: ScopeChoices };

export const emptyPlan = (): Plan => ({ template: '', changes: {}, scope: [], reviewer: false });

/** "Read-only · 2 differences · Only 12 Main St": a plan in a few words, for the invitations list. */
export function describePlan(plan: Plan, planner: Planner): string {
  const tpl = planner.templates.find((t) => t.key === plan.template)?.label ?? 'No role';
  const n = Object.keys(plan.changes).length;
  return [tpl, n ? `${n} difference${n === 1 ? '' : 's'}` : null, describeScope(plan.scope, planner.scopeChoices)]
    .filter(Boolean).join('\u00a0· ');
}

/** The plan an invitation row holds, or null when none was planned (they arrive with no access). */
export const planOf = (inv: any): Plan | null => (inv?.perm_template
  ? { template: inv.perm_template, changes: inv.perm_changes ?? {}, scope: inv.perm_scope ?? [], reviewer: !!inv.time_card_reviewer } : null);

/**
 * The role they start from, the time-card reviewer switch, Pay and rates, every page with its parts and
 * actions, and which properties they see: the same as Permissions › By person. A level that matches the
 * role is not stored; one that differs is their own, as on Permissions.
 */
export default function InviteAccess({ value, onChange, planner, idPrefix }: {
  value: Plan; onChange: (p: Plan) => void; planner: Planner; idPrefix: string;
}) {
  const own = useMemo(() => new Map(Object.entries(value.changes)), [value.changes]);
  const role = planner.templates.find((t) => t.key === value.template);
  const levels = useMemo(() => levelsFor(planner.templates, planner.grants, value.template || null, own),
    [planner, value.template, own]);
  const roleOnly = useMemo(() => levelsFor(planner.templates, planner.grants, value.template || null, new Map()),
    [planner, value.template]);

  /** Picking what the role gives (with their other settings) stores nothing. Several at once for a switch. */
  const pickAll = (cs: Array<[string, string]>) => {
    const changes = { ...value.changes };
    for (const [key, level] of cs) {
      const others = new Map(Object.entries(changes)); others.delete(key);
      const fromRole = levelsFor(planner.templates, planner.grants, value.template || null, others)[key]?.level ?? 'none';
      if (level === fromRole) delete changes[key]; else changes[key] = level;
      // A page lowered below a part of their own takes that part back to the role.
      const pg = PAGE_BY_KEY.get(key);
      if (pg) for (const x of pg.parts) if (x.kind === 'part' && x.key in changes && rank(changes[x.key]) > rank(level)) delete changes[x.key];
    }
    onChange({ ...value, changes });
  };
  const pick = (key: string, level: string) => pickAll([[key, level]]);
  const backAll = (keys: string[]) => { const changes = { ...value.changes }; for (const k of keys) delete changes[k]; onChange({ ...value, changes }); };
  const back = (key: string) => backAll([key]);
  const roleName = role?.label ?? 'the role';

  return (
    <div className="n-stack">
      <Card>
        <CardBody><div className="n-stack">
          <Field label="Role" htmlFor={`${idPrefix}-tpl`}
            hint={role?.all_access ? 'Everything, including pages added later.' : role?.description ?? 'Choose the role closest to their job; change any page below.'}>
            <select id={`${idPrefix}-tpl`} className="n-select" name="template" required value={value.template}
              onChange={(e) => onChange({ ...value, template: e.target.value, changes: {} })}>
              <option value="" disabled>Choose a role</option>
              {planner.templates.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </Field>
          {value.template ? (
            <AccessSwitches levels={levels} roleLevels={roleOnly} roleLabel={roleName} differs={(k) => own.has(k)}
              pick={pickAll} back={backAll} readOnly={false}
              reviewer={{ on: value.reviewer, onChange: (v) => onChange({ ...value, reviewer: v }) }} />
          ) : (
            <SettingRow title="Time-card reviewer" hint={REVIEWER_LINE}
              control={<Switch label="Time-card reviewer" on={value.reviewer} onChange={(v) => onChange({ ...value, reviewer: v })} />} />
          )}
          {value.template && <div className="n-sub">Opens: {opensLine(levels)}</div>}
        </div></CardBody>
      </Card>

      {value.template && (
        <AccessEditor idPrefix={`${idPrefix}-pages`} resetKey={value.template} title="Pages they can open"
          sub="Each page is None, View or Edit, and its parts follow it. Fine-tune a page only to set a part lower or allow an action."
          levels={levels} roleLevels={roleOnly} roleLabel={roleName} differs={(k) => own.has(k)} back={back}
          pick={pick} readOnly={false} limited={value.scope.length > 0} />
      )}

      {value.template && (
        <PropertyScope value={value.scope} saved={[]} choices={planner.scopeChoices} readOnly={false}
          onChange={(next) => onChange({ ...value, scope: next })} />
      )}
    </div>
  );
}
