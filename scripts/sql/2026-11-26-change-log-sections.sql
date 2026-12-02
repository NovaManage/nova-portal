/*
 * The change log records every section, and each section's changes are read by section (owner, Nov 26
 * 2026). Step 2 of 3, after 2026-11-26-change-log-administration.sql.
 *
 * 1. A change's section comes from its table (private.change_log_section; lib/change-log.ts
 *    changeLogSection says the same and npm run test:permissions keeps them in step): payroll_* is
 *    Payroll, collections_* Collections, compliance_* Compliance; people, invitations, permissions and
 *    the module list are Administration; everything else (policies, renewals, claims, recommendations,
 *    the lists, properties and accounts) is Insurance.
 *
 * 2. Who reads a section's rows: View on its part of Administration › Change log AND a page of that
 *    section's own (private.sees_module; the change log itself doesn't count for Administration). As
 *    before, payroll rows also need every pay figure and the rate columns, and a claim's rows the adjuster's
 *    email and phone. New: a Collections case's rows also need Balances and ledger and Tenant identity,
 *    since they carry the balance at the NTQ, owed now, rent and what Rent Manager said. Anyone else who
 *    may see the section has those rows read for them on the server and the fields they lack shown as
 *    Hidden (app/changelog/page.tsx; lib/permissions/redact redactChangeRow, redactClaimChangeRow,
 *    redactCaseChangeRow). Proven below: nobody can read a row they couldn't before, and the only rows
 *    anyone stops reading are Administration's (people, invitations and sign-in times), for someone with
 *    no Administration page; each is named in a notice.
 *
 * 3. What Collections and Compliance record: the tables people edit. A table the morning reads rewrite in
 *    bulk is either left out or recorded only for what people change in it, by a trigger that keeps to
 *    the named columns (private.log_listed_changes):
 *      collections_cases        every change but the fields Rent Manager refreshes every morning (owed now,
 *                               rent, the tenant's name, unit, manager and property names, the audit and
 *                               checks, the sync state). Opening, steps and dates, holds, the docket,
 *                               stipulations and outcome are recorded, by a person or the morning job.
 *      collections_reviews      a person's decision: decision, wait until, the reason, the case it opened
 *                               (the monthly pull writes the list and its balances; not recorded).
 *      collections_alloc_groups a person's answer on a payment check: status and note (the scan isn't).
 *      collections_settings     every setting (but the time it was saved).
 *      collections_pm_contacts, collections_court_docs, collections_test_tenants: every change.
 *      collections_share_invites who was invited to the shared figures and when they were removed; not the
 *                               sign-in codes, attempts or each visit.
 *      compliance_settings      every setting but the AppWork template list the morning read refreshes.
 *      compliance_make_readies  a person's plan: priority, status, crew, note, units set aside, units added
 *                               by hand (the five-minute AppWork read adds and moves units; not recorded).
 *      compliance_mr_crews      every change.
 *      compliance_move_outs     a person's judgement on a move-out: the reason, its note, the inspection linked
 *                               by hand (the morning read rewrites every move-out; not recorded).
 *    Not recorded: what is itself a record of what happened, or comes from another system (case events,
 *    monthly pulls and previews, calls, Rent Manager and AppWork write logs, figures runs, mail log, sheet
 *    import rows, shared-figures sessions, AppWork work orders, inspections, make-ready cards and tasks,
 *    the read state and the daily reads).
 */
begin;

do $$ begin
  if not exists (select 1 from public.perm_catalog where key = 'admin.changelog.collections' and not derived) then
    raise exception 'Apply 2026-11-26-change-log-administration.sql first.';
  end if;
end $$;

-- 1. A change's section, by its table.
create or replace function private.change_log_section(t text) returns text
language sql immutable set search_path = public as $$
  select case
    when t like 'payroll\_%' then 'payroll'
    when t like 'collections\_%' then 'collections'
    when t like 'compliance\_%' then 'compliance'
    when t like 'perm\_%' or t in ('profiles', 'module_access', 'signup_invites', 'modules', 'job_assignments', 'property_links') then 'admin'
    else 'insurance'
  end;
$$;
-- The read rule calls it as the signed-in person, so they may run it (it only names a section).
revoke all on function private.change_log_section(text) from public, anon;
grant execute on function private.change_log_section(text) to authenticated, service_role;

-- 2. Who reads which rows. What each person could read before, by table, for the proof.
create temp table cl_seen (id uuid, phase text, counts jsonb) on commit drop;
create or replace function pg_temp.count_log(phase text) returns void language plpgsql as $c$
declare p record; j jsonb; me text := current_user;
begin
  for p in select id from public.profiles where active loop
    perform set_config('request.jwt.claims', json_build_object('sub', p.id, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    select coalesce(jsonb_object_agg(table_name, n), '{}') into j
      from (select table_name, count(*) as n from public.change_log group by table_name) x;
    perform set_config('role', me, true);
    perform set_config('request.jwt.claims', '', true);
    insert into cl_seen values (p.id, phase, j);
  end loop;
end $c$;
select pg_temp.count_log('before');

drop policy if exists change_log_read on public.change_log;
create policy change_log_read on public.change_log for select to authenticated using (
  case private.change_log_section(table_name)
    when 'payroll' then (select private.can('admin.changelog.payroll', 'view')) and (select private.sees_module('payroll'))
                        and (select private.sees_all_pay())
    when 'collections' then (select private.can('admin.changelog.collections', 'view')) and (select private.sees_module('collections'))
                        and (table_name <> 'collections_cases'
                             or ((select private.can('collections.cases.balances', 'view')) and (select private.can('collections.cases.identity', 'view'))))
    when 'compliance' then (select private.can('admin.changelog.compliance', 'view')) and (select private.sees_module('compliance'))
    when 'admin' then (select private.can('admin.changelog.admin', 'view')) and (select private.sees_module('admin', array['admin.changelog']))
    else (select private.can('admin.changelog.insurance', 'view')) and (select private.sees_module('insurance'))
         and (table_name <> all (array['claims', 'claim_communications'])
              or ((select private.can('insurance.claims.claims.adjuster_email', 'view')) and (select private.can('insurance.claims.claims.adjuster_phone', 'view'))))
  end);

-- 3. Recording what people change in a table that is also rewritten by a read from another system.
--    Trigger arguments: 'only' (just the named columns) or 'except' (all but them); then 'people' (only
--    when someone is signed in: the morning reads run as the server, with nobody signed in) or 'anyone';
--    then the columns. Writes what private.log_changes writes: a row per changed field, the whole row on
--    an insert or delete (just the named columns and the id, with 'only').
create or replace function private.log_listed_changes() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  mode text := tg_argv[0];
  who text := tg_argv[1];
  cols text[] := coalesce(tg_argv[2:], '{}');
  oldj jsonb; newj jsonb; snap jsonb; k text; raw text; rid uuid;
begin
  if mode not in ('only', 'except') or who not in ('people', 'anyone') then
    raise exception 'log_listed_changes on %: arguments are only|except, people|anyone, then columns', tg_table_name;
  end if;
  if who = 'people' and auth.uid() is null then return null; end if;
  if tg_op <> 'DELETE' then newj := to_jsonb(new); end if;
  if tg_op <> 'INSERT' then oldj := to_jsonb(old); end if;
  raw := coalesce(coalesce(newj, oldj)->>'id', coalesce(newj, oldj)->>'policy_id');
  rid := case when raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raw::uuid end;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(newj) loop
      continue when (mode = 'only' and k <> all (cols)) or (mode = 'except' and k = any (cols));
      if coalesce(oldj->>k, '') is distinct from coalesce(newj->>k, '') then
        insert into change_log (table_name, record_id, operation, field_name, old_value, new_value, changed_by)
        values (tg_table_name, rid, 'UPDATE', k, oldj->>k, newj->>k, auth.uid());
      end if;
    end loop;
    return null;
  end if;
  snap := coalesce(newj, oldj);
  if mode = 'only' then
    select coalesce(jsonb_object_agg(e.key, e.value), '{}') into snap from jsonb_each(snap) e where e.key = any (cols || array['id']);
  end if;
  insert into change_log (table_name, record_id, operation, row_snapshot, changed_by)
  values (tg_table_name, rid, tg_op, snap, auth.uid());
  return null;
end;
$$;
revoke all on function private.log_listed_changes() from public, anon, authenticated;

-- Collections.
drop trigger if exists collections_cases_log on public.collections_cases;
create trigger collections_cases_log after insert or update or delete on public.collections_cases
  for each row execute function private.log_listed_changes('except', 'anyone',
    'owed_now', 'rent', 'refreshed_at', 'audit', 'audit_at', 'audit_ok', 'checks', 'auto', 'rm_sync', 'calls_synced_at',
    'signed_ntq', 'updated_at', 'name', 'location_name', 'tenant_display_id', 'property_short', 'property_name', 'unit', 'manager_name');
drop trigger if exists collections_reviews_log on public.collections_reviews;
create trigger collections_reviews_log after update on public.collections_reviews
  for each row execute function private.log_listed_changes('only', 'people', 'decision', 'wait_until', 'decision_note', 'case_id');
drop trigger if exists collections_alloc_groups_log on public.collections_alloc_groups;
create trigger collections_alloc_groups_log after update on public.collections_alloc_groups
  for each row execute function private.log_listed_changes('only', 'people', 'status', 'note');
drop trigger if exists collections_settings_log on public.collections_settings;
create trigger collections_settings_log after insert or update or delete on public.collections_settings
  for each row execute function private.log_listed_changes('except', 'anyone', 'updated_at');
drop trigger if exists collections_pm_contacts_log on public.collections_pm_contacts;
create trigger collections_pm_contacts_log after insert or update or delete on public.collections_pm_contacts
  for each row execute function private.log_changes();
drop trigger if exists collections_court_docs_log on public.collections_court_docs;
create trigger collections_court_docs_log after insert or update or delete on public.collections_court_docs
  for each row execute function private.log_changes();
drop trigger if exists collections_test_tenants_log on public.collections_test_tenants;
create trigger collections_test_tenants_log after insert or update or delete on public.collections_test_tenants
  for each row execute function private.log_changes();
drop trigger if exists collections_share_invites_log on public.collections_share_invites;
create trigger collections_share_invites_log after insert or update or delete on public.collections_share_invites
  for each row execute function private.log_listed_changes('only', 'anyone', 'email', 'name', 'invited_by', 'invited_at', 'revoked_at', 'revoked_by');

-- Compliance.
drop trigger if exists compliance_settings_log on public.compliance_settings;
create trigger compliance_settings_log after insert or update or delete on public.compliance_settings
  for each row execute function private.log_listed_changes('except', 'anyone', 'aw_templates', 'updated_at', 'updated_by');
drop trigger if exists compliance_make_readies_log on public.compliance_make_readies;
create trigger compliance_make_readies_log after insert or update or delete on public.compliance_make_readies
  for each row execute function private.log_listed_changes('except', 'people', 'updated_at', 'updated_by');
drop trigger if exists compliance_mr_crews_log on public.compliance_mr_crews;
create trigger compliance_mr_crews_log after insert or update or delete on public.compliance_mr_crews
  for each row execute function private.log_changes();
drop trigger if exists compliance_move_outs_log on public.compliance_move_outs;
create trigger compliance_move_outs_log after update on public.compliance_move_outs
  for each row execute function private.log_listed_changes('only', 'people', 'reason_set', 'reason_note', 'inspection_id');

-- The proof: nobody reads a row they couldn't before, and the only rows anyone stops reading are
-- Administration's, for someone with no Administration page (named in a notice).
select pg_temp.count_log('after');
do $$
declare bad text; lost text;
begin
  select string_agg(p.full_name || ' ' || k || ' ' || coalesce(b.counts->>k, '0') || '→' || coalesce(a.counts->>k, '0'), '; ') into bad
    from cl_seen a join cl_seen b on b.id = a.id and b.phase = 'before' join public.profiles p on p.id = a.id
   cross join lateral (select jsonb_object_keys(a.counts || b.counts) as k) keys
   where a.phase = 'after'
     and (coalesce((a.counts->>k)::bigint, 0) > coalesce((b.counts->>k)::bigint, 0)
          or (coalesce((a.counts->>k)::bigint, 0) < coalesce((b.counts->>k)::bigint, 0) and private.change_log_section(k) <> 'admin'));
  if bad is not null then raise exception 'The change log''s read rules would change what people read outside Administration: %', left(bad, 3000); end if;
  select string_agg(distinct p.full_name, ', ') into lost
    from cl_seen a join cl_seen b on b.id = a.id and b.phase = 'before' join public.profiles p on p.id = a.id
   cross join lateral (select jsonb_object_keys(b.counts) as k) keys
   where a.phase = 'after' and coalesce((a.counts->>k)::bigint, 0) < (b.counts->>k)::bigint;
  if lost is not null then
    raise notice 'Administration changes (people, invitations, sign-in times) now need an Administration page; no longer shown to: %', lost;
  end if;
end $$;

commit;
