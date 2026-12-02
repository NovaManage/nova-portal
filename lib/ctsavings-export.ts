/**
 * The MyCTSavings participant export, read for one run.
 *
 * The real file carries full SSNs, dates of birth, home addresses, emails and
 * phone numbers. It is read here, in memory, and only seven columns survive:
 * Participant ID, the name, Eligibility Status, Entry Date, YTD Employee
 * Contribution and Savings Rate Election. Nothing else is stored, logged or
 * sent to a browser — not even the original file: what is kept is a copy
 * rebuilt from the kept columns.
 */

import { parseCsv } from '@/lib/payroll-import';

export const KEEP = ['Participant ID', 'First Name', 'Middle Name', 'Last Name', 'Eligibility Status',
  'Entry Date', 'YTD Employee Contribution', 'Savings Rate Election', 'External Payroll ID'] as const;
/** Columns the file must have, to be this export at all. */
const REQUIRED = ['Participant ID', 'First Name', 'Last Name', 'Eligibility Status', 'Savings Rate Election'];
/** "Pending" is a new enrollee: treated like Active, except no "no 401KP" until they are Active. */
export const STATUSES = ['Active', 'Pending', 'Opted Out', 'Ineligible', 'Terminated'];

export type Participant = {
  id: string; first: string; middle: string; last: string; status: string;
  entryDate: string | null; ytd: number | null; ratePct: number | null;
  /** The Fingercheck employee number, as entered in MyCTSavings (leading zeros kept). Blank: null. */
  externalId: string | null;
};

const fromUs = (s: string) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
};

/** Read the export. Throws with a plain message if it is not one; never echoes a cell back. */
export function readExport(text: string): { participants: Participant[]; problems: string[] } {
  const grid = parseCsv(text.replace(/^﻿/, ''));
  const header = (grid[0] ?? []).map((h) => String(h ?? '').trim());
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) {
    throw new Error(`This is not the MyCTSavings participant export: it has no ${missing.join(', ')} column.`);
  }
  const at = (row: string[], col: string) => {
    const i = header.indexOf(col);
    return i < 0 ? '' : String(row[i] ?? '').trim();
  };
  const problems: string[] = [];
  const participants: Participant[] = [];
  grid.slice(1).forEach((row, n) => {
    if (!row.some((c) => String(c ?? '').trim())) return;
    const id = at(row, 'Participant ID');
    if (!/^\d+$/.test(id)) { problems.push(`Row ${n + 2}: no Participant ID.`); return; }
    const status = at(row, 'Eligibility Status');
    if (!STATUSES.includes(status)) problems.push(`Participant ${id}: status "${status.slice(0, 20)}" is not one the portal knows.`);
    const rate = /^(\d+(?:\.\d+)?)\s*%$/.exec(at(row, 'Savings Rate Election'));
    const ytd = at(row, 'YTD Employee Contribution').replace(/[$,]/g, '');
    participants.push({
      id, first: at(row, 'First Name'), middle: at(row, 'Middle Name'), last: at(row, 'Last Name'), status,
      entryDate: fromUs(at(row, 'Entry Date')), ytd: ytd && Number.isFinite(Number(ytd)) ? Number(ytd) : null,
      ratePct: rate ? Number(rate[1]) : null,
      // Text, never a number: "0004" and "000078" keep their zeros.
      externalId: at(row, 'External Payroll ID') || null,
    });
  });
  return { participants, problems };
}

/** The copy kept with the run: the kept columns only, as CSV. */
export function redactedCsv(ps: Participant[]) {
  const q = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const usDate = (d: string | null) => d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : '';
  return [KEEP.join(','), ...ps.map((p) => [p.id, p.first, p.middle, p.last, p.status, usDate(p.entryDate),
    p.ytd ?? '', p.ratePct != null ? `${p.ratePct}%` : '', p.externalId ?? ''].map(q).join(','))].join('\r\n');
}

/** Everything about an upload that is ever stored: the kept columns and their CSV. */
export function toStored(text: string) {
  const { participants, problems } = readExport(text);
  return { participants, problems, rows: participants, row_count: participants.length,
    redacted_csv: redactedCsv(participants) };
}

/* -------------------------------------------------------------- matching */

const words = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
const SUFFIX = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);

/**
 * The Fingercheck employee a participant is, by name — only when exactly one
 * fits: same last name (ignoring suffixes like Jr), same first given name.
 * Middle names and initials are ignored. "Emilio Ferro F Torrisi" is
 * "Torrisi, Emilio ferro F". Two that fit, or none: no proposal.
 */
export function proposeMatch(p: Participant, employees: { id: string; number: string; lastFirst: string }[]) {
  const last = words(p.last).filter((w) => !SUFFIX.has(w)).join(' ');
  const first = words(p.first)[0] ?? '';
  if (!last || !first) return null;
  const fits = employees.filter((e) => {
    const [l, f = ''] = e.lastFirst.split(',');
    return words(l).filter((w) => !SUFFIX.has(w)).join(' ') === last && (words(f)[0] ?? '') === first;
  });
  return fits.length === 1 ? fits[0] : null;
}

export const fullName = (p: Participant) => [p.first, p.middle, p.last].filter(Boolean).join(' ');
