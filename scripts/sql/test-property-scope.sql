/*
 * Property scope test (permissions part 4). Run on the TEST project only, as postgres.
 * Everything is invented and rolled back at the end.
 *
 * Output: one row per check, expected vs actual. Any row with ok = false is a failure.
 */
begin;

create temp table results (check_name text, expected text, actual text, ok boolean) on commit drop;
grant all on results to authenticated;
create or replace function pg_temp.note(n text, e text, a text) returns void language sql as $$
  insert into results values (n, e, coalesce(a, 'null'), e = coalesce(a, 'null'));
$$;
grant execute on function pg_temp.note(text, text, text) to authenticated;

create or replace function pg_temp.as_user(t text) returns void language plpgsql as $$
declare uid uuid;
begin
  select id into uid from public.profiles where perm_template = t order by full_name limit 1;
  if uid is null then raise exception 'No test user with template %', t; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on function pg_temp.as_user(text) to authenticated;

-- Invented setup: a portfolio of two properties, one with a building under it; a property
-- outside it; Rent Manager properties in two locations sharing a PropertyID and a code.
-- Rent Manager's list: the same PropertyID and code in two locations are two properties.
insert into public.rm_properties (location_id, property_id, location_name, short_name, name) values
  (901, 5, 'Test Loc A', 'NOR', 'North Apartments'),
  (902, 5, 'Test Loc B', 'NOR', 'Northgate Other'),
  (901, 6, 'Test Loc A', 'SOU', 'South Apartments');
-- North and Outside are tied to Rent Manager; South is from before and not tied yet.
insert into public.properties (id, name, rm_location_id, rm_property_id) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'North Apartments', 901, 5),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'Northgate Other', 902, 5);
set local session_replication_role = replica;
insert into public.properties (id, name) values ('aaaaaaaa-0000-4000-8000-000000000002', 'Scope Test South');
set local session_replication_role = origin;
insert into public.properties (id, name, parent_property_id) values
  ('aaaaaaaa-0000-4000-8000-000000000004', 'Scope Test North Annex', 'aaaaaaaa-0000-4000-8000-000000000001');
insert into public.property_groups (id, name, kind) values ('bbbbbbbb-0000-4000-8000-000000000001', 'Scope Test Portfolio', 'portfolio');
insert into public.property_group_members (group_id, property_id) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002');
insert into public.property_links (system, location_id, location_name, ext_id, ext_code, ext_name, property_id, status) values
  ('appwork', null, null, '77', null, 'North Apartments', 'aaaaaaaa-0000-4000-8000-000000000001', 'proposed'),
  ('payroll', null, null, 'NOR', 'NOR', 'North Apartments', 'aaaaaaaa-0000-4000-8000-000000000001', 'proposed');

-- An administrator confirms all but South's Rent Manager link (left proposed: must not count).
select pg_temp.as_user('administrator');
update public.property_links set status = 'confirmed';

-- Before any limit: the editor sees everything.
select pg_temp.as_user('office_editor');
select pg_temp.note('unlimited by default', 'true', private.scope_all()::text);
select pg_temp.note('unlimited: rm_ok anything', 'true', private.rm_code_ok(902, 'NOR')::text);
select pg_temp.note('editor cannot read the property list', '0', (select count(*) from public.property_links)::text);

-- The editor can't give themselves a limit or change one.
do $$ begin
  perform public.apply_access_changes((select id from profiles where perm_template = 'office_editor' limit 1),
    null, '{}'::jsonb, '[]'::jsonb, null);
  perform pg_temp.note('editor cannot apply access changes', 'refused', 'allowed');
exception when others then perform pg_temp.note('editor cannot apply access changes', 'refused', 'refused');
end $$;
do $$ begin
  insert into public.perm_scope (profile_id, kind, ref) values ((select id from profiles where perm_template = 'office_editor' limit 1), 'rm_location', '901');
  perform pg_temp.note('editor cannot write perm_scope', 'refused', 'allowed');
exception when others then perform pg_temp.note('editor cannot write perm_scope', 'refused', 'refused');
end $$;
do $$ begin
  perform private.replace_scope((select id from profiles where perm_template = 'office_editor' limit 1), '[]'::jsonb);
  perform pg_temp.note('editor cannot call replace_scope', 'refused', 'allowed');
exception when others then perform pg_temp.note('editor cannot call replace_scope', 'refused', 'refused');
end $$;
do $$ begin
  perform private.scoped_property_ids_for((select id from profiles where perm_template = 'administrator' limit 1));
  perform pg_temp.note('nobody can look up another person''s limit', 'refused', 'allowed');
exception when others then perform pg_temp.note('nobody can look up another person''s limit', 'refused', 'refused');
end $$;

-- The administrator limits the editor to the portfolio.
select pg_temp.as_user('administrator');
select pg_temp.note('applying a limit counts as a change', 'true',
  (public.apply_access_changes((select id from profiles where perm_template = 'office_editor' limit 1), null, '{}'::jsonb,
    '[{"kind":"group","ref":"bbbbbbbb-0000-4000-8000-000000000001"}]'::jsonb, 'test') > 0)::text);
select pg_temp.note('the change is in the history', '1',
  (select count(*) from perm_audit where what = 'scope' and note = 'test')::text);
select pg_temp.note('applying the same limit again changes nothing', '0',
  public.apply_access_changes((select id from profiles where perm_template = 'office_editor' limit 1), null, '{}'::jsonb,
    '[{"kind":"group","ref":"bbbbbbbb-0000-4000-8000-000000000001"}]'::jsonb, 'test2')::text);
do $$ begin
  perform public.apply_access_changes((select id from profiles where perm_template = 'office_editor' limit 1), null, '{}'::jsonb,
    '[{"kind":"property","ref":"cccccccc-0000-4000-8000-000000000009"}]'::jsonb, null);
  perform pg_temp.note('a property not on the list is refused', 'refused', 'allowed');
exception when others then perform pg_temp.note('a property not on the list is refused', 'refused', 'refused');
end $$;
select pg_temp.note('administrator still unlimited', 'true', private.scope_all()::text);
do $$ begin
  perform public.apply_access_changes((select id from profiles where perm_template = 'administrator' order by full_name limit 1), null, '{}'::jsonb,
    '[{"kind":"rm_location","ref":"901"}]'::jsonb, null);
  perform pg_temp.note('someone who manages permissions can''t be limited', 'refused', 'allowed');
exception when others then perform pg_temp.note('someone who manages permissions can''t be limited', 'refused', 'refused');
end $$;

select pg_temp.as_user('office_editor');
select pg_temp.note('limited now', 'false', private.scope_all()::text);
select pg_temp.note('sees only their own limit rows', '1', (select count(*) from public.perm_scope)::text);
select pg_temp.note('portfolio members and the building under one', '3',
  (select count(*) from private.scoped_property_ids())::text);
select pg_temp.note('property outside the portfolio', 'false',
  private.property_ok('aaaaaaaa-0000-4000-8000-000000000003')::text);
select pg_temp.note('building under a member', 'true',
  private.property_ok('aaaaaaaa-0000-4000-8000-000000000004')::text);
select pg_temp.note('RM record by code, confirmed link', 'true', private.rm_code_ok(901, 'nor')::text);
select pg_temp.note('RM record by name, confirmed link', 'true', private.rm_name_ok(901, 'North Apartments')::text);
select pg_temp.note('a name is never matched as a code', 'false', private.rm_code_ok(901, 'North Apartments')::text);
select pg_temp.note('same code in another location is another building', 'false', private.rm_code_ok(902, 'NOR')::text);
select pg_temp.note('a property not yet tied to Rent Manager does not count', 'false', private.rm_code_ok(901, 'SOU')::text);
select pg_temp.note('unlinked RM record is hidden', 'false', private.rm_code_ok(901, 'XYZ')::text);
select pg_temp.note('a record with no property is hidden', 'false', coalesce(private.rm_code_ok(901, null), false)::text);
select pg_temp.note('AppWork by confirmed link', 'true', private.appwork_ok(77)::text);
select pg_temp.note('AppWork unlinked', 'false', private.appwork_ok(78)::text);
select pg_temp.note('Payroll by confirmed link', 'true', private.payroll_ok('nor')::text);
select pg_temp.note('my_property_scope says limited', 'false', (public.my_property_scope()->>'all'));
select pg_temp.note('my_property_scope gives codes and names apart', '1,1', (jsonb_array_length(public.my_property_scope()->'rm_codes'))::text || ',' || (jsonb_array_length(public.my_property_scope()->'rm_names'))::text);

-- A Rent Manager location in the limit covers everything there, linked or not.
select pg_temp.as_user('administrator');
select public.apply_access_changes((select id from profiles where perm_template = 'office_editor' limit 1), null, '{}'::jsonb,
  '[{"kind":"rm_location","ref":"902"}]'::jsonb, null);
select pg_temp.as_user('office_editor');
select pg_temp.note('location limit: unlinked record there', 'true', private.rm_code_ok(902, 'ANYTHING')::text);
select pg_temp.note('location limit: other location', 'false', private.rm_code_ok(901, 'NOR')::text);
select pg_temp.note('location limit: its confirmed property', 'true',
  private.property_ok('aaaaaaaa-0000-4000-8000-000000000003')::text);

-- Unlinking a property takes it out of the limit straight away.
-- Removing the limit gives everything back.
select pg_temp.as_user('administrator');
select public.apply_access_changes((select id from profiles where perm_template = 'office_editor' limit 1), null, '{}'::jsonb,
  '[]'::jsonb, null);
select pg_temp.as_user('office_editor');
select pg_temp.note('limit removed', 'true', private.scope_all()::text);

reset role;
select * from results order by ok, check_name;
rollback;
