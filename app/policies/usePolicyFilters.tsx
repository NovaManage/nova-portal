'use client';

import { useMemo } from 'react';
import { useSticky } from '@/components/ui';
import type { StateKey } from './states';
export { STATES, stateOf, type StateKey } from './states';

export type PolicyGroup = { name: string; members: string[] };

/**
 * The Policies filters: the search, the property or group, and the state. The list page and the
 * list beside each policy share them (owner, Nov 26 2026): set them on either and the other shows
 * the same policies. They stay while you move between the list and its policies, and go back to
 * the default when you leave Policies, click Policies in the menu, refresh or sign out (useSticky).
 */
export function usePolicyFilters() {
  const [q, setQ] = useSticky('ins.policies.q', '');
  const [state, setState] = useSticky<StateKey>('ins.policies.state', 'current');
  const [property, setProperty] = useSticky('ins.policies.property', '');
  const clear = () => { setQ(''); setProperty(''); setState('current'); };
  return { q, setQ, state, setState, property, setProperty, clear };
}

/** Does a policy (by every name it can be found under) sit in the chosen property or group? */
export function inPropertyOrGroup(property: string, names: string[], groups: PolicyGroup[]) {
  if (!property) return true;
  if (property.startsWith('group:')) {
    const members = new Set(groups.find((g) => g.name === property.slice(6))?.members ?? []);
    return names.some((n) => members.has(n));
  }
  return names.includes(property);
}

/** The property and group choice, as one select: groups first, then each name that carries a policy. */
export function PropertySelect({ value, onChange, groups, namesPerPolicy, size = 'sm' }: {
  value: string; onChange: (v: string) => void; groups: PolicyGroup[]; namesPerPolicy: string[][]; size?: 'sm';
}) {
  const options = useMemo(() => {
    const m = new Map<string, number>();
    for (const names of namesPerPolicy) for (const n of names) m.set(n, (m.get(n) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [namesPerPolicy]);
  return (
    <select className={`n-select ${size}`} aria-label="Property or group" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">All properties</option>
      {groups.length > 0 && (
        <optgroup label="Groups">
          {groups.map((g) => <option key={g.name} value={`group:${g.name}`}>{g.name} ({g.members.length})</option>)}
        </optgroup>
      )}
      <optgroup label={`Properties (${options.length})`}>
        {options.map(([name, n]) => <option key={name} value={name}>{name} ({n})</option>)}
      </optgroup>
    </select>
  );
}
