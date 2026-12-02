/** Reading the files Fingercheck produces. */

import { serialToDate } from '@/lib/sheet-file';

export type ImportSource =
  'contractor' | 'payroll_entry' | 'department' | 'property_manager' | 'commission';

export const SOURCES: Record<ImportSource, {
  label: string; file: string; runType: string; columns: string[]; blurb: string;
}> = {
  contractor: {
    label: 'Contractor punches', file: 'Contractors Pay Export', runType: 'regular',
    columns: ['Employee Number','LastFirst','Date Worked','Time In','Time Out','Hours','JobPunch','Code','Rate'],
    blurb: 'One row per punch. Gas lines come across with the rest and are shared over the day.',
  },
  payroll_entry: {
    label: 'Payroll Entry Earnings', file: 'Payroll Entry Earnings', runType: 'regular',
    columns: ['EmployeeNumber','Last First','Base Rate','Check Date','Period Begin','Period End',
      'EarningHours_RG1','EarningAmount_RG1','EarningHours_RG2','EarningAmount_RG2',
      'EarningHours_OT1','EarningAmount_OT1','EarningHours_OT2','EarningAmount_OT2',
      'EarningHours_Gas','EarningAmount_Gas','EarningHours_PTO','EarningAmount_PTO',
      'EarningHours_SK','EarningAmount_SK','EarningHours_HO','EarningAmount_HO',
      'EarningHours_OC','EarningAmount_OC'],
    blurb: 'The rate Fingercheck pays each contractor (Base Rate), from the payroll entry. '
      + 'One row per contractor. The amounts are still zero at this stage — only the rate '
      + 'and the hours matter here.',
  },
  department: {
    label: 'Department totals', file: 'Department Expense Totals', runType: 'regular',
    columns: ['Department Code','Department Description','Gross','Net Pay','Taxes EE','Taxes ER','Deductions','Total'],
    blurb: 'Workers comp is worked out here from the gross at the department rate, not taken from the file.',
  },
  property_manager: {
    label: 'Property manager pay', file: 'PM Payroll Export', runType: 'regular',
    columns: ['Department','FirstLast','Gross','Net Pay','EE Taxes','ER Taxes','Deductions','Total'],
    blurb: 'Who each manager looks after is a setting, not part of this file — it barely changes.',
  },
  commission: {
    label: 'Approved commission', file: 'Commission Expense with Notes', runType: 'commission',
    columns: ['Employee Number','FirstLast','PayNumber','Code','Code1','Quantity','Amount','RecordType','Department','RequestStatus','Job Code','Note'],
    blurb: 'Only approved rows are read. The note travels with the row so it can be checked on review.',
  },
};

export const SOURCES_FOR = (runType: string) =>
  (Object.keys(SOURCES) as ImportSource[]).filter((k) => SOURCES[k].runType === runType);

/** Kept for a pasted block; a file goes through readSheetBytes instead. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.slice(0, clean.indexOf('\n') === -1 ? undefined : clean.indexOf('\n'));
  const sep = firstLine.split('\t').length > firstLine.split(',').length ? '\t' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < clean.length; i += 1) {
    const c = clean[i];
    if (quoted) {
      if (c === '"') {
        if (clean[i + 1] === '"') { field += '"'; i += 1; }
        else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"') { quoted = true; continue; }
    if (c === sep) { row.push(field); field = ''; continue; }
    if (c === '\r') continue;
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }

  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

const clean = (s: string | undefined) => (s ?? '').trim();
const num = (s: string | undefined) => {
  const n = parseFloat(clean(s).replace(/[$,\s]/g, ''));
  return Number.isNaN(n) ? 0 : n;
};

/**
 * Fingercheck writes m/d/yyyy, sometimes padded with spaces, and a spreadsheet
 * cell that was typed as a date arrives as Excel's day count instead. All three
 * end up as yyyy-mm-dd.
 */
export function isoDate(raw: string | undefined): string {
  const s = clean(raw);
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (m) {
    const [, mm, dd, yy] = m;
    return `${yy.length === 2 ? `20${yy}` : yy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  // A bare number in Excel's date window is a date, not a quantity: 20000 is
  // 1954 and 80000 is 2119, so nothing else plausibly lands in there.
  const n = Number(s);
  if (Number.isFinite(n) && n > 20000 && n < 80000) return serialToDate(n);
  return s;
}

/** Drops the header row when the first cell reads like the first column name. */
/** Drops the header row when the first cell reads like the first column name. */
export function bodyRows(rows: string[][], firstHeader: string): string[][] {
  if (!rows.length) return rows;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
  return norm(clean(rows[0][0])) === norm(firstHeader) ? rows.slice(1) : rows;
}

/** A row in the file that the run did not read, and why. */
export type ExcludedRow = { sourceRow: number; reason: string; cells: string[] };
/** The file's own grand-total row, kept so the run can be reconciled against it. */
export type ControlTotal = { gross: number; erTax: number; total: number; sourceRow: number };

export type ParsedImport = {
  rows: any[];
  excluded: ExcludedRow[];
  control: ControlTotal | null;
  gridRows: number;
};

/**
 * Reads a Fingercheck file.
 *
 * The rule throughout: a row that carries money or hours is always read, even
 * when something about it is missing — a punch with no code still happened, and
 * the run flags it rather than losing it. Only a row that carries nothing, or
 * the file's own totals line, is left out, and both are listed so the run can
 * show what it did not read.
 */
export function parseImport(source: ImportSource, grid: string[][]): ParsedImport {
  const spec = SOURCES[source];
  const headerSkipped = grid.length > 0
    && ((s: string) => s.toLowerCase().replace(/[^a-z]/g, ''))(clean(grid[0][0]))
       === ((s: string) => s.toLowerCase().replace(/[^a-z]/g, ''))(spec.columns[0]);
  const body = headerSkipped ? grid.slice(1) : grid;
  const rowNumber = (i: number) => i + 1 + (headerSkipped ? 1 : 0);

  const rows: any[] = [];
  const excluded: ExcludedRow[] = [];
  let control: ControlTotal | null = null;
  const leave = (i: number, reason: string, c: string[]) =>
    excluded.push({ sourceRow: rowNumber(i), reason, cells: c.map(clean) });

  body.forEach((c, i) => {
    const sourceRow = rowNumber(i);
    const empty = !c.some((x) => clean(x) !== '');
    if (empty) return;

    switch (source) {
      case 'contractor': {
        // A punch is real if it names someone. Hours with no code are still
        // hours: they come through and the run refuses to export until the
        // code is filled in.
        if (!clean(c[1])) { leave(i, 'No employee on the row', c); return; }
        rows.push({
          sourceRow, employeeNumber: clean(c[0]), employee: clean(c[1]),
          date: isoDate(c[2]), hours: num(c[5]),
          code: clean(c[6]), item: clean(c[7]) || null, rate: num(c[8]),
        });
        return;
      }
      case 'payroll_entry': {
        /* One row per contractor, written before processing: the amounts are
           all zero until Fingercheck prices the run, so what is read here is
           the rate it will pay and the hours it will pay it on. */
        const number = clean(c[0]);
        const name = clean(c[1]);
        if (!number && !name) { leave(i, 'No contractor on the row', c); return; }
        rows.push({
          sourceRow,
          employeeNumber: number,
          employee: name,
          baseRate: num(c[2]),
          checkDate: isoDate(c[3]), periodBegin: isoDate(c[4]), periodEnd: isoDate(c[5]),
          rg1: num(c[6]), rg2: num(c[8]), ot1: num(c[10]), ot2: num(c[12]),
          gas: num(c[14]), pto: num(c[16]), sick: num(c[18]), holiday: num(c[20]),
          other: num(c[22]),
        });
        return;
      }
      case 'department': {
        const code = clean(c[0]);
        // Fingercheck writes the grand total as department "0".
        if (code === '0' || !code) {
          if (num(c[2]) || num(c[7])) {
            control = { gross: num(c[2]), erTax: num(c[5]), total: num(c[7]), sourceRow };
            leave(i, 'The file\u2019s total line \u2014 kept as a check, not billed', c);
          } else leave(i, 'No department code on the row', c);
          return;
        }
        rows.push({
          sourceRow, code, description: clean(c[1]),
          gross: num(c[2]), erTax: num(c[5]), total: num(c[7]),
        });
        return;
      }
      case 'property_manager': {
        // The totals line is the one with no name against it.
        if (!clean(c[1])) {
          if (num(c[2]) || num(c[7])) {
            control = { gross: num(c[2]), erTax: num(c[5]), total: num(c[7]), sourceRow };
            leave(i, 'The file\u2019s total line \u2014 kept as a check, not billed', c);
          } else leave(i, 'No manager named on the row', c);
          return;
        }
        rows.push({
          sourceRow, department: clean(c[0]), name: clean(c[1]),
          gross: num(c[2]), erTax: num(c[5]), total: num(c[7]),
        });
        return;
      }
      case 'commission': {
        const status = clean(c[9]);
        if (status && status.toLowerCase() !== 'approved') {
          leave(i, `Not approved (${status})`, c); return;
        }
        if (!clean(c[1]) && !num(c[6])) { leave(i, 'Nothing on the row to pay', c); return; }
        rows.push({
          sourceRow, employeeNumber: clean(c[0]), employee: clean(c[1]),
          code1: clean(c[4]), amount: num(c[6]),
          department: clean(c[8]), status,
          jobCode: clean(c[10]), note: clean(c[11]) || null,
        });
        return;
      }
    }
  });

  return { rows, excluded, control, gridRows: grid.length };
}

/** The rows on their own, for callers that do not need the audit trail. */
export function parseImportRows(source: ImportSource, grid: string[][]): any[] {
  return parseImport(source, grid).rows;
}

/* ------------------------------------------------------------ the listing */

export const LISTING_COLUMNS = ['Code','Unit','Street','City','State','Zip',
  'Property Short Name','Location','Portfolio','Building','RM Property'];

/** What each column of the listing is for, in order, for the upload panel. */
export const LISTING_GUIDE: { column: string; letter: string; required: boolean; what: string }[] =
  LISTING_COLUMNS.map((column, i) => ({
    column,
    letter: String.fromCharCode(65 + i),
    required: i === 0,
    what: [
      'The Fingercheck code. This is the key — every punch, job code and commission row is '
        + 'matched on it, and it has to be unique across the whole file.',
      'The Rent Manager unit the code means. More than one code may point at the same unit, '
        + 'as long as they are at different properties. Leave it empty for a code that is the '
        + 'property itself rather than an apartment in it — general maintenance, a common '
        + 'area — and that work is billed to the property with no unit against it.',
      'Street address. Kept for reference only.',
      'City. Kept for reference only.',
      'State. Kept for reference only.',
      'Zip. Kept for reference only.',
      'The property this unit belongs to, written the short way Rent Manager bills it. '
        + 'A property that has not been seen before is created from this.',
      'Which group of properties this one sits in. Each one is pointed at a bill under '
        + 'Locations; an unmapped location cannot be billed.',
      'Portfolio. Kept for reference only.',
      'Building. Kept for reference only.',
      'The full Rent Manager property name. Kept for reference only.',
    ][i],
  }));

export type ListingRow = {
  code: string; rmUnit: string | null; street: string | null; city: string | null;
  state: string | null; zip: string | null; shortName: string | null;
  listingLocation: string | null; portfolio: string | null;
  building: string | null; rmProperty: string | null;
};

/** Misspellings the listing file has carried, read as the right name so they keep matching. */
const SPELLING: Record<string, string> = { 'Carraige-Regency': 'Carriage-Regency' };
const spelled = (s: string | null) => (s && SPELLING[s]) || s;

export function parseListingRows(grid: string[][]): ListingRow[] {
  return bodyRows(grid, 'Code')
    .filter((c) => clean(c[0]))
    .map((c) => ({
      code: clean(c[0]),
      /* Left empty on purpose for a code that is the property rather than an
         apartment in it — general maintenance, a common area. That work bills
         to the property with no unit, so the blank has to survive. */
      rmUnit: clean(c[1]) || null,
      street: clean(c[2]) || null, city: clean(c[3]) || null,
      state: clean(c[4]) || null, zip: clean(c[5]) || null,
      shortName: clean(c[6]) || null, listingLocation: spelled(clean(c[7]) || null),
      portfolio: spelled(clean(c[8]) || null), building: clean(c[9]) || null,
      rmProperty: clean(c[10]) || null,
    }));
}
