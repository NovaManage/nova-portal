/**
 * Realistic Payroll volume on the TEST project, for looking at pages by eye.
 *
 * The live portal's busiest pay period: 53 people on the Fingercheck pull, about 37 of them
 * with something on their time cards, about 95 exceptions, every review state, and the notes
 * reviewers really write (some a sentence, some a paragraph). The test project had 3 people
 * and no exceptions, which is why the review page looked fine there and fell apart on live.
 *
 * Everything here is invented. It adds one pay period, one run on it, one Fingercheck pull,
 * units under the test properties (tied to Rent Manager location 900 already), a few
 * departments, per-person settings, review marks, a send to the reviewer and sign-off answers;
 * and Payroll's own property list for the seed's properties (seed-insurance.mts adds them first),
 * each tied by a confirmed Payroll link, with codes, SBM trade coverage and managers, so Payroll's
 * property filter has something to narrow.
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-payroll.mts
 *   … seed-payroll.mts --remove     takes every row it added back out, and checks it went
 *
 * Re-running removes the previous seed first. It refuses to run against any project but the test one.
 */
import { createClient } from '@supabase/supabase-js';
import { loadRunExceptions } from '@/lib/payroll-exceptions-load';
import { hashOf } from '@/lib/translate';
import { seedTargetAllowed } from '../ci-db/lib.mjs';
import { LIVED_IN, MANAGERS } from './_seed-lib.mts';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
// The test project or CI's own local Supabase (scripts/ci-db/local.mjs), never the live project.
if (!seedTargetAllowed(url)) { console.error('Refusing: NEXT_PUBLIC_SUPABASE_URL is neither the test project nor a local Supabase.'); process.exit(1); }
const db = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

/* Fixed ids, so the seed can always find and remove its own rows. */
const PERIOD = '5eed0000-0000-4000-8000-000000000001';
const RUN = '5eed0000-0000-4000-8000-000000000002';
const SNAP = '5eed0000-0000-4000-8000-000000000003';
const MARK = 'seed:visual';
/* Standing reminders beside the one the migration adds (Pay Arrive Taxi): one with the wire, one paused, one on the back-charges step. */
const REMINDERS = [
  { id: '5eed0000-0000-4000-8000-0000000000a1', text: 'Email Fingercheck the wire confirmation with the payroll run number.', step_key: 'wire', run_type: 'regular', active: true, sort_order: 50 },
  { id: '5eed0000-0000-4000-8000-0000000000a2', text: 'Pay the uniform service invoice for the maintenance crews.', step_key: 'entry', run_type: 'regular', active: false, sort_order: 51 },
  { id: '5eed0000-0000-4000-8000-0000000000a3', text: 'Email the back-charge summary to the property managers.', step_key: 'figures', run_type: 'regular', active: true, sort_order: 52 },
];
const START = '2026-09-27', END = '2026-10-10';
const PULLED_AT = '2026-10-12T13:05:00Z';
const ADMIN = '06b66987-a0f0-4531-ae8b-5c8d7658ff67';     // admin@test… (only named, never changed)
const REVIEWER = '03a2364f-3d06-41fa-b51e-879600ac011d';  // reviewer@test…
const DEPTS = [
  { code: 'SPM1', description: 'Okonkwo-Fairweather T', is_sbm_trade: true },
  { code: 'SPJ2', description: 'Vasquez-Delacroix M', is_sbm_trade: true },
  { code: 'SPS1', description: 'Harrington B', is_sbm_trade: true },
  { code: 'NW', description: 'NOVA WEST', is_sbm_trade: false },
  { code: 'NE', description: 'NOVA EAST HARTFORD & WETHERSFIELD', is_sbm_trade: false },
];

/* A small fixed-seed random, so every run seeds the same data. */
let seed = 20261118;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];

async function must(p: PromiseLike<{ error: any; data?: any }>, what: string) {
  const r = await p;
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
}

async function remove() {
  const del = async (table: string, col: string, val: string | string[]) => {
    const q = db.from(table).delete();
    await must(Array.isArray(val) ? q.in(col, val) : q.eq(col, val), `remove ${table}`);
    const left = await must((Array.isArray(val) ? db.from(table).select(col).in(col, val) : db.from(table).select(col).eq(col, val)), `count ${table}`);
    if (left.length) throw new Error(`remove ${table}: ${left.length} rows still there`);
  };
  for (const t of ['payroll_exception_reviews', 'payroll_exception_sends', 'payroll_review_rows', 'payroll_fc_snapshots', 'payroll_run_cache'])
    await db.from(t).delete().eq('run_id', RUN);
  await del('payroll_runs', 'id', RUN);
  await del('payroll_periods', 'id', PERIOD);
  await del('payroll_units', 'note', MARK);
  await del('payroll_departments', 'code', DEPTS.map((d) => d.code));
  await del('payroll_employee_settings', 'employee_id', PEOPLE.map((p) => p.id));
  await del('payroll_reminders', 'id', REMINDERS.map((r) => r.id));
  /* The Payroll links first (undoing one clears the property's id, by trigger), with the permissions
     audit line confirming each one wrote; then the assignments and the properties. */
  const shorts = PAY_PROPS.map((p) => p.short);
  await must(db.from('property_links').delete().eq('system', 'payroll').in('ext_id', shorts), 'remove property_links');
  const linksLeft = await must(db.from('property_links').select('id').eq('system', 'payroll').in('ext_id', shorts), 'count property_links');
  if (linksLeft.length) throw new Error(`remove property_links: ${linksLeft.length} rows still there`);
  await del('perm_audit', 'perm_key', shorts.map((x) => `payroll:${x}`));
  await del('payroll_manager_assignments', 'note', MARK);
  await del('payroll_properties', 'note', MARK);
  console.log('Removed the payroll seed.');
}

/* ---------------------------------------------------------------- people */
const FIRST = ['Maria-Fernanda', 'DeShawn', 'Oluwaseun', 'Ana', 'Kwame', 'Lucía', 'Tomasz', 'Jean-Baptiste', 'Priya', 'Mohammed',
  'Rosa', 'Darnell', 'Yesenia', 'Bogdan', 'Esperanza', 'Ricardo', 'Fatima', 'Hector', 'Ngozi', 'Wilfredo', 'Svetlana', 'Andre',
  'Marisol', 'Tyrell', 'Guadalupe', 'Emmanuel', 'Krystyna', 'Leon Alberto', 'Shanice', 'Dmitri', 'Carmen', 'Ibrahim', 'Leticia',
  'Marcus', 'Xiomara', 'Pedro', 'Aaliyah', 'Franco Javi', 'Agnieszka', 'Terrence', 'Nadia', 'Jaime Carlo', 'Rasheeda',
  'Abdoulaye', 'Milagros', 'Grzegorz', 'Keisha', 'Oswaldo', 'Thuy', 'Reginald', 'Yolanda', 'Sebastián', 'Chidinma'];
const LAST = ['Castellanos-Villanueva', 'Washington', 'Adeyemi-Okafor', 'Pereira', 'Mensah', 'Gutiérrez', 'Kowalczyk', 'Baptiste',
  'Raghunathan', 'Al-Rashidi', 'Delgado', 'Jefferson', 'Moran', 'Petrenko', 'Santiago-Rivera', 'Ortiz', 'Haddad', 'Figueroa',
  'Eze', 'Rosario', 'Ivanova', 'Thompson', 'Quiñones', 'Brooks', 'Hernández de la Cruz', 'Asante', 'Nowak', 'Montañez',
  'Robinson', 'Volkov', 'Velázquez', 'Traoré', 'Benítez', 'Whitfield', 'Cabrera', 'Almeida', 'Coleman', 'Rodríguez-Echeverría',
  'Wiśniewska', 'Simmons', 'Bouzid', 'Marrero', 'Holloway-Jenkins', 'Diallo', 'Paredes', 'Zieliński', 'Freeman', 'Lugo',
  'Nguyen', 'Battle', 'Encarnación', 'Fuentes', 'Okeke'];
const POSITIONS = [
  { code: 'MAINT', desc: 'MAINTENANCE TECHNICIAN' }, { code: 'JAN', desc: 'JANITOR' }, { code: 'SEC', desc: 'SECURITY' },
  { code: 'Contractor', desc: 'CONTRACTOR' }, { code: 'PORTER', desc: 'PORTER' }, { code: 'SUPER', desc: 'BUILDING SUPERINTENDENT' },
  { code: 'PM', desc: 'PROPERTY MANAGER' },
];
const DEPT_CODES = ['NS', 'NM', 'TT1', 'SPM1', 'SPJ2', 'SPS1', 'NW', 'NE'];
const PEOPLE = Array.from({ length: 53 }, (_, i) => {
  const pos = i < 14 ? 'Contractor' : i < 26 ? 'MAINT' : i < 36 ? 'JAN' : i < 42 ? 'SEC' : i < 47 ? 'PORTER' : i < 51 ? 'SUPER' : 'PM';
  const dept = pos === 'SEC' ? 'SPS1' : pos === 'JAN' ? (i % 2 ? 'SPJ2' : 'NE') : pos === 'Contractor' ? pick(['NS', 'NM', 'NW', 'NE']) : pick(DEPT_CODES);
  return { id: String(880101 + i), number: String(4101 + i), lastFirst: `${LAST[i].toUpperCase()}, ${FIRST[i].toUpperCase()}`,
    pos, dept, tax: pos === 'Contractor' ? 'NEC1099' : 'W2', rate: 18 + Math.round(rnd() * 1400) / 100 };
});

/* Units under the two test properties (already tied to Rent Manager location 900). */
const UNITS = [
  ...Array.from({ length: 18 }, (_, i) => ({ code: `TP10-${Math.floor(i / 4) + 1}${'ABCD'[i % 4]}`, short_name: 'TestProp10', rm_property: 'TESTP10', rm_unit: `${Math.floor(i / 4) + 1}${'ABCD'[i % 4]}`, street: '10 Example Street' })),
  ...Array.from({ length: 22 }, (_, i) => ({ code: `TP22-${Math.floor(i / 4) + 4}${'ABCD'[i % 4]}`, short_name: 'TestProp22', rm_property: 'TESTP22', rm_unit: `${Math.floor(i / 4) + 4}${'ABCD'[i % 4]}`, street: '22 Sample Avenue' })),
].filter((u) => !['TP10-1A', 'TP10-2B', 'TP22-3C'].includes(u.code));
const JOBS = [...UNITS.map((u) => u.code), 'TP10-1A', 'TP10-2B', 'TP22-3C'];

/* Payroll's own property list for the seed's properties (owner, Dec 16 2026: the property filter on
   Payroll). Payroll names a property by a short name, here the seed's short code (the one
   properties.payroll_short_name already carries), and a confirmed Payroll link ties it to the portal
   property (scripts/sql/2027-02-05-payroll-property-ids.sql fills property_id from it). One in seven is
   left unlinked, as a short name nobody has tied yet: it shows only while no property is picked. The SBM
   ones name the seed's trade departments, as SBM properties do. */
const PAY_PROPS = LIVED_IN.map((p, i) => ({ ...p, linked: i % 7 !== 3, sbm: p.loc === 'sbm' }));

/* The office's reasons for reopening a "not an error": what to fix, said to the reviewer (owner, Dec 1 2026). */
const REOPEN_NOTES = [
  'The PM says he was not called in that morning. Please check the punch with him and fix it in Fingercheck.',
  'This is not on the arrangement list. Ask the supervisor who agreed to it, and say so in your note.',
  'The gate camera is not enough for us. Add the clock-out in Fingercheck with the time he left.',
];
/* Notes the reviewer passes on in the tech's own Spanish, from the punch, each with the English the
   translator gave (lib/payroll-note-english): kept beside the note, as the portal keeps it, because the
   test project has no translator. The office's board shows the English with the original beneath. */
const SPANISH_NOTES: [string, string][] = [
  ['Me quedé arreglando la cerradura del 4B porque el inquilino se mudaba hoy y no tenía cómo cerrar la puerta.',
    'I stayed fixing the lock in 4B because the tenant was moving out today and had no way to lock the door.'],
  ['Me mandaron a montar una ventana nueva en el 2C por eso ponché tarde.',
    'They sent me to put in a new window in 2C, that is why I punched out late.'],
  ['Estaba terminando de abrir el apartamento 3A para el plomero de la oficina.',
    'I was finishing opening apartment 3A for the office plumber.'],
];
const NOTES = [
  'Approved by the property manager: the boiler at 22 Sample Avenue failed overnight and he came in at 6:10 AM to restart it before the tenants woke up. He texted the office at 6:15 and the PM confirmed by email the same morning, so the early start stands.',
  'Works the early shift by arrangement since the spring.',
  'Snow removal on the lots before 7 AM, as every storm day. The supervisor signed the call-out sheet; a copy is in the folder in the office.',
  'Stayed late for the fire inspection in building B; the inspector did not arrive until 5:40 PM and someone had to let him into the boiler room and the roof.',
  'He forgot to clock out, but he left at 4:30 like every day — the gate camera shows him leaving. Please leave it as it is.',
  'Was covering for Marisol, who was out sick, at the other property that day. The PM asked her to move over at lunch, so the second half of the day is on the other team on purpose.',
  'Correct as entered.',
  'The tenant in 4C was locked out at 6:45 PM and the on-call phone went to him; the lock was changed and the tenant signed the work order.',
  'Moved to the turnover crew for the week of Oct 5 by the regional manager: the department change is meant and will last until the turn at 22 Sample Avenue is done, probably another two weeks.',
  'Overtime approved in advance for the turnovers before the Oct 15 move-ins (three units, all with new flooring). The approval email from the regional manager is attached to the work orders.',
];

function snapshot() {
  const days: string[] = [];
  for (let d = Date.parse(`${START}T12:00:00Z`); d <= Date.parse(`${END}T12:00:00Z`); d += 86400000) {
    const x = new Date(d); if (x.getUTCDay() !== 0 && x.getUTCDay() !== 6) days.push(x.toISOString().slice(0, 10));
  }
  const punches: any[] = [], paid: any[] = [], rates: any[] = [], absences: any[] = [];
  let phId = 7700000;
  const hm = (d: string, mins: number) => `${d}T${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}:00`;
  PEOPLE.forEach((p, idx) => {
    rates.push({ EmployeeID: p.id, RateCode: 'Base', Rate: p.rate, StartDate: '2026-01-01T00:00:00' });
    /* About 37 of 53 have something; the rest have clean cards. Some have one thing, a few have ten. */
    const troubled = idx % 7 < 5;
    const heavy = troubled && idx % 6 === 0;
    const home = pick(JOBS);
    days.forEach((d, di) => {
      let inM = 8 * 60 - Math.floor(rnd() * 8), outM = 16 * 60 + 30 + Math.floor(rnd() * 20);
      let job = home, outJob = home, dropOut = false, dropIn = false, cc1 = p.dept, cc2 = p.pos, ot = 0;
      if (troubled) {
        const r = rnd();
        const chance = heavy ? 0.55 : 0.13;
        if (r < chance || di === idx % days.length) {
          const kind = pick(p.pos === 'Contractor' ? ['early', 'late', 'missing', 'iojm', 'dept', 'nojob', 'early'] : ['early', 'early', 'late', 'missing', 'dept', 'ot']);
          if (kind === 'early') inM = 6 * 60 + 5 + Math.floor(rnd() * 80);
          if (kind === 'late') outM = 17 * 60 + 25 + Math.floor(rnd() * 140);
          if (kind === 'missing') (rnd() < 0.8 ? (dropOut = true) : (dropIn = true));
          if (kind === 'iojm') outJob = pick(JOBS.filter((j) => j !== home));
          if (kind === 'dept') cc1 = pick(DEPT_CODES.filter((c) => c !== p.dept));
          if (kind === 'nojob') job = outJob = pick(['', 'TP22-GEN', 'TP99-7F', 'GARAGE']);
          if (kind === 'ot') { outM = 19 * 60 + Math.floor(rnd() * 60); ot = 3 + Math.round(rnd() * 2); }
        }
      }
      const base = { EmployeeID: p.id, EmployeeNumber: p.number, LastFirst: p.lastFirst, CostCenter1: p.dept, CostCenter2: p.pos, EntryType: 'Mobile' };
      if (!dropIn) punches.push({ ...base, Date: `${d}T00:00:00`, ActualTime: hm(d, inM), PunchType: 0, JobPunch: job });
      if (!dropOut) punches.push({ ...base, Date: `${d}T00:00:00`, ActualTime: hm(d, outM), PunchType: 1, JobPunch: outJob });
      const hours = Math.round(((outM - inM) / 60 - 0.5) * 100) / 100;
      const line = (code: string, h: number, rate: number) => ({ TimeClockPaidHourID: ++phId, EmployeeID: p.id, EmployeeNumber: p.number,
        LastFirst: p.lastFirst, DateWorked: `${d}T00:00:00`, EarningCode: code, EarningType: 'Hours', PayType: 'Hourly', EETaxType: p.tax,
        Hours: h, Rate: rate, Amount: Math.round(h * rate * 100) / 100, cc1Code: cc1, cc2Code: cc2, JobPunch: job,
        JobDescriptionPunch: job, ActualTimeIn: dropIn ? null : hm(d, inM), ActualTimeOut: dropOut ? null : hm(d, outM),
        DoNotTransferHoursToPayroll: false, Notes: null });
      paid.push(line('RG1', Math.max(0, hours - ot), p.rate));
      if (ot) paid.push(line('OT1', ot, Math.round(p.rate * 150) / 100));
      if (troubled && di === 3 && idx % 9 === 0) paid.push({ ...line('PTO', 8, p.rate), ActualTimeIn: null, ActualTimeOut: null });
    });
  });
  absences.push({ EmployeeID: PEOPLE[5].id, EmployeeNumber: PEOPLE[5].number, LastFirst: PEOPLE[5].lastFirst, Date: `${days[6]}T00:00:00`,
    Code: 'SK', Description: 'Sick', Hours: 8, Minutes: 0, AbsenceRequestStatus: 'Approved' });
  return {
    employees: PEOPLE.map((p) => ({ EmployeeID: p.id, EmployeeNumber: p.number, LastFirst: p.lastFirst, CostCenter1: p.dept,
      CostCenter2: p.pos, PayType: p.pos === 'PM' ? 'Salary' : 'Hourly', EETaxType: p.tax, FullOrPartTime: 'Full Time',
      HireDate: '2021-03-15T00:00:00', RehireDate: null, TerminationDate: null })),
    raw_punches: punches, paid_hours: paid, rates, absences,
    cost_centers_1: [{ Code: 'NS', Description: 'NOVA SOUTH' }, { Code: 'NM', Description: 'NOVA MGMT' }, { Code: 'TT1', Description: 'Test Trade One' },
      ...DEPTS.map((d) => ({ Code: d.code, Description: d.description }))],
    cost_centers_2: POSITIONS.map((p) => ({ Code: p.code, Description: p.desc })),
    jobs: JOBS.map((j) => ({ Code: j, Description: j })),
    checks: [], check_details: [], schedules: [], upcoming: [],
  };
}

async function seedRun() {
  await must(db.from('payroll_periods').insert({ id: PERIOD, starts_on: START, ends_on: END, process_on: '2026-10-12', run_type: 'regular' }), 'period');
  // A note on the period (Payroll's period notes; only the admin may read them: the access tests check that).
  await must(db.from('payroll_period_notes').insert({ id: PERIOD, note: 'Two new porters start mid-period; their first week is training hours.' }), 'period note');
  await must(db.from('payroll_reminders').insert(REMINDERS), 'reminders');
  await must(db.from('payroll_runs').insert({ id: RUN, period_id: PERIOD, status: 'open', run_type: 'regular', input_source: 'api' }), 'run');
  await must(db.from('payroll_departments').insert(DEPTS.map((d, i) => ({ ...d, active: true, wc_type: 'Maintenance or other', sort_order: 100 + i }))), 'departments');
  await must(db.from('payroll_units').insert(UNITS.map((u) => ({ ...u, city: 'Hartford', state: 'CT', zip: '06100', active: true,
    origin: 'manual', portfolio: 'Test Portfolio', listing_location: 'Nova', is_property: false, note: MARK }))), 'units');
  await must(db.from('payroll_employee_settings').insert(PEOPLE.map((p, i) => ({ employee_id: p.id, employee_number: p.number,
    employee_name: p.lastFirst, tax_type: p.tax, gas_eligible: i % 4 === 0 ? 'yes' : 'no',
    offhours_excluded: i === 40 || i === 44, offhours_reason: i === 40 || i === 44 ? 'Works the 6 AM shift by arrangement with the regional manager' : null,
    offhours_from: i === 40 || i === 44 ? '2026-06-01' : null }))), 'employee settings');
  const data = snapshot();
  await must(db.from('payroll_fc_snapshots').insert({ id: SNAP, run_id: RUN, pulled_at: PULLED_AT, trigger: 'button', period_start: START,
    period_end: END, mode: 'actual', counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, (v as any[]).length])), errors: [], data }), 'snapshot');
}

async function seedProperties() {
  const props = await must(db.from('properties').select('id, name').in('name', PAY_PROPS.map((p) => p.name)), 'seed properties');
  const idOf = new Map<string, string>(props.map((p: any) => [p.name, p.id]));
  const missing = PAY_PROPS.filter((p) => !idOf.has(p.name));
  if (missing.length) throw new Error(`Run seed-insurance.mts first: ${missing.length} of the seed's properties are not there (${missing[0].name}, …).`);
  await must(db.from('payroll_properties').insert(PAY_PROPS.map((p, i) => ({
    short_name: p.short, rm_property: p.short, units: p.units, listing_location: 'Nova', portfolio: 'Test Portfolio',
    maintenance_dept: p.sbm ? 'SPM1' : null, janitor_dept: p.sbm && i % 2 ? 'SPJ2' : null, security_dept: p.sbm && i % 3 === 0 ? 'SPS1' : null,
    // Set here too, so the list works before the dated change is applied; its trigger sets the same from the link.
    property_id: p.linked ? idOf.get(p.name) : null,
    active: true, sort_order: 200 + i, note: MARK }))), 'payroll properties');
  await must(db.from('property_links').insert(PAY_PROPS.filter((p) => p.linked).map((p) => ({
    system: 'payroll', ext_id: p.short, ext_code: p.short, ext_name: p.name, property_id: idOf.get(p.name),
    status: 'confirmed', proposed_how: 'code' }))), 'payroll links');
  // A few codes under each, the way the listing brings them in.
  await must(db.from('payroll_units').insert(PAY_PROPS.flatMap((p) => Array.from({ length: Math.min(p.units, 6) }, (_, k) => ({
    code: `${p.short}-${k + 1}${'ABCD'[k % 4]}`, short_name: p.short, rm_property: p.short, rm_unit: `${k + 1}${'ABCD'[k % 4]}`, street: p.street,
    city: p.city, state: 'CT', zip: p.zip, active: true, origin: 'manual', portfolio: 'Test Portfolio', listing_location: 'Nova', is_property: false, note: MARK })))), 'payroll property units');
  // Who manages what: each property whole to one manager, and one split between two (as a big property can be).
  await must(db.from('payroll_manager_assignments').insert(PAY_PROPS.flatMap((p, i) => (i === 1 && p.units > 1
    ? [{ short_name: p.short, manager_name: MANAGERS[0], units: Math.floor(p.units / 2) }, { short_name: p.short, manager_name: MANAGERS[1], units: p.units - Math.floor(p.units / 2) }]
    : [{ short_name: p.short, manager_name: MANAGERS[i % MANAGERS.length], units: p.units }]))
    .map((a, k) => ({ ...a, active: true, sort_order: 200 + k, note: MARK }))), 'manager assignments');
}

async function seedMarks() {
  const x: any = await loadRunExceptions(db, RUN);
  const flags = x.rules.filter((r: any) => r.reviewer !== false).flatMap((r: any) => r.flags.map((f: any) => ({ ...f, rule: r.key })));
  const at = (h: number) => new Date(Date.parse(PULLED_AT) + h * 3600000).toISOString();
  const reviews: any[] = [];
  const sent: string[] = [];
  flags.forEach((f: any, i: number) => {
    const k = i % 20;
    const row = { run_id: RUN, rule: f.rule, record_key: f.key, who: f.who, item_date: f.date, detail: f.plain ?? f.detail, employee_id: f.emp ?? null };
    if (k === 1 || k === 11) reviews.push({ ...row, status: 'fixed', reviewed_by: REVIEWER, reviewed_at: at(20) });            // being checked
    else if (k === 2) reviews.push({ ...row, status: 'fixed', reviewed_by: REVIEWER, reviewed_at: at(-6) });                    // still present
    else if (k === 3) reviews.push({ ...row, status: 'not_error', note: NOTES[i % NOTES.length], reviewed_by: REVIEWER, reviewed_at: at(22) });
    else if (k === 13) {
      // Waiting for the office, in Spanish, with its kept English.
      const [es, en] = SPANISH_NOTES[Math.floor(i / 20) % SPANISH_NOTES.length];
      reviews.push({ ...row, status: 'not_error', note: es, note_english: { of: hashOf(es), text: en, lang: 'es' },
        reviewed_by: REVIEWER, reviewed_at: at(22) });
    }
    else if (k === 4 || k === 14) reviews.push({ ...row, status: 'not_error', note: NOTES[(i + 3) % NOTES.length], reviewed_by: REVIEWER,
      reviewed_at: at(21), accepted_by: ADMIN, accepted_at: at(26) });
    else if (k === 15) {
      /* The office reopened the reviewer's "not an error" and said why (owner, Dec 1 2026). It was sent
         before, so it is back on the reviewer's list as sent. */
      reviews.push({ ...row, status: 'reopened', note: NOTES[i % NOTES.length], reviewed_by: REVIEWER, reviewed_at: at(22),
        reopen_note: REOPEN_NOTES[i % REOPEN_NOTES.length], reopened_by: ADMIN, reopened_at: at(27) });
      sent.push(`${f.rule}|${f.key}`);
    }
    else if (k === 5) reviews.push({ ...row, status: 'ok', note: i % 2 ? 'Checked with the PM, fine.' : null, reviewed_by: ADMIN, reviewed_at: at(25) });
    else if (k < 12) sent.push(`${f.rule}|${f.key}`);                                                                         // sent, not answered
  });
  /* Fixes that took: marked fixed before the pull, and the pull no longer finds them. */
  PEOPLE.slice(3, 12).forEach((p, i) => reviews.push({ run_id: RUN, rule: i % 2 ? 'missing_punch' : 'off_hours', record_key: `${p.id}|2026-09-2${8 + (i % 2)}T06:4${i}:00`,
    who: p.lastFirst, item_date: `2026-09-2${8 + (i % 2)}`, employee_id: p.id, status: 'fixed', reviewed_by: REVIEWER, reviewed_at: at(-30),
    detail: i % 2 ? 'Clocked in Mon, Sep 28 at 7:52 AM and never clocked out' : `Clocked in Tue, Sep 29 at 6:4${i} AM, 74 min before the 8:00 AM start` }));
  await must(db.from('payroll_exception_reviews').insert(reviews), 'reviews');
  await must(db.from('payroll_exception_sends').insert({ run_id: RUN, sent_at: at(2), sent_by: ADMIN, to_email: 'reviewer@test.novaportal.invalid',
    is_test: false, item_count: sent.length, items: sent }), 'send');
  /* The sign-off: some answered correct, a few need a change, each naming the field that is wrong; the
     office has fixed one of them and said what it changed (owner, Nov 23 2026). */
  const answers = PEOPLE.slice(0, 30).map((p, i) => ({ run_id: RUN, employee_id: p.id, answer: i % 9 === 4 ? 'needs_change' : 'correct',
    note: i % 9 === 4 ? 'Moved to the 22 Sample Avenue turnover crew on Oct 5; the department on the time card should be Nova East from that day, not Nova South.' : null,
    fields: i % 9 === 4 ? (i === 22 ? ['department', 'position'] : ['department']) : [],
    ...(i === 13 ? { fixed_at: at(40), fixed_by: ADMIN, fix_note: 'Moved the Oct 5–10 punches to Nova East in Fingercheck.' } : {}),
    answered_by: REVIEWER, answered_at: at(30), seen: {} }));
  await must(db.from('payroll_review_rows').insert(answers), 'review rows');

  const y: any = await loadRunExceptions(db, RUN);
  const all = y.rules.flatMap((r: any) => r.flags.map((f: any) => ({ ...f, rule: r.key, reviewer: r.reviewer })));
  const by = (k: (f: any) => string) => Object.entries(all.reduce((m: any, f: any) => ((m[k(f)] = (m[k(f)] ?? 0) + 1), m), {}));
  console.log('Run', RUN);
  console.log('Exceptions:', all.length, 'for', new Set(all.map((f: any) => f.emp)).size, 'people (of', PEOPLE.length, 'on the pull)');
  console.log('By rule:', by((f) => f.rule));
  console.log('By state:', by((f) => f.state));
}

const PEOPLE_READY = PEOPLE;
if (process.argv.includes('--remove')) await remove();
else {
  await remove();
  await seedRun();
  await seedProperties();
  await seedMarks();
  void PEOPLE_READY;
}
