/**
 * Writes permissions part 2: every row level security rule moved from the old roles
 * (private.current_role_is / private.has_module) to private.can().
 *
 *   node --import ./scripts/alias.mjs --experimental-strip-types scripts/permissions-policies.mts \
 *     > scripts/sql/2026-11-16-permissions-enforce.sql
 *
 * For each table in the catalog, all of its current policies are dropped and replaced:
 *   read   = View on the table's area
 *   write  = Edit on the area
 * except where RULES below says otherwise. A write that is a high-stakes step of its
 * own (posting to Rent Manager, deleting a policy) needs that action instead, so a
 * person with Edit but not the action can't do it by calling the database directly.
 * A table with no policies today (only the service role touches it) keeps none.
 */
import { AREAS, ACTION_BY_KEY, AREA_BY_KEY } from '@/lib/permissions/catalog';

type Cmd = 'select' | 'insert' | 'update' | 'delete';
type Rule = Partial<Record<Cmd, string | null>>; // null = no policy: nobody signed in may

const V = (k: string) => { must(k); return `(select private.can('${k}', 'view'))`; };
const E = (k: string) => { must(k); return `(select private.can('${k}', 'edit'))`; };
const A = (k: string) => { must(k); return `(select private.can('${k}', 'allow'))`; };
function must(k: string) {
  if (!AREA_BY_KEY.has(k) && !ACTION_BY_KEY.has(k)) throw new Error(`Unknown permission ${k}`);
}

/** An action-gated write: the action, plus being able to see the area at all. */
const act = (area: string, action: string) => `(${V(area)} and ${A(action)})`;
const del = (area: string, action: string): Rule => ({ delete: act(area, action) });

/** Tables with no policy today: only the service role reads or writes them. */
const SERVICE_ONLY = new Set(['payroll_run_cache']);
/** Tables part 1 already secured with their own policies. */
const OWN_POLICIES = new Set(['perm_templates', 'perm_template_grants', 'perm_overrides', 'job_assignments', 'perm_audit']);

const RULES: Record<string, Rule> = {
  // Insurance: deletes that were admin-only (or admin-only on screen) are actions now.
  policies: del('insurance.policies', 'insurance.delete_policy'),
  policy_documents: del('insurance.policies', 'insurance.delete_document'),
  policy_notices: del('insurance.notices', 'insurance.delete_notice'),
  claims: del('insurance.claims', 'insurance.delete_claim'),
  claim_communications: del('insurance.claims', 'insurance.delete_claim'),
  recommendations: del('insurance.recommendations', 'insurance.delete_recommendation'),
  rec_events: del('insurance.recommendations', 'insurance.delete_recommendation'),
  rec_letters: del('insurance.recommendations', 'insurance.delete_recommendation'),
  renewal_cycles: del('insurance.renewals', 'insurance.delete_renewal'),
  // The activity log is never deleted; undo marks a row, it doesn't remove it.
  policy_actions: { delete: null },
  renewal_settings: { insert: null, delete: null,
    update: act('insurance.lists', 'insurance.renewal_settings') },
  notice_reminders_sent: { insert: act('insurance.notices', 'insurance.renewal_settings'),
    update: act('insurance.notices', 'insurance.renewal_settings'),
    delete: act('insurance.notices', 'insurance.renewal_settings') },
  renewal_runs: { insert: null, update: null, delete: null },

  // Payroll: Rent Manager, settings, the reviewer's answers and approvals are actions.
  payroll_runs: del('payroll.runs', 'payroll.delete_run'),
  payroll_rm_jobs: writesBy('payroll.runs', 'payroll.post_rm'),
  payroll_rm_postings: writesBy('payroll.runs', 'payroll.post_rm'),
  payroll_rm_gl_overrides: writesBy('payroll.runs', 'payroll.override_rm_gl'),
  payroll_approvals: writesBy('payroll.runs', 'payroll.send_for_approval'),
  payroll_rm_mappings: writesBy('payroll.setup', 'payroll.map_rm'),
  payroll_rm_location_checks: writesBy('payroll.setup', 'payroll.map_rm'),
  payroll_rm_discovery: writesBy('payroll.setup', 'payroll.map_rm'),
  payroll_settings: writesBy('payroll.setup', 'payroll.manage_settings'),
  payroll_employee_settings: writesBy('payroll.people', 'payroll.manage_settings'),
  payroll_ctsavings_roster: { ...writesBy('payroll.people', 'payroll.confirm_ctsavings'), delete: null },
  payroll_ctsavings_matches: writesBy('payroll.people', 'payroll.confirm_ctsavings'),
  payroll_exception_sends: writesBy('payroll.exceptions', 'payroll.send_for_review'),
  payroll_review_confirmations: writesBy('payroll.exceptions', 'payroll.answer_exceptions'),
  // Answers come from the reviewer; accepting them is someone else's. Either action writes.
  payroll_exception_reviews: anyOf('payroll.exceptions', ['payroll.answer_exceptions', 'payroll.accept_answers']),
  payroll_review_rows: anyOf('payroll.exceptions', ['payroll.answer_exceptions', 'payroll.accept_answers']),
  // Each person's own practice runs.
  payroll_run_demos: {
    select: `(profile_id = (select auth.uid()) and ${V('payroll.runs')})`,
    insert: `(profile_id = (select auth.uid()) and ${A('payroll.test_runs')})`,
    update: `(profile_id = (select auth.uid()) and ${A('payroll.test_runs')})`,
    delete: `(profile_id = (select auth.uid()) and ${A('payroll.test_runs')})`,
  },
  payroll_run_events: { update: null, delete: null },
  // Written only by the scheduled jobs (service role); people read them.
  payroll_notifications_sent: { insert: null, update: null, delete: null },
  payroll_employee_work_state: { insert: null, update: null, delete: null },
  // Just "when the data last changed": anyone who works payroll in any way.
  payroll_data_stamp: { select: `(${V('payroll.runs')} or ${V('payroll.exceptions')})`, insert: null, update: null, delete: null },
  // Who changed what: payroll rows to payroll people, the rest to insurance people.
  change_log: {
    select: `(case when table_name like 'payroll\\_%' then ${V('payroll.runs')} else ${V('insurance.policies')} end)`,
    insert: null, update: null, delete: null,
  },

  // Collections
  collections_rm_writes: {
    insert: act('collections.cases', 'collections.write_rm'), update: null,
    // Only the test tenant's writes may be cleared, so a test can be run again.
    delete: `(${act('collections.cases', 'collections.write_rm')} and exists (select 1 from collections_cases c where c.id = collections_rm_writes.case_id and c.is_test))`,
  },
  collections_sheet_import: writesBy('collections.review', 'collections.import_sheet'),
  collections_dashboard_runs: { insert: null, update: null, delete: null },
  collections_previews: { update: null },
  collections_mail_log: { insert: null, update: null, delete: null },

  // Compliance: the data reads are written by the scheduled job (service role).
  compliance_inspections: { insert: null, update: null, delete: null },
  compliance_work_orders: { insert: null, update: null, delete: null },
  compliance_tech_inspections: { insert: null, update: null, delete: null },
  compliance_runs: { insert: null, update: null, delete: null },
  compliance_move_outs: { insert: null, delete: null, update: act('compliance.move_outs', 'compliance.mark_move_out') },
  compliance_settings: { insert: null, delete: null },

  // Administration
  profiles: {
    // Your own row; everyone's if you manage people; colleagues' names if you work in any module.
    select: `(id = (select auth.uid()) or ${V('admin.people')} or (select private.works_in_a_module()))`,
    insert: E('admin.people'),
    // Your own name (the guard triggers stop role, access, email and template changes).
    update: `(id = (select auth.uid()) or ${E('admin.people')})`,
    delete: E('admin.people'),
  },
  module_access: { select: `(profile_id = (select auth.uid()) or ${V('admin.people')})` },
  signup_invites: writesBy('admin.people', 'admin.invite'),
  ai_settings: { select: 'true' },
  // A log: written by whoever makes an AI call, never changed.
  ai_usage: { insert: V('admin.ai'), update: null, delete: null },
};

function writesBy(area: string, action: string): Rule {
  const w = act(area, action);
  return { insert: w, update: w, delete: w };
}
function anyOf(area: string, actions: string[]): Rule {
  const w = `(${V(area)} and (${actions.map(A).join(' or ')}))`;
  return { insert: w, update: w, delete: w };
}

/** Tables outside the catalog's areas that still need moving over. */
const EXTRA: Record<string, Rule> = {
  // Which modules exist: everyone signed in needs the labels; only permission managers change them.
  modules: { select: 'true', insert: E('admin.permissions'), update: E('admin.permissions'), delete: E('admin.permissions') },
};

const out: string[] = [];
const p = (s = '') => out.push(s);

p('/*');
p(' * Permissions, part 2: the database enforces them.');
p(' * Generated by scripts/permissions-policies.mts. Do not edit by hand.');
p(' *');
p(' * Every rule that checked the old role and module switch now asks private.can().');
p(' * Read needs View on the area, write needs Edit, and high-stakes writes need their');
p(' * own action. The old roles stay on profiles for reference but no longer grant anything.');
p(' */');
p('begin;');
p();
p('-- Colleagues\' names show on records ("changed by"); anyone who works in a module sees them.');
p(`create or replace function private.works_in_a_module()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from perm_catalog c
                  where c.kind = 'area' and c.module <> 'admin' and c.key <> 'payroll.exceptions'
                    and private.can(c.key, 'view'));
$$;`);
p();
p(`create or replace function pg_temp.replace_policies(t text, sel text, ins text, upd text, dl text)
returns void language plpgsql as $$
declare pol record;
begin
  for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
    execute format('drop policy %I on public.%I', pol.policyname, t);
  end loop;
  execute format('alter table public.%I enable row level security', t);
  if sel is not null then execute format('create policy %I on public.%I for select to authenticated using (%s)', t || '_read', t, sel); end if;
  if ins is not null then execute format('create policy %I on public.%I for insert to authenticated with check (%s)', t || '_insert', t, ins); end if;
  if upd is not null then execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)', t || '_update', t, upd, upd); end if;
  if dl  is not null then execute format('create policy %I on public.%I for delete to authenticated using (%s)', t || '_delete', t, dl); end if;
end;
$$;`);
p(`-- Turns one row of the table below into its four policies.
create or replace function pg_temp.apply_rule(t text, area text, sel text, ins text, upd text, del text)
returns void language plpgsql as $$
declare
  std_v text := format('(select private.can(%L, ''view''))', area);
  std_e text := format('(select private.can(%L, ''edit''))', area);
  x text[] := array[sel, ins, upd, del];
  i int;
begin
  for i in 1..4 loop
    x[i] := case
      when x[i] = '' then case when i = 1 then std_v else std_e end
      when x[i] = '-' then null
      when x[i] like 'act:%' then format('(%s and (select private.can(%L, ''allow'')))', std_v, substr(x[i], 5))
      else x[i] end;
  end loop;
  perform pg_temp.replace_policies(t, x[1], x[2], x[3], x[4]);
end;
$$;`);
p();


const tables: Array<[string, Rule & { area?: string }]> = [];
for (const a of AREAS) for (const t of a.tables) {
  if (SERVICE_ONLY.has(t) || OWN_POLICIES.has(t)) continue;
  const r = RULES[t] ?? {};
  const pick = (c: Cmd, d: string) => (c in r ? (r[c] as string | null) : d);
  tables.push([t, {
    area: a.key,
    select: pick('select', V(a.key)), insert: pick('insert', E(a.key)),
    update: pick('update', E(a.key)), delete: pick('delete', E(a.key)),
  }]);
}
for (const [t, r] of Object.entries(EXTRA)) tables.push([t, r]);
for (const k of Object.keys(RULES)) {
  if (!tables.some(([t]) => t === k)) throw new Error(`RULES names ${k}, which is in no area`);
}

/* One row per table: its area, then read / insert / update / delete. In each slot
   '' = the area's standard rule (read needs View, writes need Edit), '-' = no policy
   (nobody signed in may), 'act:<action>' = View on the area plus that action, and
   anything else is the rule's SQL as written. */
const slot = (area: string | undefined, c: Cmd, v: string | null) => {
  if (v === null) return "'-'";
  if (area && v === (c === 'select' ? V(area) : E(area))) return "''";
  const m = area && v.match(/^\(\(select private\.can\('([\w.]+)', 'view'\)\) and \(select private\.can\('([\w.]+)', 'allow'\)\)\)$/);
  if (m && m[1] === area) return `'act:${m[2]}'`;
  return `$p$${v}$p$`;
};
p('select pg_temp.apply_rule(t, area, sel, ins, upd, del) from (values');
p(tables.map(([t, r]) => `('${t}', ${r.area ? `'${r.area}'` : 'null'}, ${slot(r.area, 'select', r.select ?? null)}, ${slot(r.area, 'insert', r.insert ?? null)}, ${slot(r.area, 'update', r.update ?? null)}, ${slot(r.area, 'delete', r.delete ?? null)})`).join(',\n'));
p(') as r(t, area, sel, ins, upd, del);');
p();

p('-- Files: policy documents and collections court documents follow their areas.');
for (const name of ['collections docs read', 'collections docs write', 'policy docs readable by signed-in staff',
  'policy docs updatable by editors', 'policy docs writable by editors',
  // The new names too, so the file can be run again (as on the test database) without failing.
  'policy docs read', 'policy docs insert', 'policy docs update', 'collections docs insert']) {
  p(`drop policy if exists "${name}" on storage.objects;`);
}
p(`create policy "policy docs read" on storage.objects for select to authenticated
  using (bucket_id = 'policy-documents' and ${V('insurance.policies')});`);
p(`create policy "policy docs insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'policy-documents' and ${E('insurance.policies')});`);
p(`create policy "policy docs update" on storage.objects for update to authenticated
  using (bucket_id = 'policy-documents' and ${E('insurance.policies')});`);
p(`create policy "collections docs read" on storage.objects for select to authenticated
  using (bucket_id = 'collections-docs' and ${V('collections.cases')});`);
p(`create policy "collections docs insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'collections-docs' and ${E('collections.cases')});`);
p();

p(`/* Closing or reopening a run is its own action, though it is an ordinary update of
   the run's status, so a policy can't tell it apart. A trigger can. */
create or replace function private.guard_run_close()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if new.status is distinct from old.status and (new.status = 'closed' or old.status = 'closed')
     and not private.can('payroll.close_run', 'allow') then
    raise exception 'You can''t close or reopen a run. Ask someone who can.';
  end if;
  return new;
end;
$$;
drop trigger if exists payroll_runs_guard_close on public.payroll_runs;
create trigger payroll_runs_guard_close before update on public.payroll_runs
  for each row execute function private.guard_run_close();`);
p();

p(`/* A new person starts from the template that matches the role on their invitation,
   with None for each module the invitation did not include. */
create or replace function private.profile_start_template()
returns trigger language plpgsql security definer set search_path = public as $$
declare inv record; m text;
begin
  if new.perm_template is not null then return new; end if;
  update profiles set perm_template = case new.role::text
      when 'admin' then 'administrator' when 'editor' then 'office_editor'
      when 'reviewer' then 'time_card_reviewer' else 'read_only' end
   where id = new.id;
  select modules into inv from signup_invites where lower(email) = lower(new.email)
   order by created_at desc limit 1;
  -- The time-card reviewer's template grants only the review; module switches don't apply.
  if new.role::text <> 'reviewer' then
  foreach m in array array['insurance', 'payroll', 'collections', 'compliance'] loop
    if inv.modules is null or not (m = any(inv.modules)) then
      insert into perm_overrides (profile_id, perm_key, level, note)
      select new.id, c.key, 'none', 'Not on the invitation' from perm_catalog c
       where c.module = m and c.kind in ('area', 'action')
      on conflict do nothing;
    end if;
  end loop;
  end if;
  insert into perm_audit (actor, profile_id, what, after, note)
  values (null, new.id, 'template', (select perm_template from profiles where id = new.id), 'Joined from an invitation');
  return new;
end;
$$;
drop trigger if exists profiles_start_template on public.profiles;
create trigger profiles_start_template after insert on public.profiles
  for each row execute function private.profile_start_template();`);
p();
p('commit;');
console.log(out.join('\n'));
