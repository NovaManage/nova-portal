/**
 * Inventory: the statement attached to each location bill (docs/inventory-plan.md 3.5): every line of the
 * bill by unit, with each entry behind it (who, when, what), adding to the bill to the penny. Invented figures.
 *
 * Run with: npm run test:inventory
 */
import assert from 'node:assert/strict';
import { statementRows, statementPdf, type StatementInput } from '../lib/inventory-statement.ts';

let failures = 0;
const check = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const base: StatementInput = {
  title: 'Inventory · Flooring · week of 2026-11-09', location: 'Test location', invoiceRef: 'INV-30140', totalCents: 31_119,
  lines: [
    { unit: 'Elm Court · 30-308', item: 'Flooring', qty: 3, unitCents: 3500, markupCents: 350,
      entries: [{ at: '2026-11-10T14:05:00Z', who: 'Field Tech A', what: 'Took 3', note: null }] },
    { unit: 'Elm Court · 30-307', item: 'Flooring', qty: 5, unitCents: 3435, markupCents: 344,
      entries: [{ at: '2026-11-11T13:00:00Z', who: 'Field Tech B', what: 'Took 6', note: 'Cocina y pasillo' },
        { at: '2026-11-12T19:30:00Z', who: 'Field Tech B', what: 'Brought back 1', note: null }] },
  ],
};

await check('the rows are in unit order, each priced, and add to the bill', () => {
  const r = statementRows(base);
  assert.deepEqual(r.rows.map((x) => x.unit), ['Elm Court · 30-307', 'Elm Court · 30-308']);
  assert.deepEqual(r.rows.map((x) => x.amountCents), [5 * 3779, 3 * 3850]);
  assert.equal(r.totalCents, 30_445);
  assert.equal(r.ties, false, 'base total was set wrong on purpose');
  assert.equal(statementRows({ ...base, totalCents: 30_445 }).ties, true);
});
await check('each entry is said with its New York time, 12-hour', () => {
  const r = statementRows({ ...base, totalCents: 30_445 });
  assert.equal(r.rows[0].entries[0].when, 'Nov 11, 2026, 8:00 AM');
  assert.equal(r.rows[0].entries[1].when, 'Nov 12, 2026, 2:30 PM');
});
await check('a statement that does not add up to its bill is refused', async () => {
  await assert.rejects(statementPdf(base), /doesn’t add up/);
});
await check('the PDF is made, and a long week runs onto more pages', async () => {
  const one = await statementPdf({ ...base, totalCents: 30_445 });
  assert.equal(Buffer.from(one.slice(0, 5)).toString(), '%PDF-');
  const many = { ...base, lines: Array.from({ length: 90 }, (_, i) => ({ ...base.lines[0], unit: `Elm Court · ${100 + i}` })) };
  const big = await statementPdf({ ...many, totalCents: 90 * 3 * 3850 });
  const { PDFDocument } = await import('pdf-lib');
  assert.equal((await PDFDocument.load(one)).getPageCount(), 1);
  assert.ok((await PDFDocument.load(big)).getPageCount() > 1);
});

if (failures) { console.log(`\n${failures} failed`); process.exitCode = 1; }
else console.log('\nall passed');
