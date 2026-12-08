/**
 * Seeds the TEST project's unit paints (Payroll › a pay run › Unit paints, owner Dec 8 2026): two
 * invented painters on AppWork's assign list, chosen as the painters, and 26 Paint tasks of theirs on
 * the make-ready board's cards, finished in November 2026, with the Cost and the unit type typed the
 * ways a painter types them — and every case the page has to handle:
 *   - clean: the written type is Rent Manager's and the Cost is the one-coat or two-coat rate;
 *   - a Cost that is no rate; a written type that is not Rent Manager's; no type written; two types;
 *     no Cost; written in Spanish; two paints in one unit; one finished before the period;
 *   - three already decided in the open November run (two included, one left for the next run).
 * Each card's unit is matched to one of the payroll seed's units, so the paints bill.
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-paint.mts
 *   node --import ./scripts/alias.mjs --experimental-strip-types --no-warnings scripts/test-data/seed-paint.mts --remove
 *
 * Run after seed-make-ready.mts and seed-payroll.mts. Marker: item ids 97,590,001+ (inside the
 * make-ready seed's range), the AppWork unit matches of the seed's AppWork properties (95,100–95,199),
 * the two painters' ids 9,590–9,591 on the board's assign list; the painters and the start date go back
 * to none and 2026-12-01 on --remove.
 */
import { client, insertAll, nyAt, removeWhere, removing, report } from './_seed-lib.mts';

const db = client();
const ITEM0 = 97_590_000;
const AW_FROM = 95_100, AW_TO = 95_200;
/** The open November run on the test project (Nov 8 – 21, 2026), where the decided paints sit. */
const RUN = '77777777-0000-4000-8000-000000000002';
const PAINTERS = [
  { kind: 'vendor', id: 9_590, name: 'Teodoro Valcárcel', role: 'Painting contractor', fcNumber: '0471' },
  { kind: 'vendor', id: 9_591, name: 'Ilario Pacheco', role: 'Painting contractor', fcNumber: '0472' },
];
const RM_TEXT: Record<string, string> = { studio: 'STU', '1br': '1BR', '2br': '2BR', '3br': '3BR' };
const WORDS: Record<string, string[]> = {
  studio: ['Studio', 'studio apt', 'Studio unit'], '1br': ['1 bedroom', '1BR', 'one bedroom'],
  '2br': ['2 bedroom', '2 BR', 'two bedrooms'], '3br': ['3 bedroom', '3BR', 'three bedroom'],
};
const ONE: Record<string, number> = { studio: 600, '1br': 700, '2br': 900, '3br': 1100 };

/** The cases, in the order the tasks are made: [what is typed, the Cost, the unit's type in Rent Manager, finished]. */
type Case = { rm: string; written: string | null; cost: number | string | null; day: string; how?: 'comment' | 'description'; extra?: string; decided?: 'include' | 'exclude' };
const CASES: Case[] = [
  // Clean: one coat, then two, each type, written on the description or in a comment.
  { rm: 'studio', written: 'studio', cost: 600, day: '2026-11-10' },
  { rm: '1br', written: '1br', cost: 700, day: '2026-11-10', how: 'comment' },
  { rm: '2br', written: '2br', cost: 900, day: '2026-11-11' },
  { rm: '3br', written: '3br', cost: 1100, day: '2026-11-12', how: 'comment' },
  { rm: 'studio', written: 'studio', cost: 700, day: '2026-11-12', extra: ' – 2 coats, ceiling stained' },
  { rm: '1br', written: '1br', cost: 800, day: '2026-11-13', how: 'comment', extra: ', two coats' },
  { rm: '2br', written: '2br', cost: 1000, day: '2026-11-14' },
  { rm: '3br', written: '3br', cost: 1200, day: '2026-11-14', how: 'comment' },
  { rm: '2br', written: '2br', cost: '900.00', day: '2026-11-15' },
  { rm: '1br', written: '1br', cost: 700, day: '2026-11-16' },
  { rm: '2br', written: '2br', cost: 900, day: '2026-11-17', how: 'comment' },
  { rm: 'studio', written: 'studio', cost: 600, day: '2026-11-18' },
  // Already decided in the November run.
  { rm: '2br', written: '2br', cost: 1000, day: '2026-11-09', decided: 'include' },
  { rm: '1br', written: '1br', cost: 700, day: '2026-11-09', how: 'comment', decided: 'include' },
  { rm: '3br', written: '3br', cost: 1100, day: '2026-11-11', decided: 'exclude' },
  // To look at.
  { rm: '1br', written: '1br', cost: 750, day: '2026-11-13' },                         // a Cost that is no rate
  { rm: '1br', written: '2br', cost: 900, day: '2026-11-15', how: 'comment' },         // written 2 bedroom, Rent Manager 1BR
  { rm: '3br', written: null, cost: 1100, day: '2026-11-16', extra: 'Whole unit, walls and trim' }, // no type: Rent Manager's
  { rm: '2br', written: '2br', cost: null, day: '2026-11-17' },                        // no Cost
  { rm: 'studio', written: 'studio+1br', cost: 600, day: '2026-11-18' },               // two types written
  { rm: '2br', written: 'es2', cost: 1000, day: '2026-11-19', how: 'comment' },        // Spanish: "2 habitaciones, dos manos"
  { rm: '3br', written: '3br', cost: 1100, day: '2026-11-05' },                        // before the period (Nov 8)
  { rm: '1br', written: '1br', cost: 700, day: '2026-11-19' },                         // two paints in one unit…
  { rm: '1br', written: '1br', cost: 700, day: '2026-11-20', how: 'comment' },         // …the second
  { rm: '2br', written: '3br', cost: 1100, day: '2026-11-20' },                        // written 3 bedroom, Rent Manager 2BR
  { rm: 'studio', written: 'studio', cost: 650, day: '2026-11-21', how: 'comment' },   // a Cost that is no rate
];

async function remove() {
  const out: Record<string, number> = {};
  out.appwork_paint_jobs = await removeWhere(db, 'appwork_paint_jobs', (q) => q.gt('item_id', ITEM0).lt('item_id', ITEM0 + 1_000));
  out.compliance_mr_items = await removeWhere(db, 'compliance_mr_items', (q) => q.gt('item_id', ITEM0).lt('item_id', ITEM0 + 1_000));
  out.appwork_rm_units = await removeWhere(db, 'appwork_rm_units', (q) => q.gte('aw_property_id', AW_FROM).lt('aw_property_id', AW_TO));
  // The painters off the board's assign list, and the settings back to none.
  const { data: st } = await db.from('compliance_mr_state').select('people').eq('id', true).maybeSingle();
  const people = (Array.isArray(st?.people) ? st!.people : []).filter((p: any) => !PAINTERS.some((x) => x.id === Number(p?.id) && x.kind === p?.kind));
  if (st && people.length !== (st.people ?? []).length) {
    const { error } = await db.from('compliance_mr_state').update({ people }).eq('id', true);
    if (error) throw new Error(error.message);
    out.painters_off_assign_list = PAINTERS.length;
  }
  for (const [key, value] of [['appwork_paint_painters', '[]'], ['appwork_paint_since', '2026-12-01']]) {
    const { error } = await db.from('payroll_settings').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (error) throw new Error(error.message);
  }
  return out;
}

async function seed() {
  const counts: Record<string, number> = {};
  // Cards of the make-ready seed with a unit, one per paint, of the type the case needs (the cards are
  // the standard seed's and stay as they are; the two paints in one unit share one).
  const { data: cards, error: ce } = await db.from('compliance_mr_cards').select('card_id, aw_property_id, property_name, unit_id, unit_number, rm_unit_type')
    .gt('card_id', 97_000_000).lt('card_id', 97_100_000).in('board_status', ['vacant', 'archived']).not('unit_id', 'is', null).order('card_id').limit(1000);
  if (ce) throw new Error(ce.message);
  const used = new Set<string>();
  const unique: any[] = CASES.map((c, k) => {
    if (k === 23) return null;
    const card = (cards ?? []).find((x: any) => x.rm_unit_type === RM_TEXT[c.rm] && !used.has(`${x.aw_property_id}|${x.unit_id}`));
    if (!card) throw new Error('Run seed-make-ready.mts first: the paints go on its cards.');
    used.add(`${card.aw_property_id}|${card.unit_id}`);
    return card;
  });
  const { data: units, error: ue } = await db.from('payroll_units').select('code').eq('active', true).eq('note', 'seed:visual').order('code');
  if (ue) throw new Error(ue.message);
  if (!units?.length) throw new Error('Run seed-payroll.mts first: the paints bill to its units.');

  const items: any[] = [], matches: any[] = [], jobs: any[] = [];
  CASES.forEach((c, k) => {
    // The 24th paint is a second one in the 23rd's unit.
    const card = unique[k === 23 ? 22 : k];
    const painter = PAINTERS[k % 2];
    const words = c.written === 'es2' ? '2 habitaciones, dos manos' : c.written === 'studio+1br' ? 'Studio, and the 1 bedroom next door' : c.written ? WORDS[c.written][k % 3] : '';
    const text = `${words}${c.extra ?? ''}`.trim();
    items.push({
      item_id: ITEM0 + k + 1, card_id: card.card_id, aw_property_id: card.aw_property_id, category_id: 9701, name: 'Paint',
      status: k % 5 === 4 ? null : 'Admin Completed', scheduled: null, completed: c.day,
      created_at_aw: nyAt('2026-11-02', 9), created_by: painter.name,
      description: c.how === 'comment' ? (k % 3 === 0 ? 'Paint unit' : null) : text || null,
      comments: c.how === 'comment' ? [{ at: nyAt(c.day, 15), by: painter.name, text: text || 'Done' }] : [],
      cost: c.cost == null ? null : Number(c.cost), seen_at: new Date().toISOString(),
      assignee: painter.name, assignee_kind: painter.kind, assignee_id: painter.id,
    });
    if (k !== 23) {
      matches.push({ aw_property_id: card.aw_property_id, aw_unit_id: card.unit_id, aw_property_name: card.property_name,
        aw_unit_number: card.unit_number, unit_code: units[k % units.length].code, confirmed_by: null, confirmed_at: nyAt('2026-11-02', 8) });
    }
    if (c.decided) {
      jobs.push({ item_id: ITEM0 + k + 1, card_id: card.card_id, aw_property_id: card.aw_property_id, run_id: RUN, decision: c.decided,
        unit_type: c.rm, coats: Number(c.cost) > ONE[c.rm] ? 2 : 1, accepted_flags: [], decided_by: null, decided_at: nyAt('2026-11-20', 11) });
    }
  });
  counts.compliance_mr_items = await insertAll(db, 'compliance_mr_items', items);
  counts.appwork_rm_units = await insertAll(db, 'appwork_rm_units', matches);
  const { data: run } = await db.from('payroll_runs').select('id').eq('id', RUN).maybeSingle();
  counts.appwork_paint_jobs = run ? await insertAll(db, 'appwork_paint_jobs', jobs) : 0;

  const { data: st } = await db.from('compliance_mr_state').select('people').eq('id', true).maybeSingle();
  const people = [...(Array.isArray(st?.people) ? st!.people : []).filter((p: any) => !PAINTERS.some((x) => x.id === Number(p?.id))),
    ...PAINTERS.map(({ fcNumber: _fc, ...p }) => p)];
  const { error: pe } = await db.from('compliance_mr_state').update({ people }).eq('id', true);
  if (pe) throw new Error(pe.message);
  for (const [key, value] of [['appwork_paint_painters', JSON.stringify(PAINTERS.map(({ role: _r, ...p }) => p))], ['appwork_paint_since', '2026-11-01']]) {
    const { error } = await db.from('payroll_settings').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (error) throw new Error(error.message);
  }
  counts.painters = PAINTERS.length;
  return counts;
}

const before = await remove();
if (removing) report('Removed the unit paint seed', before);
else report('Seeded the unit paints', await seed());
