'use client';

import { usePropertyPick, useSticky } from '@/components/ui';
import type { NtqRow } from '@/lib/collections-registers';
import { matchesPick, type Foundation } from '@/lib/property-foundation';

/**
 * The NTQ register's filters: the search, the stage, and the property filter every module shares
 * (location, portfolio, property group, property: components/ui/PropertyFilter, by the case's
 * property id; owner, Nov 30 and Dec 15 2026). Kept for the session under the same keys wherever they
 * are shown, so the NTQ cases page and the list beside an NTQ case are one set of filters (owner,
 * Dec 14 2026). `stage` is the chosen stages, comma-separated (the page reads it from its address; the
 * list beside a case from what was kept); `stages` the stage list with the closed count.
 */
export function useNtqFilters(all: NtqRow[], stage: string, stages: Array<{ key: string; label: string; count: number }>, foundation: Foundation) {
  const [q, setQ] = useSticky('coll.cases.q', '');
  const [kept, setKept] = useSticky('coll.cases.stage', '');
  const [pick, setPick, picked] = usePropertyPick('coll.cases');
  const chosen = stage.split(',').filter(Boolean);
  const t = q.trim().toLowerCase();
  // No stage: every open one.
  const byStage = (r: NtqRow) => chosen.length ? chosen.includes(r.stage) : r.stage !== 'closed';
  const byPlace = (r: NtqRow) => matchesPick(foundation, r.propertyId, pick);
  const bySearch = (r: NtqRow) => !t || `${r.name} ${r.where} ${r.propertySort} ${r.pm ?? ''} ${r.location}`.toLowerCase().includes(t);
  const match = (r: NtqRow) => byStage(r) && byPlace(r) && bySearch(r);
  /* Each list offers only what has cases (owner, Nov 30 2026: "only show sections if there are any
     cases at that stage"), counted under the other filters; what is chosen stays, to untick. */
  const openNow = all.filter((r) => r.stage !== 'closed' && byPlace(r) && bySearch(r));
  const stageItems = stages.filter((x) => chosen.includes(x.key) || (x.key === 'closed' ? x.count > 0 : openNow.some((r) => r.stage === x.key)))
    .map((x) => ({ key: x.key, label: x.label, count: x.key === 'closed' ? x.count : openNow.filter((r) => r.stage === x.key).length }));
  // The property filter counts what the stage and the search leave; it applies its own lists itself.
  const placeRows = all.filter((r) => byStage(r) && bySearch(r)).map((r) => r.propertyId);
  const filtered = Boolean(stage || q || picked);
  return { q, setQ, kept, setKept, pick, setPick, chosen, byStage, match, stageItems, placeRows, filtered,
    clearOthers: () => { setQ(''); setPick({ locations: [], portfolios: [], groups: [], properties: [] }); } };
}
