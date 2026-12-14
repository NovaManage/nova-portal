'use client';

import { useSticky } from '@/components/ui';
import type { NtqRow } from '@/lib/collections-registers';

/** What can be chosen in one filter: only what has cases under the other filters, with how many; what is chosen always stays. */
function optionsOf(rows: NtqRow[], key: (r: NtqRow) => string | string[], chosen: string[], label?: (k: string) => string) {
  const n = new Map<string, number>();
  for (const r of rows) for (const k of [key(r)].flat()) n.set(k, (n.get(k) ?? 0) + 1);
  for (const k of chosen) if (!n.has(k)) n.set(k, 0);
  return [...n.entries()].filter(([k]) => k).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([k, count]) => ({ key: k, label: label ? label(k) : k, count }));
}

/**
 * The NTQ register's filters: the search, the stage, the portfolio, the property group and the
 * property (owner, Nov 30 2026). Kept for the session under the same keys wherever they are shown,
 * so the NTQ cases page and the list beside an NTQ case are one set of filters (owner, Dec 14 2026).
 * `stage` is the chosen stages, comma-separated (the page reads it from its address; the list beside
 * a case from what was kept); `stages` the stage list with the closed count.
 */
export function useNtqFilters(all: NtqRow[], stage: string, stages: Array<{ key: string; label: string; count: number }>) {
  const [q, setQ] = useSticky('coll.cases.q', '');
  const [kept, setKept] = useSticky('coll.cases.stage', '');
  const [ports, setPorts] = useSticky<string[]>('coll.cases.portfolio', []);
  const [grps, setGrps] = useSticky<string[]>('coll.cases.group', []);
  const [props, setProps] = useSticky<string[]>('coll.cases.property', []);
  const chosen = stage.split(',').filter(Boolean);
  const t = q.trim().toLowerCase();
  // No stage: every open one.
  const byStage = (r: NtqRow) => chosen.length ? chosen.includes(r.stage) : r.stage !== 'closed';
  const byPort = (r: NtqRow) => !ports.length || r.portfolios.some((x) => ports.includes(x));
  const byGrp = (r: NtqRow) => !grps.length || r.groups.some((x) => grps.includes(x));
  const byProp = (r: NtqRow) => !props.length || props.includes(r.propertyFull);
  const bySearch = (r: NtqRow) => !t || `${r.name} ${r.where} ${r.propertySort} ${r.pm ?? ''} ${r.location}`.toLowerCase().includes(t);
  const match = (r: NtqRow) => byStage(r) && byPort(r) && byGrp(r) && byProp(r) && bySearch(r);
  /* Each list offers only what has cases (owner, Nov 30 2026: "only show sections if there are any
     cases at that stage"), counted under the other filters; what is chosen stays, to untick. */
  const openNow = all.filter((r) => r.stage !== 'closed' && byPort(r) && byGrp(r) && byProp(r) && bySearch(r));
  const stageItems = stages.filter((x) => chosen.includes(x.key) || (x.key === 'closed' ? x.count > 0 : openNow.some((r) => r.stage === x.key)))
    .map((x) => ({ key: x.key, label: x.label, count: x.key === 'closed' ? x.count : openNow.filter((r) => r.stage === x.key).length }));
  const portItems = optionsOf(all.filter((r) => byStage(r) && byGrp(r) && byProp(r) && bySearch(r)), (r) => r.portfolios, ports);
  const grpItems = optionsOf(all.filter((r) => byStage(r) && byPort(r) && byProp(r) && bySearch(r)), (r) => r.groups, grps);
  const propItems = optionsOf(all.filter((r) => byStage(r) && byPort(r) && byGrp(r) && bySearch(r)), (r) => r.propertyFull, props);
  const filtered = Boolean(stage || q || ports.length || grps.length || props.length);
  return { q, setQ, kept, setKept, ports, setPorts, grps, setGrps, props, setProps, chosen, byStage, match, stageItems, portItems, grpItems, propItems, filtered,
    clearOthers: () => { setQ(''); setPorts([]); setGrps([]); setProps([]); } };
}
