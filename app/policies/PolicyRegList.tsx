'use client';

import { useCallback, useMemo } from 'react';
import { RegList, type RegItem } from '@/components/ui';
import { STATES, usePolicyFilters, policyInPick, PolicyPlaceFilter, type StateKey } from './usePolicyFilters';
import type { Foundation } from '@/lib/property-foundation';

/**
 * The policies beside a policy record, with every filter the Policies list has (owner, Nov 26
 * 2026): the search, the property filter, and Current / Drafts / Ended / All. They are the list
 * page's own filters, so the list here is the one you were working through there.
 */
export default function PolicyRegList({ items, currentId, foundation, idsOf }: {
  items: RegItem[]; currentId: string; foundation: Foundation; idsOf: Record<string, string[]>;
}) {
  const { q, setQ, state, setState, place, setPlace } = usePolicyFilters();
  const match = useCallback((it: RegItem) => policyInPick(foundation, idsOf[it.id] ?? [], place),
    [place, idsOf, foundation]);
  const idsPerPolicy = useMemo(() => items.map((it) => idsOf[it.id] ?? []), [items, idsOf]);
  return (
    <RegList title="Policies" items={items} currentId={currentId} stickyKey="ins.policies"
      pills={STATES.map((s) => ({ key: s.key, label: s.label }))}
      filters={{
        q, setQ, pill: state, setPill: (v) => setState(v as StateKey), match,
        extra: <PolicyPlaceFilter foundation={foundation} idsPerPolicy={idsPerPolicy} value={place} onChange={setPlace} />,
      }} />
  );
}
