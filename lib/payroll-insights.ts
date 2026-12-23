/**
 * What the runs add up to.
 *
 * A pay run answers "what do we bill this fortnight". These answer the
 * questions that only appear once several runs exist: what the payroll
 * actually costs against what is recovered from owners, where the labour is
 * going, which contractor and which property it is going to. Everything is
 * derived from the runs themselves — the same figures that went on the bills —
 * so nothing here can quietly disagree with what was sent out.
 */

import * as E from '@/lib/payroll-engine';
import { fmtMoney } from '@/components/ui/format';

/** `hidden`: the column's figures were taken out for this person (lib/permissions/redact). */
export type Col = { key: string; label: string; kind?: 'text' | 'num' | 'money' | 'hours'; hidden?: boolean };
export type View = {
  key: string;
  group: string;
  title: string;
  blurb: string;
  runTypes: ('regular' | 'commission')[];
  columns: Col[];
  rows: Record<string, any>[];
  totals?: Record<string, any>;
  headline?: { label: string; value: string; note?: string }[];
};

export type RunSlice = {
  id: string;
  runType: 'regular' | 'commission';
  status?: string;
  label: string;
  startsOn: string;
  endsOn: string;
  result: {
    bills: any[];
    lines: any[];
    review: any[];
    managerSlices: any[];
  };
  inputs: Record<string, any[]>;
};

export type PropertyRef = {
  short_name: string; units: number | null; portfolio: string | null;
  payroll_location: string | null; commission_location: string | null;
  rm_property: string | null;
};

const r2 = E.r2;
const sum = (xs: number[]) => r2(xs.reduce((a, b) => a + b, 0));
/* To the cent: a headline figure is one somebody ties out against the bills. */
const money = (n: number) => fmtMoney(n);

/** Detail lines across every selected run, with the run they came from. */
function details(runs: RunSlice[]) {
  return runs.flatMap((r) => (r.result?.bills ?? [])
    .filter((b: any) => b.kind === 'D')
    .map((b: any) => ({ ...b, runId: r.id, period: r.label, runType: r.runType })));
}

function lines(runs: RunSlice[]) {
  return runs.filter((r) => r.runType === 'regular')
    .flatMap((r) => (r.result?.lines ?? [])
      .map((l: any) => ({ ...l, runId: r.id, period: r.label })));
}

/** What the person may not see, from lib/permissions/redact's insightHides. Absent: everything shows. */
export type InsightHides = { person: boolean; contractor: boolean; gas: boolean; commissions: boolean; gross: boolean; erTax: boolean };

/**
 * The views a person is shown. Without Cost by person, no view names a person (the slices
 * reach the browser with the names already added away); without a figure, its column says
 * Hidden and its totals go with it.
 */
export function buildViews(runs: RunSlice[], properties: PropertyRef[], hides?: InsightHides | null): View[] {
  const views = buildAllViews(runs, properties);
  if (!hides) return views;
  const hiddenCols = (v: View): string[] => {
    if (v.key.startsWith('c-')) return [...(hides.contractor ? ['pay', 'otPay', 'load'] : []), ...(hides.gas ? ['gas'] : [])];
    // A manager's total is their gross and employer tax together, so it goes with either.
    if (v.key === 'managers') return [...(hides.gross ? ['gross'] : []), ...(hides.erTax ? ['erTax'] : []), ...(hides.gross || hides.erTax ? ['total'] : [])];
    if (v.key === 'commission' || v.key === 'commission-property') return hides.commissions ? ['paid', 'net'] : [];
    return [];
  };
  return views
    .filter((v) => !(hides.person && (v.key === 'c-employee' || v.key === 'managers')))
    .map((v) => {
      const cols = hiddenCols(v);
      if (!cols.length) return v;
      const blank = (r: Record<string, any>) => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, cols.includes(k) ? null : x]));
      return { ...v,
        columns: v.columns.map((c) => (cols.includes(c.key) ? { ...c, hidden: true } : c)),
        rows: v.rows.map(blank), totals: v.totals ? blank(v.totals) : v.totals,
        headline: v.headline?.map((h) => (cols.includes('paid') && h.label === 'Paid out' ? { ...h, value: 'Hidden' } : h)) };
    });
}

function buildAllViews(runs: RunSlice[], properties: PropertyRef[]): View[] {
  const views: View[] = [];
  const prop = new Map(properties.map((p) => [p.short_name, p]));
  const D = details(runs);
  const L = lines(runs);
  const regular = runs.filter((r) => r.runType === 'regular');
  const commission = runs.filter((r) => r.runType === 'commission');

  /* Tubs and unit paints are flat jobs with bills of their own (owner, Dec 22 2026): told apart by the bill's
     kind, since either can be coded to any account. */
  const isJob = (b: any) => b.work === 'tubs' || b.work === 'paint';
  const isContractor = (b: any) => !isJob(b) && (b.gl === '6057' || b.gl === '5151');

  /* ------------------------------------------------- what it costs vs bills */
  {
    const deptRows = regular.flatMap((r) => r.inputs.department ?? []);
    const mgrRows = regular.flatMap((r) => r.inputs.property_manager ?? []);
    const payrollCost = sum(deptRows.map((d: any) => Number(d.total ?? 0)));
    /* The run's own total of the managers, when the rows were sent without each one's figure
       (lib/permissions/redact): the total is the same either way. */
    const managerCost = sum(regular.map((r: any) => (r.inputs.property_manager_total != null
      ? Number(r.inputs.property_manager_total)
      : sum((r.inputs.property_manager ?? []).map((m: any) => Number(m.total ?? 0))))));
    const billedPayroll = sum(D.filter((b) => !isContractor(b) && !isJob(b)).map((b) => b.amount));
    const billedJobs = sum(D.filter(isJob).map((b) => b.amount));
    const billedContractors = sum(D.filter(isContractor).map((b) => b.amount));

    /* A department carrying the managers is the management company's own, and
       only the part that reaches a property is recovered. */
    const managerDepts = new Set(mgrRows.map((m: any) => String(m.department ?? '').trim())
      .filter(Boolean));
    const ownOverhead = sum(deptRows
      .filter((d: any) => managerDepts.has(String(d.code).trim()))
      .map((d: any) => Number(d.total ?? 0)));

    views.push({
      key: 'recovery',
      group: 'Money',
      title: 'What payroll costs against what is recovered',
      blurb: 'The payroll file is what Fingercheck actually paid out, including the tax Nova '
        + 'pays on top. The bills are what owners are charged for it. The two are never equal: '
        + 'Nova’s own office payroll is not billed to anybody, and the bills carry head '
        + 'maintenance and a workers compensation charge that are not in the file.',
      runTypes: ['regular'],
      columns: [{ key: 'what', label: '' }, { key: 'amount', label: 'Amount', kind: 'money' },
        { key: 'note', label: '' }],
      rows: [
        { what: 'Paid out, all departments', amount: payrollCost,
          note: 'Gross, employee and employer tax, and deductions, as the file gives it' },
        { what: 'Of that, the office department', amount: ownOverhead,
          note: 'Nova’s own payroll — only the property managers’ share of it reaches a bill' },
        { what: 'Property managers paid', amount: managerCost,
          note: 'Split across the properties they look after' },
        { what: 'Billed to owners — payroll', amount: billedPayroll,
          note: 'Wages, employer tax, workers compensation, head maintenance and security' },
        { what: 'Billed to owners — contractors', amount: billedContractors,
          note: 'Hours at the rate, overtime, gas, and the load on top' },
        ...(billedJobs ? [{ what: 'Billed to owners — tubs and unit paints', amount: billedJobs,
          note: 'Each job at its billing rate' }] : []),
        { what: 'Billed in total', amount: r2(billedPayroll + billedContractors + billedJobs), note: '' },
      ],
      /* Payroll against payroll, so the three add up: paid out − billed = not recovered.
         Contractors are billed on their own and shown apart. */
      headline: [
        { label: 'Payroll paid out', value: money(payrollCost) },
        { label: 'Payroll billed to owners', value: money(billedPayroll) },
        { label: 'Not recovered', value: money(r2(payrollCost - billedPayroll)),
          note: 'Paid out less billed. Mostly the office payroll, which no owner is charged for' },
        { label: 'Contractors billed', value: money(billedContractors),
          note: 'Separate: contractors are paid and billed outside the payroll figures' },
        ...(billedJobs ? [{ label: 'Tubs and unit paints billed', value: money(billedJobs),
          note: 'Separate: paid and billed by the job' }] : []),
      ],
    });
  }

  /* ----------------------------------------------------------- by property */
  {
    const byProp = new Map<string, any>();
    for (const b of D) {
      const key = b.shortName ?? '—';
      const p = prop.get(key);
      const cur = byProp.get(key) ?? {
        property: key, rmProperty: p?.rm_property ?? '', units: p?.units ?? 0,
        portfolio: p?.portfolio ?? '—', location: p?.payroll_location ?? '—',
        contractors: 0, jobs: 0, wages: 0, taxes: 0, comp: 0, security: 0, commission: 0, total: 0,
      };
      if (b.runType === 'commission') cur.commission += b.amount;
      else if (isJob(b)) cur.jobs += b.amount;
      else if (isContractor(b)) cur.contractors += b.amount;
      else if (b.gl === '5051') cur.wages += b.amount;
      else if (b.gl === '5052') cur.taxes += b.amount;
      else if (b.gl === '6006') cur.security += b.amount;
      else cur.comp += b.amount;
      cur.total += b.amount;
      byProp.set(key, cur);
    }
    const rows = [...byProp.values()].map((r) => ({
      ...r,
      contractors: r2(r.contractors), jobs: r2(r.jobs), wages: r2(r.wages), taxes: r2(r.taxes),
      comp: r2(r.comp), security: r2(r.security), commission: r2(r.commission),
      total: r2(r.total),
      perUnit: r.units ? r2(r.total / r.units) : 0,
    })).sort((a, b) => b.total - a.total);

    views.push({
      key: 'property',
      group: 'Money',
      title: 'Every property, and what it was billed',
      blurb: 'Each property’s share of everything that went out — the labour spread onto it '
        + 'from the departments, its manager’s time, the contractors who worked there, its tubs and '
        + 'unit paints, and commission. Cost per unit is the fair way to compare a 12-unit building with a '
        + '460-unit one.',
      runTypes: ['regular', 'commission'],
      columns: [{ key: 'property', label: 'Property' },
        { key: 'location', label: 'Bills to' },
        { key: 'units', label: 'Units', kind: 'num' },
        { key: 'wages', label: 'Wages', kind: 'money' },
        { key: 'taxes', label: 'Employer tax', kind: 'money' },
        { key: 'comp', label: 'Comp', kind: 'money' },
        { key: 'security', label: 'Security', kind: 'money' },
        { key: 'contractors', label: 'Contractors', kind: 'money' },
        /* A column of nothing but zeros is left out: with both, the table no longer fits its card at 1440. */
        ...(rows.some((r) => r.jobs) ? [{ key: 'jobs', label: 'Tubs & paints', kind: 'money' as const }] : []),
        ...(rows.some((r) => r.commission) ? [{ key: 'commission', label: 'Commission', kind: 'money' as const }] : []),
        { key: 'total', label: 'Total', kind: 'money' },
        { key: 'perUnit', label: 'Per unit', kind: 'money' }],
      rows,
      totals: {
        property: `${rows.length} properties`,
        units: rows.reduce((t, r) => t + (r.units ?? 0), 0),
        wages: sum(rows.map((r) => r.wages)), taxes: sum(rows.map((r) => r.taxes)),
        comp: sum(rows.map((r) => r.comp)), security: sum(rows.map((r) => r.security)),
        contractors: sum(rows.map((r) => r.contractors)), jobs: sum(rows.map((r) => r.jobs)),
        commission: sum(rows.map((r) => r.commission)),
        total: sum(rows.map((r) => r.total)),
      },
    });
  }

  /* --------------------------------------------------------- contractors */
  const contractorCut = (
    key: string, title: string, blurb: string,
    label: string, of: (l: any) => string,
  ): View => {
    const m = new Map<string, any>();
    for (const l of L) {
      if (l.problem) continue;
      const k = of(l) || '—';
      const cur = m.get(k) ?? { key: k, hours: 0, regular: 0, overtime: 0,
        pay: 0, otPay: 0, gas: 0, load: 0, total: 0, jobs: 0 };
      cur.hours += l.hours; cur.regular += l.regular; cur.overtime += l.overtime;
      cur.pay += l.regularPay; cur.otPay += l.overtimePay; cur.gas += l.gas;
      cur.load += l.load; cur.total += l.total; cur.jobs += 1;
      m.set(k, cur);
    }
    const rows = [...m.values()].map((r) => ({
      ...r,
      hours: Math.round(r.hours * 100) / 100,
      regular: Math.round(r.regular * 100) / 100,
      overtime: Math.round(r.overtime * 100) / 100,
      pay: r2(r.pay), otPay: r2(r.otPay), gas: r2(r.gas), load: r2(r.load), total: r2(r.total),
      rate: r.hours ? r2(r.total / r.hours) : 0,
    })).sort((a, b) => b.total - a.total);
    return {
      key, group: 'Contractors', title, blurb, runTypes: ['regular'],
      columns: [{ key: 'key', label }, { key: 'jobs', label: 'Lines', kind: 'num' },
        { key: 'hours', label: 'Hours', kind: 'hours' },
        { key: 'overtime', label: 'Of which OT', kind: 'hours' },
        { key: 'pay', label: 'Pay', kind: 'money' },
        { key: 'otPay', label: 'OT pay', kind: 'money' },
        { key: 'gas', label: 'Gas', kind: 'money' },
        { key: 'load', label: 'Load', kind: 'money' },
        { key: 'total', label: 'Billed', kind: 'money' },
        { key: 'rate', label: 'Per hour', kind: 'money' }],
      rows,
      totals: {
        key: `${rows.length}`,
        jobs: rows.reduce((t, r) => t + r.jobs, 0),
        hours: Math.round(rows.reduce((t, r) => t + r.hours, 0) * 100) / 100,
        overtime: Math.round(rows.reduce((t, r) => t + r.overtime, 0) * 100) / 100,
        pay: sum(rows.map((r) => r.pay)), otPay: sum(rows.map((r) => r.otPay)),
        gas: sum(rows.map((r) => r.gas)), load: sum(rows.map((r) => r.load)),
        total: sum(rows.map((r) => r.total)),
      },
    };
  };

  views.push(contractorCut('c-employee', 'Contractors, by person',
    'What each contractor cost across the runs selected, and what an hour of their time ends '
    + 'up costing an owner once overtime, gas and the load are on it.',
    'Contractor', (l) => l.employee));

  views.push(contractorCut('c-property', 'Contractors, by property',
    'Which buildings are taking the contractor time. A property well ahead of its unit count '
    + 'is worth a look.',
    'Property', (l) => l.shortName ?? '—'));

  views.push(contractorCut('c-unit', 'Contractors, by unit',
    'Down to the apartment. Repeated work on one unit is either a turn in progress or '
    + 'something that keeps breaking.',
    'Unit', (l) => `${l.shortName ?? '—'} · ${l.rmUnit ?? l.code}`));

  views.push(contractorCut('c-portfolio', 'Contractors, by portfolio',
    'Rolled up the way the owners are grouped.',
    'Portfolio', (l) => prop.get(l.shortName ?? '')?.portfolio ?? '—'));

  views.push(contractorCut('c-location', 'Contractors, by bill',
    'Which bill the contractor work ended up on.',
    'Bills to', (l) => l.location ?? '—'));

  /* ---------------------------------------------------------- the managers */
  {
    const m = new Map<string, any>();
    for (const r of regular) {
      for (const row of r.inputs.property_manager ?? []) {
        const cur = m.get(row.name) ?? { manager: row.name, gross: 0, erTax: 0, total: 0 };
        cur.gross += Number(row.gross ?? 0);
        cur.erTax += Number(row.erTax ?? 0);
        cur.total += Number(row.total ?? 0);
        m.set(row.name, cur);
      }
    }
    const allocated = new Map<string, { units: number; props: Set<string>; amount: number }>();
    for (const r of regular) {
      for (const row of r.result?.managerSlices ?? []) {
        const cur = allocated.get(row.manager)
          ?? { units: 0, props: new Set<string>(), amount: 0 };
        if (!cur.props.has(row.property)) cur.units += Number(row.units ?? 0);
        cur.props.add(row.property);
        cur.amount += Number(row.wage ?? 0) + Number(row.tax ?? 0) + Number(row.comp ?? 0);
        allocated.set(row.manager, cur);
      }
    }
    const rows = [...m.values()].map((r) => {
      const a = allocated.get(r.manager);
      return {
        manager: r.manager,
        properties: a ? a.props.size : 0,
        units: a?.units ?? 0,
        gross: r2(r.gross), erTax: r2(r.erTax), total: r2(r.total),
        allocated: r2(a?.amount ?? 0),
        perUnit: a?.units ? r2((a.amount ?? 0) / a.units) : 0,
        which: a ? [...a.props].sort().join(', ') : '—',
      };
    }).sort((a, b) => b.units - a.units);

    views.push({
      key: 'managers',
      group: 'People',
      title: 'Property managers',
      blurb: 'What each manager was paid, how much of the portfolio they carry, and what their '
        + 'time costs per unit. A manager whose cost per unit is far from the others is either '
        + 'carrying too much or too little.',
      runTypes: ['regular'],
      columns: [{ key: 'manager', label: 'Manager' },
        { key: 'properties', label: 'Properties', kind: 'num' },
        { key: 'units', label: 'Units', kind: 'num' },
        { key: 'gross', label: 'Gross pay', kind: 'money' },
        { key: 'erTax', label: 'Employer tax', kind: 'money' },
        { key: 'allocated', label: 'Billed on', kind: 'money' },
        { key: 'perUnit', label: 'Per unit', kind: 'money' },
        { key: 'which', label: 'Which properties' }],
      rows,
      totals: {
        manager: `${rows.length} managers`,
        units: rows.reduce((t, r) => t + r.units, 0),
        gross: sum(rows.map((r) => r.gross)), erTax: sum(rows.map((r) => r.erTax)),
        allocated: sum(rows.map((r) => r.allocated)),
      },
    });
  }

  /* -------------------------------------------------------- the departments */
  {
    const m = new Map<string, any>();
    for (const r of regular) {
      for (const d of r.inputs.department ?? []) {
        const cur = m.get(d.code)
          ?? { code: d.code, description: d.description ?? '—', gross: 0, erTax: 0, total: 0 };
        cur.gross += Number(d.gross ?? 0);
        cur.erTax += Number(d.erTax ?? 0);
        cur.total += Number(d.total ?? 0);
        m.set(d.code, cur);
      }
    }
    const rows = [...m.values()].map((r) => ({
      ...r, gross: r2(r.gross), erTax: r2(r.erTax), total: r2(r.total),
      share: 0,
    })).sort((a, b) => b.total - a.total);
    const grand = sum(rows.map((r) => r.total));
    for (const r of rows) r.share = grand ? Math.round((r.total / grand) * 1000) / 10 : 0;

    views.push({
      key: 'departments',
      group: 'People',
      title: 'Departments, by what they cost',
      blurb: 'Straight from the payroll file, before any of it is spread onto a property. The '
        + 'share column says how much of the whole payroll each department is.',
      runTypes: ['regular'],
      columns: [{ key: 'code', label: 'Department' }, { key: 'description', label: 'Who' },
        { key: 'gross', label: 'Gross', kind: 'money' },
        { key: 'erTax', label: 'Employer tax', kind: 'money' },
        { key: 'total', label: 'Total cost', kind: 'money' },
        { key: 'share', label: 'Share of payroll', kind: 'num' }],
      rows,
      totals: {
        code: `${rows.length}`, gross: sum(rows.map((r) => r.gross)),
        erTax: sum(rows.map((r) => r.erTax)), total: grand, share: 100,
      },
    });
  }

  /* ---------------------------------------------------------- commission */
  if (commission.length) {
    const all = commission.flatMap((r) => (r.result?.review ?? [])
      .map((x: any) => ({ ...x, period: r.label })));
    const byType = new Map<string, any>();
    for (const r of all) {
      const cur = byType.get(r.type) ?? { type: r.type, count: 0, paid: 0, charged: 0 };
      cur.count += 1;
      cur.paid += r.paid;
      cur.charged += r.charge ?? 0;
      byType.set(r.type, cur);
    }
    const rows = [...byType.values()].map((r) => ({
      ...r, paid: r2(r.paid), charged: r2(r.charged),
      net: r2(r.charged - r.paid),
    })).sort((a, b) => b.paid - a.paid);

    views.push({
      key: 'commission',
      group: 'Commission',
      title: 'Commission paid against commission recovered',
      blurb: 'What each kind of commission costs Nova in payments to staff, and what is '
        + 'charged back to owners for it. Inspections are paid but never charged back, so '
        + 'they always show a loss — that is the arrangement, not a mistake.',
      runTypes: ['commission'],
      columns: [{ key: 'type', label: 'Kind' }, { key: 'count', label: 'Lines', kind: 'num' },
        { key: 'paid', label: 'Paid out', kind: 'money' },
        { key: 'charged', label: 'Charged back', kind: 'money' },
        { key: 'net', label: 'Difference', kind: 'money' }],
      rows,
      totals: {
        type: `${rows.length} kinds`, count: rows.reduce((t, r) => t + r.count, 0),
        paid: sum(rows.map((r) => r.paid)), charged: sum(rows.map((r) => r.charged)),
        net: sum(rows.map((r) => r.net)),
      },
      headline: [
        { label: 'Paid out', value: money(sum(rows.map((r) => r.paid))) },
        { label: 'Charged back', value: money(sum(rows.map((r) => r.charged))) },
      ],
    });

    const byProperty = new Map<string, any>();
    for (const r of all) {
      const k = r.shortName ?? '—';
      const cur = byProperty.get(k) ?? { property: k, count: 0, paid: 0, charged: 0 };
      cur.count += 1; cur.paid += r.paid; cur.charged += r.charge ?? 0;
      byProperty.set(k, cur);
    }
    views.push({
      key: 'commission-property',
      group: 'Commission',
      title: 'Commission by property',
      blurb: 'Where the leasing activity is. A property with a lot of move-ins is either '
        + 'growing or turning over.',
      runTypes: ['commission'],
      columns: [{ key: 'property', label: 'Property' },
        { key: 'count', label: 'Lines', kind: 'num' },
        { key: 'paid', label: 'Paid out', kind: 'money' },
        { key: 'charged', label: 'Charged back', kind: 'money' }],
      rows: [...byProperty.values()].map((r) => ({
        ...r, paid: r2(r.paid), charged: r2(r.charged),
      })).sort((a, b) => b.paid - a.paid),
    });
  }

  /* ------------------------------------------------------------ over time */
  if (runs.length > 1) {
    const rows = runs.map((r) => {
      const d = (r.result?.bills ?? []).filter((b: any) => b.kind === 'D');
      return {
        period: r.label,
        kind: r.runType === 'regular' ? 'Payroll & contractors' : 'Commission',
        lines: d.length,
        contractors: sum(d.filter(isContractor).map((b: any) => b.amount)),
        jobs: sum(d.filter(isJob).map((b: any) => b.amount)),
        other: sum(d.filter((b: any) => !isContractor(b) && !isJob(b)).map((b: any) => b.amount)),
        total: sum(d.map((b: any) => b.amount)),
        endsOn: r.endsOn,
      };
    }).sort((a, b) => a.endsOn.localeCompare(b.endsOn));

    views.push({
      key: 'trend',
      group: 'Money',
      title: 'Run by run',
      blurb: 'Every run on file, oldest first. A fortnight well out of line with the ones '
        + 'around it is worth opening.',
      runTypes: ['regular', 'commission'],
      columns: [{ key: 'period', label: 'Period' }, { key: 'kind', label: 'Run' },
        { key: 'lines', label: 'Detail lines', kind: 'num' },
        { key: 'contractors', label: 'Contractors', kind: 'money' },
        { key: 'jobs', label: 'Tubs & paints', kind: 'money' },
        { key: 'other', label: 'Payroll / commission', kind: 'money' },
        { key: 'total', label: 'Billed', kind: 'money' }],
      rows,
      totals: {
        period: `${rows.length} runs`,
        contractors: sum(rows.map((r) => r.contractors)),
        jobs: sum(rows.map((r) => r.jobs)),
        other: sum(rows.map((r) => r.other)),
        total: sum(rows.map((r) => r.total)),
      },
    });
  }

  return views;
}
