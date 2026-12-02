/**
 * Proves every rule of npm run check:permissions on a planted violation (owner, Nov 2026: "prove each
 * rule fails on a planted violation"). For each rule it copies the code and migrations to a scratch
 * folder, plants exactly one violation, runs the check there (--root) and requires it to fail naming
 * that rule; the untouched copy must pass. Nothing is planted in the repository itself.
 *
 * Run with: npm run test:check-permissions
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO = process.cwd();
let failures = 0;

function copy(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perm-plant-'));
  for (const d of ['app', 'lib', 'components']) fs.cpSync(path.join(REPO, d), path.join(dir, d), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.cpSync(path.join(REPO, 'scripts/sql'), path.join(dir, 'scripts/sql'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'scripts/permissions-allowlist.json'), path.join(dir, 'scripts/permissions-allowlist.json'));
  fs.copyFileSync(path.join(REPO, 'middleware.ts'), path.join(dir, 'middleware.ts'));
  return dir;
}
const write = (dir: string, f: string, s: string) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
const run = (dir: string) => spawnSync(process.execPath, ['--import', './scripts/alias.mjs', '--experimental-strip-types', '--no-warnings',
  'scripts/check-permissions.mts', '--root', dir], { cwd: REPO, encoding: 'utf8' });

const PLANTS: Array<[string, (dir: string) => void]> = [
  ['route-unmapped', (d) => write(d, 'app/zz-plant/page.tsx', 'export default async function P() { return null; }\n')],
  ['page-no-route', (d) => fs.rmSync(path.join(d, 'app/recs/page.tsx'))],
  ['route-unguarded', (d) => write(d, 'app/policies/zz-plant/page.tsx',
    "import { supabaseServer } from '@/lib/supabase/server';\nexport default async function P() {\n  const sb = await supabaseServer();\n  const { data } = await sb.from('policies').select('id');\n  return data;\n}\n")],
  ['action-unguarded', (d) => write(d, 'lib/zz-plant-actions.ts',
    "'use server';\nimport { supabaseServer } from '@/lib/supabase/server';\nexport async function wipe(id: string) {\n  const sb = await supabaseServer();\n  return sb.from('policies').delete().eq('id', id);\n}\n")],
  ['service-role-unchecked', (d) => write(d, 'lib/zz-plant-admin.ts',
    "import { supabaseAdmin } from '@/lib/supabase/admin';\nexport async function everyone() {\n  return supabaseAdmin()!.from('profiles').select('*');\n}\n")],
  ['key-unknown', (d) => write(d, 'lib/zz-plant-key.ts',
    "import { refusal } from '@/lib/permissions/server';\nexport const r = (sb: any) => refusal(sb, 'insurance.policies.typo', 'edit');\n")],
  ['key-old', (d) => write(d, 'lib/zz-plant-old.ts',
    "import { refusal } from '@/lib/permissions/server';\nexport const r = (sb: any) => refusal(sb, 'insurance.reports');\n")],
  ['column-unassigned', (d) => write(d, 'scripts/sql/2026-12-31-zz-plant-column.sql',
    'alter table public.claims add column settlement_amount numeric;\n')],
  ['migration-no-rls', (d) => write(d, 'scripts/sql/2026-12-31-zz-plant-rls.sql',
    'create table public.zz_plant (id uuid primary key, note text);\n')],
  ['migration-policy-key', (d) => write(d, 'scripts/sql/2026-12-31-zz-plant-key.sql',
    'create table public.zz_plant (id uuid primary key);\nalter table public.zz_plant enable row level security;\n'
    + 'create policy zz_plant_read on public.zz_plant for select to authenticated using (true);\n')],
  ['migration-write-view', (d) => write(d, 'scripts/sql/2026-12-31-zz-plant-write.sql',
    'create table public.zz_plant (id uuid primary key);\nalter table public.zz_plant enable row level security;\n'
    + "create policy zz_plant_write on public.zz_plant for update to authenticated using (private.can('insurance.policies', 'view'));\n")],
  ['migration-no-scope', (d) => write(d, 'scripts/sql/2026-12-31-zz-plant-scope.sql',
    'create table public.zz_plant (id uuid primary key, property_id uuid);\nalter table public.zz_plant enable row level security;\n'
    + "create policy zz_plant_read on public.zz_plant for select to authenticated using (private.can('insurance.policies', 'view'));\n")],
  // The shape of 2026-12-08's public.seed_renewal_tasks(): owner's rights, never revoked.
  ['migration-definer-open', (d) => write(d, 'scripts/sql/2026-12-31-zz-plant-definer.sql',
    'create or replace function public.zz_plant() returns trigger\nlanguage plpgsql security definer set search_path = public as $$\n'
    + 'begin\n  return new;\nend;\n$$;\n')],
  // Revoked from public only: anon keeps Supabase's own grant in public.
  ['migration-definer-open', (d) => write(d, 'scripts/sql/2026-12-31-zz-plant-definer-half.sql',
    "create function zz_plant() returns int language sql security definer as $$ select 1 $$;\n"
    + 'revoke execute on function zz_plant() from public;\n')],
];

const clean = copy();
const base = run(clean);
if (base.status === 0) console.log('ok   the untouched copy passes');
else { failures++; console.log('FAIL the untouched copy should pass —', (base.stderr || base.stdout).slice(0, 600)); }
fs.rmSync(clean, { recursive: true, force: true });

for (const [rule, plant] of PLANTS) {
  const dir = copy();
  try {
    plant(dir);
    const r = run(dir);
    assert.notEqual(r.status, 0, 'the check passed with the plant in place');
    assert.match(r.stderr, new RegExp(`^${rule}: `, 'm'), `the failure doesn't name ${rule}:\n${r.stderr.slice(0, 600)}`);
    console.log(`ok   ${rule} fails on its plant`);
  } catch (e: any) { failures++; console.log(`FAIL ${rule} —`, e.message); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
