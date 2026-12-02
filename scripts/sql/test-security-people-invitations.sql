/*
 * Tests for 2026-11-18-security-people-invitations.sql (security review C2, C3, H3, H4, L2).
 * Run it on the TEST project only, in the SQL editor. Everything happens in one transaction
 * that ends by raising RESULTS(n): ..., so it always rolls back and leaves nothing behind.
 * Every line should say "ok"; before the migration, the "refused" checks fail.
 *
 * It works on live's permission schema and on the pages-and-parts one: the people it makes get
 * every People, Invite and Lists key the catalog has (not the derived older ones), never
 * Permissions, so none of them manages permissions.
 */
begin;
create temp table results (who text, check_name text, expected text, actual text, ok boolean) on commit drop;
grant all on results to authenticated;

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
create or replace function pg_temp.expect(who text, name text, expected text, actual text) returns void language sql as $$
  insert into results values (who, name, expected, actual, expected = actual);
$$;
-- 'yes' when the statement changed a row, 'no' when it was refused or changed nothing.
create or replace function pg_temp.did(q text) returns text language plpgsql as $$
declare n int;
begin
  execute 'with x as (' || q || ' returning 1) select count(*) from x' into n;
  return case when n > 0 then 'yes' else 'no' end;
exception when others then return 'no';
end $$;
create or replace function pg_temp.reads(q text) returns text language plpgsql as $$
begin
  execute q;
  return 'yes';
exception when others then return 'no';
end $$;
grant execute on function pg_temp.did(text), pg_temp.reads(text), pg_temp.expect(text, text, text, text),
  pg_temp.as_user(text) to authenticated;

-- A person with the given template and every non-derived key matching the patterns at a level.
create or replace function pg_temp.mk(p_email text, p_template text, p_grants jsonb) returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid(); g record;
begin
  insert into public.signup_invites (email, token) values (p_email, 'sec-test-' || uid);
  insert into auth.users (id, email, aud, role) values (uid, p_email, 'authenticated', 'authenticated');
  update public.profiles set perm_template = p_template, active = true where id = uid;
  delete from public.perm_overrides where profile_id = uid;
  for g in select c.key, x.value as level from jsonb_each_text(p_grants) x
             join public.perm_catalog c on c.key like x.key
            where coalesce((to_jsonb(c)->>'derived')::boolean, false) = false
              and c.kind in ('area', 'page', 'part', 'action') loop
    insert into public.perm_overrides (profile_id, perm_key, level) values (uid, g.key, g.level)
    on conflict (profile_id, perm_key) do update set level = excluded.level;
  end loop;
  return uid;
end $$;

do $$
declare
  attacker uuid; switcher uuid; victim uuid; boss uuid; limited uuid;
  planned uuid; withdrawn uuid; grp uuid; free_grp uuid; p_in uuid; p_out uuid; p_other uuid;
  admin_id uuid := (select id from public.profiles where email = 'admin@test.novaportal.invalid');
  got text;
begin
  attacker := pg_temp.mk('t-sec-attacker@test.novaportal.invalid', 'read_only',
    '{"admin.people%": "edit", "admin.invite": "allow", "admin.deactivate": "none", "insurance.lists%": "edit", "admin.properties%": "edit", "admin.ai%": "view"}');
  switcher := pg_temp.mk('t-sec-switcher@test.novaportal.invalid', 'read_only',
    '{"admin.people%": "edit", "admin.deactivate": "allow"}');
  victim := pg_temp.mk('t-sec-victim@test.novaportal.invalid', 'read_only', '{}');
  boss := pg_temp.mk('t-sec-boss@test.novaportal.invalid', 'administrator', '{}');
  limited := pg_temp.mk('t-sec-limited@test.novaportal.invalid', 'read_only', '{}');

  -- Two invitations an administrator planned as Administrator: one open, one withdrawn.
  perform pg_temp.as_user('admin@test.novaportal.invalid');
  insert into public.signup_invites (email, token, perm_template, perm_changes, perm_scope)
  values ('t-sec-planned@test.novaportal.invalid', 'sec-planned-' || gen_random_uuid(), 'administrator', '{}', '[]')
  returning id into planned;
  insert into public.signup_invites (email, token, perm_template, perm_changes, perm_scope)
  values ('t-sec-withdrawn@test.novaportal.invalid', 'sec-withdrawn-' || gen_random_uuid(), 'administrator', '{}', '[]')
  returning id into withdrawn;
  update public.signup_invites set revoked_at = now() where id = withdrawn;
  perform pg_temp.as_postgres();

  -- A property group that is someone's property limit, and properties in and out of it.
  select id into p_in from public.properties where active and parent_property_id is null order by name limit 1;
  select id into p_out from public.properties where active and parent_property_id is null and id <> p_in order by name limit 1;
  -- A part under another property (Rent Manager properties themselves can't be put under one).
  select id into p_other from public.properties where active and parent_property_id is not null
     and parent_property_id not in (p_in, p_out) order by name limit 1;
  insert into public.property_groups (name) values ('zz security test group') returning id into grp;
  insert into public.property_group_members (group_id, property_id) values (grp, p_in);
  insert into public.property_groups (name) values ('zz security test free group') returning id into free_grp;
  insert into public.perm_scope (profile_id, kind, ref) values (limited, 'group', grp::text);

  -- C2: the planned invitations can't be taken over.
  perform pg_temp.as_user('t-sec-attacker@test.novaportal.invalid');
  perform pg_temp.expect('attacker', 'C2 re-point an open planned invitation to my address', 'no',
    pg_temp.did(format('update public.signup_invites set email = %L where id = %L', 't-sec-attacker2@test.novaportal.invalid', planned)));
  perform pg_temp.expect('attacker', 'C2 revive a withdrawn planned invitation', 'no',
    pg_temp.did(format('update public.signup_invites set revoked_at = null, expires_at = now() + interval ''1 day'' where id = %L', withdrawn)));
  perform pg_temp.expect('attacker', 'C2 set a planned invitation''s link to one I know', 'no',
    pg_temp.did(format('update public.signup_invites set token = %L where id = %L', 'known', planned)));
  perform pg_temp.expect('attacker', 'C2 invite someone as an administrator', 'no',
    pg_temp.did('insert into public.signup_invites (email, token, role) values (''t-sec-new@test.novaportal.invalid'', ''sec-new'', ''admin'')'));
  perform pg_temp.expect('attacker', 'C2 still invites someone with view access', 'yes',
    pg_temp.did('insert into public.signup_invites (email, token) values (''t-sec-view@test.novaportal.invalid'', ''sec-view'')'));
  perform pg_temp.expect('attacker', 'C2 still withdraws an invitation', 'yes',
    pg_temp.did('update public.signup_invites set revoked_at = now() where email = ''t-sec-view@test.novaportal.invalid'''));
  -- C3: the join token can't be read.
  perform pg_temp.expect('attacker', 'C3 read invitations'' join tokens', 'no',
    pg_temp.reads('select token from public.signup_invites limit 1'));
  perform pg_temp.expect('attacker', 'C3 still lists invitations', 'yes',
    pg_temp.reads('select id, email, expires_at from public.signup_invites limit 1'));
  -- H3: switching people off and changing email or role.
  perform pg_temp.expect('attacker', 'H3 switch someone off without Switch people off', 'no',
    pg_temp.did(format('update public.profiles set active = false where id = %L', victim)));
  perform pg_temp.expect('attacker', 'H3 change someone''s email', 'no',
    pg_temp.did(format('update public.profiles set email = %L where id = %L', 'x@test.novaportal.invalid', victim)));
  perform pg_temp.expect('attacker', 'H3 still renames someone', 'yes',
    pg_temp.did(format('update public.profiles set full_name = full_name || '' x'' where id = %L', victim)));
  -- H4: Lists can't widen a limit.
  perform pg_temp.expect('attacker', 'H4 add a property to a group that is someone''s limit', 'no',
    pg_temp.did(format('insert into public.property_group_members (group_id, property_id) values (%L, %L)', grp, p_out)));
  perform pg_temp.expect('attacker', 'H4 still adds to a group that is nobody''s limit', 'yes',
    pg_temp.did(format('insert into public.property_group_members (group_id, property_id) values (%L, %L)', free_grp, p_out)));
  perform pg_temp.expect('attacker', 'H4 put a property under one inside someone''s limit', 'no',
    pg_temp.did(format('update public.properties set parent_property_id = %L where id = %L', p_in, p_other)));
  -- L2: AI usage is logged as yourself, at no negative cost.
  perform pg_temp.expect('attacker', 'L2 log AI usage as someone else', 'no',
    pg_temp.did(format('insert into public.ai_usage (purpose, model, cost_usd, created_by) values (''t'', ''t'', 1, %L)', admin_id)));
  perform pg_temp.expect('attacker', 'L2 log a negative AI cost', 'no',
    pg_temp.did(format('insert into public.ai_usage (purpose, model, cost_usd, created_by) values (''t'', ''t'', -100, %L)', attacker)));
  -- Where signed-in people log their own AI usage (live today); after pages and parts the server logs it.
  perform pg_temp.expect('attacker', 'L2 still logs own AI usage where people log it at all',
    case when has_table_privilege('authenticated', 'public.ai_usage', 'INSERT') then 'yes' else 'no' end,
    pg_temp.did(format('insert into public.ai_usage (purpose, model, cost_usd, created_by) values (''t'', ''t'', 0.01, %L)', attacker)));
  perform pg_temp.as_postgres();

  -- H3: Switch people off works, except on someone who manages permissions.
  perform pg_temp.as_user('t-sec-switcher@test.novaportal.invalid');
  perform pg_temp.expect('switcher', 'H3 switch off someone who manages permissions', 'no',
    pg_temp.did(format('update public.profiles set active = false where id = %L', boss)));
  perform pg_temp.expect('switcher', 'H3 still switches off someone else', 'yes',
    pg_temp.did(format('update public.profiles set active = false where id = %L', victim)));
  perform pg_temp.as_postgres();

  -- Someone who manages permissions still can.
  perform pg_temp.as_user('admin@test.novaportal.invalid');
  perform pg_temp.expect('admin', 'changes a person''s email', 'yes',
    pg_temp.did(format('update public.profiles set email = %L where id = %L', 't-sec-victim2@test.novaportal.invalid', victim)));
  perform pg_temp.expect('admin', 'adds to a group that is someone''s limit', 'yes',
    pg_temp.did(format('insert into public.property_group_members (group_id, property_id) values (%L, %L)', grp, p_out)));
  perform pg_temp.expect('admin', 'gives a planned invitation a new link', 'yes',
    pg_temp.did(format('update public.signup_invites set token = %L where id = %L', 'sec-rotated-' || gen_random_uuid(), planned)));
  perform pg_temp.expect('admin', 'still can''t revive a withdrawn invitation', 'no',
    pg_temp.did(format('update public.signup_invites set revoked_at = null where id = %L', withdrawn)));
  perform pg_temp.as_postgres();
end $$;

do $$ declare bad text; begin
  select string_agg(who || ' | ' || check_name || ': want ' || expected || ', got ' || actual, '; ') into bad from results where not ok;
  raise exception 'RESULTS(%): %', (select count(*) from results), coalesce(bad, 'all ok');
end $$;
