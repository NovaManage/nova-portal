/**
 * Field photos attached to nothing are removed a month later (lib/inventory-files-sweep.ts): only photos and
 * stickers, never a document or a statement, never one a movement or flag names, never one inside the grace
 * (an entry can wait on a phone for signal with its photo already up), never one with no date.
 *
 * Run with: npm run test:inventory
 */
import assert from 'node:assert/strict';
import { unusedFiles, GRACE_DAYS } from '../lib/inventory-files-sweep.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const now = new Date('2027-02-15T12:00:00Z');
const old = '2027-01-01T12:00:00Z';
const fresh = '2027-02-10T12:00:00Z';

check('an old photo and an old sticker that nothing names are removed', () => {
  assert.deepEqual(unusedFiles([{ name: 'photos/2027-01/a.jpg', created_at: old }, { name: 'stickers/2027-01/b.jpg', created_at: old }], new Set(), now),
    ['photos/2027-01/a.jpg', 'stickers/2027-01/b.jpg']);
});
check('a photo a movement or flag names is kept, however old', () => {
  assert.deepEqual(unusedFiles([{ name: 'photos/2027-01/a.jpg', created_at: old }], new Set(['photos/2027-01/a.jpg']), now), []);
});
check('a photo inside the grace is kept (an entry may still be waiting on a phone)', () => {
  assert.deepEqual(unusedFiles([{ name: 'photos/2027-02/a.jpg', created_at: fresh }], new Set(), now), []);
  assert.equal(GRACE_DAYS >= 30, true);
});
check('a vendor document or a statement is never touched', () => {
  assert.deepEqual(unusedFiles([{ name: 'documents/2027-01/a.pdf', created_at: old }, { name: 'statements/2027-01/b.pdf', created_at: old }], new Set(), now), []);
});
check('a file with no date is kept', () => {
  assert.deepEqual(unusedFiles([{ name: 'photos/2027-01/a.jpg', created_at: null }], new Set(), now), []);
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nInventory unused photos: all passed.');
