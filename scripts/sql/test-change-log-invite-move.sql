/*
 * The change log move renames an open invitation's planned change log keys (owner, Nov 26 2026;
 * scripts/sql/2026-11-26-change-log-administration.sql). Its live dry-run stopped there: the invitation
 * guard refuses a plan change with nobody signed in. TEST project only, one transaction, rolled back.
 *
 * Plants an invitation admin@ planned with the old keys, shows the old way is refused, runs the
 * migration's own block (between the markers; npm run test:permissions checks it is the migration's text,
 * word for word), and shows the plan renamed, its planner and time kept, the guard back on, and the plan
 * applied on acceptance. Output: one row per check; any ok = false is a failure.
 */
begin;
create temp table results (check_name text, expected text, actual text, ok boolean) on commit drop;
create or replace function pg_temp.expect(name text, expected text, actual text) returns void language sql as $$
  insert into results values (name, expected, actual, expected is not distinct from actual);
$$;

select set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where email = 'admin@test.novaportal.invalid'),
  'role', 'authenticated')::text, true);
insert into public.signup_invites (email, token, perm_template, perm_changes, perm_scope)
values ('t-cl-invite@test.novaportal.invalid', 'cl-invite-' || gen_random_uuid(), 'no_access',
        '{"insurance.changelog": "view", "insurance.changelog.payroll": "none", "insurance.policies": "view"}', '[]');
select set_config('request.jwt.claims', '', true);
create temp table planted on commit drop as
select access_set_by, access_set_at from public.signup_invites where email = 't-cl-invite@test.novaportal.invalid';

do $$
declare got text;
begin
  begin
    update public.signup_invites set perm_changes = perm_changes - 'insurance.changelog' where email = 't-cl-invite@test.novaportal.invalid';
    got := 'went through';
  exception when others then got := 'refused';
  end;
  perform pg_temp.expect('nobody signed in: the guard refuses a plain update', 'refused', got);
end $$;

-- >>> the migration's block
create temp table cl_invites_before on commit drop as
select id, perm_changes, access_set_by, access_set_at from public.signup_invites
 where claimed_at is null and revoked_at is null and perm_changes is not null
   and perm_changes ?| array['insurance.changelog', 'insurance.changelog.insurance', 'insurance.changelog.payroll'];
alter table public.signup_invites disable trigger signup_invites_guard_access;
update public.signup_invites i
   set perm_changes = (select jsonb_object_agg(case e.key when 'insurance.changelog' then 'admin.changelog'
                                                          when 'insurance.changelog.insurance' then 'admin.changelog.insurance'
                                                          when 'insurance.changelog.payroll' then 'admin.changelog.payroll'
                                                          else e.key end, e.value)
                         from jsonb_each(i.perm_changes) e)
 where i.id in (select id from cl_invites_before);
alter table public.signup_invites enable trigger signup_invites_guard_access;
-- <<< the migration's block

do $$
declare i record; p record; got text;
begin
  select * into i from public.signup_invites where email = 't-cl-invite@test.novaportal.invalid';
  select * into p from planted;
  perform pg_temp.expect('renamed', '{"admin.changelog": "view", "insurance.policies": "view", "admin.changelog.payroll": "none"}', i.perm_changes::text);
  perform pg_temp.expect('planner kept', p.access_set_by::text, i.access_set_by::text);
  perform pg_temp.expect('planned time kept', p.access_set_at::text, i.access_set_at::text);
  perform pg_temp.expect('the guard is on again', 'O', (select tgenabled::text from pg_trigger where tgname = 'signup_invites_guard_access'));
  begin
    update public.signup_invites set perm_changes = '{}' where email = 't-cl-invite@test.novaportal.invalid';
    got := 'went through';
  exception when others then got := 'refused';
  end;
  perform pg_temp.expect('the guard refuses again afterwards', 'refused', got);
end $$;

insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 't-cl-invite@test.novaportal.invalid', 'authenticated', 'authenticated');
select pg_temp.expect('accepted: the plan applies on the new keys', 'view none',
  (select private.perm_level_raw(id, 'admin.changelog') || ' ' || private.perm_level_raw(id, 'admin.changelog.payroll')
     from public.profiles where email = 't-cl-invite@test.novaportal.invalid'));

select * from results order by ok, check_name;
rollback;
