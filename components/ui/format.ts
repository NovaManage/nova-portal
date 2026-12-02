/**
 * How the portal shows numbers, dates and times. Display only: calculations stay in lib/.
 *
 * The owner's rules (DESIGN.md, "Display rules"):
 * - money is right-aligned in tabular figures with two decimals; a negative is shown in
 *   brackets, ($1,284.50), never with a minus or in red;
 * - whole dollars only on a headline figure that asks for it (`whole`);
 * - zero is a value: $0.00, never blank;
 * - a percentage is always the number, never N/A or a dash;
 * - dates read "Nov 16, 2026"; times are 12-hour with AM/PM; both in New York.
 */

const TZ = 'America/New_York';

type Num = number | string | null | undefined;
const num = (n: Num): number | null => {
  if (n === null || n === undefined || n === '') return null;
  const v = typeof n === 'string' ? Number(n.replace(/[$,\s]/g, '')) : n;
  return Number.isFinite(v) ? v : null;
};

/** $1,284.50 · ($1,284.50) · $0.00. `missing` is what an absent value reads as (default an em dash). */
export function fmtMoney(n: Num, opts: { whole?: boolean; missing?: string; sign?: boolean } = {}): string {
  const v = num(n);
  if (v === null) return opts.missing ?? '—';
  const dp = opts.whole ? 0 : 2;
  const s = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', currencySign: 'accounting',
    minimumFractionDigits: dp, maximumFractionDigits: dp,
  }).format(opts.whole ? Math.round(v) : v);
  // A positive change shown with its sign, e.g. "+$120.00" against last run.
  return opts.sign && v > 0 ? `+${s}` : s;
}

/** 12.5% · 0.0% · (3.2%) for a fall. Never N/A: a missing value is said in words by the caller. */
export function fmtPct(n: Num, dp = 1): string {
  const v = num(n);
  if (v === null) return '0.0%';
  const s = `${Math.abs(v).toFixed(dp)}%`;
  return v < 0 ? `(${s})` : s;
}

/** 1,284 */
export function fmtInt(n: Num): string {
  const v = num(n);
  return v === null ? '0' : Math.round(v).toLocaleString('en-US');
}

/** "Nov 16, 2026" from a calendar day (yyyy-mm-dd) or a timestamp, in New York. */
/** `missing` is what an absent day reads as, in words where it matters ("Not recorded"); default a dash. */
export function fmtDate(d: string | Date | null | undefined, opts: { year?: boolean; weekday?: boolean; missing?: string } = {}): string {
  if (!d) return opts.missing ?? '—';
  const date = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00Z`) : new Date(d);
  if (Number.isNaN(date.getTime())) return opts.missing ?? '—';
  return date.toLocaleDateString('en-US', {
    timeZone: TZ, month: 'short', day: 'numeric', year: opts.year === false ? undefined : 'numeric',
    weekday: opts.weekday ? 'long' : undefined,
  });
}

/** "6:20 AM" in New York. */
export function fmtTime(d: string | Date | null | undefined): string {
  if (!d) return '—';
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true });
}

/** "Nov 16, 6:20 AM" */
export function fmtDateTime(d: string | Date | null | undefined): string {
  if (!d) return '—';
  return `${fmtDate(d, { year: false })}, ${fmtTime(d)}`;
}

/** "1 policy" / "3 policies" */
export function plural(n: number, one: string, many?: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : (many ?? `${one}s`)}`;
}

/**
 * A headline amount in short form, "$1.2M" / "$84.3K" / "$950.00". The owner's rule: a
 * compact amount is never shown alone; it always carries its exact value to the cent
 * beside or beneath it (`fmtMoney`). Negatives in brackets, as everywhere.
 */
export function fmtCompact(n: Num): string {
  const v = num(n);
  if (v === null) return '—';
  if (Math.abs(v) < 1000) return fmtMoney(v);
  const s = '$' + new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(Math.abs(v));
  return v < 0 ? `(${s})` : s;
}
