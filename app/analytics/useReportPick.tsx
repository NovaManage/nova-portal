'use client';

import { useMemo } from 'react';
import { PropertyFilter, useSticky, usePropertyPick } from '@/components/ui';
import { matchesPick, NO_PICK, propertyLabel, type Foundation, type PropertyPick } from '@/lib/property-foundation';

/**
 * What Insurance › Reports is narrowed to, the same on every tab (moving between tabs keeps it): the
 * property filter every module shares (location, portfolio, group, property; owner, Dec 15 2026; a part
 * counts under its property) and, apart from it, an entity. Before this each tab matched property and
 * group names, one at a time.
 */
export function useReportPick(foundation: Foundation) {
  const [place, setPlace, placed] = usePropertyPick('ins.reports');
  const [entity, setEntity] = useSticky('ins.reports.entity', '');
  const active = placed || !!entity;
  /** Does a line at this property (or part) and entity sit in the pick? */
  const inPick = (propertyId: string | null | undefined, entityName?: string | null) =>
    (!placed || matchesPick(foundation, propertyId, place)) && (!entity || entityName === entity);
  const clear = () => { setPlace(NO_PICK); setEntity(''); };
  const words = useMemo(() => pickWords(foundation, place, entity), [foundation, place, entity]);
  return { place, setPlace, placed, entity, setEntity, active, inPick, clear, words };
}

/** The pick in a few words, for the sentences that say what a figure is for ("Oak Ridge Apartments", "3 portfolios"). */
export function pickWords(f: Foundation, p: PropertyPick, entity: string): string {
  const out: string[] = [];
  const group = (id: string) => f.groups.find((g) => g.id === id)?.name ?? 'a group';
  const loc = (id: string) => f.locations.find((l) => String(l.id) === id)?.name ?? 'a location';
  const one = (ids: string[], name: (id: string) => string, noun: string) => {
    if (ids.length === 1) out.push(name(ids[0]));
    else if (ids.length > 1) out.push(`${ids.length} ${noun}`);
  };
  one(p.properties, (id) => propertyLabel(f, id), 'properties');
  one(p.groups, group, 'groups');
  one(p.portfolios, group, 'portfolios');
  one(p.locations, loc, 'locations');
  if (entity) out.push(entity);
  return out.join(', ');
}

/** The filter bar's pieces: the shared property filter and, where a tab has entities, the entity. */
export function ReportPickBar({ foundation, pick, propertyIds, entities }: {
  foundation: Foundation; pick: ReturnType<typeof useReportPick>;
  propertyIds: Array<string | null | undefined>; entities?: string[];
}) {
  return <>
    <PropertyFilter size="sm" foundation={foundation} rows={propertyIds} value={pick.place} onChange={pick.setPlace} />
    {entities && (entities.length > 0 || pick.entity) && (
      <select className="n-select sm" value={pick.entity} onChange={(e) => pick.setEntity(e.target.value)} aria-label="Entity">
        <option value="">Every entity</option>
        {(pick.entity && !entities.includes(pick.entity) ? [pick.entity, ...entities] : entities).map((e) => <option key={e} value={e}>{e}</option>)}
      </select>
    )}
  </>;
}

export type { PropertyPick };
