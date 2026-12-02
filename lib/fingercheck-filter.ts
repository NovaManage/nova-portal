/**
 * What is allowed to leave Fingercheck's response and land anywhere else.
 *
 * Fingercheck puts each employee's full record — SSN, date of birth, home
 * address, personal email and phone, bank details — inside nearly every
 * response, including the ones that are only about hours. None of that is
 * needed to bill a property, so none of it is kept: each endpoint has a list
 * of the fields that are, and everything else is dropped at intake, before a
 * response is stored or returned to a browser.
 *
 * It is a keep-list rather than a drop-list on purpose. A field Fingercheck
 * adds next year is dropped until someone decides it is needed, instead of
 * being kept until someone notices it should not have been.
 *
 * After the keep-list, every string is swept for the shape of a social
 * security number and redacted, in case one turns up inside a note.
 *
 * Pure and dependency-free, so it can be tested on its own and so the same
 * lists can be turned into the SQL that scrubs anything stored earlier.
 */

/**
 * Fingercheck's "Pay with payroll" on a punch: an adjustment to an earlier period, paid with a later
 * payroll (owner, Nov 2026). Its exact field name in the API is not on record, so any field named
 * like it is kept on the hour and punch records — it says which payroll pays the punch, nothing
 * personal. lib/fingercheck-carried reads it.
 */
export const PAY_WITH = /pay_?with_?payroll/i;

/** The only fields kept from the nested Employee object. */
export const EMPLOYEE_KEEP = ['EmployeeID', 'EmployeeNumber', 'LastFirst'] as const;

/**
 * Per endpoint: the fields kept on each record. For endpoints that wrap the
 * record — `{ Employee, PayrollCheck }` — `inner` names the wrapper key, and
 * the Employee object is cut down to EMPLOYEE_KEEP.
 */
export const KEEP: Record<string, { fields: readonly string[]; inner?: string; like?: RegExp }> = {
  upcoming: { fields: ['ID', 'Code', 'Description', 'StartDate', 'EndDate', 'InActive'] },
  // RehireDate says whether a termination date is history or still standing: Fingercheck's own
  // rehire keeps the record, puts the status back to active and dates the return.
  employees: { fields: ['EmployeeID', 'EmployeeNumber', 'LastFirst', 'CostCenter1',
    'CostCenter2', 'PayType', 'EETaxType', 'HireDate', 'TerminationDate', 'RehireDate',
    'FullOrPartTime'] },
  labor_allocation: { fields: ['EmployeeID', 'EmployeeNumber', 'CostCenter1', 'CostCenter2'] },
  rates: { fields: ['EmployeeID', 'RateCode', 'Rate', 'StartDate'] },
  rates_by_start: { fields: ['EmployeeID', 'RateCode', 'Rate', 'StartDate'] },
  paid_hours: { fields: ['TimeClockPaidHourID', 'EmployeeID', 'EmployeeNumber', 'LastFirst',
    'DateWorked', 'Hours', 'EarningCode', 'EarningType', 'Rate', 'Amount', 'cc1Code', 'cc2Code',
    'JobPunch', 'JobDescriptionPunch', 'ActualTimeIn', 'ActualTimeOut', 'Notes', 'PayType',
    'EETaxType', 'DoNotTransferHoursToPayroll'],
    like: PAY_WITH },
  // Not used by the build; kept minimal for the probe rows that already hold it.
  time_cards: { fields: ['EmployeeID', 'EmployeeNumber', 'LastFirst', 'DateWorked', 'Hours',
    'EarningCode', 'cc1Code', 'cc2Code', 'JobPunch', 'ActualTimeIn', 'ActualTimeOut',
    'InPunchID', 'OutPunchID'],
    like: PAY_WITH },
  raw_punches: { fields: ['EmployeeID', 'EmployeeNumber', 'LastFirst', 'Date', 'ActualTime',
    'PunchType', 'EntryType', 'CostCenter1', 'CostCenter2', 'JobPunch'],
    like: PAY_WITH },
  absences: { inner: 'AbsenceRequest', fields: ['EmployeeID', 'Date', 'Code', 'Description',
    'AbsenceRequestStatus', 'Hours', 'Minutes'] },
  checks: { inner: 'PayrollCheck', fields: ['CheckHeaderID', 'EmployeeID', 'CheckDate',
    'GrossAmount', 'NetPay', 'TotalEmployeeTaxes', 'TotalEmployerTaxes', 'TotalDeductions',
    'TotalHours', 'cc1Code', 'cc2Code', 'DivisionPayrollID', 'EntryType', 'PeriodBegin',
    'PeriodEnd',
    // What the general ledger is keyed by: the check's number and the payroll run it was in, and
    // the part of the net paid on paper (a paper check's net is booked apart from the deposits).
    'CheckNumber', 'VoucherNumber', 'RunNumber', 'NetCheckAmount', 'VoidCheckNumber'] },
  check_details: { inner: 'PayrollCheckDetail', fields: ['CheckHeaderID', 'SourceRecordID',
    'EmployeeID', 'CheckDate', 'RecordType', 'Code', 'CodeType', 'Rate', 'Hours', 'Amount',
    'CC1Code', 'CC2Code', 'JobCode', 'JobDescription', 'ChargeDate',
    // Empty while the payroll sits on Preview, a timestamp once processed.
    'ProcessedDate'] },
  /* The position audit only, read live and never stored: what a time-card row
     says about its own making — times, cost centers, job, the punches it links,
     edit flags, notes and details. No name beyond LastFirst, no SSN, no address. */
  time_cards_audit: { fields: ['EmployeeID', 'EmployeeNumber', 'LastFirst', 'DateWorked',
    'EarningCode', 'Hours', 'Minutes', 'Amount', 'TimeIn', 'TimeOut', 'ActualTimeIn', 'ActualTimeOut',
    'CostCenter1', 'CostCenter2', 'cc1Code', 'cc2Code', 'Job', 'JobPunch', 'JobDescriptionPunch',
    'HistoryJobIn', 'HistoryJobOut', 'InPunchID', 'OutPunchID', 'InPunhType', 'OutPunhType',
    'InDetails', 'OutDetails', 'InNote', 'OutNote', 'Notes', 'IsInPunchEdit', 'IsOutPunchEdit',
    'RecordType', 'DisplaySequence', 'Position', 'PayType', 'AutoPay'] },
  labor_allocation_audit: { fields: ['EmployeeID', 'AllocationPercent', 'Job', 'CostCenter1',
    'CostCenter2'] },
  // The schedule: who, which day, scheduled in and out. Nothing else is kept.
  schedules: { fields: ['EmployeeNumber', 'StartDate', 'StartTime', 'EndDate', 'EndTime', 'ShiftNumber'] },
  /* The time card the reviewer reads in the portal (lib/payroll-timecard), one person at a time, read live.
     Every punch as Fingercheck holds it — rounded and actual time, type, department, position, job, task,
     the note typed on it, where it came from, whether it was edited, its photo and its id — and the paid
     hours without rate or amount: the card is hours only. */
  tc_raw: { fields: ['EmployeeID', 'EmployeeNumber', 'LastFirst', 'Date', 'ActualTime', 'RoundedTime', 'PunchType',
    'EntryType', 'EntryDetails', 'CostCenter1', 'CostCenter2', 'CostCenter1PunchCode', 'CostCenter2PunchCode',
    'JobPunch', 'JobDescriptionPunch', 'TaskPunch', 'Note', 'IsPunchEdit', 'PunchPhoto', 'TimeClockHistoryGuid'] },
  /* The person's time-card rows (GetAllTimeCards…ByEmployeeNumber): each in and out with its id, times, type,
     note, details, edit flag and photo, and the row's job, cost centers and hours. No amount. */
  tc_cards: { fields: ['EmployeeID', 'EmployeeNumber', 'LastFirst', 'DateWorked', 'RecordType', 'EarningCode', 'Hours',
    'TimeIn', 'TimeOut', 'ActualTimeIn', 'ActualTimeOut', 'InPunchID', 'OutPunchID', 'InPunhType', 'OutPunhType',
    'InDetails', 'OutDetails', 'InNote', 'OutNote', 'IsInPunchEdit', 'IsOutPunchEdit', 'InPunchPhoto', 'OutPunchPhoto',
    'JobPunch', 'JobDescriptionPunch', 'TaskPunch', 'HistoryJobIn', 'HistoryJobOut', 'cc1Code', 'cc2Code', 'CostCenter1', 'CostCenter2'] },
  tc_paid: { fields: ['TimeClockPaidHourID', 'EmployeeID', 'EmployeeNumber', 'LastFirst', 'DateWorked', 'Hours',
    'EarningCode', 'EarningType', 'cc1Code', 'cc2Code', 'JobPunch', 'JobDescriptionPunch', 'ActualTimeIn',
    'ActualTimeOut', 'Notes'] },
  jobs: { fields: ['Code', 'Description', 'MapCode'] },
  cost_centers_1: { fields: ['Code', 'Description', 'MapCode'] },
  cost_centers_2: { fields: ['Code', 'Description', 'MapCode'] },
};

/** A social security number written the usual way, anywhere in a string. */
export const SSN_PATTERN = /\b\d{3}-\d{2}-\d{4}\b/g;

const pickListed = (rec: any, fields: readonly string[]) => {
  const out: Record<string, unknown> = {};
  if (!rec || typeof rec !== 'object') return out;
  for (const f of fields) if (f in rec) out[f] = rec[f];
  return out;
};

/** Every string, at any depth, with SSN-shaped text redacted. */
function sweep(v: unknown): unknown {
  if (typeof v === 'string') return v.replace(SSN_PATTERN, '[redacted]');
  if (Array.isArray(v)) return v.map(sweep);
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = sweep(x);
    return o;
  }
  return v;
}

/**
 * One record cut down to its keep-list. A wrapped record comes back flat —
 * the inner fields plus the three Employee identifiers — which is the shape
 * everything downstream reads.
 */
export function filterRecord(key: string, rec: any): Record<string, unknown> {
  const spec = KEEP[key];
  if (!spec) return {};          // an endpoint nobody has listed keeps nothing
  const pick = (r: any, fields: readonly string[]) => {
    const out = pickListed(r, fields);
    if (spec.like && r && typeof r === 'object') {
      for (const [k, v] of Object.entries(r)) if (spec.like.test(k) && (v === null || typeof v !== 'object')) out[k] = v;
    }
    return out;
  };
  if (spec.inner) {
    const inner = pick(rec?.[spec.inner], spec.fields);
    const emp = pickListed(rec?.Employee, EMPLOYEE_KEEP);
    return sweep({ ...emp, ...inner }) as Record<string, unknown>;
  }
  return sweep(pick(rec, spec.fields)) as Record<string, unknown>;
}

/** A whole response. Errors and non-list bodies keep only an error message. */
export function filterResponse(key: string, body: unknown): unknown {
  if (Array.isArray(body)) return body.map((r) => filterRecord(key, r));
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    // An error body is worth keeping, but only its message, swept.
    const msg = b.Message ?? b.message ?? b.error ?? b.raw;
    if (msg !== undefined) return sweep({ error: String(msg).slice(0, 2000) });
    /* A list Fingercheck wraps in an object ({ "Data": [...] }) is the list: the per-employee reports
       may answer that way, and an unwrapped list was otherwise read as no answer at all (Nov 23 2026). */
    const lists = Object.values(b).filter(Array.isArray);
    if (lists.length === 1) return (lists[0] as unknown[]).map((r) => filterRecord(key, r));
    // Otherwise only the names of what came back, so a reader can say what it got; never the values.
    return { shape: Object.keys(b).slice(0, 12).join(', ') };
  }
  return body == null ? null : sweep(body);
}
