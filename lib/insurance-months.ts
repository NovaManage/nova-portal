/**
 * The twelve months Insurance shows cash for: this month in New York and the eleven after it.
 *
 * The Overview drew twelve months and Analytics thirteen (visual sweep, Nov 2026), both under the
 * words "twelve months": the expected-renewals view (v_expected_renewal_cash) reaches 18 months
 * ahead, the Overview kept only its twelve, and Analytics plotted every month the views returned.
 * Both pages, and a limited person's overview, take their months from here and their cash through
 * cashByMonth, which keeps only those months.
 *
 * Pure. Amounts are added in integer cents and handed back in dollars.
 */
import { todayNY } from '@/lib/dates';

/** How many months the cash figures cover. */
export const CASH_MONTHS = 12;

/** The first of this month (in New York) and the n − 1 after it, as YYYY-MM-01. */
export function cashMonths(today: string = todayNY(), n: number = CASH_MONTHS): string[] {
  const [y, m] = today.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
  });
}

type CashRow = { period_month: string; amount: unknown };
export type CashMonth = { period_month: string; scheduled: number; renewal: number; total: number };

/** Each month of the window, an empty one as zero: scheduled payments, renewals falling due, and both. */
export function cashByMonth(months: string[], scheduled: CashRow[], renewals: CashRow[]): CashMonth[] {
  const cents = (rows: CashRow[]) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.period_month, (m.get(r.period_month) ?? 0) + Math.round(Number(r.amount ?? 0) * 100));
    return m;
  };
  const s = cents(scheduled), r = cents(renewals);
  return months.map((month) => {
    const a = s.get(month) ?? 0, b = r.get(month) ?? 0;
    return { period_month: month, scheduled: a / 100, renewal: b / 100, total: (a + b) / 100 };
  });
}

/**
 * The scheduled payments the cash figures count, one row per payment with its policy, so a page
 * can narrow them to the policies covering a property. The rule is the one v_cash_forecast had:
 * escrowed policies are paid by the servicer, so they are not Nova's cash, and only policies still
 * active or run to expiry pay (a cancelled or rewritten one pays nothing more); a policy with no pay
 * type yet is left out.
 *
 * Analytics used to read v_cash_forecast, a sum by month with no policy on it, so picking a
 * property dropped every scheduled payment (Nov 2026). The Overview reads the same rows.
 */
export type CashEvent = { policy_id: string; due_date: string; amount: unknown; kind?: string;
  policies: { pay_type: string | null; status: string | null } | null };
export type PolicyCash = { period_month: string; policy_id: string; amount: number; due_date: string; kind: string };

export function scheduledCash(events: CashEvent[]): PolicyCash[] {
  return events
    /* No pay type yet means nobody knows who pays it, so it is not counted (as the view's SQL had it). */
    .filter((e) => e.policies?.pay_type && e.policies.pay_type !== 'escrow' && ['active', 'expired'].includes(String(e.policies.status)))
    .map((e) => ({ period_month: `${e.due_date.slice(0, 7)}-01`, policy_id: e.policy_id, amount: Number(e.amount ?? 0),
      due_date: e.due_date, kind: e.kind ?? 'payment' }));
}

/** The window's payments, read with the person's own session (row level security applies). */
export async function readScheduledCash(sb: any, months: string[]): Promise<PolicyCash[]> {
  const last = months[months.length - 1];
  const [y, m] = last.split('-').map(Number);
  const end = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const out: CashEvent[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('cash_events').select('policy_id, due_date, amount, kind, policies:policies_seen(pay_type, status)')
      .gte('due_date', months[0]).lt('due_date', end).order('due_date').order('id').range(from, from + 999);
    if (error) throw new Error(`Scheduled payments could not be read: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return scheduledCash(out);
}
