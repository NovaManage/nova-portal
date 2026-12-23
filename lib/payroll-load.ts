import * as E from '@/lib/payroll-engine';
import { dayWords } from '@/lib/dates';
import { readAll } from '@/lib/payroll-db';
import { regularTrace, commissionTrace } from '@/lib/payroll-trace';
import { readRowEdit, editApplies, dropApplies } from '@/lib/payroll';
import { tubRef } from '@/lib/appwork-tubs-core';
import { paintRef } from '@/lib/appwork-paint-core';
import { DEAD_LOCATIONS } from '@/lib/payroll-exceptions';
import { HIDDEN, type Swap } from '@/lib/permissions/redact';
import { fmtMoney } from '@/components/ui/format';

/**
 * Everything a run needs that is not the run itself. `client` is always given: the setup tables,
 * rates and periods are readable with one's own session only with all pay, so the caller passes
 * its reader's client (lib/permissions/pay-reader), checked for the area first.
 */
export async function loadReference(onDate: string, client: any) {
  const db = client;
  const [locs, props, unitRows, deps, wc, groups, ctypes, emps, rateKinds, rates, targets,
    assigns, glRows] =
    await Promise.all([
      db.from('payroll_locations').select('*').order('sort_order'),
      readAll(() => db.from('v_payroll_properties').select('*').eq('active', true)
        .order('sort_order')),
      readAll(() => db.from('payroll_units').select('code, rm_unit, short_name, is_property, is_office')
        .eq('active', true).order('code')),
      db.from('payroll_departments').select('*').eq('active', true).order('sort_order'),
      db.from('payroll_wc_types').select('*'),
      db.from('payroll_bill_groups').select('*').eq('active', true).order('sort_order'),
      db.from('payroll_commission_types').select('*').order('sort_order'),
      db.from('payroll_employees').select('*').eq('active', true),
      db.from('payroll_rate_kinds').select('*').eq('active', true).order('sort_order'),
      db.from('payroll_rates').select('*').lte('effective_from', onDate)
        .order('effective_from', { ascending: false }),
      db.from('payroll_invoice_targets').select('*').eq('active', true).order('sort_order'),
      db.from('payroll_manager_assignments').select('*').eq('active', true).order('sort_order'),
      db.from('payroll_gl_accounts').select('*').eq('active', true).order('sort_order'),
    ]);

  const rateOf = (key: string, fallback = 0) => {
    const r = (rates.data ?? []).find((x: any) => x.kind_key === key);
    return r ? Number(r.value) : fallback;
  };

  const engineRates: E.Rates = {
    employerTaxPct: rateOf('employer_tax_pct'),
    managementFeePct: rateOf('management_fee_pct'),
    workersCompHourly: rateOf('workers_comp_hourly'),
    otMultiplier: rateOf('ot_multiplier', 1.5),
    otThresholdHours: rateOf('ot_threshold_hours', 40),
    weekStartsOn: rateOf('week_starts_on', 0),
  };

  const units = new Map<string, E.UnitRef>();
  for (const u of unitRows.data ?? []) {
    /* A code marked as the property itself carries no unit, whatever the listing put in
       the Rent Manager unit column: the work was on the building, so it is billed to the
       property's labour account rather than to unit turn. */
    units.set(String(u.code).trim().toLowerCase(),
      { code: u.code, rmUnit: u.is_property ? null : (u.rm_unit || null), shortName: u.short_name,
        ...(u.is_office ? { office: true } : {}) });
  }

  /* Which account each kind of line posts to. Held as a setting so a chart of
     accounts change is a number to edit rather than a deploy. */
  const glOf = (role: string, fallback: string) =>
    (glRows.data ?? []).find((g: any) => g.role === role)?.code ?? fallback;
  const gl = {
    contractorUnit: glOf('contractor_unit', '6057'),
    contractorNoUnit: glOf('contractor_no_unit', '5151'),
    payrollWages: glOf('payroll_wages', '5051'),
    payrollTaxes: glOf('payroll_taxes', '5052'),
    workersComp: glOf('workers_comp', '5355'),
    securityWages: glOf('security_wages', '6006'),
    commission: glOf('commission', '5003'),
    tubs: glOf('tubs', '6052'),
    paint: glOf('paint', '5203'),
  };

  const properties: E.PropertyRef[] = (props.data ?? []).map((p: any) => ({
    shortName: p.short_name,
    payrollLocation: p.payroll_location,
    commissionLocation: p.commission_location,
    units: p.units,
    maintenanceDept: p.maintenance_dept,
    janitorDept: p.janitor_dept,
    securityDept: p.security_dept,
    addMaintenanceDept: p.add_maintenance_dept,
  }));

  /* Who manages what is a setting, not something re-uploaded every run — the
     assignments barely change from one fortnight to the next. The units come
     from the assignment where it names them and from the property otherwise,
     because a property can be split between two managers. */
  const unitsOf = new Map<string, number>(
    (props.data ?? []).map((p: any) => [p.short_name, Number(p.units ?? 0)]));
  const managerAssignments: E.ManagerAssignment[] = (assigns.data ?? [])
    .filter((a: any) => a.manager_name)
    .map((a: any) => ({
      property: a.short_name,
      units: Number(a.units ?? unitsOf.get(a.short_name) ?? 0),
      manager: a.manager_name,
    }))
    .filter((a) => a.units > 0);
  const propertyMap = new Map(properties.map((p) => [p.shortName, p]));

  const employeeRates = new Map<string, number>(
    (emps.data ?? []).map((e: any) => [e.name, Number(e.hourly_rate ?? 0)]));
  const employeeNames = new Map<string, string>(
    (emps.data ?? []).map((e: any) => [e.name, e.display_name ?? e.name]));

  const commissionTypes = new Map<string, E.CommissionType>(
    (ctypes.data ?? []).map((t: any) => [t.code, {
      code: t.code, label: t.label, chargeMode: t.charge_mode,
      fixedAmount: t.fixed_amount === null ? null : Number(t.fixed_amount),
      percentOfRent: t.percent_of_rent === null ? null : Number(t.percent_of_rent),
      percentFloor: t.percent_floor === null ? null : Number(t.percent_floor),
      needsRent: t.needs_rent,
      verifyPaidOver: t.verify_paid_over === null ? null : Number(t.verify_paid_over),
      bills: t.bills,
    }]));

  return {
    locations: locs.data ?? [], properties, propertyMap, units,
    departments: deps.data ?? [], wcTypes: wc.data ?? [],
    groups: groups.data ?? [], commissionTypes, employeeRates, employeeNames,
    rateKinds: rateKinds.data ?? [], rates: rates.data ?? [], rateOf,
    engineRates, invoiceTargets: targets.data ?? [], managerAssignments,
    gl, glAccounts: glRows.data ?? [],
    headMaintenancePerUnit: rateOf('head_maintenance_per_unit', 1),
    wcDepartments: rateOf('wc_departments', 0.01471),
    wcManagers: rateOf('wc_managers', 0.00053),
    /* The two halves of the contractor load. With no rate in force on the period's end
       date they were read as 0% without a word, and a run billed contractors at bare pay. */
    missingLoadRates: ['employer_tax_pct', 'management_fee_pct']
      .filter((k) => !(rates.data ?? []).some((x: any) => x.kind_key === k)),
  };
}

export type Reference = Awaited<ReturnType<typeof loadReference>>;

/** Turns one run's imports and adjustments into everything it produces. */
/** A total taken from the file set against the same total on the bills. */
export type Check = {
  label: string; note?: string; expected: number; billed: number;
  difference?: number; ok?: boolean;
  /** How the two figures read: money unless this says otherwise. */
  unit?: 'money' | 'hours' | 'count';
  /** Parts of the note that say a field, with the words without it (lib/permissions/redact applySwaps). */
  swap?: Swap[];
};
const money0 = (n: number) => fmtMoney(n, { whole: true });
const withDifference = (c: Check): Check => {
  const difference = E.r2(c.billed - c.expected);
  return { ...c, difference, ok: Math.abs(difference) < 0.005 };
};

export function computeRun(
  ref: Reference,
  runType: string,
  period: E.Period,
  inputsIn: Record<string, any[]>,
  adjustments: { kind: string; key: string; value: string | null }[],
) {
  /* Corrections made on the run itself: a row whose unit was typed wrong, or a
     row that should not be there at all. They are applied to the imported rows
     before anything is calculated, and kept apart from the import so loading
     the file again does not undo them. */
  let inputs: Record<string, any[]> = inputsIn;
  // A left-out row stays out only while the row in its place still reads what it was left out against.
  const dropped = new Map(adjustments.filter((a) => a.kind === 'row_drop' && a.value).map((a) => [a.key, a.value]));
  const edits = new Map<string, { set: Record<string, any>; was?: Record<string, any> }>();
  for (const a of adjustments) {
    if (a.kind !== 'row_edit' || !a.value) continue;
    try { edits.set(a.key, readRowEdit(a.value)); } catch { /* a broken patch is ignored */ }
  }
  const corrected: Record<string, any[]> = {};
  for (const [source, rows] of Object.entries(inputs)) {
    corrected[source] = rows
      // A row pulled from Fingercheck carries its own id, so a correction made
      // against it survives the next pull; an uploaded row is known by position.
      .map((row, i) => ({ row, key: `${source}|${row?.rowKey ?? i}` }))
      .filter(({ row, key }) => !(dropped.has(key) && dropApplies(row, dropped.get(key))))
      .map(({ row, key }) => {
        const edit = edits.get(key);
        // A correction that no longer matches the row it was written against is
        // left alone: the file may have been loaded again and the rows moved.
        return edit && editApplies(row, edit.was) ? { ...row, ...edit.set } : row;
      });
  }
  inputs = corrected;

  const adj = (kind: string) => {
    const m = new Map<string, string>();
    for (const a of adjustments) if (a.kind === kind && a.value !== null) m.set(a.key, a.value);
    return m;
  };
  const accountOf = (loc: string | null) =>
    (ref.locations.find((l: any) => l.key === loc)?.rm_account) ?? null;

  if (runType === 'commission') {
    const rentText = adj('rent_amount');
    const rent = new Map<string, number | null>();
    for (const [k, v] of rentText) {
      const n = parseFloat(String(v).replace(/[$,\s]/g, ''));
      if (!Number.isNaN(n)) rent.set(k, n);
    }
    const notes = adj('note');
    const overrides = adj('override');

    /* What Rent Manager says about each line (lib/payroll-commission-rm), when the run has been
       checked: the rent the tenant moved in at (or $50 for a transfer within the portfolio) is
       used where nobody typed one — a typed rent always wins — and its flags stand until a
       person overrides them with a reason (or the workbook's "k"). */
    const findings = new Map<string, any>(((inputs.commission_rm ?? []) as any[]).map((f) => [f.key, f]));
    const rentFrom = new Map<string, 'typed' | 'rm'>();
    for (const k of rent.keys()) rentFrom.set(k, 'typed');
    for (const [k, f] of findings) {
      const type = ref.commissionTypes.get(String(k).split('|')[1]);
      if (!rent.has(k) && f.suggest && type?.needsRent) { rent.set(k, Number(f.suggest.rent)); rentFrom.set(k, 'rm'); }
    }

    const review = E.computeCommissionReview(
      (inputs.commission ?? []).map((r: any) => ({
        employee: r.employee, jobCode: r.jobCode, code1: r.code1,
        amount: Number(r.amount ?? 0), sourceRow: r.sourceRow,
      })),
      ref.commissionTypes, ref.units, ref.propertyMap, rent, notes,
      (e) => ref.employeeNames.get(e) ?? e,
      adj('code_map'),
    );

    /* Paid before: the same job code and type in an earlier run. A new tenant in the same
       unit a year on is real, so this is a flag to look at — "k" says it was looked at —
       and not a refusal. */
    const paidBefore = new Map<string, any>();
    for (const p of (inputs.commission_prior ?? []) as any[]) {
      const k = `${String(p.jobCode).trim().toLowerCase()}|${p.code1}`;
      const cur = paidBefore.get(k);
      if (!cur || String(p.endsOn) > String(cur.endsOn)) paidBefore.set(k, p);
    }
    for (const r of review as any[]) {
      const key = `${r.code}|${r.typeCode}`;
      const f = findings.get(key) ?? null;
      r.rm = f;
      r.rentFrom = rentFrom.get(key) ?? null;
      r.override = overrides.get(key) ?? null;
      r.rmFlags = f && !r.override && r.note !== 'k' ? (f.flags ?? []) : [];
    }
    for (const r of review as any[]) {
      const was = paidBefore.get(`${String(r.code).trim().toLowerCase()}|${r.typeCode}`);
      if (!was || r.verify || r.note === 'k' || r.override) continue;
      r.verify = `Verify ${r.unit ?? r.code} - ${r.type}: also paid $${Number(was.amount).toFixed(2)} in the run for `
        + `${E.usDate(String(was.startsOn))} - ${E.usDate(String(was.endsOn))}`;
    }

    const groups = ref.groups.filter((g: any) => g.run_type === 'commission')
      .map((g: any) => ({ key: g.key, location: g.location_key, label: g.label as string }));
    const { bills, invoices } = E.commissionBills(review, period, groups, ref.gl.commission);
    const chargeable = review.filter((r) => (r.charge ?? 0) > 0 && r.typeCode !== 'INS');
    const checks: Check[] = [{
      label: 'Commission charged back',
      note: `${chargeable.length} of ${review.length} lines carry a back charge`,
      expected: E.r2(chargeable.reduce((t, r) => t + (r.charge ?? 0), 0)),
      billed: E.r2(bills.filter((b) => b.kind === 'D').reduce((t, b) => t + b.amount, 0)),
    }, {
      label: 'Commission paid out',
      note: 'What Fingercheck paid the employees, for reference — it is not billed back as such',
      expected: E.r2(review.reduce((t, r) => t + r.paid, 0)),
      billed: E.r2(review.reduce((t, r) => t + r.paid, 0)),
    }].map(withDifference);

    const trace = commissionTrace({
      rows: inputs.commission ?? [], review, types: ref.commissionTypes, bills, groups,
    });

    return {
      kind: 'commission' as const, review, bills, trace,
      invoices: invoices.map((i) => ({ ...i, account: accountOf(i.location), kind: 'commission' })),
      problems: [
        ...review.filter((r) => r.verify).map((r) => `${r.unit ?? r.code}: ${r.verify}`),
        ...(review as any[]).flatMap((r) => (r.rmFlags ?? []).map((x: any) => `${r.unit ?? r.code} (${r.type}): ${x.text}`)),
      ],
      checks,
      rmCheck: (inputs.commission_rm_meta ?? [])[0] ?? null,
    };
  }

  // The regular run does both halves: contractors and payroll.
  const splits = new Map<string, number>();
  for (const [k, v] of adj('split')) { const n = Number(v); if (n > 1) splits.set(k, n); }
  const aliases = adj('code_map');
  const officeDecisions = new Map<string, E.OfficeDecision>();
  for (const [k, v] of adj('office_unit')) { const d = E.parseOfficeDecision(v); if (d) officeDecisions.set(k, d); }

  /* What Fingercheck will pay each contractor an hour. The time card's own rate
     can be behind a mid-period rise, so the entry file is what the run bills at. */
  const entries = (inputs.payroll_entry ?? []).map((e: any) => ({
    employeeNumber: String(e.employeeNumber ?? ''),
    employee: String(e.employee ?? ''),
    baseRate: Number(e.baseRate ?? 0),
    rg1: Number(e.rg1 ?? 0), rg2: Number(e.rg2 ?? 0),
    ot1: Number(e.ot1 ?? 0), ot2: Number(e.ot2 ?? 0),
    gas: Number(e.gas ?? 0), pto: Number(e.pto ?? 0), sick: Number(e.sick ?? 0),
    holiday: Number(e.holiday ?? 0), other: Number(e.other ?? 0),
  })) as E.PayrollEntry[];

  const lines = E.computeContractorLines({
    punches: (inputs.contractor ?? []) as E.Punch[],
    rates: ref.engineRates, units: ref.units, properties: ref.propertyMap,
    employeeRates: ref.employeeRates, employeeNames: ref.employeeNames,
    entries, splits, codeAliases: aliases, officeDecisions,
  });

  const cGroups = ref.groups.filter((g: any) => g.kind === 'contractor')
    .map((g: any) => ({ key: g.key, location: g.location_key, label: g.label }));

  /* A line whose property bills through a location with no contractor bill —
     Garden, which Nova no longer manages — would otherwise fall out of every
     bill without a word. It is stopped on the line instead, saying why. */
  const billedLocations = new Set(cGroups.map((g: any) => g.location));
  for (const l of lines) {
    if (l.problem || !l.location || billedLocations.has(l.location)) continue;
    l.problem = DEAD_LOCATIONS.has(l.location)
      ? l.employee + ' worked ' + l.hours + ' hours on ' + l.date + ' at ' + l.code
        + ' (' + l.shortName + '): Garden is a dead property and shouldn’t be paid here'
      : l.shortName + ' bills through ' + l.location + ', which has no contractor bill';
  }
  const gl = ref.gl;
  const c = E.contractorBills(lines, period, cGroups,
    (e) => ref.employeeNames.get(e) ?? e,
    { withUnit: gl.contractorUnit, withoutUnit: gl.contractorNoUnit });

  /* Rowan's tubs from AppWork, one bill per location as the office kept them. A job whose
     property bills through a location with no tub bill is stopped, never dropped. */
  const tGroups = ref.groups.filter((g: any) => g.kind === 'tubs')
    .map((g: any) => ({ key: g.key, location: g.location_key, label: g.label }));
  const tubLines: E.TubBillInput[] = ((inputs.tubs ?? []) as any[]).map((l) => {
    const location = l.shortName ? (ref.propertyMap.get(l.shortName)?.payrollLocation ?? null) : null;
    let problem: string | null = l.problem ?? null;
    if (!problem && !location) problem = `Tub ${tubRef(l.orderId)}: ${l.shortName ?? 'its property'} has no payroll location`;
    else if (!problem && !tGroups.some((g: any) => g.location === location)) {
      problem = `Tub ${tubRef(l.orderId)}: ${l.shortName} bills through ${location}, which has no tub bill`;
    }
    return { ...l, location, problem };
  });
  const t = E.tubBills(tubLines, period, tGroups, gl.tubs);

  /* The unit paints, billed as the tubs are: one bill per location to 5203 and a PAINT charge per
     line (owner, Dec 8 2026). A paint at a property with no paint bill is stopped, never dropped. */
  const paGroups = ref.groups.filter((g: any) => g.kind === 'paint')
    .map((g: any) => ({ key: g.key, location: g.location_key, label: g.label }));
  const paintLines: E.PaintBillInput[] = ((inputs.paint ?? []) as any[]).map((l) => {
    const location = l.shortName ? (ref.propertyMap.get(l.shortName)?.payrollLocation ?? null) : null;
    let problem: string | null = l.problem ?? null;
    if (!problem && !location) problem = `Paint ${paintRef(l.orderId)}: ${l.shortName ?? 'its property'} has no payroll location`;
    else if (!problem && !paGroups.some((g: any) => g.location === location)) {
      problem = `Paint ${paintRef(l.orderId)}: ${l.shortName} bills through ${location}, which has no paint bill`;
    }
    return { ...l, location, problem };
  });
  const pa = E.paintBills(paintLines, period, paGroups, gl.paint);

  const departments = new Map<string, E.Department>();
  for (const d of inputs.department ?? []) {
    const gross = Number(d.gross ?? 0);
    departments.set(d.code, {
      code: d.code, description: d.description ?? null,
      gross, erTax: Number(d.erTax ?? 0), total: Number(d.total ?? 0),
      wc: E.r2(gross * ref.wcDepartments),
    });
  }
  const managers: E.ManagerPay[] = (inputs.property_manager ?? []).map((m: any) => ({
    name: m.name, gross: Number(m.gross ?? 0), erTax: Number(m.erTax ?? 0),
    wc: E.r2(Number(m.gross ?? 0) * ref.wcManagers),
  }));
  const assignments = ref.managerAssignments;

  const pGroups = ref.groups.filter((g: any) => g.kind === 'payroll').map((g: any) => ({
    key: g.key, label: `${g.location_key === 'Nova' ? 'NS' : g.location_key} Department`,
    location: g.location_key,
    departmentCode: g.location_key === 'Nova' ? 'NS' : g.location_key === 'CRA' ? 'CR' : 'SP',
    useTradeDepartments: g.location_key === 'SBM',
  }));

  const p = departments.size
    ? E.computePayrollBills({
        period, groups: pGroups, departments, managers, assignments,
        properties: ref.properties, headMaintenancePerUnit: ref.headMaintenancePerUnit,
        glWages: gl.payrollWages, glTaxes: gl.payrollTaxes,
        glWorkersComp: gl.workersComp, glSecurityWages: gl.securityWages,
      })
    : { bills: [] as E.BillLine[], drafts: new Map() };

  // One invoice line per target and cost class, from the bill's own detail lines.
  /* Every payroll bill line has to reach exactly one invoice target, or money
     is billed to an owner and never invoiced to them. Targets that name their
     properties are matched first; a target marked as taking the rest of its
     bill then picks up everything nobody named. Whatever is still unclaimed at
     the end is reported by name rather than silently dropped. */
  const payrollInvoices: E.InvoiceLine[] = [];
  const regularTargets = (ref.invoiceTargets as any[]).filter((t) => t.run_type === 'regular');
  const namedAnywhere = new Set(regularTargets
    .flatMap((t) => (t.short_names as string[] | null) ?? []));
  const groupOfProperty = new Map<string, string>();
  for (const g of pGroups) {
    for (const prop of ref.properties as E.PropertyRef[]) {
      if (prop.payrollLocation === g.location) groupOfProperty.set(prop.shortName, g.key);
    }
  }
  const claimed = new Set<string>();

  for (const t of regularTargets) {
    const names = new Set((t.short_names as string[] | null) ?? []);
    const mine = p.bills.filter((b) => {
      if (b.kind !== 'D') return false;
      const name = b.shortName ?? '';
      if (names.has(name)) return true;
      if (!t.catch_all) return false;
      // The rest of this target's own bill, minus anything another target named.
      return groupOfProperty.get(name) === t.source_group && !namedAnywhere.has(name);
    });
    for (const b of mine) claimed.add(b.shortName ?? '');

    const byGl = (gls: string[]) =>
      E.r2(mine.filter((b) => gls.includes(b.gl ?? '')).reduce((s, b) => s + b.amount, 0));
    const comment = `${E.usDate(period.startsOn)} - ${E.usDate(period.endsOn)}`;
    const trio: [string, number][] = [
      ['W', byGl([gl.payrollWages, gl.securityWages])],
      ['T', byGl([gl.payrollTaxes])],
      ['WC', byGl([gl.workersComp])],
    ];
    for (const [suffix, amount] of trio) {
      if (amount === 0) continue;
      payrollInvoices.push({ account: t.account_number, date: period.processOn,
        chargeType: `${t.charge_prefix}${suffix}`, amount, comment, location: null });
    }
  }

  const unclaimed = new Map<string, number>();
  for (const b of p.bills) {
    if (b.kind !== 'D') continue;
    const name = b.shortName ?? '';
    if (claimed.has(name)) continue;
    unclaimed.set(name, E.r2((unclaimed.get(name) ?? 0) + b.amount));
  }

  /* ------------------------------------------------- does it all add up?

     Every dollar in the two files has to land on a bill. A department nobody
     is mapped to, or a manager nobody is assigned to, would otherwise just
     quietly not be billed, so both are named and both are counted. */
  const problems = lines.filter((l) => l.problem).map((l) => `${l.code}: ${l.problem}`);
  if (lines.length && ref.missingLoadRates.length) {
    problems.push(`No ${ref.missingLoadRates.map((k: string) => k === 'employer_tax_pct' ? 'employer tax' : 'management fee').join(' or ')} `
      + `rate is in force on ${dayWords(period.endsOn, { year: true })}, so contractors would be billed without it. Set it on Payroll setup → Rates.`);
  }
  for (const g of E.gasWithNoHours((inputs.contractor ?? []) as E.Punch[])) {
    problems.push(`${ref.employeeNames.get(g.employee) ?? g.employee} was paid $${g.amount.toFixed(2)} gas `
      + 'with no hours in this run, so there is no property to bill it to.');
  }

  /* Overtime is by the week, and a run only holds its own period's hours. Every period
     so far runs whole weeks, Sunday to Saturday. One that starts or ends mid-week would
     split a week with its neighbour, and the hours over forty in that week would be
     billed by neither run — so it is said here rather than left to pass quietly. */
  const dayAfterEnd = new Date(Date.parse(`${period.endsOn}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const wholeWeeks = E.weekStartOf(period.startsOn, ref.engineRates.weekStartsOn) === period.startsOn
    && E.weekStartOf(dayAfterEnd, ref.engineRates.weekStartsOn) === dayAfterEnd;
  if (!wholeWeeks && lines.some((l) => !l.ten99 && !l.problem)) {
    problems.push(`This period (${dayWords(period.startsOn)} – ${dayWords(period.endsOn, { year: true })}) does not run in whole `
      + 'work weeks, so overtime in its first or last week cannot be worked out from this period alone. '
      + 'Set the period to whole weeks on Payroll setup → Calendar.');
  }
  for (const l of tubLines) if (l.problem) problems.push(l.problem);
  for (const l of paintLines) if (l.problem) problems.push(l.problem);

  const billedProperties = new Set<string>();
  for (const g of pGroups) {
    for (const prop of ref.properties as E.PropertyRef[]) {
      if (prop.payrollLocation === g.location && (prop.units ?? 0) > 0) {
        billedProperties.add(prop.shortName);
      }
    }
  }
  /** Units behind a trade department: all of them, and the billed ones. */
  const cover = new Map<string, { all: number; billed: number; security: boolean }>();
  for (const prop of ref.properties as E.PropertyRef[]) {
    const u = prop.units ?? 0;
    const seen = [
      [prop.maintenanceDept, false], [prop.janitorDept, false],
      [prop.addMaintenanceDept, false], [prop.securityDept, true],
    ] as [string | null | undefined, boolean][];
    for (const [code, security] of seen) {
      if (!code) continue;
      const cur = cover.get(code) ?? { all: 0, billed: 0, security };
      cur.all += u;
      if (billedProperties.has(prop.shortName)) cur.billed += u;
      cur.security = cur.security || security;
      cover.set(code, cur);
    }
  }
  const baseCodes = new Set<string>();
  for (const g of pGroups) {
    const has = (ref.properties as E.PropertyRef[]).some((p) =>
      p.payrollLocation === g.location && (p.units ?? 0) > 0);
    if (has) baseCodes.add(g.departmentCode);
  }
  /* The managers have a department of their own — Nova Management — and it is
     not a property's department. Its cost reaches the properties through the
     manager export instead, and whatever is left in it is the management
     company's own overhead, which nobody is billed for. */
  const managerDepartments = new Set(
    (inputs.property_manager ?? []).map((m: any) => String(m.department ?? '').trim())
      .filter(Boolean));

  let departmentExpected = 0;
  for (const d of departments.values()) {
    const trade = cover.get(d.code);
    if (managerDepartments.has(d.code)) {
      continue;
    } else if (trade) {
      const share = trade.all ? trade.billed / trade.all : 0;
      departmentExpected += (trade.security ? d.total + d.wc : d.gross + d.erTax + d.wc) * share;
      if (share === 0) {
        problems.push(`${d.code} (${d.description ?? 'department'}) is on no property that is `
          + 'being billed, so its cost has nowhere to go');
      } else if (share < 0.9999) {
        problems.push(`Only part of ${d.code} (${d.description ?? 'department'}) is covered by `
          + 'properties that are being billed');
      }
    } else if (baseCodes.has(d.code)) {
      departmentExpected += d.gross + d.erTax + d.wc;
    } else {
      problems.push(`Department ${d.code} (${d.description ?? 'no description'}) is in the file `
        + 'but is not the department of any property, so nothing bills it');
    }
  }

  const assignedManagers = new Set(assignments.filter((a) => a.units > 0).map((a) => a.manager));
  for (const m of managers) {
    if (!assignedManagers.has(m.name)) {
      problems.push(`${m.name} is paid in the file but is not assigned to any property — `
        + 'set that under Setup, Managers');
    }
  }
  const managerExpected = managers
    .filter((m) => assignedManagers.has(m.name))
    .reduce((t, m) => t + m.gross + m.erTax + m.wc, 0);

  /* Head maintenance is not in any file: it is a dollar a unit, added on the
     bill. It has to be counted here or the check would always be short by it. */
  const headMaintenance = (ref.properties as E.PropertyRef[])
    .filter((p) => billedProperties.has(p.shortName))
    .reduce((t, p) => t + (p.units ?? 0) * ref.headMaintenancePerUnit, 0);

  const dOf = (bills: E.BillLine[]) =>
    E.r2(bills.filter((b) => b.kind === 'D').reduce((t, b) => t + b.amount, 0));

  /* The punch file and the payroll entry have to be about the same people and
     the same hours, or the run is billing something Fingercheck is not paying. */
  const entryIndex = E.entryRates(entries);
  const punchHours = new Map<string, { number: string; hours: number }>();
  for (const p of (inputs.contractor ?? []) as any[]) {
    if (!p.employee) continue;
    if (String(p.item ?? '').trim().toLowerCase() === 'gas') continue;
    const cur = punchHours.get(p.employee)
      ?? { number: String(p.employeeNumber ?? ''), hours: 0 };
    cur.hours += Number(p.hours ?? 0);
    if (!cur.number && p.employeeNumber) cur.number = String(p.employeeNumber);
    punchHours.set(p.employee, cur);
  }

  const unmatched: string[] = [];
  const hoursOff: { who: string; punch: number; entry: number }[] = [];
  let entryHoursTotal = 0;
  for (const [emp, { number, hours }] of punchHours) {
    const hit = entryIndex.find(emp, number);
    if (!hit) { unmatched.push(ref.employeeNames.get(emp) ?? emp); continue; }
    const worked = hit.rg1 + hit.rg2 + hit.ot1 + hit.ot2;
    entryHoursTotal += worked;
    if (Math.abs(worked - hours) > 0.01) {
      hoursOff.push({ who: ref.employeeNames.get(emp) ?? emp, punch: hours, entry: worked });
    }
  }
  const punchHoursTotal = [...punchHours.values()].reduce((t, v) => t + v.hours, 0);

  const entryChecks: Check[] = (inputs.payroll_entry ?? []).length ? [{
    label: 'Contractors in the payroll entry',
    unit: 'count' as const,
    note: unmatched.length
      ? `${unmatched.join(', ')} ${unmatched.length === 1 ? 'has' : 'have'} hours on the time `
        + 'cards but no row in Payroll Entry Earnings — either the file predates them or they '
        + 'are being left out of this payroll'
      : 'every contractor on the time cards has a row in the payroll entry',
    expected: punchHours.size,
    billed: punchHours.size - unmatched.length,
    difference: -unmatched.length,
    ok: unmatched.length === 0,
  }, {
    label: 'Hours against the payroll entry',
    unit: 'hours' as const,
    note: hoursOff.length
      ? hoursOff.map((h) => `${h.who}: ${h.punch.toFixed(4)} h on the time cards against `
          + `${h.entry.toFixed(4)} h on the entry`).join('; ')
      : 'the time cards and the payroll entry agree, contractor by contractor',
    expected: Math.round(punchHoursTotal * 10000) / 10000,
    billed: Math.round(entryHoursTotal * 10000) / 10000,
    difference: Math.round((entryHoursTotal - punchHoursTotal) * 10000) / 10000,
    ok: hoursOff.length === 0,
  }] : [];

  const checks: Check[] = [{
    label: 'Contractors',
    note: `${lines.length} lines from the punch file`,
    expected: E.r2(lines.filter((l) => !l.problem).reduce((t, l) => t + l.total, 0)),
    billed: dOf(c.bills),
  }, {
    label: 'Departments and managers',
    note: `${departments.size} departments, ${managers.length} managers, `
      + `plus ${money0(headMaintenance)} head maintenance at `
      + `${ref.headMaintenancePerUnit} a unit`,
    /* The rate is a setup rate value: said as Hidden to anyone without it (ninth review). The
       head maintenance billed stays: it is on the owners' bills. */
    swap: [{ field: 'rateValue' as const, text: `at ${ref.headMaintenancePerUnit} a unit`, without: `at ${HIDDEN} a unit` }],
    expected: E.r2(departmentExpected + managerExpected + headMaintenance),
    billed: dOf(p.bills),
  }, ...(tubLines.length ? [{
    label: 'Tubs',
    note: `${tubLines.length} job${tubLines.length === 1 ? '' : 's'} from AppWork, at the back-billing rate`,
    expected: E.r2(tubLines.filter((l) => !l.problem).reduce((s, l) => s + (l.bill ?? 0), 0)),
    billed: dOf(t.bills),
  }] : []), ...(paintLines.length ? [{
    label: 'Unit paints',
    note: `${paintLines.length} paint${paintLines.length === 1 ? '' : 's'} from the make-ready board, at the painter's rate plus the up-charge`,
    expected: E.r2(paintLines.filter((l) => !l.problem).reduce((s, l) => s + (l.bill ?? 0), 0)),
    billed: dOf(pa.bills),
  }] : []), {
    label: 'Bills against invoices',
    note: unclaimed.size
      ? `${[...unclaimed.keys()].filter(Boolean).slice(0, 6).join(', ')}`
        + `${unclaimed.size > 6 ? ` and ${unclaimed.size - 6} more` : ''} `
        + 'are billed but reach no invoice'
      : 'The two exports have to carry the same money',
    expected: dOf([...c.bills, ...p.bills, ...t.bills, ...pa.bills]),
    billed: E.r2([...c.invoices, ...payrollInvoices, ...t.invoices, ...pa.invoices].reduce((s, i) => s + i.amount, 0)),
  }].map(withDifference).concat(entryChecks);

  /* When the two exports disagree, say which properties caused it rather than
     leaving a number to be hunted down. */
  if (unclaimed.size) {
    const worst = [...unclaimed.entries()].sort((a, b) => b[1] - a[1]);
    const total = E.r2(worst.reduce((t, [, v]) => t + v, 0));
    problems.push(
      `${worst.length} propert${worst.length === 1 ? 'y is' : 'ies are'} on a bill but on no `
      + `invoice, worth $${total.toFixed(2)}: `
      + `${worst.slice(0, 8).map(([k, v]) => `${k || '(no property)'} $${v.toFixed(2)}`).join(', ')}`
      + `${worst.length > 8 ? ', …' : ''}. Every property has to belong to an invoice target — `
      + 'add it to one under Setup, Invoices, or mark that bill’s target as taking the rest.');
  }
  for (const t of regularTargets) {
    const names = (t.short_names as string[] | null) ?? [];
    const missing = names.filter((n) => !(ref.properties as E.PropertyRef[])
      .some((pr) => pr.shortName === n));
    if (missing.length) {
      problems.push(`The invoice ${t.label} is set to cover ${missing.join(', ')}, which `
        + `${missing.length === 1 ? 'is not a property' : 'are not properties'} on the list. `
        + 'Nothing will be invoiced for it until that is put right.');
    }
    if (!t.account_number) {
      problems.push(`The invoice ${t.label} has no Rent Manager account number against it.`);
    }
  }

  const trace = regularTrace({
    rates: ref.engineRates,
    wcDepartments: ref.wcDepartments, wcManagers: ref.wcManagers,
    headMaintenancePerUnit: ref.headMaintenancePerUnit,
    punches: (inputs.contractor ?? []) as any[],
    entries,
    lines, contractorBills: c.bills, contractorGroups: cGroups,
    departments, managers, assignments,
    properties: ref.properties as E.PropertyRef[],
    groups: pGroups, payrollBills: p.bills,
  });

  /* Informational, never blocking: a time card priced at the old rate while
     payroll pays the new one. The figures are right; the card is behind. */
  const rateNotes: Record<string, string> = {};
  for (const l of lines) {
    if (l.cardRate !== null && (l.rateSource === 'entry' || l.rateSource === 'fingercheck')
        && !rateNotes[l.employee]) {
      rateNotes[l.employee] =
        `Time card priced at $${l.cardRate.toFixed(2)}, paid at $${l.rate.toFixed(2)} — `
        + 'billed at the rate payroll pays.';
    }
  }

  return {
    kind: 'regular' as const, lines, trace, rateNotes,
    bills: [...c.bills, ...p.bills, ...t.bills, ...pa.bills],
    invoices: [
      ...c.invoices.map((i) => ({ ...i, account: accountOf(i.location), kind: 'contractor' })),
      ...payrollInvoices.map((i) => ({ ...i, kind: 'payroll' })),
      ...t.invoices.map((i) => ({ ...i, account: accountOf(i.location), kind: 'tubs' })),
      ...pa.invoices.map((i) => ({ ...i, account: accountOf(i.location), kind: 'paint' })),
    ],
    tubLines, paintLines,
    problems,
    checks,
  };
}
