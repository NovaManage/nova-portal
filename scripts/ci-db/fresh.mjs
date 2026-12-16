// Fails when scripts/sql/ has a dated change that CI's database snapshot (supabase/ci/) doesn't cover: CI would
// check a pull request against a database without that change. Apply the change to the test project, then take
// the snapshot again (scripts/ci-db/snapshot.mjs, or CI's "Database snapshot" job, which commits it to the branch).
import fs from 'node:fs';
import { snapshotFreshness } from './lib.mjs';

let recorded = null;
try { recorded = JSON.parse(fs.readFileSync('supabase/ci/snapshot.json', 'utf8')).changes; } catch { /* no snapshot yet */ }
if (!recorded) {
  console.error('supabase/ci/snapshot.json is missing: CI has no database snapshot. Take one with scripts/ci-db/snapshot.mjs.');
  process.exit(1);
}
const f = snapshotFreshness(fs.readdirSync('scripts/sql'), recorded);
if (!f.ok) {
  if (f.missing.length) console.error(`Not in CI's database snapshot yet: ${f.missing.join(', ')}.`);
  if (f.gone.length) console.error(`In the snapshot but no longer in scripts/sql/: ${f.gone.join(', ')}.`);
  console.error('Apply the change to the test project, then take the snapshot again (scripts/ci-db/snapshot.mjs; in CI the '
    + '"Database snapshot" job takes it and commits it to the pull request\'s branch).');
  process.exit(1);
}
console.log(`CI's database snapshot covers all ${recorded.length} dated changes in scripts/sql/.`);
