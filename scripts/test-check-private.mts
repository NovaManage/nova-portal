/**
 * check:private on planted cases: each rule catches what it is for and lets through what it is not.
 * Every name and number here is invented; the staff rule is tried with an invented word's fingerprint.
 */
import assert from 'node:assert/strict';
import { check, commonWords, emailFindings, nameFindings, policyFindings, staffDigest, staffFindings } from './check-private.mts';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log(`ok   ${name}`); };

const salt = 'test-salt';
const allow = {
  salt, names: ['Mira Lindqvist'], notPeople: ['Oak Avenue'], policies: ['BP10000417'],
  staff: [staffDigest(salt, 'Zorblat')],
};
// What the codebase writes in lower case is an ordinary word, never a name.
const common = commonWords(Array(2).fill('the rent manager was paid in full by the payroll on the oak avenue unit'));

t('an email address is refused unless invented or Nova’s shared one', () => {
  const f = (s: string) => emailFindings(s, 'x.ts').map((x) => x.text);
  assert.deepEqual(f('mail jdoe@gmail.com and a.person@novamanage.com'), ['jdoe@gmail.com', 'a.person@novamanage.com']);
  assert.deepEqual(f('office@novamanage.com you@novamanage.com t-x@test.novaportal.invalid lee@example.com a@x.com'), []);
  assert.deepEqual(f('the logo is logo@2x.png'), []);
});

t('a person-like name is refused unless it is on the invented list', () => {
  const f = (s: string) => nameFindings(s, 'x.ts', allow as any, common).map((x) => x.text);
  assert.deepEqual(f("assigned_to: 'Quillon Drabb'"), ['Quillon Drabb']);
  assert.deepEqual(f("employee: 'Drabb, Quillon'"), ['Drabb, Quillon']);
  assert.deepEqual(f('Mira Lindqvist moved out of Oak Avenue'), []);              // listed
  assert.deepEqual(f('Rent Manager was paid by the Payroll'), []);                // ordinary words
  assert.deepEqual(f('Mira Lindqvist Hale'), ['Lindqvist Hale']);                 // every pair is read
});

t('a staff first name on its own is refused by its fingerprint, never as part of an identifier', () => {
  const f = (s: string) => staffFindings(s, 'x.ts', allow as any).map((x) => x.text);
  assert.deepEqual(f('Ask Zorblat to approve it'), ['Zorblat']);
  assert.deepEqual(f("key === 'zorblat' || s.zorblat_email || sendZorblatLink()"), []);
});

t('a policy number is refused unless invented, a seed number or not a policy at all', () => {
  const f = (s: string) => policyFindings(s, 'x.ts', allow as any).map((x) => x.text);
  assert.deepEqual(f('renewed as BP12345678 and NCP-8123456-00'), ['BP12345678', 'NCP-8123456-00']);
  assert.deepEqual(f('was 012345678-01'), ['012345678-01']);
  assert.deepEqual(f('BP10000417 · GL-7047514-03 · TEST-PROP-004 · Hartford CT 06106 · 20261202'), []);
  assert.deepEqual(f('sha 9f8e7d6c5b4a39281706f5e4d3c2b1a0AB1234567 end'), []);
});

t('the seed generator invents its people and is not read for names; vendor documents are not read at all', () => {
  const files = [
    { path: 'scripts/test-data/seed-collections.mts', text: "name: 'Quillon Drabb'" },
    { path: 'docs/appwork/public_api.json', text: '"email": "real.person@gmail.com"' },
    { path: 'lib/x.ts', text: "// paid Quillon Drabb at quillon@gmail.com on policy BP12345678" },
  ];
  assert.deepEqual(check(files, allow as any, common).map((x) => `${x.file} ${x.rule}`),
    ['lib/x.ts email', 'lib/x.ts policy', 'lib/x.ts name']);
});

console.log(`check-private: ${n} checks passed`);
