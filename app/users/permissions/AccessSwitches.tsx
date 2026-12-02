'use client';

import { IDENTITY, PAGE_BY_KEY, PART_BY_KEY, PAY, PAY_LABEL, PAY_WHAT, SWITCHES } from '@/lib/permissions/pages';
import { rank, type Resolved } from '@/lib/permissions/resolve';
import { Badge, SettingRow, Switch, TextButton } from '@/components/ui';
import { MODULE_LABEL } from './perm-view';

export const REVIEWER_LINE = 'Answers time-card exceptions from the emailed link. Never sees pay.';

/** One switch's state over the settings it sets: on, off or some, counting only those its pages allow. */
export function switchState(levels: Resolved, keys: string[]) {
  const possible = keys.filter((k) => {
    const x = PART_BY_KEY.get(k);
    if (!x || x.kind !== 'action') return true;
    return rank(levels[x.page]?.level) >= rank(x.needs ?? 'view');
  });
  const onCount = possible.filter((k) => rank(levels[k]?.level) >= 1).length;
  return { possible, on: possible.length > 0 && onCount === possible.length, some: onCount > 0 && onCount < possible.length };
}

const stateWord = (s: { on: boolean; some: boolean }) => (s.on ? 'On' : s.some ? 'Some' : 'Off');

/**
 * The few switches that cover most of what a manager changes (owner, Nov 2026): Pay and rates,
 * Tenant identity, the time-card reviewer, and per module "Can write to Rent Manager" and "Can send
 * emails". A module switch sets that module's matching actions together; each stays a setting of
 * its own under its page's Fine-tune, so a switch reads "Some" when they differ. Shared by
 * Permissions › By person, the invite drawer and Roles.
 */
export default function AccessSwitches({ levels, roleLevels, roleLabel, differs, pick, back, readOnly, reviewer }: {
  levels: Resolved;
  /** Several settings at once: [key, level] pairs. */
  pick: (changes: Array<[string, string]>) => void;
  readOnly: boolean;
  /** A person: what their role alone gives, its name, which keys are their own, and the way back. */
  roleLevels?: Resolved; roleLabel?: string; differs?: (key: string) => boolean; back?: (keys: string[]) => void;
  /** The time-card reviewer switch, for a person or an invitation (not a role: it is never part of one). */
  reviewer?: { on: boolean; onChange: (v: boolean) => void; changed?: boolean };
}) {
  const differ = (keys: string[]) => !!differs && keys.some((k) => differs(k));
  const meta = (keys: string[], roleSays: string, changed?: boolean) => (
    <>
      {differ(keys) && roleLevels && <Badge tone="warn">Differs from {roleLabel ?? 'their role'}: role gives {roleSays}</Badge>}
      {changed && <Badge tone="warn">Changed</Badge>}
    </>
  );
  const backTo = (keys: string[], label: string) => differ(keys) && back && (
    <TextButton disabled={readOnly} onClick={() => back(keys.filter((k) => differs!(k)))} aria-label={`${label}: back to the role`}>
      Back to the role
    </TextButton>
  );

  // Tenant identity follows the level of NTQ and legal cases when turned on; it can't be more than the page.
  const casesLevel = levels[PAGE_BY_KEY.get('collections.cases')!.key]?.level ?? 'none';
  const idOn = rank(levels[IDENTITY]?.level) >= 1;

  return (
    <div className="n-stack tight">
      <SettingRow title={PAY_LABEL} hint={PAY_WHAT}
        meta={meta([PAY], roleLevels?.[PAY]?.level === 'allow' ? 'On' : 'Off')}
        control={<>
          {backTo([PAY], PAY_LABEL)}
          <Switch label={PAY_LABEL} on={levels[PAY]?.level === 'allow'} disabled={readOnly}
            onChange={(v) => pick([[PAY, v ? 'allow' : 'none']])} />
        </>} />
      <SettingRow title="Tenant identity (SSN, date of birth)"
        hint={<>Whether Rent Manager has a tenant&rsquo;s SSN and date of birth on file, on NTQ and legal cases. For the people who file
          with the attorney. {rank(casesLevel) < 1 && 'Needs NTQ and legal cases first.'}</>}
        meta={meta([IDENTITY], rank(roleLevels?.[IDENTITY]?.level) >= 1 ? 'On' : 'Off')}
        control={<>
          {backTo([IDENTITY], 'Tenant identity')}
          <Switch label="Tenant identity (SSN, date of birth)" on={idOn} disabled={readOnly || (!idOn && rank(casesLevel) < 1)}
            onChange={(v) => pick([[IDENTITY, v ? casesLevel : 'none']])} />
        </>} />
      {reviewer && (
        <SettingRow title="Time-card reviewer" hint={REVIEWER_LINE} meta={meta([], '', reviewer.changed)}
          control={<Switch label="Time-card reviewer" on={reviewer.on} disabled={readOnly} onChange={reviewer.onChange} />} />
      )}
      {SWITCHES.map((g) => {
        const s = switchState(levels, g.actions);
        const label = `${MODULE_LABEL[g.module]}: ${g.label.charAt(0).toLowerCase()}${g.label.slice(1)}`;
        const names = g.actions.map((k) => PART_BY_KEY.get(k)!.label);
        // What keeps some of its actions off, said once per page: "Needs Edit on Pay runs".
        const short = [...new Set(g.actions.filter((k) => !s.possible.includes(k)).map((k) => {
          const x = PART_BY_KEY.get(k)!;
          return `${x.needs === 'edit' ? 'Edit' : 'View'} on ${PAGE_BY_KEY.get(x.page)!.label}`;
        }))];
        const blocked = short.length ? [`Needs ${short.join(', ')}${s.possible.length ? ' for the rest' : ''}.`] : [];
        return (
          <SettingRow key={g.key} title={label}
            hint={<>{names.join(', ')}. {blocked.length > 0 && <>{blocked.join(' ')}</>}</>}
            meta={meta(g.actions, roleLevels ? stateWord(switchState(roleLevels, g.actions)) : '')}
            control={<>
              {backTo(g.actions, label)}
              <Switch label={label} on={s.on} mixed={s.some} disabled={readOnly || !s.possible.length}
                onChange={(v) => pick(s.possible.map((k) => [k, v ? 'allow' : 'none']))} />
            </>} />
        );
      })}
    </div>
  );
}
