'use client';

import { useMemo } from 'react';
import MultiSelect from './MultiSelect';
import { useSticky } from './useSticky';
import { NO_PICK, pickIsEmpty, pickOptions, type Foundation, type PickDim, type PropertyPick } from '@/lib/property-foundation';

/**
 * The one property filter (owner, Dec 15 2026; docs/property-foundation-plan.md): Location, Portfolio,
 * Property group and Property, the same in every module. Each list offers only what has records under
 * the other lists' picks, with how many, and keeps what is ticked so it can be unticked (the NTQ
 * register's rule, owner Nov 30 2026). Ticking a property takes its parts; a part is listed as "Part —
 * under Property" after it. A list with nothing to offer and nothing ticked is left out (a single
 * location, no groups other than portfolios).
 *
 * Renders only its MultiSelects, so it sits in a page's Toolbar beside the page's own filters. Match a
 * record with `matchesPick(foundation, record.property_id, pick)` (lib/property-foundation.ts).
 */
export default function PropertyFilter({ foundation, rows, value, onChange, dims = ['locations', 'portfolios', 'groups', 'properties'], size }: {
  foundation: Foundation;
  /** The property of every record the page could show (under its own filters), for the counts. */
  rows: Array<string | null | undefined>;
  value: PropertyPick;
  onChange: (v: PropertyPick) => void;
  /** Which lists to show, in this order. */
  dims?: PickDim[];
  size?: 'sm' | 'md';
}) {
  const opts = useMemo(() => pickOptions(foundation, rows, value), [foundation, rows, value]);
  const set = (d: PickDim) => (v: string[]) => onChange({ ...value, [d]: v });
  const show = (d: PickDim) => dims.includes(d) && (value[d].length > 0
    || (d === 'locations' ? opts.locations.length > 1 : opts[d].length > 0) || d === 'properties');
  const words: Record<PickDim, { label: string; all: string; noun: string }> = {
    locations: { label: 'Location', all: 'Every location', noun: 'locations' },
    portfolios: { label: 'Portfolio', all: 'Every portfolio', noun: 'portfolios' },
    groups: { label: 'Property group', all: 'Every property group', noun: 'groups' },
    properties: { label: 'Property', all: 'Every property', noun: 'properties' },
  };
  return <>
    {dims.filter(show).map((d) => (
      <MultiSelect key={d} size={size} label={words[d].label} all={words[d].all} noun={words[d].noun}
        value={value[d]} onChange={set(d)} items={opts[d]} />
    ))}
  </>;
}

/**
 * A page's property pick, kept like its other filters (useSticky: while working through the page and
 * its records, cleared on leaving the menu entry). `key` is the page's own, as "coll.cases".
 */
export function usePropertyPick(key: string): [PropertyPick, (p: PropertyPick) => void, boolean] {
  const [pick, setPick] = useSticky<PropertyPick>(`${key}.properties`, NO_PICK);
  return [pick, setPick, !pickIsEmpty(pick)];
}
