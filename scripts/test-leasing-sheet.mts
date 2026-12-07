/**
 * The old inquiries sheet read into leads (lib/leasing-sheet-core.ts), on invented rows in the sheet's
 * layout. Run with: npm run test:leasing
 */
import assert from 'node:assert/strict';
import { agentWord, readTab, SHEET_CLOSED, sheetDate, sheetId, showedStep, typedDay } from '../lib/leasing-sheet-core.ts';
import { summarize, insights, reached, type RLead } from '../lib/leasing-reports-core.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};
const NOW = new Date('2026-12-07T17:00:00Z');
const HEAD = ['', 'Name', 'Email address', 'Phone #', 'Welcome Email', 'Contacted ', 'Showed', 'Applied', 'Approve', 'Move in'];

check('a sheet date is New York time', () => {
  assert.equal(sheetDate('1/1/2026 0:30:13'), '2026-01-01T05:30:00.000Z');
  assert.equal(sheetDate('7/4/2025 9:05'), '2025-07-04T13:05:00.000Z');
  assert.equal(sheetDate('next week'), null);
});
check('a typed day takes the lead’s year, or the next when it falls before the lead', () => {
  assert.equal(typedDay('dana 1/2', '2026-01-01T05:30:00.000Z'), '2026-01-02T17:00:00.000Z');
  assert.equal(typedDay('dana 1/2', '2025-12-30T15:00:00.000Z'), '2026-01-02T17:00:00.000Z');
  // The same day as the lead, before it came in: the lead's own time.
  assert.equal(typedDay('dana 3/5', '2026-03-05T20:00:00.000Z'), '2026-03-05T20:00:00.000Z');
  assert.equal(typedDay('left a voicemail', '2026-03-05T20:00:00.000Z'), null);
});
check('the agent is the first word when it is a name', () => {
  assert.equal(agentWord('Dana 5/19'), 'dana');
  assert.equal(agentWord('left a voicemail'), null);
  assert.equal(agentWord('5/19'), null);
});
check('the Showed cell: a day is a booking, showed is a showing, a no-show is a booking that didn’t happen', () => {
  assert.equal(showedStep('5/22 @ 12pm'), 'booked');
  assert.equal(showedStep('showed 5/22'), 'showed');
  assert.equal(showedStep('no show'), 'booked');
  assert.equal(showedStep('went to voicemail'), null);
});
check('a tab reads its header, skips duplicates, empty and undated rows, and keeps the row number', () => {
  const t = readTab([[' '], HEAD,
    ['11/20/2026 10:00:00', 'Avery Lindqvist', 'avery.l@example.com', '555-201-0101', '', 'dana 11/20', '11/24 @ 3pm'],
    ['11/21/2026 10:00:00', 'Bo Tremaine', 'bo.t@example.com', '555-201-0102', '', 'dana 11/21', 'duplicate '],
    ['', '', '', ''],
    ['soon', 'Cass Ruiz', '', '555-201-0103'],
    ['3/2/2026 9:00:00', 'Dee Okonkwo', 'dee.o@example.com', '555-201-0104', 'yes', 'kim 3/2', 'showed', 'yes', 'yes', '4/1'],
    ['3/3/2026 9:00:00', 'Eli Varga', 'eli.v@example.com', '', '', 'kim 3/3', 'went to voicemail'],
  ], NOW);
  assert.equal(t.header, true);
  assert.deepEqual(t.skipped, { duplicate: 1, noDate: 1, empty: 1 });
  assert.deepEqual(t.leads.map((l) => [l.row, l.reached, l.stage]), [[3, 'booked', 'booked'], [7, 'moved', 'moved'], [8, 'contacted', 'lost']]);
  assert.equal(t.leads[0].phone, '5552010101');
  assert.equal(t.leads[0].agent_word, 'dana');
  assert.equal(t.leads[2].lost_reason, SHEET_CLOSED);
  assert.equal(t.leads[1].contacted_at, '2026-03-02T17:00:00.000Z');
});
check('a tab with no header reads nothing', () => {
  assert.equal(readTab([['a', 'b'], ['c', 'd']], NOW).header, false);
});
check('the sheet id comes from its link', () => {
  assert.equal(sheetId('https://docs.google.com/spreadsheets/d/AbCdEfGhIjKlMnOpQrStUvWxYz_0123/edit#gid=0'), 'AbCdEfGhIjKlMnOpQrStUvWxYz_0123');
  assert.equal(sheetId('not a link'), null);
});
check('a sheet lead counts as answered but is never timed, and the import’s closing isn’t a lost reason', () => {
  const L = (id: string, o: Partial<RLead>): RLead => ({ id, source: 'zillow', property_id: 'p1', property_name: 'Elm Court', agent_id: null, agent_name: null,
    stage: 'contacted', lost_reason: null, received_at: '2026-11-10T14:00:00Z', first_contact_at: '2026-11-11T17:00:00Z', ...o });
  const leads = [L('a', { timed: false }), L('b', { first_contact_at: '2026-11-10T14:30:00Z' }),
    ...Array.from({ length: 20 }, (_, i) => L(`c${i}`, { stage: 'lost', lost_reason: SHEET_CLOSED, timed: false, first_contact_at: null }))];
  const row = summarize('all', 'All', leads, reached(leads, [], []), 60);
  assert.equal(row.answered, 2);
  assert.equal(row.timed, 1);
  assert.equal(row.medianAnswerMin, 30);
  const ins = insights({ leads, far: reached(leads, [], []), targetMin: 60, showings: [], calls: [], units: [], now: NOW });
  assert.ok(!ins.some((i) => i.title.includes(SHEET_CLOSED) || /without a logged answer/.test(i.title)));
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
