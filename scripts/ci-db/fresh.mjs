// Fails when scripts/sql/ has a dated change that CI's database snapshot (supabase/ci/) doesn't cover: CI would
// check a pull request against a database without that change. Apply the change to the test project, then take
// the snapshot again (scripts/ci-db/snapshot.mjs, or CI's "Database snapshot" job, which commits it to the branch).
import fs from 'node:fs';
import { SETUP_TABLES, snapshotFreshness } from './lib.mjs';

let recorded = null, recordedTables = [];
try {
  const meta = JSON.parse(fs.readFileSync('supabase/ci/snapshot.json', 'utf8'));
  recorded = meta.changes; recordedTables = meta.setupTables ?? [];
} catch { /* no snapshot yet */ }
if (!recorded) {
  console.error('supabase/ci/snapshot.json is missing: CI has no database snapshot. Take one with scripts/ci-db/snapshot.mjs.');
  process.exit(1);
}
const f = snapshotFreshness(fs.readdirSync('scripts/sql'), recorded, { now: [...SETUP_TABLES], recorded: recordedTables });
if (!f.ok) {
  if (f.missing.length) console.error(`Not in CI's database snapshot yet: ${f.missing.join(', ')}.`);
  if (f.gone.length) console.error(`In the snapshot but no longer in scripts/sql/: ${f.gone.join(', ')}.`);
  if (f.tablesChanged) console.error('The setup tables (SETUP_TABLES in scripts/ci-db/lib.mjs) are not the ones the snapshot copied.');
  console.error('Apply the change to the test project, then take the snapshot again (scripts/ci-db/snapshot.mjs; in CI the '
    + '"Database snapshot" job takes it and commits it to the pull request\'s branch).');
  process.exit(1);
}
console.log(`CI's database snapshot covers all ${recorded.length} dated changes in scripts/sql/.`);
