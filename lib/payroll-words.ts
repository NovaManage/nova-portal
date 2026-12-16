/**
 * Names and departments in plain words, for the page. Display only: nothing
 * is matched on these — matching keeps using employee numbers and codes.
 */

const cap = (w: string) => w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w;
const SMALL_UPPER = new Set(['llc', 'sbm', 'ii', 'iii', 'iv']);

/** A word in title case, keeping hyphens and apostrophes ("o'neil" → "O'Neil"), LLC/SBM in capitals. */
function titleWord(w: string) {
  if (SMALL_UPPER.has(w.toLowerCase())) return w.toUpperCase();
  if (/^[A-Za-z]$/.test(w)) return w.toUpperCase();
  return w.split(/([-'])/).map((p) => (p === '-' || p === "'" ? p : cap(p))).join('');
}

/** "Galvan tirado, Nolan" → "Galvan Tirado, Nolan"; "Llc, Penhale" → "Penhale LLC". */
export function personName(lastFirst: unknown): string {
  const s = String(lastFirst ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const [last, ...rest] = s.split(',');
  const first = rest.join(',').trim();
  const t = (x: string) => x.split(' ').filter(Boolean).map(titleWord).join(' ');
  if (/^llc$/i.test(last.trim()) && first) return `${t(first)} LLC`;
  return first ? `${t(last)}, ${t(first)}` : t(last);
}

/**
 * The first name, for "Answered by Rufus, Tue 2:14 PM". Names come as "First Last" (an account's name) or
 * "Last, First" (Fingercheck's LastFirst); splitting on the comma alone showed "Last, First" as the last
 * name (consistency plan B2). The one way for every payroll screen; `none` when there is no name.
 */
export function firstName(n: unknown, none = 'someone'): string {
  const s = String(n ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return none;
  const [before, ...after] = s.split(',');
  const first = after.join(',').trim() ? after.join(',').trim() : before.trim();
  const word = first.split(' ').find(Boolean) ?? '';
  return word ? titleWord(word) : none;
}

/** Title case for a place written in capitals ("NOVA SOUTH" → "Nova South"); mixed case is left alone. */
export function placeName(s: unknown): string {
  const t = String(s ?? '').trim();
  if (!t) return '';
  if (t !== t.toUpperCase()) return t;
  return t.split(' ').map(titleWord).join(' ');
}

/** Each time-card rule in plain words: on the review page and in the reviewer's email alike. */
export const RULE_NAMES: Record<string, string> = {
  iojm: 'Job differs in and out', missing_punch: 'Missing punch', off_hours: 'Early or late punch',
  department_changed: 'Not the usual department or position', overtime_over_5: 'Over 5 hours of overtime',
  no_job: 'Not on a unit', time_off_request: 'Time off without a request', gas: 'Gas', not_to_payroll: 'Not going to payroll',
  dead_property: 'Garden', stale_rate: 'Old rate on the time card', register_split: 'Split by hours',
};

/**
 * The pulled data with each department named as the portal names it (Setup →
 * Maintenance & security), not as Fingercheck does: Fingercheck's names after a
 * person go stale when the person changes ("SP M5" was still "Gordon Nevin").
 * Codes are untouched, so nothing that matches on them changes.
 */
export function withDeptNames<T extends Record<string, any>>(data: T, departments: { code: string; description: string | null }[]): T {
  if (!data || !departments.length) return data;
  const mine = new Map(departments.filter((d) => d.description?.trim()).map((d) => [d.code.trim(), d.description!.trim()]));
  const fc = (data.cost_centers_1 ?? []) as any[];
  const seen = new Set(fc.map((c) => String(c.Code).trim()));
  return { ...data, cost_centers_1: [
    ...fc.map((c) => mine.has(String(c.Code).trim()) ? { ...c, FingercheckDescription: c.Description, Description: mine.get(String(c.Code).trim()) } : c),
    ...[...mine].filter(([code]) => !seen.has(code)).map(([Code, Description]) => ({ Code, Description })),
  ] };
}

/**
 * A Fingercheck department in words. SBM's teams are named after a person in
 * Fingercheck ("SP J3" is "Nolan G"), which reads as a person: they are said
 * as "SBM janitor (Nolan G)", "SBM maintenance (Jonas Ramsey)".
 */
export function teamLabel(code: unknown, description?: unknown): string {
  const c = String(code ?? '').trim();
  const d = String(description ?? '').trim();
  if (!c) return '';
  if (c === 'SP') return 'SBM portfolio';
  const m = /^SP\s*([JMS])\s*\d+$/i.exec(c);
  if (m) {
    const kind = { J: 'janitor', M: 'maintenance', S: 'security' }[m[1].toUpperCase() as 'J' | 'M' | 'S'];
    return d ? `SBM ${kind} (${d})` : `SBM ${kind}`;
  }
  return d ? placeName(d) : c;
}

/**
 * Words that are not a reason. "Approved", "done", "ok" say that someone
 * decided, not what makes the item right — and the whole point of the note is
 * that the next person to read the run can see why it was left as it was.
 */
const FILLER = new Set(['a', 'all', 'accept', 'accepted', 'agree', 'agreed', 'already', 'and', 'approve',
  'approved', 'as', 'be', 'by', 'check', 'checked', 'confirm', 'confirmed', 'correct', 'did', 'do', 'done',
  'fine', 'fix', 'fixed', 'for', 'good', 'great', 'handled', 'he', 'her', 'here', 'him', 'his', 'i', 'is',
  'it', 'its', 'me', 'my', 'na', 'no', 'not', 'noted', 'nothing', 'now', 'of', 'ok', 'okay', 'on', 'per',
  'please', 'resolved', 'right', 'reviewed', 'same', 'she', 'so', 'sure', 'thanks', 'that', 'the', 'their',
  'them', 'they', 'this', 'to', 'true', 'updated', 'was', 'we', 'will', 'yes', 'you', 'your']);

/**
 * Whether a note says anything. Returns what is missing, or null if it reads
 * as a reason: a few words of substance, not a word of agreement.
 */
export function noteExplains(note: string | null | undefined): string | null {
  const t = String(note ?? '').trim();
  if (!t) return 'Say why it is not an error.';
  const words = t.toLowerCase().replace(/[^a-z0-9'\-À-ɏ]+/g, ' ').split(' ').filter(Boolean);
  if (words.length < 3 || t.length < 12) return 'A few more words: say what makes it right, so the run still explains itself next month.';
  if (words.every((w) => FILLER.has(w))) return '“Approved”, “done” or “ok” is not a reason: say what makes it right.';
  return null;
}

/**
 * What the run's history says of a mark on the time-card review: which rule and whose, and the
 * note — never the flag's own words, which can carry pay (an earlier entry read "Fixed: Jane
 * Doe 401KP $45.00 on this check; 5% of $900.00 is $45.00"). The note is the person's own and
 * is masked where it is shown to anyone without every pay figure.
 */
export function markHistoryText(what: string, items: { rule: string; who?: string | null }[], note: string | null | undefined,
  titleOf: (rule: string) => string) {
  const n = items.length;
  const rules = [...new Set(items.map((i) => titleOf(i.rule)))].join(', ');
  const whose = n === 1 ? (items[0]?.who ? ` — ${items[0].who}` : '') : ` — ${n} items${items[0]?.who ? ` for ${items[0].who}` : ''}`;
  return `${what}: ${rules}${whose}${note?.trim() ? ` — “${note.trim()}”` : ''}`;
}
