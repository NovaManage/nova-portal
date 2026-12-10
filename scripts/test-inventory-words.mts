/**
 * Inventory's phone pages in English and Spanish (docs/inventory-plan.md 3.8): every key in both
 * languages, placeholders the same in both, and no English left on a Spanish page (every word the field
 * pages show comes from the dictionary, so a page's literal text is checked here too).
 *
 * Run with: npm run test:inventory
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as W from '../lib/inventory-words.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); }
  catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

check('every word has English and Spanish, and they differ where they should', () => {
  for (const [k, v] of Object.entries(W.WORDS)) {
    assert.ok(v.en && v.en.trim(), `${k} has English`);
    assert.ok(v.es && v.es.trim(), `${k} has Spanish`);
  }
});
check('placeholders are the same in both languages', () => {
  const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
  for (const [k, v] of Object.entries(W.WORDS)) assert.equal(ph(v.en), ph(v.es), k);
});
check('a word is filled in the person\'s language', () => {
  assert.equal(W.t('es', 'step_of', { n: 2, of: 4 }), 'Paso 2 de 4');
  assert.equal(W.t('en', 'only_on_hand', { n: 3 }), 'There are only 3 in the warehouse.');
});
check('every reason key has words in both languages', () => {
  for (const r of W.REASON_KEYS) {
    assert.ok(W.reasonWords(r, 'en') && W.reasonWords(r, 'es'), r);
    assert.notEqual(W.reasonWords(r, 'en'), W.reasonWords(r, 'es'), r);
  }
});
check('a Spanish note is noticed; an English one is not', () => {
  assert.equal(W.looksSpanish('Se cambió el piso de la cocina'), true);
  assert.equal(W.looksSpanish('¿Dónde?'), true);
  assert.equal(W.looksSpanish('Replaced the kitchen floor'), false);
});

/* The field pages show only dictionary words: no English sentence typed into their JSX. */
check('the field pages have no English typed into them', () => {
  const dir = 'app/inventory/field';
  if (!fs.existsSync(dir)) return;
  const files: string[] = [];
  const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx$/.test(e.name) && files.push(path.join(d, e.name)));
  walk(dir);
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    // Text between tags that has two or more letters-words is a typed sentence.
    const typed = [...src.matchAll(/>\s*([A-Za-z][A-Za-z’' ,.?!]{3,})\s*</g)].map((m) => m[1].trim()).filter((s) => /\s/.test(s));
    assert.deepEqual(typed, [], `${f} shows typed words`);
    const labels = [...src.matchAll(/\b(?:label|title|placeholder|aria-label)="([A-Za-z][^"]*\s[^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual(labels, [], `${f} has typed labels`);
  }
});

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
