/**
 * Seeds the TEST project's Insurance module, and the property list every module shares,
 * with invented data at live volume:
 *   entities, rm_properties (location 900), properties (each tied to Rent Manager, plus parts
 *   under them), buildings, carriers, brokerages, broker contacts, finance companies, policies
 *   with their allocations, finance agreements, cash events and accrual schedule (worked out by
 *   lib/accrual.ts, so every split ties to the penny), go-live and cancel manifests, documents,
 *   renewal cycles with quotes, tasks and events, claims with their communications (one on a past
 *   policy, for the record, linked as the term before a live one: lib/past-policy),
 *   recommendations and notices.
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-insurance.mts
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-insurance.mts --remove
 *
 * Marker: uuids starting 5eed (table code in the first group, see T below); rm_properties at
 * location 900 with property_id 101 and up. Re-running first removes the previous seed.
 * Run seed-collections and seed-compliance after this one (they name these properties).
 */
import {
  generateCancellation, generateCashEvents, generateFinanceChargeAccrual, generatePremiumAccrual,
  type AccrualEntry, type Allocation, type FinanceTerms, type Policy,
} from '@/lib/accrual';
import {
  PROPERTIES, RM_LOCATION, RM_LOCATION_NAME, TODAY, addDays, addMonths, bySid, client, countWhere, insertAll, nyAt, prose,
  removeChangeLog, removeWhere, removing, report, rng, sid,
} from './_seed-lib.mts';

const db = client();
const r = rng(20261118);

/** Table codes for seed ids. */
const T = {
  entity: 1, property: 2, part: 3, building: 4, carrier: 5, brokerage: 6, contact: 7, financeCo: 8,
  policy: 10, alloc: 11, terms: 12, cash: 13, accrual: 14, doc: 15, action: 16, link: 17,
  cycle: 20, quote: 21, revent: 22, claim: 25, comm: 26, rec: 27, notice: 28,
} as const;

const SEED_TABLES = ['entities', 'properties', 'buildings', 'carriers', 'brokerages', 'broker_contacts', 'finance_companies', 'policies',
  'policy_allocations', 'policy_finance_terms', 'cash_events', 'accrual_entries', 'policy_documents', 'policy_actions', 'policy_links',
  'renewal_cycles', 'renewal_quotes', 'claims', 'claim_communications', 'recommendations', 'policy_notices'];

/* ===================================================================== remove */

/** The properties' unit counts outside the seed: adding or removing buildings recounts every property. */
async function unitCountsOutsideSeed() {
  const { data, error } = await db.from('properties').select('id, unit_count');
  if (error) throw new Error(error.message);
  return (data ?? []).filter((p: any) => !String(p.id).startsWith('5eed'));
}
async function restoreUnitCounts(before: { id: string; unit_count: number | null }[]) {
  const { data } = await db.from('properties').select('id, unit_count').in('id', before.map((b) => b.id));
  for (const b of before) {
    const now = (data ?? []).find((x: any) => x.id === b.id);
    if (now && now.unit_count !== b.unit_count) {
      const { error } = await db.from('properties').update({ unit_count: b.unit_count }).eq('id', b.id);
      if (error) throw new Error(`properties unit_count: ${error.message}`);
    }
  }
}

async function remove() {
  const out: Record<string, number> = {};
  const keepCounts = await unitCountsOutsideSeed();
  const pol = bySid(T.policy, 'policy_id');
  out.claim_communications = await removeWhere(db, 'claim_communications', bySid(T.comm));
  out.claims = await removeWhere(db, 'claims', bySid(T.claim));
  out.policy_notices = await removeWhere(db, 'policy_notices', bySid(T.notice));
  out.recommendations = await removeWhere(db, 'recommendations', bySid(T.rec));
  // Anything the app wrote against seed records while people tried it (reminders sent, notices).
  await removeWhere(db, 'renewal_reminders_sent', pol);
  await removeWhere(db, 'policy_notices', pol);
  out.renewal_events = await removeWhere(db, 'renewal_events', bySid(T.revent));
  out.renewal_quotes = await removeWhere(db, 'renewal_quotes', bySid(T.quote));
  out.renewal_tasks = await removeWhere(db, 'renewal_tasks', bySid(T.cycle, 'cycle_id'));
  out.renewal_cycles = await removeWhere(db, 'renewal_cycles', bySid(T.cycle));
  out.policy_links = await removeWhere(db, 'policy_links', bySid(T.link));
  out.policy_actions = await removeWhere(db, 'policy_actions', pol);
  out.policy_documents = await removeWhere(db, 'policy_documents', bySid(T.doc));
  out.accrual_entries = await removeWhere(db, 'accrual_entries', pol);
  out.cash_events = await removeWhere(db, 'cash_events', pol);
  out.finance_agreement_policies = await removeWhere(db, 'finance_agreement_policies', pol);
  // A live policy's allocations must tie to its premium on every change; as drafts they need not.
  const { error: e1 } = await db.from('policies').update({ is_draft: true }).gte('id', sid(T.policy, 0)).lte('id', sid(T.policy, 999_999)).eq('is_draft', false);
  if (e1) throw new Error(`policies back to draft: ${e1.message}`);
  out.policy_finance_terms = await removeWhere(db, 'policy_finance_terms', bySid(T.terms));
  out.policy_allocations = await removeWhere(db, 'policy_allocations', bySid(T.alloc));
  out.policies = await removeWhere(db, 'policies', bySid(T.policy));
  out.broker_contacts = await removeWhere(db, 'broker_contacts', bySid(T.contact));
  out.brokerages = await removeWhere(db, 'brokerages', bySid(T.brokerage));
  out.carriers = await removeWhere(db, 'carriers', bySid(T.carrier));
  out.finance_companies = await removeWhere(db, 'finance_companies', bySid(T.financeCo));
  out.buildings = await removeWhere(db, 'buildings', bySid(T.building));
  out['properties (parts)'] = await removeWhere(db, 'properties', bySid(T.part));
  out.properties = await removeWhere(db, 'properties', bySid(T.property));
  out.rm_properties = await removeWhere(db, 'rm_properties', (q) => q.eq('location_id', RM_LOCATION).gte('property_id', 100));
  out.entities = await removeWhere(db, 'entities', bySid(T.entity));
  await restoreUnitCounts(keepCounts);
  out.change_log = await removeChangeLog(db, SEED_TABLES);
  return out;
}

/* ======================================================================= seed */

const ENTITY_NAMES = ['Oak Ridge Holdings LLC', 'Chestnut Street Partners LLC', 'West Main Realty Associates LLC', 'Alden Court Properties LLC',
  'Silas Deane Gardens Limited Partnership', 'Acton Place LLC', 'Lisbon Terrace Associates', 'Wethersfield Commons Owner LLC', 'Whitmore Hollow LLC',
  'Maple Seven LLC', 'Farmington Lofts Owner LLC', 'Colt Park Village Housing Limited Partnership II', 'Broad Street Apartments LLC',
  'Zion Street Holdings LLC', 'Capitol Flats LLC', 'Asylum Hill Residential Partners LLC', 'Woodland Townhomes LLC', 'Sigourney Square LLC',
  'Albany Avenue 1450 LLC', 'Bloomfield Meadows Associates LLC', 'Bristol Mill Lofts Owner LLC', 'Meriden Heights Preservation LLC',
  'Riverview Middletown LLC', 'Manchester Green Owner LLC', 'Nova Realty Management LLC', 'Long View Hill Residences Owner LLC'];
const CARRIERS = ['Hartford Steam Boiler Inspection & Insurance Co', 'Travelers Property Casualty Co of America', 'Greenwich Mutual Insurance Co',
  'Nutmeg State Casualty', 'Atlantic Specialty Insurance Co', 'Charter Oak Fire Insurance Co', 'Liberty Harbor Insurance Co', 'Northfield Indemnity',
  'Scottsdale Excess & Surplus Lines Insurance Company', 'Merrimack Valley Mutual', 'Penn-America Insurance Co', 'Kinsale Specialty',
  'Lexington Insurance Co', 'Crum & Forster Specialty Insurance Co', 'National Flood Insurance Program (FEMA)', 'Wright National Flood Insurance Co',
  'Arch Specialty Insurance Co', 'Mt. Hawley Insurance Co', 'Colony Insurance Co', 'Evanston Insurance Co', 'AmTrust North America',
  'Guard Insurance Group', 'Employers Assurance Co', 'CNA Surety', 'Philadelphia Indemnity Insurance Co', 'Markel American Insurance Co',
  'Great American E&S', 'Ironshore Specialty', 'Berkshire Hathaway Homestate', 'Selective Way Insurance Co', 'Utica National Insurance Group',
  'Main Street America', 'Andover Companies', 'Plymouth Rock Assurance', 'QBE Specialty', 'Hanover Insurance Co'];
const BROKERAGES = ['Connecticut Coverage Partners', 'Brightwater Insurance Brokerage & Risk Management Services', 'Capitol Region Insurance Group', 'Elm City Risk Advisors'];
const CONTACTS = ['Deborah Kaczmarek', 'Raymond Thibodeau', 'Ashley Montgomery-Reyes', 'Victor Lindqvist', 'Nadia Farouk', 'Gregory Pemberton',
  'Lauren Cavanaugh', 'Samuel Adebayo', 'Christine Bellweather-Hughes', 'Paul DeSantis', 'Megan Oyelaran', 'Frank Mastroianni', 'Heather Yamamoto',
  'Brian Fitzgerald', 'Rosemary Achebe'];
const FINANCE_COS = ['Imperial Premium Finance', 'First Insurance Funding Corp of Connecticut and New England'];

const POLICY_NOTES = [
  'Renewal quoted flat, but the carrier added a protective safeguards endorsement that requires monitored smoke detection in every unit.',
  'Broker confirmed the wind/hail deductible is 2% of building value, not the flat $25,000 shown on the binder; the corrected dec page is on file.',
  'Loss runs requested 10/02, received 10/19 after two follow-ups.',
  'Owner asked that the vacant building at the back of the lot be scheduled separately so its premium is not charged to the occupied units.',
  'Premium includes surplus lines tax and stamping fee; those are fully earned and not refundable if the policy is cancelled mid-term.',
  'Carrier audit in March found the unit count off by two; the endorsement added $1,184.00 of premium, billed on the next installment.',
  'Additional insured: the mortgage lender, per the loan agreement section 7.4. Certificate re-issued after the lender changed servicers.',
  'Umbrella sits over the GL and the auto; the underlying limits schedule must match or the umbrella will not respond.',
  'Do not renew with this carrier without checking the habitational exclusion first; last year it was added at renewal without notice.',
  'Paid through escrow by the lender; we receive the receipt, not the bill.',
];

const pick2 = <T,>(xs: T[], n: number) => { const c = [...xs]; const out: T[] = []; while (out.length < n && c.length) out.push(c.splice(r.int(0, c.length - 1), 1)[0]); return out; };
const cents = (d: number) => Math.round(d * 100);
const dollars = (c: number) => c / 100;
/** Split cents by weights, remainder to the last part, so the parts tie to the penny. */
const splitCents = (total: number, weights: number[]) => {
  const sum = weights.reduce((t, w) => t + w, 0);
  const parts = weights.map((w) => Math.floor((total * w) / sum));
  parts[parts.length - 1] += total - parts.reduce((t, p) => t + p, 0);
  return parts;
};

async function seed() {
  const counts: Record<string, number> = {};
  const keepCounts = await unitCountsOutsideSeed();

  /* ------------------------------------------------ entities and properties */
  const entities = ENTITY_NAMES.map((name, i) => ({ id: sid(T.entity, i + 1), name, active: i !== 9 }));
  counts.entities = await insertAll(db, 'entities', entities);

  const rmRows = PROPERTIES.map((p) => ({ location_id: RM_LOCATION, property_id: p.rmId, location_name: RM_LOCATION_NAME, short_name: p.short, name: p.name,
    is_property: true, seen_at: nyAt(TODAY, 4, 40) }));
  // Rent Manager also lists things that are not properties, and some it no longer has.
  rmRows.push({ location_id: RM_LOCATION, property_id: 190, location_name: RM_LOCATION_NAME, short_name: 'GENRL', name: 'General Ledger - Corporate', is_property: false, seen_at: nyAt(TODAY, 4, 40) });
  rmRows.push({ location_id: RM_LOCATION, property_id: 191, location_name: RM_LOCATION_NAME, short_name: 'ESCRW', name: 'Security Deposit Escrow Holding', is_property: false, seen_at: nyAt(TODAY, 4, 40) });
  rmRows.push({ location_id: RM_LOCATION, property_id: 192, location_name: RM_LOCATION_NAME, short_name: 'SOLD12', name: '12 Grove Street (sold)', is_property: true, seen_at: nyAt('2026-09-30', 4, 40), gone_at: nyAt('2026-10-01', 4, 40) } as any);
  counts.rm_properties = await insertAll(db, 'rm_properties', rmRows);

  const props = PROPERTIES.map((p, i) => ({
    id: sid(T.property, i + 1), entity_id: i === 41 ? null : entities[i % entities.length].id,
    name: p.name, street: p.street, city: p.city, state: 'CT', zip: p.zip, active: true,
    in_rent_manager: true, rm_location_id: RM_LOCATION, rm_property_id: p.rmId,
    payroll_short_name: p.units ? p.short : null,
  }));
  props.find((p) => p.name === 'Nova Realty Management Office')!.entity_id = entities.find((e) => e.name === 'Nova Realty Management LLC')!.id;
  counts.properties = await insertAll(db, 'properties', props);

  // Parts under the bigger properties (a building or phase the office reports on its own).
  const PARTS: [string, string][] = [
    ['Oak Ridge Apartments', 'Oak Ridge Apartments - Building C (senior wing)'], ['Oak Ridge Apartments', 'Oak Ridge Apartments - Garage Block'],
    ['Parkside Village at Colt Park', 'Parkside Village - Phase II'], ['Wethersfield Commons', 'Wethersfield Commons - Clubhouse and Leasing Office'],
    ['The Residences at Long View Hill, Buildings A through D', 'Long View Hill - Building D'], ['Meriden Heights', 'Meriden Heights - 40 Hanover Street'],
    ['Homestead Avenue Rowhouses', 'Homestead Avenue Rowhouses - 211 Homestead'], ['Silas Deane Gardens', 'Silas Deane Gardens - North Court'],
    // A level (owner, Dec 16 2026): a part with buildings under it, a property only for Insurance and a group everywhere else.
    ['Parkside Village - Phase II', 'Parkside Village - 12 Colt Street'], ['Parkside Village - Phase II', 'Parkside Village - 18 Colt Street'],
  ];
  const parts: any[] = [];
  PARTS.forEach(([parent, name], i) => {
    // A part's parent is a property, or a part listed before it.
    const pp = props.find((p) => p.name === parent) ?? parts.find((p) => p.name === parent);
    parts.push({ id: sid(T.part, i + 1), entity_id: pp.entity_id, name, street: pp.street, city: pp.city, state: 'CT', zip: pp.zip, active: true,
      in_rent_manager: true, parent_property_id: pp.id });
  });
  counts['properties (parts)'] = await insertAll(db, 'properties', parts);

  const buildings: any[] = [];
  PROPERTIES.forEach((p, i) => {
    if (!p.buildings) return;
    const per = splitCents(p.units, Array(p.buildings).fill(1)); // whole units, tie to the property's count
    for (let b = 0; b < p.buildings; b++) {
      buildings.push({ id: sid(T.building, buildings.length + 1), property_id: props[i].id,
        name: p.buildings === 1 ? p.street : r.chance(0.5) ? `Building ${'ABCDEFGHI'[b]}` : `${100 + b * 6} ${p.street.replace(/^\d+(-\d+)?\s/, '')}`,
        city: p.city, unit_count: per[b], active: true,
        note: r.chance(0.15) ? 'Boiler replaced 2024; flat roof due for replacement in the next two years per the last inspection.' : null });
    }
  });
  // Parts with a building of their own.
  for (const [i, part] of parts.entries()) if (i % 2 === 0) buildings.push({ id: sid(T.building, buildings.length + 1), property_id: part.id, name: part.name.split(' - ')[1], city: part.city, unit_count: 6 + i, active: true });
  counts.buildings = await insertAll(db, 'buildings', buildings);
  await restoreUnitCounts(keepCounts); // the recount trigger touched every property

  /* ----------------------------------------------------------------- market */
  const carriers = CARRIERS.map((name, i) => ({ id: sid(T.carrier, i + 1), name, active: i < 33,
    aliases: i % 5 === 0 ? [name.replace(/ (Insurance )?Co(mpany)?$/, ''), name.split(' ')[0].toUpperCase()] : [] }));
  counts.carriers = await insertAll(db, 'carriers', carriers);
  const brokerages = BROKERAGES.map((name, i) => ({ id: sid(T.brokerage, i + 1), name, active: true }));
  counts.brokerages = await insertAll(db, 'brokerages', brokerages);
  const contacts = CONTACTS.map((name, i) => ({ id: sid(T.contact, i + 1), brokerage_id: brokerages[i % brokerages.length].id, name,
    email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@broker.test.novaportal.invalid`, phone: `(860) 555-${String(1000 + i * 37).slice(-4)}`,
    extension: i % 3 === 0 ? String(200 + i) : null, active: i !== 14 }));
  counts.broker_contacts = await insertAll(db, 'broker_contacts', contacts);
  const financeCos = FINANCE_COS.map((name, i) => ({ id: sid(T.financeCo, i + 1), name, active: true }));
  counts.finance_companies = await insertAll(db, 'finance_companies', financeCos);
  const { data: everyFin } = await db.from('finance_companies').select('id');
  const allFinance = [...financeCos.map((f) => f.id), ...(everyFin ?? []).map((f: any) => String(f.id)).filter((x) => !x.startsWith('5eed'))];

  const { data: types, error: te } = await db.from('policy_types').select('id, code, category');
  if (te || !types?.length) throw new Error('policy_types are missing in the test project');
  const typeId = (code: string) => types.find((t: any) => t.code === code)!.id;

  /* --------------------------------------------------------------- policies */
  const TYPE_MIX: [string, number][] = [['UMB', 22], ['BOP', 18], ['GL', 16], ['PROP', 11], ['PKG', 7], ['FLOOD', 2], ['DBL', 1], ['EO', 1], ['EPLI', 1],
    ['TERR', 1], ['VAC', 1], ['WC', 1], ['XS', 1], ['XSFLD', 1], ['XSPRP', 1], ['EQBD', 1], ['CPKG', 1]];
  const typeList = TYPE_MIX.flatMap(([c, n]) => Array(n).fill(c)) as string[]; // 87 → the first 83 used, shuffled
  for (let i = typeList.length - 1; i > 0; i--) { const j = r.int(0, i); [typeList[i], typeList[j]] = [typeList[j], typeList[i]]; }
  const lived = props.filter((p) => PROPERTIES.find((x) => x.name === p.name)!.units > 0);
  const office = props.find((p) => p.name === 'Nova Realty Management Office')!;
  const vacant = props.find((p) => p.name.startsWith('Vacant Lot'))!;
  const N = 83;

  type P = { row: any; allocs: any[]; draft: boolean; code: string };
  const policies: P[] = [];
  let allocN = 0;
  for (let i = 0; i < N; i++) {
    const code = typeList[i];
    const corporate = ['WC', 'EO', 'EPLI', 'DBL'].includes(code);
    // Expiry spread as live: about a third past, a fifth inside 90 days, the rest later.
    const bucket = r.weighted([['past', 27], ['soon', 19], ['later', 37]] as const);
    const exp = bucket === 'past' ? addDays(TODAY, -r.int(5, 330)) : bucket === 'soon' ? addDays(TODAY, r.int(2, 88)) : addDays(TODAY, r.int(95, 360));
    const expDay = `${exp.slice(0, 8)}${r.pick(['01', '01', '15', '10', '22'])}`;
    const eff = addMonths(expDay, -12);
    const draft = i >= N - 23; // the last 23 are drafts: next year's renewals being keyed in
    const draftEff = draft ? addMonths(eff, 12) : eff;
    const draftExp = draft ? addMonths(expDay, 12) : expDay;
    const payType = corporate ? 'paid_in_full' : r.weighted([['escrow', 40], ['financed', 22], ['carrier_installment', 22], ['paid_in_full', 6]] as const);
    const covered = corporate ? [office] : code === 'VAC' ? [vacant] : pick2(lived, code === 'UMB' || code === 'PKG' ? r.int(2, 4) : r.weighted([[1, 6], [2, 3], [3, 1]] as const));
    const premiumCents = r.int(code === 'FLOOD' ? 900 : 2400, code === 'UMB' || code === 'PKG' ? 110_000 : 48_000) * 100 + r.int(0, 99);
    const weights = covered.map(() => r.int(1, 10));
    const shares = splitCents(premiumCents, weights);
    const carrier = carriers[r.int(0, 32)];
    const br = brokerages[i % brokerages.length];
    const brokerContact = contacts.filter((c) => c.brokerage_id === br.id)[0];
    const id = sid(T.policy, i + 1);
    const row: any = {
      id, policy_number: `${code}-${String(7_000_000 + i * 7919).slice(-7)}-${String(r.int(0, 9)).padStart(2, '0')}`,
      carrier_id: draft && i % 7 === 0 ? null : carrier.id, brokerage_id: br.id, broker_contact_id: brokerContact?.id ?? null,
      policy_type_id: typeId(code), effective_date: draftEff, expiration_date: draftExp, total_premium: dollars(premiumCents),
      pay_type: draft && i % 9 === 0 ? null : payType, status: 'active', is_draft: true, // made live below, once its lines tie
      notes: r.chance(0.7) ? prose(r, POLICY_NOTES, 40, r.chance(0.2) ? 400 : 180) : null,
      taxes_and_fees: code.startsWith('XS') || code === 'TERR' ? dollars(Math.round(premiumCents * 0.04)) : null,
      created_at: nyAt(addDays(draftEff, -r.int(10, 40)), 10),
    };
    if (!draft && draftExp <= TODAY) row.status = 'expired';
    const allocs = covered.map((pp, k) => ({
      id: sid(T.alloc, ++allocN), policy_id: id, entity_id: pp.entity_id ?? entities[0].id, property_id: pp.id,
      // A draft may still be waiting on the broker's breakdown for a line.
      premium: draft && k > 0 && i % 4 === 0 ? null : dollars(shares[k]),
      effective_date: draftEff, ended_date: null, endorsement_note: null,
    }));
    policies.push({ row, allocs, draft, code });
  }
  // Two live policies cancelled mid-term, one rewritten with another carrier.
  const live = policies.filter((p) => !p.draft);
  const toCancel = live.filter((p) => p.row.status === 'active' && p.row.pay_type !== 'financed' && p.row.effective_date <= addDays(TODAY, -90)).slice(0, 2);
  const rewritten = live.filter((p) => p.row.status === 'active' && !toCancel.includes(p))[3];
  // One live policy with a property taken off part-way through its term.
  const tookOff = live.find((p) => p !== rewritten && !toCancel.includes(p) && p.row.status === 'active'
    && p.allocs.length >= 3 && p.row.effective_date <= addDays(TODAY, -50));

  counts.policies = await insertAll(db, 'policies', policies.map((p) => p.row));
  counts.policy_allocations = await insertAll(db, 'policy_allocations', policies.flatMap((p) => p.allocs));

  /* ------------------------------------------------------ finance agreements */
  const financed = live.filter((p) => p.row.pay_type === 'financed');
  const termsRows: any[] = []; const fap: any[] = [];
  /** Per policy: the share of its agreement this policy carries (for its cash and finance charge). */
  const termsOf = new Map<string, { termsId: string; terms: FinanceTerms }>();
  let t = 0;
  for (let i = 0; i < financed.length;) {
    const group = financed.slice(i, i + (t % 5 === 1 ? 3 : t % 5 === 3 ? 2 : 1)); i += group.length; t++;
    const premC = group.map((g) => cents(g.row.total_premium));
    const total = premC.reduce((a, b) => a + b, 0);
    const downC = Math.round(total * 0.2);
    const feeC = Math.round((total - downC) * (0.035 + r.next() * 0.03));
    const count = r.pick([9, 10, 10, 11]);
    const effective = group.map((g) => g.row.effective_date).sort()[0];
    const first = `${addMonths(effective, 1).slice(0, 8)}${r.pick(['01', '05', '15'])}`;
    const instC = Math.floor((total - downC + feeC) / count);
    const id = sid(T.terms, t);
    termsRows.push({ id, policy_id: group.length === 1 ? group[0].row.id : null, finance_company_id: allFinance[t % allFinance.length],
      down_payment: dollars(downC), installment_count: count, first_installment_date: first, finance_fee: dollars(feeC),
      stated_installment: dollars(instC), agreement_number: `PFA-${2026}${String(4410 + t * 13)}`, covers_premium: dollars(total),
      note: group.length > 1 ? `One note for ${group.length} policies; the Schedule of Policies lists each premium.` : null, active: true,
      down_payment_date: effective, agreement_total_premium: dollars(total), apr: Number((7.9 + r.next() * 4).toFixed(2)),
      installment_amount: dollars(instC), due_day: Number(first.slice(8, 10)), installment_fee: 0 });
    const downs = splitCents(downC, premC), fees = splitCents(feeC, premC);
    group.forEach((g, k) => {
      if (group.length > 1) fap.push({ finance_terms_id: id, policy_id: g.row.id, premium: g.row.total_premium });
      termsOf.set(g.row.id, { termsId: id, terms: { downPayment: dollars(downs[k]), installmentCount: count, firstInstallmentDate: first,
        financeFee: dollars(fees[k]), coversPremium: g.row.total_premium, downPaymentDate: effective } });
    });
  }
  counts.policy_finance_terms = await insertAll(db, 'policy_finance_terms', termsRows);
  counts.finance_agreement_policies = await insertAll(db, 'finance_agreement_policies', fap);

  // Live now: the database checks each one's lines tie to its premium and a financed one has its note.
  for (const p of live) {
    const { error } = await db.from('policies').update({ is_draft: false }).eq('id', p.row.id);
    if (error) throw new Error(`policy ${p.row.policy_number} going live: ${error.message}`);
  }

  /* ------------------------------------------- the money: cash and accruals */
  const cash: any[] = []; const accruals: any[] = []; const actions: any[] = [];
  let cashN = 0, accN = 0;
  const accRow = (e: AccrualEntry) => ({ id: sid(T.accrual, ++accN), policy_id: e.policyId, allocation_id: e.allocationId, entity_id: e.entityId,
    property_id: e.propertyId, policy_type_id: e.policyTypeId, period_month: e.periodMonth, category: e.category, source: e.source,
    amount: e.amount, memo: e.memo ?? null, generated_at: p0(e.policyId) });
  const p0 = (pid: string) => policies.find((p) => p.row.id === pid)!.row.created_at;
  for (const p of live) {
    const pol: Policy = { id: p.row.id, policyNumber: p.row.policy_number, policyTypeId: p.row.policy_type_id, effectiveDate: p.row.effective_date,
      expirationDate: p.row.expiration_date, totalPremium: p.row.total_premium, payType: p.row.pay_type };
    const al: Allocation[] = p.allocs.map((a) => ({ id: a.id, policyId: a.policy_id, entityId: a.entity_id, propertyId: a.property_id, premium: a.premium }));
    const sched = generatePremiumAccrual(pol, al);
    const f = termsOf.get(p.row.id);
    if (f) sched.push(...generateFinanceChargeAccrual(pol, al, f.terms));
    const accIds: string[] = []; const cashIds: string[] = [];
    for (const e of sched) { const row = accRow(e); accruals.push(row); accIds.push(row.id); }
    const ev = generateCashEvents(pol, f?.terms).events;
    for (const c of ev) { const row = { id: sid(T.cash, ++cashN), policy_id: c.policyId, due_date: c.dueDate, kind: c.kind, amount: c.amount,
      is_computed: c.isComputed, finance_terms_id: f?.termsId ?? null, notes: null }; cash.push(row); cashIds.push(row.id); }
    if (p.row.pay_type === 'carrier_installment') {
      // The carrier bills quarterly with its own fee; entered from the invoice, never computed.
      const q = splitCents(cents(p.row.total_premium), [1, 1, 1, 1]);
      q.forEach((c, k) => {
        const due = addMonths(p.row.effective_date, k * 3);
        const a = { id: sid(T.cash, ++cashN), policy_id: p.row.id, due_date: due, kind: 'installment', amount: dollars(c), is_computed: false, finance_terms_id: null,
          notes: k === 0 ? 'First installment per the carrier invoice dated at binding.' : null };
        const fee = { id: sid(T.cash, ++cashN), policy_id: p.row.id, due_date: due, kind: k === 0 && r.chance(0.2) ? 'billing_fee' : 'fee', amount: r.pick([8, 10, 12.5, 15]),
          is_computed: false, finance_terms_id: null, notes: null };
        cash.push(a, fee); cashIds.push(a.id, fee.id);
        if (k < 2) { const row = { id: sid(T.accrual, ++accN), policy_id: p.row.id, allocation_id: p.allocs[0].id, entity_id: p.allocs[0].entity_id,
          property_id: p.allocs[0].property_id, policy_type_id: p.row.policy_type_id, period_month: `${due.slice(0, 7)}-01`, category: 'bank_charge',
          source: 'schedule', amount: fee.amount, memo: 'Carrier installment fee', generated_at: p.row.created_at }; accruals.push(row); accIds.push(row.id); }
      });
    }
    actions.push({ id: sid(T.action, actions.length + 1), policy_id: p.row.id, kind: 'go_live',
      summary: `Went live: ${accIds.length} accrual rows, ${cashIds.length} cash events`, accrual_ids: accIds, cash_ids: cashIds,
      allocation_ids: p.allocs.map((a) => a.id), prior: null, performed_at: nyAt(p.row.effective_date, 11) });
    if (toCancel.includes(p)) {
      const cancelOn = addDays(p.row.effective_date, r.int(45, 85)); // inside the term and before today
      const basis = toCancel.indexOf(p) === 0 ? 'pro_rata' : 'flat';
      const res = generateCancellation(pol, sched.map((s) => ({ ...s })), cancelOn, basis as any);
      const wIds: string[] = [];
      for (const e of res.writeOffs) { const row = accRow({ ...e, memo: e.memo ?? 'Cancelled mid-term' }); accruals.push(row); wIds.push(row.id); }
      p.row.status = 'cancelled';
      p.row.cancellation_date = cancelOn;
      p.row.cancellation_basis = basis; p.row.expected_refund = res.expectedRefund;
      p.row.actual_refund_amount = toCancel.indexOf(p) === 0 ? res.expectedRefund : null;
      p.row.refund_received_date = toCancel.indexOf(p) === 0 ? addDays(p.row.cancellation_date, 34) : null;
      actions.push({ id: sid(T.action, actions.length + 1), policy_id: p.row.id, kind: 'cancel',
        summary: `Cancelled ${p.row.cancellation_date} (${basis.replace('_', ' ')})`, accrual_ids: wIds, cash_ids: [], allocation_ids: [], prior: { status: 'active' },
        performed_at: nyAt(p.row.cancellation_date, 14) });
    }
  }
  /* The rewrite and the removal write off what they end, as the portal's actions do (lib/actions
     rewritePolicy, removePropertyMidTerm). Worked out after the loop, so every other row keeps its id. */
  const writeOff = (p: P, on: string, refund: number | undefined, memo: string, only?: string) => {
    const rows = accruals.filter((a) => a.policy_id === p.row.id && a.source === 'schedule' && a.category === 'premium' && (!only || a.allocation_id === only));
    const pol: Policy = { id: p.row.id, policyNumber: p.row.policy_number, policyTypeId: p.row.policy_type_id, effectiveDate: p.row.effective_date,
      expirationDate: p.row.expiration_date, totalPremium: rows.reduce((t, a) => t + cents(a.amount), 0) / 100, payType: p.row.pay_type };
    const res = generateCancellation(pol, rows.map((a) => ({ policyId: a.policy_id, allocationId: a.allocation_id, entityId: a.entity_id,
      propertyId: a.property_id, policyTypeId: a.policy_type_id, periodMonth: a.period_month, category: a.category, source: a.source,
      amount: Number(a.amount) })) as any, on, 'pro_rata', refund === undefined ? undefined : { actualRefund: refund });
    const made = res.writeOffs.map((e) => ({ ...accRow({ ...e, memo }), generated_at: nyAt(on, 14) }));
    accruals.push(...made);
    return { ids: made.map((m) => m.id), off: res.refundApplied };
  };
  if (rewritten) {
    const on = addDays(rewritten.row.effective_date, 60);
    const w = writeOff(rewritten, on, 0, `Rewritten ${on} with a new carrier; coverage continuous. No return premium.`);
    Object.assign(rewritten.row, { cancellation_date: on });
    actions.push({ id: sid(T.action, actions.length + 1), policy_id: rewritten.row.id, kind: 'rewrite', summary: `Rewritten ${on} with a new carrier`,
      accrual_ids: w.ids, cash_ids: [], allocation_ids: [], prior: { status: 'active' }, performed_at: nyAt(on, 14) });
  }
  if (tookOff) {
    const on = addDays(tookOff.row.effective_date, 40);
    const gone = tookOff.allocs[tookOff.allocs.length - 1];
    const w = writeOff(tookOff, on, undefined, `Removed from the policy ${on} by endorsement; unearned premium written off.`, gone.id);
    const { error } = await db.from('policy_allocations').update({ ended_date: on, endorsement_note: 'Sold; the carrier took it off by endorsement.' }).eq('id', gone.id);
    if (error) throw new Error(`property off ${tookOff.row.policy_number}: ${error.message}`);
    actions.push({ id: sid(T.action, actions.length + 1), policy_id: tookOff.row.id, kind: 'remove_property',
      summary: `Property removed ${on}, $${w.off.toFixed(2)} written off`, accrual_ids: w.ids, cash_ids: [], allocation_ids: [],
      prior: { ended_allocation_id: gone.id }, performed_at: nyAt(on, 14) });
  }
  counts.cash_events = await insertAll(db, 'cash_events', cash);
  counts.accrual_entries = await insertAll(db, 'accrual_entries', accruals);
  counts.policy_actions = await insertAll(db, 'policy_actions', actions);
  for (const p of toCancel) {
    const { error } = await db.from('policies').update({ status: 'cancelled', cancellation_date: p.row.cancellation_date, cancellation_basis: p.row.cancellation_basis,
      expected_refund: p.row.expected_refund, actual_refund_amount: p.row.actual_refund_amount, refund_received_date: p.row.refund_received_date }).eq('id', p.row.id);
    if (error) throw new Error(`cancel ${p.row.policy_number}: ${error.message}`);
  }
  if (rewritten) {
    const { error } = await db.from('policies').update({ status: 'rewritten', cancellation_date: rewritten.row.cancellation_date, cancellation_basis: 'rewritten',
      expected_refund: 0, actual_refund_amount: 0, refund_received_date: rewritten.row.cancellation_date, notes: 'Rewritten mid-term with another carrier after the incumbent added a vacancy exclusion; no return premium.' }).eq('id', rewritten.row.id);
    if (error) throw new Error(error.message);
  }

  /* ------------------------------------------------- links and documents */
  // Each draft is next year's renewal of a live policy of the same type, where one exists.
  const links: any[] = [];
  for (const d of policies.filter((p) => p.draft)) {
    const prev = live.find((l) => l.code === d.code && !links.some((x) => x.predecessor_id === l.row.id) && l.row.expiration_date <= d.row.effective_date);
    if (prev) links.push({ id: sid(T.link, links.length + 1), predecessor_id: prev.row.id, successor_id: d.row.id, kind: 'renewal', effective_date: d.row.effective_date, note: null });
  }
  const supersededBy = live.filter((l) => l.row.status === 'active' && l.code === 'GL').slice(0, 2);
  if (supersededBy.length === 2) links.push({ id: sid(T.link, links.length + 1), predecessor_id: supersededBy[1].row.id, successor_id: supersededBy[0].row.id,
    kind: 'consolidation', effective_date: supersededBy[0].row.effective_date, note: 'Two GL policies folded into one at renewal; the carrier would only write the pair together.' });
  /* Past policies, for the record (lib/past-policy): the terms before three live policies, entered so a
     claim on an old term has a policy (a lawsuit filed years later). Drafts for good, no pay type, never
     live; each ends the day its next term starts. The first goes back two terms. */
  const pastOf = live.filter((l) => l.row.status === 'active' && ['BOP', 'PKG', 'GL'].includes(l.code)
    && !links.some((x) => x.successor_id === l.row.id)).slice(0, 3);
  const pastRows: any[] = []; const pastAllocs: any[] = [];
  const addPast = (next: { id: string; effective_date: string; policy_type_id: string; policy_number: string }, cover: any[], n: number, code: string) => {
    const id = sid(T.policy, 900 + n);
    // Fixed, not drawn: a draw here would shift every random value after it and reshuffle the rest of the seed.
    const premiumCents = (8_400 + n * 7_310) * 100;
    pastRows.push({ id, policy_number: `${code}-${String(5_100_000 + n * 6007).slice(-7)}-0${n}`, carrier_id: carriers[(n * 5) % 33].id,
      brokerage_id: brokerages[n % brokerages.length].id, broker_contact_id: null, policy_type_id: next.policy_type_id,
      effective_date: addMonths(next.effective_date, -12), expiration_date: next.effective_date, total_premium: dollars(premiumCents),
      pay_type: null, status: 'expired', is_draft: true, record_only: true, taxes_and_fees: null,
      notes: n === 1 ? 'Entered for the record when the lawsuit about the fall on the rear stairs arrived; the term ended before the portal.' : null,
      created_at: nyAt(addDays(TODAY, -n * 3), 11) });
    const shares = splitCents(premiumCents, cover.map(() => 1));
    cover.forEach((a, k) => pastAllocs.push({ id: sid(T.alloc, 9000 + n * 10 + k), policy_id: id, entity_id: a.entity_id, property_id: a.property_id,
      premium: dollars(shares[k]), effective_date: addMonths(next.effective_date, -12), ended_date: null, endorsement_note: null }));
    links.push({ id: sid(T.link, 900 + n), predecessor_id: id, successor_id: next.id, kind: 'renewal', effective_date: next.effective_date, note: null });
    return pastRows[pastRows.length - 1];
  };
  pastOf.forEach((l, i) => {
    const a = addPast(l.row, l.allocs, i + 1, l.code);
    if (i === 0) addPast(a, l.allocs, 4, l.code); // the term before that, too
  });
  counts['policies (past, for the record)'] = await insertAll(db, 'policies', pastRows);
  await insertAll(db, 'policy_allocations', pastAllocs);
  counts.policy_links = await insertAll(db, 'policy_links', links);
  if (supersededBy.length === 2) await db.from('policies').update({ status: 'superseded' }).eq('id', supersededBy[1].row.id);

  const docs: any[] = [];
  const doc = (p: P, kind: string, file: string, notes: string | null = null) => docs.push({ id: sid(T.doc, docs.length + 1), policy_id: p.row.id, kind,
    file_name: file, storage_path: `seed/${p.row.id}/${file}`, mime_type: 'application/pdf', byte_size: r.int(80_000, 4_800_000), notes, active: true,
    uploaded_at: nyAt(addDays(p.row.effective_date, r.int(-5, 30)), 13) });
  for (const p of live) if (r.chance(0.78)) doc(p, 'policy', `${p.row.policy_number} Policy ${p.row.effective_date.slice(0, 4)}-${p.row.expiration_date.slice(0, 4)}.pdf`);
  for (const p of financed) doc(p, 'finance_agreement', `Premium Finance Agreement ${termsOf.get(p.row.id)!.termsId.slice(-4)}.pdf`);
  for (const p of live.slice(0, 4)) doc(p, 'other', 'Statement of Values - signed by owner.pdf', 'Owner signed the SOV on the second request.');
  for (const p of policies.filter((x) => x.draft).slice(0, 3)) doc(p, 'binder', `Binder ${p.row.policy_number}.pdf`);
  for (const p of toCancel) doc(p, 'cancellation_notice', 'Notice of Cancellation - insured request.pdf');
  doc(live[5], 'endorsement', 'Endorsement 003 - add 211 Homestead Ave.pdf'); doc(live[6], 'invoice', 'Carrier invoice - installment 2 of 4.pdf');
  doc(live[7], 'quote', 'Renewal quote - incumbent.pdf'); doc(live[8], 'notice', 'Notice of premium audit.pdf');
  counts.policy_documents = await insertAll(db, 'policy_documents', docs);

  /* --------------------------------------------------------------- renewals */
  const STAGES = ['not_started', 'incumbent_shopping', 'incumbent_quoted', 'market_list_requested', 'others_shopping', 'others_quoted',
    'incumbent_matching', 'decided', 'bound', 'binder_received', 'policy_received', 'abandoned', 'incumbent_shopping', 'others_shopping'] as const;
  const soon = live.filter((p) => p.row.status === 'active' && p.row.expiration_date > TODAY).sort((a, b) => a.row.expiration_date.localeCompare(b.row.expiration_date)).slice(0, STAGES.length);
  const cycles: any[] = []; const quotes: any[] = []; const revents: any[] = [];
  const NOTE_BODY = [
    'Called the incumbent broker; they are remarketing with three carriers and expect indications in two weeks.',
    'Sent loss runs, SOV and the current dec pages to the other brokers. Asked for quotes by the 20th.',
    'Incumbent came back 9% up, citing the water damage claim at the senior wing and higher reinsurance costs this year.',
    'Broker says the habitational market in Hartford County has tightened; two carriers declined outright because of building age.',
    'Owner wants to keep the same deductible even if the premium is higher; he does not want to self-insure the first $25,000.',
    'Asked the incumbent to match the challenger on premium and to drop the protective safeguards endorsement.',
  ];
  soon.forEach((p, i) => {
    const stage = STAGES[i];
    const id = sid(T.cycle, i + 1);
    const opened = addDays(p.row.expiration_date, -r.int(40, 70));
    cycles.push({ id, policy_id: p.row.id, expiration_date: p.row.expiration_date, incumbent_premium: p.row.total_premium, stage,
      decision_note: ['decided', 'bound', 'binder_received', 'policy_received'].includes(stage) ? 'Went with the challenger: 6% lower, same limits, broader water damage cover.' : null,
      opened_at: nyAt(opened < TODAY ? opened : addDays(TODAY, -3), 9), closed_at: ['policy_received', 'abandoned'].includes(stage) ? nyAt(addDays(TODAY, -2), 15) : null,
      cancelled_reason: stage === 'abandoned' ? 'The owner sold the property; coverage ends at closing and the buyer insures it.' : null });
    const k = STAGES.indexOf(stage as any);
    const inc = carriers.find((c) => c.id === p.row.carrier_id)!;
    if (k >= 1 && stage !== 'abandoned') quotes.push({ id: sid(T.quote, quotes.length + 1), cycle_id: id, brokerage_id: p.row.brokerage_id, carrier_id: inc.id, is_incumbent: true,
      status: k >= 2 ? 'received' : 'requested', premium: k >= 2 ? Number((p.row.total_premium * (1.03 + r.next() * 0.1)).toFixed(2)) : null,
      taxes_and_fees: null, coverage: k >= 2 ? 'equivalent' : 'unknown', additional_insured: k >= 2 ? true : null, requires_bor: false, quoted_at: k >= 2 ? addDays(TODAY, -r.int(3, 20)) : null,
      valid_until: k >= 2 ? addDays(p.row.expiration_date, -1) : null, notes: k >= 2 && i % 3 === 0 ? prose(r, NOTE_BODY, 300, 1400) : null });
    if (k >= 4 && stage !== 'abandoned') {
      const others = brokerages.filter((b) => b.id !== p.row.brokerage_id).slice(0, 2);
      others.forEach((b, j) => quotes.push({ id: sid(T.quote, quotes.length + 1), cycle_id: id, brokerage_id: b.id, carrier_id: carriers[(i * 3 + j) % 33].id, is_incumbent: false,
        status: k >= 5 ? (j === 0 ? 'received' : r.pick(['declined', 'no_market', 'revised', 'withdrawn'] as const)) : 'requested',
        premium: k >= 5 && j === 0 ? Number((p.row.total_premium * (0.92 + r.next() * 0.1)).toFixed(2)) : null, taxes_and_fees: null,
        coverage: k >= 5 && j === 0 ? r.pick(['broader', 'narrower', 'equivalent'] as const) : 'unknown', additional_insured: null,
        requires_bor: j === 1, quoted_at: k >= 5 && j === 0 ? addDays(TODAY, -r.int(1, 10)) : null, valid_until: null,
        notes: j === 1 && k >= 5 ? 'Carrier declined: will not write frame construction older than 1940 in this territory.' : null }));
    }
    for (let e = 0; e < Math.min(1 + k, 5); e++) revents.push({ id: sid(T.revent, revents.length + 1), cycle_id: id,
      kind: r.pick(['note', 'call', 'email_out', 'email_in', 'email_out'] as const), occurred_at: nyAt(addDays(opened < TODAY ? opened : TODAY, e * 3), 10 + e),
      body: prose(r, NOTE_BODY, 60, e === 0 ? 1000 : 320), indicated_premium: null });
  });
  /* Every shape a quote has been offered in (owner, Dec 14 2026), one each on renewals already shopping: two
     policies with nothing in common combined into one, some properties of another policy brought in, a policy
     divided by its properties, and the policy added to one already in force. Fixed figures, no draws, so the
     rest of the seed is unchanged. */
  {
    const propsOf = (x: any) => x.allocs.map((a: any) => a.property_id);
    const shares = (x: any, y: any) => propsOf(x).some((id: string) => propsOf(y).includes(id));
    const open = [4, 5, 6, 13].map((i) => ({ i, p: soon[i] })).filter((x) => x.p && STAGES[x.i] !== 'abandoned');
    const others = live.filter((l) => l.row.status === 'active');
    let n = 0;
    const offer = (cycleIdx: number, p: any, extra: any, premium: number, note: string) => {
      n += 1;
      quotes.push({ id: sid(T.quote, 900 + n), cycle_id: sid(T.cycle, cycleIdx + 1),
        brokerage_id: brokerages.find((b) => b.id !== p.row.brokerage_id)!.id, carrier_id: carriers[(n * 7) % 33].id, is_incumbent: false,
        status: 'received', premium, taxes_and_fees: null, coverage: 'equivalent', additional_insured: true, requires_bor: false,
        quoted_at: addDays(TODAY, -n), valid_until: addDays(p.row.expiration_date, -1), notes: note, ...extra });
    };
    const used = new Set<string>();
    for (const { i, p } of open) {
      const exp = p.row.expiration_date;
      if (!used.has('whole')) {
        const b = others.find((o) => o.row.id !== p.row.id && o.code === p.code && !shares(o, p) && o.row.expiration_date >= exp)
          ?? others.find((o) => o.row.id !== p.row.id && !shares(o, p) && o.row.expiration_date >= exp);
        if (b) {
          used.add('whole');
          offer(i, p, { structure: 'package', combine_with: [{ policy_id: b.row.id, property_ids: null }], package_with_policy_id: b.row.id,
            combined_type_code: p.code }, Number(((p.row.total_premium + b.row.total_premium) * 0.93).toFixed(2)),
            `Offered to write this policy and ${b.row.policy_number} as one ${p.code} policy at renewal; the two have no property in common.`);
          continue;
        }
      }
      if (!used.has('some')) {
        const d = others.find((o) => o.row.id !== p.row.id && o.allocs.length >= 2 && !shares(o, p) && o.row.expiration_date >= exp);
        if (d) {
          used.add('some');
          const a = d.allocs[0];
          offer(i, p, { structure: 'package', combine_with: [{ policy_id: d.row.id, property_ids: [a.property_id] }], package_with_policy_id: d.row.id,
            combined_type_code: p.code }, Number((p.row.total_premium + Number(a.premium ?? 0) * 0.9).toFixed(2)),
            `Offered to bring one property of ${d.row.policy_number} onto this policy; the rest of that policy renews on its own.`);
          continue;
        }
      }
      if (!used.has('divide') && p.allocs.length >= 2) {
        used.add('divide');
        const ids = propsOf(p);
        const half = Math.ceil(ids.length / 2);
        const a = Number((p.row.total_premium * 0.55).toFixed(2)), b = Number((p.row.total_premium * 0.5).toFixed(2));
        offer(i, p, { structure: 'separate', structure_parts: [
          { type_code: p.code, premium: a, carrier_id: carriers[3].id, carrier_name: carriers[3].name, property_ids: ids.slice(0, half) },
          { type_code: p.code, premium: b, carrier_id: carriers[3].id, carrier_name: carriers[3].name, property_ids: ids.slice(half) }],
          carrier_id: carriers[3].id }, Number((a + b).toFixed(2)),
          'Broker suggests keeping the locations apart so a loss at one is not charged against the others.');
        continue;
      }
      if (!used.has('onto')) {
        const t = others.find((o) => o.row.id !== p.row.id && o.row.effective_date <= exp && o.row.expiration_date > exp && o.allocs.length >= 2);
        if (t) {
          used.add('onto');
          offer(i, p, { structure: 'onto', onto_policy_id: t.row.id }, Number((p.row.total_premium * 0.88).toFixed(2)),
            `Offered to add this policy's properties to ${t.row.policy_number} from renewal, pro-rated to its expiry.`);
        }
      }
    }
  }
  counts.renewal_cycles = await insertAll(db, 'renewal_cycles', cycles); // the trigger adds the 14 standard tasks to each
  counts.renewal_quotes = await insertAll(db, 'renewal_quotes', quotes);
  counts.renewal_events = await insertAll(db, 'renewal_events', revents);
  // The quotes trigger re-derives the stage; set each back to the stage this cycle is meant to show.
  for (const c of cycles) {
    const chosen = ['decided', 'bound', 'binder_received', 'policy_received'].includes(c.stage) ? quotes.find((q) => q.cycle_id === c.id && !q.is_incumbent && q.status === 'received')?.id ?? null : null;
    const { error } = await db.from('renewal_cycles').update({ stage: c.stage, chosen_quote_id: chosen }).eq('id', c.id);
    if (error) throw new Error(`renewal stage: ${error.message}`);
    // Tick off the tasks a cycle at this stage has done.
    const done = Math.min(14, STAGES.indexOf(c.stage) + 1);
    if (done > 1) await db.from('renewal_tasks').update({ done_at: nyAt(addDays(TODAY, -3), 12) }).eq('cycle_id', c.id).lte('sort', done * 10);
  }
  counts.renewal_tasks = await countWhere(db, 'renewal_tasks', bySid(T.cycle, 'cycle_id'));

  /* ----------------------------------------------------------------- claims */
  const CLAIM_TEXT = [
    'A supply line to the second-floor washing machine failed overnight and water ran through the ceiling of the unit below and into the basement storage area.',
    'The tenant in the unit below reported the leak at 6:40 AM; maintenance shut off the water at 7:15 AM and a restoration company was on site by 10 AM.',
    'Drywall, insulation and flooring in two units were removed; the tenants in the lower unit were moved to a vacant unit in the same building for nine days.',
    'A visitor slipped on ice on the rear walkway and fractured a wrist; the walkway had been salted at 6 AM per the snow log, but freezing rain fell after 9 AM.',
    'A kitchen fire started on the stovetop and spread to the cabinets; the fire department contained it to the one unit, with smoke damage in the hallway.',
    'The adjuster asked for the maintenance logs, the lease, and photographs taken before the restoration company began work.',
  ];
  const claimStatuses = ['open', 'open', 'investigating', 'denied', 'settled', 'closed', 'closed'] as const;
  const claims: any[] = []; const comms: any[] = [];
  claimStatuses.forEach((status, i) => {
    const p = live.filter((x) => ['PKG', 'BOP', 'GL', 'PROP'].includes(x.code))[i];
    const loss = addDays(TODAY, -r.int(20, 300));
    const id = sid(T.claim, i + 1);
    claims.push({ id, policy_id: p.row.id, property_id: p.allocs[0].property_id, carrier_id: p.row.carrier_id, claim_number: i === 1 ? null : `CLM-${26}-${String(40_000 + i * 731)}`,
      date_of_loss: loss, reported_date: addDays(loss, r.int(0, 4)), status, description: prose(r, CLAIM_TEXT, 200, i === 0 ? 1100 : 600),
      cause: r.pick(['Water damage', 'Slip and fall', 'Fire', 'Wind', 'Vandalism']), reserve_amount: ['denied'].includes(status) ? null : r.int(5, 120) * 1000,
      paid_amount: ['settled', 'closed'].includes(status) ? r.int(3, 60) * 1000 + 0.5 : i === 0 ? 0 : null, deductible: r.pick([1000, 2500, 5000, 10000]),
      adjuster_name: i === 1 ? null : r.pick(['Colleen Brightwater-Osei', 'Mark Iannucci', 'Sandra Liu']), adjuster_email: i === 1 ? null : 'adjuster@carrier.test.novaportal.invalid',
      adjuster_phone: '(800) 555-0142', closed_date: ['settled', 'closed', 'denied'].includes(status) ? addDays(loss, r.int(40, 120)) : null,
      outcome: status === 'denied' ? 'Denied: the carrier found the leak was gradual seepage over months, excluded under the policy.' : ['settled', 'closed'].includes(status) ? 'Paid less the deductible; the owner was charged the deductible.' : null,
      created_at: nyAt(addDays(loss, 1), 9), updated_at: nyAt(addDays(loss, 5), 9) });
    const n = i === 0 ? 8 : r.int(2, 4);
    for (let c = 0; c < n; c++) comms.push({ id: sid(T.comm, comms.length + 1), claim_id: id, occurred_on: addDays(loss, 2 + c * 6),
      party: r.pick(['adjuster', 'broker', 'carrier', 'adjuster', 'tenant', 'contractor', 'attorney', 'other'] as const), who: r.pick(['Mark Iannucci', 'Deborah Kaczmarek', 'ServPro of Hartford', 'Tenant in 2B']),
      channel: r.pick(['email', 'phone', 'portal', 'letter']), summary: prose(r, CLAIM_TEXT, 120, c === 0 ? 1200 : 420) });
  });
  // A lawsuit on a past policy, for the record: the fall happened in its term, the suit came years later.
  if (pastRows[0]) {
    const pp = pastRows[0]; const pa = pastAllocs.find((a) => a.policy_id === pp.id);
    const loss = addDays(pp.effective_date, 140);
    const id = sid(T.claim, 900);
    claims.push({ id, policy_id: pp.id, property_id: pa.property_id, carrier_id: pp.carrier_id, claim_number: `CLM-${pp.effective_date.slice(2, 4)}-61${String(4407).padStart(4, '0')}-002`,
      date_of_loss: loss, reported_date: addDays(TODAY, -6), status: 'open', cause: 'Lawsuit: slip and fall',
      description: 'A former tenant sued the owner over a fall on the rear stairs during the term. The carrier appointed defense counsel, who filed an appearance for the owner only and asked that documents be kept (litigation hold).',
      reserve_amount: 25000, paid_amount: 0, deductible: 2500, adjuster_name: 'Mark Iannucci', adjuster_email: 'adjuster@carrier.test.novaportal.invalid',
      adjuster_phone: '(800) 555-0142', closed_date: null, outcome: null, created_at: nyAt(addDays(TODAY, -5), 9), updated_at: nyAt(addDays(TODAY, -5), 9) });
    [['attorney', 'Defense counsel', 'letter', 'Engagement letter: retained by the carrier to defend the owner; appearance filed. Do not give statements to anyone else; keep every document about the stairs and the tenant.'],
     ['carrier', 'Mark Iannucci', 'email', 'Claim acknowledged under the policy in force on the date of loss; the deductible applies to defense costs first.'],
     ['broker', 'Deborah Kaczmarek', 'phone', 'Asked whether the umbrella of that year should be told as well; the broker will send notice to the umbrella carrier.']]
      .forEach(([party, who, channel, summary], c) => comms.push({ id: sid(T.comm, 9000 + c), claim_id: id, occurred_on: addDays(TODAY, -5 + c), party, who, channel, summary }));
  }
  counts.claims = await insertAll(db, 'claims', claims);
  counts.claim_communications = await insertAll(db, 'claim_communications', comms);

  /* --------------------------------------------- recommendations and notices */
  const REC_TEXT = ['Install a ground-fault circuit interrupter on every kitchen and bathroom outlet within six feet of a sink.',
    'Repair the trip hazards on the front sidewalk and the cracked rear stair treads; provide photographs when done.',
    'Provide a current certificate of inspection for the boiler, and tag every fire extinguisher with a current service date.',
    'Remove the stored combustibles (mattresses, paint cans) from the basement boiler room and keep 36 inches clear around the boiler.',
    'Install handrails on both sides of the exterior stairs with four or more risers, at 34 to 38 inches above the tread nosing.',
    'Replace the double-tapped breakers and the missing knockouts in the main electrical panel; an electrician\'s invoice is acceptable proof.'];
  const recs: any[] = [];
  const recStatus = ['not_started', 'not_started', 'in_progress', 'in_progress', 'info_requested', 'completed', 'completed', 'completed', 'not_started', 'in_progress', 'completed', 'not_started'] as const;
  recStatus.forEach((status, i) => {
    const p = live.filter((x) => ['PKG', 'BOP', 'PROP'].includes(x.code))[i % 6];
    const due = addDays(TODAY, -40 + i * 9);
    recs.push({ id: sid(T.rec, i + 1), property_id: p.allocs[0].property_id, policy_id: p.row.id, carrier_id: p.row.carrier_id, received_date: addDays(due, -60),
      rec_number: (i % 4) + 1, rec_text: r.pick(REC_TEXT) + (i % 3 === 0 ? ' ' + r.pick(REC_TEXT) : ''), due_date: due, original_due_date: i === 4 ? addDays(due, -30) : due,
      status, photos_sent: status === 'completed', photos_sent_on: status === 'completed' ? addDays(due, -5) : null, carrier_approved: status === 'completed' && i % 2 === 0,
      completed_at: status === 'completed' ? addDays(due, -3) : null, resolution_kind: status === 'completed' ? r.pick(['work_done', 'explained', 'not_applicable'] as const) : null,
      resolved_on: status === 'completed' ? addDays(due, -3) : null, assigned_to: r.pick(['Rafael Esteves', 'Desmond Whitcombe', null]),
      last_chased_on: status === 'in_progress' ? addDays(TODAY, -6) : null, due_date_estimated: i === 8,
      extension_granted_by: i === 4 ? 'Underwriter (via broker email)' : null, extension_note: i === 4 ? '30 more days while the electrician orders the panel.' : null,
      notes: i % 2 ? 'Contractor quoted $3,400; owner approved on the condition it is done before the heating season.' : null });
  });
  counts.recommendations = await insertAll(db, 'recommendations', recs);
  const NOTICE_KINDS = ['cancellation', 'non_renewal', 'lender_letter', 'audit', 'reservation_of_rights'] as const;
  const notices = NOTICE_KINDS.map((kind, i) => {
    const p = live.filter((x) => x.row.status === 'active')[10 + i];
    return { id: sid(T.notice, i + 1), policy_id: p.row.id, property_id: p.allocs[0].property_id, kind, received_date: addDays(TODAY, -r.int(3, 40)),
      effective_date: kind === 'cancellation' || kind === 'non_renewal' ? addDays(TODAY, r.int(10, 45)) : null, deadline_date: addDays(TODAY, r.int(-2, 30)),
      source: r.pick(['Carrier letter', 'Broker email', 'Lender']), reference: `REF-${7000 + i}`,
      summary: kind === 'cancellation' ? 'Carrier intends to cancel for non-payment of the second installment unless paid within 10 days of the notice.'
        : kind === 'non_renewal' ? 'Carrier will not renew: exiting the habitational class in Connecticut.' : `${kind.replace(/_/g, ' ')} received; see the attached letter.`,
      resolved_at: i === 2 ? nyAt(addDays(TODAY, -1), 16) : null, resolution: i === 2 ? 'Lender sent the updated evidence of insurance; nothing further needed.' : null };
  });
  counts.policy_notices = await insertAll(db, 'policy_notices', notices);
  return counts;
}

/* ======================================================================== main */

const removed = await remove();
if (removing) {
  report('Insurance seed removed (rows deleted):', removed);
} else {
  const added = await seed();
  report('Insurance seed added (rows):', added);
}
