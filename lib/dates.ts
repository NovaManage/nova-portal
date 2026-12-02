/**
 * A date formatter, made once for each locale and set of options and then reused. Making one is
 * slow (about 50 µs) and formatting with one is fast: a page that turned 11,000 work orders into
 * New York days, making a formatter for each, spent over half a second on it on the server and
 * again in the browser (the technicians page, Nov 24 2026). Same arguments, same formatter, same text.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();
export function dtf(locale: string, opts: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(opts)}`;
  let f = formatters.get(key);
  if (!f) { f = new Intl.DateTimeFormat(locale, opts); formatters.set(key, f); }
  return f;
}

/**
 * The business day.
 *
 * The server's clock is UTC, and from 7 or 8 in the evening in New York it is
 * already tomorrow there. Every "today" that a deadline, a period end or a
 * month is judged against is New York's day, read here — in the browser too,
 * so a form's default date is the office's date wherever it is opened.
 */
export function todayNY(now: Date = new Date()): string {
  return dtf('en-CA', { timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Now in New York as a local date and time, "2026-11-10T14:05:09": what Rent Manager reads a note's date as. */
export function nowNY(now: Date = new Date()): string {
  const p = Object.fromEntries(dtf('en-CA', { timeZone: 'America/New_York', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * A day in the portal's words, for text people read (screens, emails, history notes): "Nov 18", the year
 * only when it is not this year in New York ("Nov 18, 2025"), the weekday in front when asked
 * ("Mon, Oct 26"). Never 11/18/26 (owner, Nov 2026: "Nov 18 everywhere"). Files and APIs that need
 * MM/DD/YYYY (Fingercheck, Rent Manager comments, exports) keep their own formats.
 */
export function dayWords(iso: string | null | undefined, opts: { weekday?: boolean; year?: boolean; today?: string } = {}): string {
  const s = String(iso ?? '').slice(0, 10);
  const [y, m, d] = s.split('-').map(Number);
  if (!y || !m || !d || m > 12 || d > 31) return '';
  const day = `${MON[m - 1]} ${d}`;
  const showYear = opts.year ?? y !== Number((opts.today ?? todayNY()).slice(0, 4));
  const dated = showYear ? `${day}, ${y}` : day;
  return opts.weekday ? `${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${dated}` : dated;
}
