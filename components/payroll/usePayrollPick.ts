'use client';

import { useMemo } from 'react';
import { usePropertyPick } from '@/components/ui';
import { matchesPick, type Foundation, type PropertyPick } from '@/lib/property-foundation';

/**
 * The one property filter on a Payroll list (owner, Dec 16 2026: "add the filter to Payroll … make sure
 * none of the special property setups, for example SBM groups, get messed up with this").
 *
 * Payroll keys everything by its short name, and only payroll_properties carries the portal property
 * (property_id, filled from the Payroll link confirmed on Administration › Properties:
 * scripts/sql/2027-02-05-payroll-property-ids.sql). So a row's property is looked up through its short
 * name here, for showing only: nothing a run, a bill, a department or an SBM trade reads goes through
 * this. A short name with no confirmed link has no property: it shows while nothing is picked and is
 * hidden once something is (matchesPick's rule for a record with no property).
 */
export function usePayrollPick(key: string, foundation: Foundation, properties: { short_name: string; property_id?: string | null }[]): {
  pick: PropertyPick; setPick: (p: PropertyPick) => void; picked: boolean;
  idFor: (short: string | null | undefined) => string | null;
  matches: (short: string | null | undefined) => boolean;
} {
  const [pick, setPick, picked] = usePropertyPick(key);
  const idOf = useMemo(() => new Map((properties ?? []).map((p) => [p.short_name, p.property_id ?? null])), [properties]);
  return useMemo(() => {
    const idFor = (short: string | null | undefined) => (short ? idOf.get(short) ?? null : null);
    return { pick, setPick, picked, idFor, matches: (short: string | null | undefined) => matchesPick(foundation, idFor(short), pick) };
  }, [idOf, foundation, pick, setPick, picked]);
}
