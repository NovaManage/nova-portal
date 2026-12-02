/** The standing-data sections of Payroll setup, in order, and how many each holds (read on the server). */

export const CODE_SECTIONS = [
  { id: 'properties', label: 'Properties' },
  { id: 'units', label: 'Codes & units' },
  { id: 'trades', label: 'Maintenance & security' },
  { id: 'managers', label: 'Managers' },
  { id: 'billing', label: 'Billing' },
  { id: 'rates', label: 'Rates & rules' },
  { id: 'calendar', label: 'Pay calendar' },
] as const;

/** How many of each a section holds, for the list beside the page. */
export function codeCounts(p: any): Record<string, number> {
  return {
    properties: p.properties.filter((x: any) => x.active).length,
    units: p.units.filter((u: any) => u.active).length,
    trades: p.departments.filter((d: any) => d.active).length,
    managers: p.assignments.length,
    billing: p.targets.filter((t: any) => t.active).length,
    rates: p.kinds.filter((k: any) => k.active).length,
    calendar: p.runTypes.length,
  };
}
