/*
 * Access test for pages and parts (owner, Nov 2026; docs/permissions-plan.md). Run on the TEST
 * project only, as postgres, in the SQL editor. Never run on live: it writes, inside one transaction
 * that is rolled back at the end, so nothing it adds or changes is ever kept.
 *
 * It signs in inside the database (role authenticated, a person's id in the JWT claims) and tries
 * to read and write. Two kinds of people:
 *   - the shared test logins, as they are (admin@, editor@ limited to one property, viewer@ without
 *     Pay and rates, reviewer@ with only the time-card reviewer switch) — read, never changed;
 *   - people made here for each of the owner's cases (page only, part limited, reviewer plus…),
 *     gone again with the rollback.
 *
 * Output: one row per person and check, expected vs actual; any row with ok = false is a failure.
 */
begin;

create temp table results (who text, check_name text, expected text, actual text, ok boolean) on commit drop;
grant all on results to authenticated, anon;

create or replace function pg_temp.as_user(email text) returns void language plpgsql as $$
declare uid uuid;
begin
  select id into uid from public.profiles where profiles.email = as_user.email;
  if uid is null then raise exception 'No test user %', email; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create or replace function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- A person made for this test: an invitation, the sign-up, then their role, own settings and switch.
create or replace function pg_temp.mk(p_email text, p_role text, p_own jsonb, p_reviewer boolean) returns void language plpgsql as $$
declare uid uuid := gen_random_uuid(); k text; v text;
begin
  insert into public.signup_invites (email, token) values (p_email, 'access-test-' || uid);
  insert into auth.users (id, email, aud, role) values (uid, p_email, 'authenticated', 'authenticated');
  update public.profiles set perm_template = p_role, time_card_reviewer = p_reviewer where id = uid;
  delete from public.perm_overrides where profile_id = uid;
  for k, v in select key, value from jsonb_each_text(p_own) loop
    insert into public.perm_overrides (profile_id, perm_key, level) values (uid, k, v);
  end loop;
end $$;

-- Can the current user read any row of t?
create or replace function pg_temp.reads(t text) returns text language plpgsql as $$
declare n int;
begin
  execute format('select count(*) from public.%I', t) into n;
  return case when n > 0 then 'yes' else 'no' end;
exception when insufficient_privilege then return 'no';
end $$;

-- Can the current user update (a no-op change to) a row of t? Rolled back either way.
create or replace function pg_temp.updates(t text, col text) returns text language plpgsql as $$
declare n int;
begin
  begin
    -- The row is found by its id, as the app writes: a table with hidden columns can't be read whole
    -- (2026-11-25-permissions-column-parts.sql), so its ctid isn't readable, but its id is.
    execute format('with u as (update public.%I set %I = %I where %s returning 1) select count(*) from u', t, col, col,
      case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'id')
           then format('id = (select id from public.%I limit 1)', t) else format('ctid = (select ctid from public.%I limit 1)', t) end) into n;
    raise exception 'rollback' using errcode = 'P0001';
  exception
    when sqlstate 'P0001' then return case when n > 0 then 'yes' else 'no' end;
    -- The row's own data check stopped it: the access rule had already let the update through.
    when check_violation then return 'yes';
    when insufficient_privilege or raise_exception then return 'no';
  end;
end $$;

-- Can the current user delete a row of t? Rolled back either way.
-- Sets a column to a value, by id, then rolls back: 'yes' if it took. For columns a person may
-- write but not read (a case's balance), where updates() can't copy the column onto itself.
create or replace function pg_temp.sets(t text, col text, val text) returns text language plpgsql as $$
declare n int;
begin
  begin
    execute format('with u as (update public.%I set %I = %L where id = (select id from public.%I limit 1) returning 1) select count(*) from u',
                   t, col, val, t) into n;
    raise exception 'rollback' using errcode = 'P0001';
  exception
    when sqlstate 'P0001' then return case when n > 0 then 'yes' else 'no' end;
    when insufficient_privilege or raise_exception then return 'no';
  end;
end $$;

create or replace function pg_temp.deletes(t text) returns text language plpgsql as $$
declare n int;
begin
  begin
    execute format('with d as (delete from public.%I where ctid = (select ctid from public.%I limit 1) returning 1) select count(*) from d', t, t) into n;
    raise exception 'rollback' using errcode = 'P0001';
  exception
    when sqlstate 'P0001' then return case when n > 0 then 'yes' else 'no' end;
    when foreign_key_violation then return 'yes';
    when insufficient_privilege or raise_exception then return 'no';
  end;
end $$;

-- What the database's own rule says (private.can): the same check every policy and server action asks.
create or replace function pg_temp.may(k text, need text) returns text language sql as $$
  select case when private.can(k, need) then 'yes' else 'no' end;
$$;

create or replace function pg_temp.expect(who text, name text, expected text, actual text) returns void language sql as $$
  insert into results values (who, name, expected, actual, expected = actual);
$$;

-- Every helper a signed-in or signed-out session calls, named: since functions are no longer callable by
-- everyone by default (2026-12-17-functions-closed-to-signed-out-by-default.sql), an unnamed one is refused,
-- and as_postgres is how each block hands back (Dec 1 2026, the access test stopped at the first anon block).
grant execute on function pg_temp.reads(text), pg_temp.updates(text, text), pg_temp.deletes(text), pg_temp.may(text, text),
  pg_temp.expect(text, text, text, text), pg_temp.as_user(text), pg_temp.as_postgres(), pg_temp.sets(text, text, text) to authenticated, anon;

/* ------------------------------------------------------------- the shared logins (read only) */
do $$
declare
  -- who, then expected: pay runs read, pay runs update, run types change, collections read,
  -- collections update, move-outs mark, collections setup change, pay snapshots read, permissions edit
  cases text[][] := array[
    array['admin@test.novaportal.invalid',    'yes','yes','yes','yes','yes','yes','yes','yes','yes'],
    array['viewer@test.novaportal.invalid',   'yes','no', 'no', 'yes','no', 'no', 'no', 'no', 'no'],
    array['reviewer@test.novaportal.invalid', 'no', 'no', 'no', 'no', 'no', 'no', 'no', 'no', 'no']
  ];
  c text[];
begin
  foreach c slice 1 in array cases loop
    perform pg_temp.as_user(c[1]);
    perform pg_temp.expect(c[1], 'pay runs: read',             c[2],  pg_temp.reads('payroll_runs'));
    perform pg_temp.expect(c[1], 'pay runs: update',      c[3],  pg_temp.updates('payroll_runs', 'status'));
    perform pg_temp.expect(c[1], 'run types: change',          c[4],  pg_temp.updates('payroll_run_types', 'label'));
    perform pg_temp.expect(c[1], 'collections: read',          c[5],  pg_temp.reads('collections_cases'));
    perform pg_temp.expect(c[1], 'collections: update',        c[6],  pg_temp.updates('collections_cases', 'name'));
    perform pg_temp.expect(c[1], 'move-outs: mark',            c[7],  pg_temp.updates('compliance_move_outs', 'reason_note'));
    perform pg_temp.expect(c[1], 'collections setup: change',  c[8],  pg_temp.updates('collections_settings', 'review_day'));
    perform pg_temp.expect(c[1], 'pay snapshots: read',        c[9],  pg_temp.reads('payroll_fc_snapshots'));
    perform pg_temp.expect(c[1], 'permissions: change a role', c[10], pg_temp.updates('perm_template_grants', 'level'));
    -- Retired with its permission (owner, answer 5): nobody reads the carrier logins now, the data is kept.
    perform pg_temp.expect(c[1], 'carrier logins: read',       'no',  pg_temp.reads('portal_credentials'));
    -- Only Pay and rates reads typed payroll notes.
    perform pg_temp.expect(c[1], 'payroll period notes: read', case when c[1] like 'admin@%' then 'yes' else 'no' end,
                                                                     pg_temp.reads('payroll_period_notes'));
    perform pg_temp.expect(c[1], 'payroll periods: read',      case when c[1] like 'reviewer@%' then 'no' else 'yes' end,
                                                                     pg_temp.reads('payroll_periods'));
    perform pg_temp.as_postgres();
  end loop;
end $$;

-- The limited office editor: the property limit still caps what covers every property.
do $$
begin
  perform pg_temp.as_user('editor@test.novaportal.invalid');
  perform pg_temp.expect('editor@', 'limited: post to Rent Manager', 'no',  pg_temp.may('payroll.post_rm', 'allow'));
  perform pg_temp.expect('editor@', 'limited: Payroll setup',        'no',  pg_temp.may('payroll.setup', 'view'));
  perform pg_temp.expect('editor@', 'limited: change a run',         'no',  pg_temp.may('payroll.runs', 'edit'));
  perform pg_temp.expect('editor@', 'limited: their run part',       'yes', pg_temp.may('payroll.runs', 'view'));
  perform pg_temp.expect('editor@', 'limited: notices of theirs',    'yes', pg_temp.may('insurance.policies.notices', 'edit'));
  perform pg_temp.expect('editor@', 'limited: Lists settings',       'no',  pg_temp.may('insurance.lists', 'edit'));
  perform pg_temp.expect('editor@', 'limited: run time-card review', 'no',  pg_temp.may('payroll.exceptions', 'view'));
  perform pg_temp.as_postgres();
end $$;

/* --------------------------------------------- people made for the owner's cases (rolled back) */
select pg_temp.mk('t-cases-only@test.novaportal.invalid', 'no_access', '{"collections.cases": "view"}', false);
select pg_temp.mk('t-cases-no-balance@test.novaportal.invalid', 'no_access',
  '{"collections.cases": "edit", "collections.cases.balances": "view"}', false);
select pg_temp.mk('t-cases-balance@test.novaportal.invalid', 'no_access', '{"collections.cases": "edit"}', false);
select pg_temp.mk('t-tech-only@test.novaportal.invalid', 'no_access', '{"compliance.technicians": "view"}', false);
select pg_temp.mk('t-no-billing@test.novaportal.invalid', 'no_access',
  '{"payroll.runs": "view", "payroll.runs.billing": "none", "sensitive.pay": "allow"}', false);
select pg_temp.mk('t-no-posting@test.novaportal.invalid', 'no_access', '{"payroll.runs": "edit", "sensitive.pay": "allow"}', false);
select pg_temp.mk('t-posting@test.novaportal.invalid', 'no_access',
  '{"payroll.runs": "edit", "payroll.post_rm": "allow", "sensitive.pay": "allow"}', false);
select pg_temp.mk('t-view-posting@test.novaportal.invalid', 'no_access',
  '{"payroll.runs": "view", "payroll.post_rm": "allow"}', false);
select pg_temp.mk('t-no-ntq@test.novaportal.invalid', 'no_access',
  '{"collections.cases": "edit", "collections.send_email": "none", "collections.send_attorney": "allow"}', false);
-- Like Carmen on live: Office editor, Collections only (owner, Nov 18: keeps Start a test case, nothing else changes).
select pg_temp.mk('t-carmen@test.novaportal.invalid', 'office_editor', '{"insurance.overview": "none", "insurance.policies": "none",
  "insurance.renewals": "none", "insurance.claims": "none", "insurance.recommendations": "none", "insurance.analytics": "none",
  "insurance.lists": "none", "admin.changelog": "none", "payroll.overview": "none", "payroll.runs": "none", "payroll.insights": "none",
  "payroll.people": "none", "payroll.setup": "none", "compliance.today": "none", "compliance.move_outs": "none",
  "compliance.technicians": "none", "compliance.settings": "none"}', false);
select pg_temp.mk('t-reviewer-only@test.novaportal.invalid', 'no_access', '{}', true);
select pg_temp.mk('t-reviewer-viewer@test.novaportal.invalid', 'no_access',
  '{"payroll.overview": "view", "payroll.runs": "view", "payroll.insights": "view", "payroll.people": "view", "payroll.setup": "view", "sensitive.pay": "none"}', true);
select pg_temp.mk('t-reviewer-admin@test.novaportal.invalid', 'administrator', '{}', true);
select pg_temp.mk('t-reviewer-off@test.novaportal.invalid', 'no_access',
  '{"payroll.overview": "view", "payroll.runs": "view", "payroll.insights": "view", "payroll.people": "view", "payroll.setup": "view", "sensitive.pay": "none"}', false);

do $$
declare w text := 't-cases-only@';
begin
  -- A page works fully without its settings page or the other pages it reads from (rule 2).
  perform pg_temp.as_user('t-cases-only@test.novaportal.invalid');
  perform pg_temp.expect(w, 'cases: read',                         'yes', pg_temp.reads('collections_cases'));
  perform pg_temp.expect(w, 'collections settings: read',          'yes', pg_temp.reads('collections_settings'));
  perform pg_temp.expect(w, 'PM contacts: read',                   'yes', pg_temp.reads('collections_pm_contacts'));
  perform pg_temp.expect(w, 'review rows (the PM''s do-not-NTQ): read', 'yes', pg_temp.reads('collections_reviews'));
  perform pg_temp.expect(w, 'collections settings: change',        'no',  pg_temp.updates('collections_settings', 'review_day'));
  perform pg_temp.expect(w, 'cases: change',                       'no',  pg_temp.updates('collections_cases', 'name'));
  perform pg_temp.expect(w, 'tenant identity (off unless on)',     'no',  pg_temp.may('collections.cases.identity', 'view'));
  perform pg_temp.expect(w, 'monthly review page',                 'no',  pg_temp.may('collections.review', 'view'));
  perform pg_temp.as_postgres();

  -- A case's balance is written only with Edit on Balances and ledger, or by the server from Rent
  -- Manager (2026-11-20-collections-balance-writes.sql). Balances and ledger follows Cases unless lowered.
  w := 't-cases-no-balance@';
  perform pg_temp.as_user('t-cases-no-balance@test.novaportal.invalid');
  perform pg_temp.expect(w, 'cases: change a step',                'yes', pg_temp.updates('collections_cases', 'name'));
  perform pg_temp.expect(w, 'case balance at the NTQ: change',     'no',  pg_temp.sets('collections_cases', 'balance_at_ntq', '1.23'));
  perform pg_temp.expect(w, 'case owed now: change',               'no',  pg_temp.sets('collections_cases', 'owed_now', '1.23'));
  perform pg_temp.expect(w, 'case rent: change',                   'no',  pg_temp.sets('collections_cases', 'rent', '1.23'));
  perform pg_temp.as_postgres();
  w := 't-cases-balance@';
  perform pg_temp.as_user('t-cases-balance@test.novaportal.invalid');
  perform pg_temp.expect(w, 'case owed now: change (follows Cases)', 'yes', pg_temp.sets('collections_cases', 'owed_now', '1.23'));
  perform pg_temp.as_postgres();
  perform pg_temp.expect('server', 'case owed now: change',        'yes', pg_temp.sets('collections_cases', 'owed_now', '1.23'));

  w := 't-tech-only@';
  perform pg_temp.as_user('t-tech-only@test.novaportal.invalid');
  perform pg_temp.expect(w, 'work orders: read',                   'yes', pg_temp.reads('compliance_work_orders'));
  perform pg_temp.expect(w, 'compliance settings (excluded list): read', 'yes', pg_temp.reads('compliance_settings'));
  perform pg_temp.expect(w, 'last reads: read',                    'yes', pg_temp.reads('compliance_runs'));
  perform pg_temp.expect(w, 'compliance settings: change',         'no',  pg_temp.updates('compliance_settings', 'min_to_rank'));
  perform pg_temp.expect(w, 'move-outs: read',                     'no',  pg_temp.reads('compliance_move_outs'));
  perform pg_temp.as_postgres();

  -- A part set to None is hidden in the data.
  w := 't-no-billing@';
  perform pg_temp.as_user('t-no-billing@test.novaportal.invalid');
  perform pg_temp.expect(w, 'runs: read',                          'yes', pg_temp.reads('payroll_runs'));
  perform pg_temp.expect(w, 'postings (Billing None): read',       'no',  pg_temp.reads('payroll_rm_postings'));
  perform pg_temp.expect(w, 'run types the run reads: read',       'yes', pg_temp.reads('payroll_run_types'));
  perform pg_temp.expect(w, 'billing part',                        'no',  pg_temp.may('payroll.runs.billing', 'view'));
  perform pg_temp.as_postgres();

  -- An outside write is blocked when its action is Not allowed, and needs Edit even when allowed.
  perform pg_temp.as_user('t-no-posting@test.novaportal.invalid');
  perform pg_temp.expect('t-no-posting@', 'post to Rent Manager (not allowed)', 'no', pg_temp.may('payroll.post_rm', 'allow'));
  perform pg_temp.expect('t-no-posting@', 'a posting: write',      'no',  pg_temp.updates('payroll_rm_postings', 'status'));
  perform pg_temp.as_postgres();
  perform pg_temp.as_user('t-posting@test.novaportal.invalid');
  perform pg_temp.expect('t-posting@', 'post to Rent Manager (allowed, Edit)', 'yes', pg_temp.may('payroll.post_rm', 'allow'));
  perform pg_temp.as_postgres();
  perform pg_temp.as_user('t-view-posting@test.novaportal.invalid');
  perform pg_temp.expect('t-view-posting@', 'post to Rent Manager with only View', 'no', pg_temp.may('payroll.post_rm', 'allow'));
  perform pg_temp.as_postgres();
  perform pg_temp.as_user('t-no-ntq@test.novaportal.invalid');
  perform pg_temp.expect('t-no-ntq@', 'issue a NTQ (not allowed)', 'no', pg_temp.may('collections.write_rm', 'allow'));
  perform pg_temp.expect('t-no-ntq@', 'send email (turned off)',   'no', pg_temp.may('collections.send_email', 'allow'));
  perform pg_temp.expect('t-no-ntq@', 'send to the attorney',      'yes', pg_temp.may('collections.send_attorney', 'allow'));
  perform pg_temp.as_postgres();

  -- An Office editor (Collections): Start a test case, and still no setting she can change.
  perform pg_temp.as_user('t-carmen@test.novaportal.invalid');
  perform pg_temp.expect('t-carmen@', 'start a test case',            'yes', pg_temp.may('collections.setup_test_case', 'allow'));
  perform pg_temp.expect('t-carmen@', 'Testing part',                 'yes', pg_temp.may('collections.settings.testing', 'edit'));
  perform pg_temp.expect('t-carmen@', 'Automation section: change',   'no',  pg_temp.may('collections.settings.automation', 'edit'));
  perform pg_temp.expect('t-carmen@', 'settings row: change',         'no',  pg_temp.updates('collections_settings', 'automation_on'));
  perform pg_temp.expect('t-carmen@', 'settings row: read',           'yes', pg_temp.reads('collections_settings'));
  perform pg_temp.as_postgres();

  -- The time-card reviewer switch grants nothing on any table.
  w := 't-reviewer-only@';
  perform pg_temp.as_user('t-reviewer-only@test.novaportal.invalid');
  perform pg_temp.expect(w, 'exception answers: read',             'no',  pg_temp.reads('payroll_exception_reviews'));
  perform pg_temp.expect(w, 'sign-off rows: read',                 'no',  pg_temp.reads('payroll_review_rows'));
  perform pg_temp.expect(w, 'pay periods: read',                   'no',  pg_temp.reads('payroll_periods'));
  perform pg_temp.expect(w, 'pay runs: read',                      'no',  pg_temp.reads('payroll_runs'));
  perform pg_temp.as_postgres();

  -- Reviewer plus Payroll View without pay: Payroll as for anyone, no pay anywhere.
  w := 't-reviewer-viewer@';
  perform pg_temp.as_user('t-reviewer-viewer@test.novaportal.invalid');
  perform pg_temp.expect(w, 'pay runs: read',                      'yes', pg_temp.reads('payroll_runs'));
  perform pg_temp.expect(w, 'pay snapshots: read',                 'no',  pg_temp.reads('payroll_fc_snapshots'));
  perform pg_temp.expect(w, 'typed period notes: read',            'no',  pg_temp.reads('payroll_period_notes'));
  perform pg_temp.expect(w, 'pay and rates',                       'no',  pg_temp.may('sensitive.pay', 'allow'));
  perform pg_temp.as_postgres();

  -- Reviewer plus full Payroll with pay: pay on Payroll; the review pages show reviewerView whatever (code).
  w := 't-reviewer-admin@';
  perform pg_temp.as_user('t-reviewer-admin@test.novaportal.invalid');
  perform pg_temp.expect(w, 'pay snapshots: read',                 'yes', pg_temp.reads('payroll_fc_snapshots'));
  perform pg_temp.expect(w, 'pay and rates',                       'yes', pg_temp.may('sensitive.pay', 'allow'));
  perform pg_temp.as_postgres();

  -- Turning the reviewer off leaves the rest unchanged: the same person without the switch reads the same.
  w := 't-reviewer-off@';
  perform pg_temp.as_user('t-reviewer-off@test.novaportal.invalid');
  perform pg_temp.expect(w, 'pay runs: read (as with the switch)', 'yes', pg_temp.reads('payroll_runs'));
  perform pg_temp.expect(w, 'pay snapshots: read (as with the switch)', 'no', pg_temp.reads('payroll_fc_snapshots'));
  perform pg_temp.as_postgres();
end $$;

-- my_permissions says the switch and the limit, nothing grants the switch but the switch.
do $$
declare got text;
begin
  perform pg_temp.as_user('t-reviewer-only@test.novaportal.invalid');
  select level into got from public.my_permissions() where key = 'time_card_reviewer';
  perform pg_temp.as_postgres();
  perform pg_temp.expect('t-reviewer-only@', 'my_permissions: reviewer switch', 'allow', got);
  perform pg_temp.as_user('editor@test.novaportal.invalid');
  select level into got from public.my_permissions() where key = 'property_limited';
  perform pg_temp.as_postgres();
  perform pg_temp.expect('editor@', 'my_permissions: limited', 'allow', got);
  perform pg_temp.as_user('editor@test.novaportal.invalid');
  begin
    update public.profiles set time_card_reviewer = true where id = auth.uid();
    got := 'yes';
  exception when others then got := 'no';
  end;
  perform pg_temp.as_postgres();
  perform pg_temp.expect('editor@', 'self: turn on the reviewer switch', 'no', got);
end $$;

-- A part can't be set above its page; an older key can't be set at all.
do $$
declare got text; target uuid;
begin
  select id into target from public.profiles where email = 't-no-billing@test.novaportal.invalid';
  perform pg_temp.as_user('admin@test.novaportal.invalid');
  begin
    perform public.apply_access_changes(target, null, '{"payroll.runs.billing": "edit"}'::jsonb);
    got := 'yes';
  exception when others then got := 'no';
  end;
  perform pg_temp.expect('admin@', 'set a part above its page', 'no', got);
  begin
    perform public.apply_access_changes(target, null, '{"payroll.exceptions": "view"}'::jsonb);
    got := 'yes';
  exception when others then got := 'no';
  end;
  perform pg_temp.expect('admin@', 'set an older key', 'no', got);
  -- The change log's old key (moved to Administration, Nov 26 2026) is worked out, never set.
  begin
    perform public.apply_access_changes(target, null, '{"insurance.changelog": "view"}'::jsonb);
    got := 'yes';
  exception when others then got := 'no';
  end;
  perform pg_temp.expect('admin@', 'set the moved change log key', 'no', got);
  perform pg_temp.as_postgres();
end $$;

-- Nobody can make themselves an administrator, or remove their own right to manage permissions.
do $$
declare got text;
begin
  perform pg_temp.as_user('editor@test.novaportal.invalid');
  begin
    update public.profiles set perm_template = 'administrator' where id = auth.uid();
    got := 'yes';
  exception when others then got := 'no';
  end;
  perform pg_temp.as_postgres();
  perform pg_temp.expect('editor@', 'self: become administrator', 'no', got);
  perform pg_temp.as_user('admin@test.novaportal.invalid');
  begin
    insert into public.perm_overrides (profile_id, perm_key, level) values (auth.uid(), 'admin.permissions', 'none');
    got := 'yes';
  exception when others then got := 'no';
  end;
  perform pg_temp.as_postgres();
  perform pg_temp.expect('admin@', 'self: remove own permission management', 'no', got);
end $$;

-- One key at a time agrees with the whole set, for everyone (2026-11-25-permissions-one-key.sql).
do $$
declare n int;
begin
  select count(*) into n from public.profiles p cross join lateral private.perm_levels_new(p.id, true) l
   where l.level <> private.perm_level_one(p.id, l.key, true);
  perform pg_temp.expect('everyone', 'one key at a time = the whole set', '0', n::text);
end $$;

/* ------------------------------------------- the change log, by section (owner, Nov 26 2026) */
-- One row per section, written here (rolled back), then read as people with one section each.
insert into public.change_log (table_name, operation, field_name, old_value, new_value) values
  ('policies', 'UPDATE', 'notes', 'a', 'b'), ('payroll_runs', 'UPDATE', 'status', 'open', 'closed'),
  ('collections_settings', 'UPDATE', 'review_day', '1', '2'), ('collections_cases', 'UPDATE', 'balance_at_ntq', '100', '200'),
  ('compliance_settings', 'UPDATE', 'open_limit', '5', '6'), ('profiles', 'UPDATE', 'full_name', 'A', 'B'),
  ('claims', 'UPDATE', 'adjuster_email', 'a@x.com', 'b@x.com');
create or replace function pg_temp.reads_log(t text) returns text language sql as $$
  select case when exists (select 1 from public.change_log where table_name = t) then 'yes' else 'no' end;
$$;
grant execute on function pg_temp.reads_log(text) to authenticated;
select pg_temp.mk('t-cl-insurance@test.novaportal.invalid', 'no_access', '{"insurance.policies": "view", "admin.changelog": "view"}', false);
select pg_temp.mk('t-cl-nopage@test.novaportal.invalid', 'no_access', '{"admin.changelog": "view"}', false);
select pg_temp.mk('t-cl-cases@test.novaportal.invalid', 'no_access', '{"collections.cases": "view", "admin.changelog": "view"}', false);
select pg_temp.mk('t-cl-cases-all@test.novaportal.invalid', 'no_access',
  '{"collections.cases": "view", "collections.cases.identity": "view", "admin.changelog": "view"}', false);
select pg_temp.mk('t-cl-cases-off@test.novaportal.invalid', 'no_access',
  '{"collections.cases": "view", "admin.changelog": "view", "admin.changelog.collections": "none"}', false);
select pg_temp.mk('t-cl-compliance@test.novaportal.invalid', 'no_access', '{"compliance.make_ready": "view", "admin.changelog": "view"}', false);
select pg_temp.mk('t-cl-pay@test.novaportal.invalid', 'no_access', '{"payroll.runs": "view", "sensitive.pay": "allow", "admin.changelog": "view"}', false);
select pg_temp.mk('t-cl-nopay@test.novaportal.invalid', 'no_access', '{"payroll.runs": "view", "admin.changelog": "view"}', false);
select pg_temp.mk('t-cl-people@test.novaportal.invalid', 'no_access', '{"admin.people": "view", "admin.changelog": "view"}', false);
select pg_temp.mk('t-cl-people-off@test.novaportal.invalid', 'no_access',
  '{"admin.people": "view", "admin.changelog": "view", "admin.changelog.admin": "none"}', false);
do $$
declare
  -- who, then expected: policies, payroll runs, collections settings, a case, compliance settings, a person, a claim
  cases text[][] := array[
    array['t-cl-insurance@',  'yes', 'no',  'no',  'no',  'no',  'no',  'no'],   -- a claim needs the adjuster's fields: Claims
    array['t-cl-nopage@',     'no',  'no',  'no',  'no',  'no',  'no',  'no'],   -- the change log alone opens no section
    array['t-cl-cases@',      'no',  'no',  'yes', 'no',  'no',  'no',  'no'],   -- a case needs Tenant identity too (off by default)
    array['t-cl-cases-all@',  'no',  'no',  'yes', 'yes', 'no',  'no',  'no'],
    array['t-cl-cases-off@',  'no',  'no',  'no',  'no',  'no',  'no',  'no'],   -- Collections changes at None
    array['t-cl-compliance@', 'no',  'no',  'no',  'no',  'yes', 'no',  'no'],
    array['t-cl-pay@',        'no',  'yes', 'no',  'no',  'no',  'no',  'no'],
    array['t-cl-nopay@',      'no',  'no',  'no',  'no',  'no',  'no',  'no'],   -- payroll rows need every pay figure
    array['t-cl-people@',     'no',  'no',  'no',  'no',  'no',  'yes', 'no'],
    array['t-cl-people-off@', 'no',  'no',  'no',  'no',  'no',  'no',  'no']
  ];
  c text[];
begin
  foreach c slice 1 in array cases loop
    perform pg_temp.as_user(replace(c[1], '@', '@test.novaportal.invalid'));
    perform pg_temp.expect(c[1], 'change log: an Insurance row',       c[2], pg_temp.reads_log('policies'));
    perform pg_temp.expect(c[1], 'change log: a Payroll row',          c[3], pg_temp.reads_log('payroll_runs'));
    perform pg_temp.expect(c[1], 'change log: a Collections setting',  c[4], pg_temp.reads_log('collections_settings'));
    perform pg_temp.expect(c[1], 'change log: a case (hidden columns)', c[5], pg_temp.reads_log('collections_cases'));
    perform pg_temp.expect(c[1], 'change log: a Compliance setting',   c[6], pg_temp.reads_log('compliance_settings'));
    perform pg_temp.expect(c[1], 'change log: a person',               c[7], pg_temp.reads_log('profiles'));
    perform pg_temp.expect(c[1], 'change log: a claim',                c[8], pg_temp.reads_log('claims'));
    perform pg_temp.expect(c[1], 'change log: delete a row',           'no', pg_temp.deletes('change_log'));
    perform pg_temp.as_postgres();
  end loop;
end $$;

-- What is recorded: a person's edits on a table the morning reads rewrite, never the reads themselves.
do $$
declare mo record; rv uuid; before_n int; mark bigint;
begin
  select location_id, lease_id into mo from public.compliance_move_outs limit 1;
  select id into rv from public.collections_reviews limit 1;
  -- The morning read (the server, nobody signed in) rewrites a move-out: nothing recorded.
  select count(*) into before_n from public.change_log where table_name = 'compliance_move_outs';
  update public.compliance_move_outs set pulled_at = now(), reason_note = 'read' where location_id = mo.location_id and lease_id = mo.lease_id;
  perform pg_temp.expect('server', 'recorded: a morning read of a move-out', '0',
    ((select count(*) from public.change_log where table_name = 'compliance_move_outs') - before_n)::text);
  -- A person sets the reason and a review decision: recorded, field by field, the read's columns left out.
  select max(id) into mark from public.change_log;
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where email = 'admin@test.novaportal.invalid'),
    'role', 'authenticated')::text, true);
  update public.compliance_move_outs set pulled_at = now(), reason_note = 'person' where location_id = mo.location_id and lease_id = mo.lease_id;
  update public.collections_reviews set decision_note = 'person', balance = coalesce(balance, 0) + 1 where id = rv;
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.expect('person', 'recorded: a move-out reason', 'reason_note',
    (select string_agg(field_name, ',' order by field_name) from public.change_log where table_name = 'compliance_move_outs' and id > mark));
  perform pg_temp.expect('person', 'recorded: a review decision, not its balance', 'decision_note',
    (select string_agg(field_name, ',' order by field_name) from public.change_log where table_name = 'collections_reviews' and id > mark));
  -- A case: the steps are recorded, what Rent Manager refreshes is not.
  select max(id) into mark from public.change_log;
  update public.collections_cases set owed_now = coalesce(owed_now, 0) + 1, docket_no = coalesce(docket_no, '') || 'T'
   where id = (select id from public.collections_cases limit 1);
  perform pg_temp.expect('server', 'recorded: a case step, not the refreshed balance', 'docket_no',
    (select string_agg(field_name, ',' order by field_name) from public.change_log where table_name = 'collections_cases' and id > mark));
end $$;

-- The nightly cleanup: deletes only what is older than the months kept; nobody signed in may run it.
do $$
declare res jsonb;
begin
  insert into public.change_log (table_name, operation, changed_at) values
    ('policies', 'INSERT', now() - make_interval(months => public.change_log_kept_months(), days => 1)),
    ('policies', 'INSERT', now() - make_interval(months => public.change_log_kept_months(), days => -1));
  res := private.prune_logs();
  perform pg_temp.expect('cleanup', 'deletes rows older than the months kept', '0',
    (select count(*) from public.change_log where changed_at < now() - make_interval(months => public.change_log_kept_months()))::text);
  perform pg_temp.expect('cleanup', 'keeps rows inside them', 'yes',
    case when exists (select 1 from public.change_log where changed_at > now() - make_interval(months => public.change_log_kept_months())
                                                        and changed_at < now() - make_interval(months => public.change_log_kept_months() - 1)) then 'yes' else 'no' end);
  perform pg_temp.expect('cleanup', 'months kept', '12', public.change_log_kept_months()::text);
  perform pg_temp.as_user('admin@test.novaportal.invalid');
  begin
    perform private.prune_logs();
    perform pg_temp.expect('admin@', 'cleanup: run it signed in', 'no', 'yes');
  exception when insufficient_privilege then
    perform pg_temp.expect('admin@', 'cleanup: run it signed in', 'no', 'no');
  end;
  perform pg_temp.as_postgres();
end $$;

-- Insurance files by folder (security fix, Dec 15 2026; 2027-01-26-insurance-claim-files-storage.sql): a claim's
-- files follow Claims, a recommendation's follow Recommendations, everything else keeps the policy files' rule.
-- Before, Renewals or Recommendations › Letters read every claim's files, and Claims alone could not.
select pg_temp.mk('t-ins-claims@test.novaportal.invalid', 'no_access', '{"insurance.claims": "edit"}', false);
select pg_temp.mk('t-ins-renewals@test.novaportal.invalid', 'no_access', '{"insurance.renewals": "view"}', false);
select pg_temp.mk('t-ins-recs@test.novaportal.invalid', 'no_access', '{"insurance.recommendations": "edit"}', false);
insert into storage.objects (bucket_id, name) values
  ('policy-documents', 'claims/access-test/claim.pdf'),
  ('policy-documents', 'recs/access-test/rec.pdf'),
  ('policy-documents', 'access-test/policy.pdf');

create or replace function pg_temp.sees_file(p text) returns text language sql as $$
  select case when exists (select 1 from storage.objects where bucket_id = 'policy-documents' and name = p) then 'yes' else 'no' end;
$$;
create or replace function pg_temp.puts_file(p text) returns text language plpgsql as $$
begin
  begin
    insert into storage.objects (bucket_id, name) values ('policy-documents', p);
    raise exception 'rollback' using errcode = 'P0001';
  exception
    when sqlstate 'P0001' then return 'yes';
    when insufficient_privilege then return 'no';
  end;
end $$;
grant execute on function pg_temp.sees_file(text), pg_temp.puts_file(text) to authenticated;

do $$
declare
  -- who, then expected: claim file read, claim file upload, rec file read, rec file upload, policy file read, policy file upload
  cases text[][] := array[
    array['admin@test.novaportal.invalid',        'yes','yes','yes','yes','yes','yes'],
    array['t-ins-claims@test.novaportal.invalid', 'yes','yes','no', 'no', 'no', 'no'],
    array['t-ins-renewals@test.novaportal.invalid','no','no', 'no', 'no', 'yes','no'],
    array['t-ins-recs@test.novaportal.invalid',   'no', 'no', 'yes','yes','yes','no'],
    array['reviewer@test.novaportal.invalid',     'no', 'no', 'no', 'no', 'no', 'no']
  ];
  c text[];
begin
  foreach c slice 1 in array cases loop
    perform pg_temp.as_user(c[1]);
    perform pg_temp.expect(c[1], 'insurance files: a claim''s, read',          c[2], pg_temp.sees_file('claims/access-test/claim.pdf'));
    perform pg_temp.expect(c[1], 'insurance files: a claim''s, upload',        c[3], pg_temp.puts_file('claims/access-test/new.pdf'));
    perform pg_temp.expect(c[1], 'insurance files: a recommendation''s, read', c[4], pg_temp.sees_file('recs/access-test/rec.pdf'));
    perform pg_temp.expect(c[1], 'insurance files: a recommendation''s, upload', c[5], pg_temp.puts_file('recs/access-test/new.pdf'));
    perform pg_temp.expect(c[1], 'insurance files: a policy''s, read',         c[6], pg_temp.sees_file('access-test/policy.pdf'));
    perform pg_temp.expect(c[1], 'insurance files: a policy''s, upload',       c[7], pg_temp.puts_file('access-test/new.pdf'));
    perform pg_temp.as_postgres();
  end loop;
end $$;

-- Signed out sees nothing.
do $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  perform pg_temp.expect('anon', 'pay runs: read', 'no', pg_temp.reads('payroll_runs'));
  perform pg_temp.expect('anon', 'collections settings: read', 'no', pg_temp.reads('collections_settings'));
  perform pg_temp.as_postgres();
end $$;

select * from results order by ok, who, check_name;
rollback;
