/**
 * Fingercheck's API, read-only.
 *
 * This client can only GET, and only from paths on an allow-list. Fingercheck's
 * API also adds punches, edits them, inserts payrolls and changes pay rates;
 * none of that is reachable from here, by construction rather than by care:
 * any method other than GET, and any path not listed below, throws before a
 * request leaves the server.
 *
 * Server-only. The key and the secret travel in headers and are never logged,
 * stored or returned — the url recorded with each call carries neither.
 */

import { filterResponse } from '@/lib/fingercheck-filter';

const BASE = 'https://developer.fingercheck.com/api/';

/** The only paths this client will call. Anything else throws. */
const ALLOWED_PATHS = new Set([
  'v1/payroll/GetUpcomingPayrolls',
  'v1/Employees/GetAllActiveEmployees',
  'v1/Employees/GetAllEmployeesLaborAllocation',
  'v1/Reports/GetEmployeeActiveRates',
  'v1/Reports/GetEmployeeRatesByStartDate',
  'v1/Reports/GetAllTimeCardsForDateRange',
  'v1/Reports/GetAllTimeCardRawDataForDateRange',
  'v1/Reports/GetAllPaidHoursForDateRange',
  'v1/Reports/GetAllPayrollChecksForDateRange',
  'v1/Reports/GetAllPayrollCheckDetailsForDateRange',
  'v1/Reports/GetAbsenceRequestsByDate',
  // Who is scheduled when: for the punch-against-schedule check. Read only.
  'v1/Reports/GetSchedulesByDate',
  // One person's time card, read live when the reviewer opens it in the portal (lib/payroll-timecard-load).
  'v1/Reports/GetAllTimeCardRawDataForDateRangeByEmployeeNumber',
  'v1/Reports/GetAllTimeCardsForDateRangeByEmployeeNumber',
  'v1/Reports/GetAllPaidHoursForDateRangeByEmployeeNumber',
  'v1/Reports/GetAllAbsenceRequestsForDateRangeByEmployeeNumber',
  'v1/Sync/GetJobList',
  'v1/Sync/GetCostCenterList',
]);

/** Verbs that mark a writing endpoint, refused even if one is added above. */
const WRITE_VERB = /^(Add|Edit|Insert|Update|Delete|Remove|Create|Post|Save|Set|Import|Approve|Submit)/i;

export class FingercheckRefused extends Error {}

export const fingercheckConfigured = () =>
  Boolean(process.env.FINGERCHECK_API_KEY && process.env.FINGERCHECK_CLIENT_SECRET);

function assertReadOnly(method: string, path: string) {
  if (method.toUpperCase() !== 'GET') {
    throw new FingercheckRefused(`Only GET is allowed; refused ${method} ${path}.`);
  }
  if (!ALLOWED_PATHS.has(path)) {
    throw new FingercheckRefused(`${path} is not on the read-only allow-list.`);
  }
  const last = path.split('/').pop() ?? '';
  if (WRITE_VERB.test(last)) {
    throw new FingercheckRefused(`${path} looks like a write and is refused.`);
  }
}

export type FingercheckResult = {
  url: string;
  status: number | null;
  body: unknown;
  rowCount: number | null;
};

/** How many records came back, whatever shape the endpoint chose to send. */
function countRows(body: unknown): number | null {
  if (Array.isArray(body)) return body.length;
  if (body && typeof body === 'object') {
    for (const v of Object.values(body as Record<string, unknown>)) {
      if (Array.isArray(v)) return v.length;
    }
    return 1;
  }
  return null;
}

/**
 * One read. Never throws for an HTTP failure — the status and body come back
 * so a failed call can be recorded as faithfully as a good one. It does throw
 * for a refused method or path, which is the point.
 *
 * The body is cut down to the endpoint's keep-list before it is returned, so
 * nothing downstream — the database, a log, a browser — ever holds an SSN.
 * The key names the keep-list; a key nobody has listed keeps nothing.
 */
export async function fingercheckGet(
  key: string, path: string, query: Record<string, string> = {}, method: string = 'GET',
  /* How long to wait. A pull waits a minute; a page someone is looking at waits less and says so. */
  timeoutMs = 60_000,
): Promise<FingercheckResult> {
  assertReadOnly(method, path);

  const qs = new URLSearchParams(query).toString();
  const url = `${BASE}${path}${qs ? `?${qs}` : ''}`;

  if (!fingercheckConfigured()) {
    return { url, status: null, rowCount: null,
      body: { error: 'FINGERCHECK_API_KEY or FINGERCHECK_CLIENT_SECRET is not set.' } };
  }

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        APIKEY: process.env.FINGERCHECK_API_KEY!,
        ClientSecretKey: process.env.FINGERCHECK_CLIENT_SECRET!,
        Accept: 'application/json',
      },
      cache: 'no-store',
      // Fingercheck not answering must not hold the whole pull until the function is killed.
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let parsed: unknown;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text.slice(0, 2000) }; }
    const body = filterResponse(key, parsed);
    return { url, status: res.status, body, rowCount: res.ok ? countRows(body) : null };
  } catch (e: any) {
    return { url, status: null, rowCount: null,
      body: { error: String(e?.message ?? e).slice(0, 500) } };
  }
}

/**
 * The general ledger report, as Fingercheck makes it for Payroll → Previous Payroll →
 * General Ledger.
 *
 * The one call here that is not a GET: Fingercheck takes the report's request as a POST
 * body (the ledger code, the check date, the run number). It changes nothing — it is a
 * download — and it is this one path only, named here rather than added to the GET
 * allow-list, so the rule that nothing else may be posted stands.
 */
const GL_PATH = 'v1/Reports/PostDownloadGeneralLedgerByCode';

export type FingercheckFile = { url: string; status: number | null; contentType: string | null;
  fileName: string | null; text: string | null; base64: string | null; error: string | null };

export async function fingercheckGeneralLedger(code: string, checkDate: string, runNumber: number): Promise<FingercheckFile> {
  const url = `${BASE}${GL_PATH}`;
  const none = { contentType: null, fileName: null, text: null, base64: null };
  if (!fingercheckConfigured()) {
    return { url, status: null, ...none, error: 'FINGERCHECK_API_KEY or FINGERCHECK_CLIENT_SECRET is not set.' };
  }
  const [y, m, d] = checkDate.slice(0, 10).split('-');
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        APIKEY: process.env.FINGERCHECK_API_KEY!,
        ClientSecretKey: process.env.FINGERCHECK_CLIENT_SECRET!,
        'Content-Type': 'application/json',
        Accept: '*/*',
      },
      body: JSON.stringify({ GeneralLedgerCode: code, CheckDate: `${m}/${d}/${y}`, RunNumber: runNumber }),
      cache: 'no-store',
      signal: AbortSignal.timeout(60_000),
    });
    const contentType = res.headers.get('content-type');
    const disp = res.headers.get('content-disposition') ?? '';
    const fileName = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disp)?.[1] ?? null;
    const buf = Buffer.from(await res.arrayBuffer());
    const texty = !contentType || /json|text|csv|xml/i.test(contentType);
    const text = texty ? buf.toString('utf8') : null;
    if (!res.ok) {
      return { url, status: res.status, contentType, fileName, text: null, base64: null,
        error: `HTTP ${res.status}: ${(text ?? '').replace(/\s+/g, ' ').slice(0, 400) || res.statusText}` };
    }
    if (!buf.length) return { url, status: res.status, contentType, fileName, text: null, base64: null, error: 'Fingercheck sent back nothing.' };
    return { url, status: res.status, contentType, fileName, text: texty ? text : null,
      base64: texty ? null : buf.toString('base64'), error: null };
  } catch (e: any) {
    return { url, status: null, ...none, error: String(e?.message ?? e).slice(0, 400) };
  }
}

/** The pulls the probe makes, for the period 9/27–10/10/2026, checks on 10/14. */
export const PROBE_CALLS: { key: string; path: string; query?: Record<string, string> }[] = [
  { key: 'upcoming', path: 'v1/payroll/GetUpcomingPayrolls' },
  { key: 'employees', path: 'v1/Employees/GetAllActiveEmployees' },
  { key: 'labor_allocation', path: 'v1/Employees/GetAllEmployeesLaborAllocation' },
  { key: 'rates', path: 'v1/Reports/GetEmployeeActiveRates',
    query: { startDate: '2026-09-27', endDate: '2026-10-10' } },
  { key: 'rates_by_start', path: 'v1/Reports/GetEmployeeRatesByStartDate',
    query: { startDate: '2026-09-27' } },
  { key: 'time_cards', path: 'v1/Reports/GetAllTimeCardsForDateRange',
    query: { startDate: '2026-09-27', endDate: '2026-10-10' } },
  { key: 'raw_punches', path: 'v1/Reports/GetAllTimeCardRawDataForDateRange',
    query: { startDate: '2026-09-27', endDate: '2026-10-10' } },
  { key: 'paid_hours', path: 'v1/Reports/GetAllPaidHoursForDateRange',
    query: { startDate: '2026-09-27', endDate: '2026-10-10' } },
  { key: 'checks', path: 'v1/Reports/GetAllPayrollChecksForDateRange',
    query: { startDate: '2026-10-14', endDate: '2026-10-14' } },
  { key: 'check_details', path: 'v1/Reports/GetAllPayrollCheckDetailsForDateRange',
    query: { startDate: '2026-10-14', endDate: '2026-10-14' } },
  { key: 'absences', path: 'v1/Reports/GetAbsenceRequestsByDate',
    query: { startDate: '2026-09-27', endDate: '2026-10-10' } },
  { key: 'jobs', path: 'v1/Sync/GetJobList' },
  { key: 'cost_centers_1', path: 'v1/Sync/GetCostCenterList', query: { level: '1' } },
  { key: 'cost_centers_2', path: 'v1/Sync/GetCostCenterList', query: { level: '2' } },
];
