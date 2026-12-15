import { courtStatus, followUp, daysToFollowUp, sheetSort, daysBetween, stipState } from '@/lib/collections';
import { courtStep } from '@/lib/collections-court';

/** The legal statuses in the order a case moves through them. */
export const LEGAL_ORDER = ['Sent to attorney', 'Filed WSC', 'Return date', 'Default denied', 'Court', 'Default Judgment', 'Judgment', 'Stipulation', 'Non-compliance', 'Filed for execution', 'Execution', 'Motion to open', 'Eviction date', 'Judgment kept', 'Case closed'];

/** The register's Advance names the step it advances. */
const STEP_SHORT: Record<string, string> = {
  filed: 'Filing date', return: 'Return date', appeared: 'Appearance', default_filed: 'Default filed', default_judgment: 'Judgment',
  court_date: 'Court date', court_result: 'Court result', stip: 'Stipulation', execution: 'Execution', eviction_date: 'Eviction date',
  evicted: 'Close the case', motion_date: 'Hearing date', motion_result: 'Motion order', judgment_kept: 'Rent check',
};

/**
 * The Legal cases register's filters, kept for the session as `coll.legal.filters` wherever they are
 * shown: the Legal cases page and the list beside a legal case are one set (owner, Dec 14 2026).
 * `status`: any number of statuses (owner, Nov 2026); none is every one. A kept filter from before was one status, a string.
 */
// Location, portfolio, group and property are the one property filter, kept apart under `coll.legal` (usePropertyPick).
export type LegalFilters = { tab: 'cases' | 'stip'; status: string[] | string; focus: '' | 'overdue' | 'today'; closed: boolean; q: string };
export const LEGAL_START: LegalFilters = { tab: 'cases', status: [], focus: '', closed: false, q: '' };
export const statusesOf = (v: LegalFilters['status']) => (Array.isArray(v) ? v : v ? [v] : []);

/** Each case with where it stands: its status, follow-up, stipulation state and what is overdue. Pure. */
export function enrichLegal(rows: any[], today: string) {
  return rows.map((r) => {
    const ct = r.court ?? {};
    // A case on hold is not overdue: its follow-up is the day the hold ends.
    const fu = followUp(r.sent_attorney_on, ct, r.closed_on, r.status === 'closed' ? null : r.hold_until);
    const st = courtStatus(r.sent_attorney_on, ct, r.closed_on);
    const ss = st === 'Stipulation' ? stipState(r.stip, today) : null;
    // A stipulation is due on its next payment, not on a follow-up.
    const due = ss ? (ss.next?.due ?? null) : fu.date;
    const days = ss ? (due ? daysBetween(today, due) : null) : daysToFollowUp(fu, today);
    // Held on a promise to pay: nothing is overdue until the hold ends (owner, Nov 2026).
    const held = Boolean(r.hold_until && r.hold_until > today && r.status !== 'closed');
    const missed = ss && !held ? ss.payments.filter((p) => !p.paid && p.late).length : 0;
    return { ...r, ct, status: st, fu, ss, due, days, missed, held, step: st === 'Case closed' ? '' : (STEP_SHORT[courtStep(r).key] ?? 'Advance') };
  });
}

// Overdue: a follow-up past its date, or a stipulation payment not in Rent Manager. A payment due today needs nothing yet.
export const isOverdue = (r: any) => r.status !== 'Case closed' && (r.ss ? r.missed > 0 : r.days != null && r.days < 0);
export const isToday = (r: any) => r.status !== 'Case closed' && !r.ss && r.days === 0;

/**
 * What the filters leave, and what each filter offers. Pure. `inPlace` is the property filter's pick
 * (matchesPick on the case's property); `placeRows` are the properties of what the tab leaves, for its counts.
 */
export function legalView(enriched: ReturnType<typeof enrichLegal>, f: LegalFilters, inPlace: (r: any) => boolean = () => true) {
  const stips = enriched.filter((r) => r.status === 'Stipulation');
  const active = enriched.filter((r) => r.status !== 'Stipulation');
  const inTab = (f.tab === 'stip' ? stips : active).filter((r) => f.closed || r.status !== 'Case closed');
  const placeRows = inTab.map((r) => r.property_id as string | null);
  const base = inTab.filter(inPlace);
  const overdue = base.filter(isOverdue).length;
  const dueToday = base.filter(isToday).length;
  const t = f.q.trim().toLowerCase();
  const picked = statusesOf(f.status);
  const shown = sheetSort(base.filter((r) => (!picked.length || picked.includes(r.status)) && (!f.focus || (f.focus === 'overdue' ? isOverdue(r) : isToday(r)))
    && (!t || `${r.name} ${r.property_short ?? ''} ${r.unit ?? ''} ${r.docket_no ?? ''}`.toLowerCase().includes(t))));
  const statuses = LEGAL_ORDER.filter((x) => x !== 'Stipulation' && base.some((r) => r.status === x));
  const dirty = Boolean(picked.length || f.focus || f.closed || f.q);
  return { stips, active, base, placeRows, overdue, dueToday, picked, shown, statuses, dirty,
    statusItems: statuses.map((x) => ({ key: x, label: x, count: base.filter((r) => r.status === x).length })),
    tabCounts: { cases: active.filter((r) => r.status !== 'Case closed').length, stip: stips.length } };
}
