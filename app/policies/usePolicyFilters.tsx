'use client';

import { useMemo } from 'react';
import { PropertyFilter, useSticky, usePropertyPick } from '@/components/ui';
import { matchesPick, NO_PICK, type Foundation, type PropertyPick } from '@/lib/property-foundation';
import type { StateKey } from './states';
export { STATES, stateOf, type StateKey } from './states';

/**
 * The Policies filters: the search, the property filter every module shares (location, portfolio,
 * group, property; owner, Dec 15 2026) and the state. The list page and the list beside each policy
 * share them (owner, Nov 26 2026): set them on either and the other shows the same policies. They stay
 * while you move between the list and its policies, and go back to the default when you leave
 * Policies, click Policies in the menu, refresh or sign out (useSticky).
 */
export function usePolicyFilters() {
  const [q, setQ] = useSticky('ins.policies.q', '');
  const [state, setState] = useSticky<StateKey>('ins.policies.state', 'current');
  const [place, setPlace, placed] = usePropertyPick('ins.policies');
  const clear = () => { setQ(''); setPlace(NO_PICK); setState('current'); };
  return { q, setQ, state, setState, place, setPlace, placed, clear };
}

/**
 * Does a policy sit under the pick? A policy covers several properties, so it is in when any of them
 * is (a part counts under its property; a group holds its members' parts). A policy written at entity
 * level, with no property, shows only when nothing is picked.
 */
export function policyInPick(f: Foundation, propertyIds: string[], pick: PropertyPick) {
  if (!propertyIds.length) return matchesPick(f, null, pick);
  return propertyIds.some((id) => matchesPick(f, id, pick));
}

/**
 * The property filter for policies. Each property a policy covers is counted once for that policy,
 * so a list's count is how many policies sit at that property.
 */
export function PolicyPlaceFilter({ foundation, idsPerPolicy, value, onChange, size = 'sm' }: {
  foundation: Foundation; idsPerPolicy: string[][]; value: PropertyPick; onChange: (v: PropertyPick) => void; size?: 'sm' | 'md';
}) {
  const rows = useMemo(() => idsPerPolicy.flatMap((ids) => [...new Set(ids)]), [idsPerPolicy]);
  return <PropertyFilter size={size} foundation={foundation} rows={rows} value={value} onChange={onChange} />;
}
