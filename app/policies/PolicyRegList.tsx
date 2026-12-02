'use client';

import { useCallback } from 'react';
import { RegList, type RegItem } from '@/components/ui';
import { STATES, usePolicyFilters, inPropertyOrGroup, PropertySelect, type PolicyGroup, type StateKey } from './usePolicyFilters';

/**
 * The policies beside a policy record, with every filter the Policies list has (owner, Nov 26
 * 2026): the search, the property or group, and Current / Drafts / Ended / All. They are the list
 * page's own filters, so the list here is the one you were working through there.
 */
export default function PolicyRegList({ items, currentId, groups, namesOf }: {
  items: RegItem[]; currentId: string; groups: PolicyGroup[]; namesOf: Record<string, string[]>;
}) {
  const { q, setQ, state, setState, property, setProperty } = usePolicyFilters();
  const match = useCallback((it: RegItem) => inPropertyOrGroup(property, namesOf[it.id] ?? [], groups),
    [property, namesOf, groups]);
  return (
    <RegList title="Policies" items={items} currentId={currentId} stickyKey="ins.policies"
      pills={STATES.map((s) => ({ key: s.key, label: s.label }))}
      filters={{
        q, setQ, pill: state, setPill: (v) => setState(v as StateKey), match,
        extra: <PropertySelect value={property} onChange={setProperty} groups={groups}
          namesPerPolicy={Object.values(namesOf)} />,
      }} />
  );
}
