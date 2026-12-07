/**
 * Leasing: reading the old Zillow inquiries sheet into leads, once (owner, Dec 7 2026: "reports and
 * history"). The sheet has a tab per property (per year from 2026), filled by an Apps Script from the
 * leasing inbox: the date it came in, name, email, phone, then columns the team typed into by hand:
 * Welcome Email, Contacted ("<agent> 1/2"), Showed (a date, "showed", "no show", or what happened),
 * Applied, Approve, Move in. Pure functions, so scripts/test-leasing-sheet.mts checks each rule on
 * invented rows.
 *
 * What the sheet can't say is left out rather than guessed: the contact has a day but no time, so a
 * sheet lead's answer speed is never timed (`timed: false`), and a lead the sheet left open more than
 * 45 days ago is closed with SHEET_CLOSED, kept out of the lost-reason insight, so the portal's
 * follow-up list doesn't fill with last year's renters.
 */
import { cleanName, normEmail, normPhone, type Stage } from '@/lib/leasing-core';
import { nyToIso } from '@/lib/leasing-sync-core';

export const SHEET_CLOSED = 'Closed when the inquiries sheet was brought in';
const OPEN_DAYS = 45;

export type SheetLead = {
  row: number;                    // 1-based row in the tab, so a second import finds the same row
  received_at: string; name: string | null; email: string | null; phone: string | null;
  contacted: string | null; contacted_at: string | null; agent_word: string | null;
  showed: string | null; reached: Stage; stage: Stage; lost_reason: string | null;
};
export type TabRead = { leads: SheetLead[]; skipped: { duplicate: number; noDate: number; empty: number }; header: boolean };

const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const blank = (s: string) => !s || /^(no|n|-|–|x\s*no|not yet|n\/a)$/i.test(s);
const RANK: Stage[] = ['new', 'contacted', 'booked', 'showed', 'applied', 'approved', 'moved'];

/** "1/1/2026 0:30:13" or "5/14/2025 12:18" as New York time → ISO; anything else null. */
export function sheetDate(s: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?)?/.exec(norm(s));
  if (!m) return null;
  const [mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return nyToIso(`${y}-${pad(mo)}-${pad(d)}`, m[4] ? `${m[4]}:${m[5]}` : '12:00');
}

/**
 * A day typed as "1/2" or "12/30" after the lead came in: the year is the lead's, or the next one when
 * the day is before the lead (a lead from Dec 30 contacted "1/2"). Noon New York, never before the lead.
 */
export function typedDay(text: string, after: string): string | null {
  const m = /(?:^|\D)(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?!\d)/.exec(text);
  if (!m) return null;
  const [mo, d] = [Number(m[1]), Number(m[2])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const base = new Date(after);
  const yLead = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric' }).format(base));
  const pad = (n: number) => String(n).padStart(2, '0');
  let y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : yLead;
  let iso = nyToIso(`${y}-${pad(mo)}-${pad(d)}`, '12:00');
  if (!m[3] && iso && Date.parse(iso) < +base - 86_400_000) iso = nyToIso(`${++y}-${pad(mo)}-${pad(d)}`, '12:00');
  if (!iso) return null;
  return Date.parse(iso) < +base ? after : iso;
}

/** The first word of "brittany 1/2" when it is a name, lower case, for matching an agent. */
export function agentWord(text: string): string | null {
  const m = /^([a-z][a-z'-]{1,20})\b/i.exec(norm(text));
  if (!m) return null;
  const w = m[1].toLowerCase();
  return /^(yes|no|left|called|texted|sent|went|phone|number|voicemail|vm|duplicate|email|emailed|not|did|spoke|need|wrong)$/.test(w) ? null : w;
}

/** How far the Showed cell got: a day or "showed" is a showing; "no show" or "cancelled" is a booking that didn't happen. */
export function showedStep(text: string): Stage | null {
  const t = norm(text).toLowerCase();
  if (!t) return null;
  if (/no[\s-]?show|didn'?t (show|come)|did not (show|come)|cancel/.test(t)) return 'booked';
  if (/\bshowed\b|\bshown\b|\bcame\b|\bseen\b|\bviewed\b|^(yes|y|done|✓|✔|x)$/.test(t)) return 'showed';
  if (/\d{1,2}\/\d{1,2}/.test(t) || /\b\d{1,2}(:\d{2})?\s*(am|pm)\b/.test(t)) return 'booked';
  return null;
}

/** The columns by their header, wherever the header row is in the first rows. */
function header(rows: string[][]): { at: number; col: Record<string, number> } | null {
  for (let i = 0; i < Math.min(rows.length, 6); i++) {
    const r = rows[i].map((c) => norm(c).toLowerCase());
    const name = r.findIndex((c) => c === 'name');
    if (name < 0) continue;
    const find = (re: RegExp) => r.findIndex((c) => re.test(c));
    return { at: i, col: { date: 0, name, email: find(/^e-?mail/), phone: find(/phone/), contacted: find(/^contacted/), showed: find(/^show/),
      applied: find(/^appl/), approved: find(/^approv/), moved: find(/^move/) } };
  }
  return null;
}

/** One tab's rows as leads, with what was left out and why. */
export function readTab(rows: string[][], now: Date): TabRead {
  const skipped = { duplicate: 0, noDate: 0, empty: 0 };
  const h = header(rows);
  if (!h) return { leads: [], skipped, header: false };
  const cell = (r: string[], k: string) => (h.col[k] >= 0 ? norm(r[h.col[k]]) : '');
  const leads: SheetLead[] = [];
  for (let i = h.at + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const name = cleanName(cell(r, 'name')), email = normEmail(cell(r, 'email')), phone = normPhone(cell(r, 'phone'));
    if (!name && !email && !phone) { skipped.empty++; continue; }
    const received = sheetDate(cell(r, 'date'));
    if (!received) { skipped.noDate++; continue; }
    const contacted = cell(r, 'contacted'), showed = cell(r, 'showed');
    if (/duplicate/i.test(`${contacted} ${showed}`)) { skipped.duplicate++; continue; }
    let reached = 'new' as Stage;
    const bump = (s: Stage | null) => { if (s && RANK.indexOf(s) > RANK.indexOf(reached)) reached = s; };
    if (!blank(contacted)) bump('contacted');
    if (!blank(showed)) { bump('contacted'); bump(showedStep(showed)); }
    if (!blank(cell(r, 'applied'))) bump('applied');
    if (!blank(cell(r, 'approved'))) bump('approved');
    if (!blank(cell(r, 'moved'))) bump('moved');
    const old = +now - Date.parse(received) > OPEN_DAYS * 86_400_000;
    const closed = old && reached !== 'moved';
    leads.push({
      row: i + 1, received_at: received, name, email, phone,
      contacted: blank(contacted) ? null : contacted.slice(0, 300),
      contacted_at: reached === 'new' ? null : (!blank(contacted) && typedDay(contacted, received)) || received,
      agent_word: blank(contacted) ? null : agentWord(contacted), showed: blank(showed) ? null : showed.slice(0, 300),
      reached, stage: closed ? 'lost' : reached, lost_reason: closed ? SHEET_CLOSED : null,
    });
  }
  return { leads, skipped, header: true };
}

/** The sheet's id from its link, or the id itself. */
export function sheetId(s: string): string | null {
  const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/.exec(s) ?? /^([a-zA-Z0-9_-]{20,})$/.exec(norm(s));
  return m ? m[1] : null;
}

/** What a lead from the sheet says in its "from" line, and how the reports know its contact isn't timed. */
export const SHEET_DETAIL = 'From the inquiries sheet';
