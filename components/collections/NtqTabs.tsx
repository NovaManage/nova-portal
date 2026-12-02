import { TabLinks } from '@/components/ui';

export type NtqTab = 'review' | 'section8' | 'cases';

/**
 * The NTQ section: the monthly review that starts the month's NTQs, the Section 8 run the
 * weekday after it (every one an attorney intake), and the cases that came out of them.
 * Only the parts the person may open are shown.
 */
export default function NtqTabs({ current, review, cases, toDecide }: {
  current: NtqTab; review: boolean; cases: boolean;
  /** Tenants still to decide this month, per run. */
  toDecide?: { regular?: number; section8?: number };
}) {
  const items = [
    review && { href: '/collections/review', label: 'Monthly review', count: toDecide?.regular || null },
    review && { href: '/collections/review?run=section8', label: 'Section 8 run', count: toDecide?.section8 || null },
    cases && { href: '/collections/cases', label: 'Cases' },
  ].filter(Boolean) as Array<{ href: string; label: string; count?: number | null }>;
  const href = current === 'review' ? '/collections/review' : current === 'section8' ? '/collections/review?run=section8' : '/collections/cases';
  return items.length > 1 ? <TabLinks label="NTQ" items={items} current={href} /> : null;
}
