/*
 * Rent Manager as the source of every property (2026-11-18-rm-property-source.sql).
 * TEST project only, as postgres; everything invented and rolled back.
 * Any row with ok = false is a failure.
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
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on function pg_temp.as_user(text) to authenticated;
create or replace function pg_temp.try(label text, expected text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  perform pg_temp.note(label, expected, 'allowed');
exception when others then perform pg_temp.note(label, expected, 'refused');
end $$;
grant execute on function pg_temp.try(text, text, text) to authenticated;

-- Rent Manager's list (as the morning read writes it) and one property from before.
insert into rm_properties (location_id, property_id, location_name, short_name, name) values
  (961, 1, 'Src Loc', 'SRCA', 'Source Apartments'), (961, 2, 'Src Loc', 'SRCB', 'Source Towers'),
  (962, 1, 'Other Loc', 'SRCA', 'Elsewhere Court'),
  (961, 3, 'Src Loc', 'SRCW', 'Source West Wing');
-- A property from before the rule (triggers off for this one row, as if it had always been there).
set local session_replication_role = replica;
insert into properties (id, name) values ('dddddddd-0000-4000-8000-000000000001', 'Source Apts (old name)');
set local session_replication_role = origin;

select pg_temp.as_user('office_editor');
select pg_temp.try('nobody adds a property that isn''t a Rent Manager one', 'refused',
  $q$insert into properties (name) values ('Made up here')$q$);
select pg_temp.try('a non-manager can''t tie a property', 'refused',
  $q$update properties set rm_location_id = 961, rm_property_id = 1 where id = 'dddddddd-0000-4000-8000-000000000001'$q$);
select pg_temp.try('a non-manager can''t add a Rent Manager property', 'refused',
  $q$insert into properties (name, rm_location_id, rm_property_id) values ('x', 961, 2)$q$);

select pg_temp.as_user('administrator');
select pg_temp.try('an untied property from before can still be edited', 'allowed',
  $q$update properties set unit_count = 5 where id = 'dddddddd-0000-4000-8000-000000000001'$q$);
select pg_temp.try('even a manager can''t add an untied property', 'refused',
  $q$insert into properties (name) values ('Made up here')$q$);
select pg_temp.try('a manager ties it', 'allowed',
  $q$update properties set rm_location_id = 961, rm_property_id = 1 where id = 'dddddddd-0000-4000-8000-000000000001'$q$);
select pg_temp.note('tying takes Rent Manager''s name', 'Source Apartments',
  (select name from properties where id = 'dddddddd-0000-4000-8000-000000000001'));
select pg_temp.try('a tied name can''t be changed in the portal', 'refused',
  $q$update properties set name = 'My name' where id = 'dddddddd-0000-4000-8000-000000000001'$q$);
select pg_temp.try('a tied property can''t be tied again', 'refused',
  $q$update properties set rm_location_id = 961, rm_property_id = 2 where id = 'dddddddd-0000-4000-8000-000000000001'$q$);
select pg_temp.try('a tied property can''t be untied', 'refused',
  $q$update properties set rm_location_id = null, rm_property_id = null where id = 'dddddddd-0000-4000-8000-000000000001'$q$);
select pg_temp.try('two portal properties can''t be the same Rent Manager property', 'refused',
  $q$insert into properties (name, rm_location_id, rm_property_id) values ('dup', 961, 1)$q$);
select pg_temp.try('a part is added under a property', 'allowed',
  $q$insert into properties (id, name, parent_property_id) values ('dddddddd-0000-4000-8000-000000000002', 'Source Apartments, Building B', 'dddddddd-0000-4000-8000-000000000001')$q$);
insert into properties (id, name, parent_property_id) values ('dddddddd-0000-4000-8000-000000000003', 'Loose part', 'dddddddd-0000-4000-8000-000000000001');
select pg_temp.as_user('office_editor');
select pg_temp.try('a non-manager can''t move a part to another property', 'refused',
  $q$update properties set parent_property_id = 'dddddddd-0000-4000-8000-000000000002' where id = 'dddddddd-0000-4000-8000-000000000003'$q$);
select pg_temp.as_user('administrator');
select pg_temp.try('a manager can move a part', 'allowed',
  $q$update properties set parent_property_id = 'dddddddd-0000-4000-8000-000000000002' where id = 'dddddddd-0000-4000-8000-000000000003'$q$);
select pg_temp.try('a part Rent Manager also keeps is tied to it', 'allowed',
  $q$update properties set rm_location_id = 961, rm_property_id = 3 where id = 'dddddddd-0000-4000-8000-000000000002'$q$);
select pg_temp.note('the part takes Rent Manager''s name, and stays a part', 'Source West Wing,true',
  (select name || ',' || (parent_property_id is not null)::text from properties where id = 'dddddddd-0000-4000-8000-000000000002'));
select pg_temp.try('a part can''t be cut loose to stand alone', 'refused',
  $q$update properties set parent_property_id = null, rm_location_id = null, rm_property_id = null where id = 'dddddddd-0000-4000-8000-000000000002'$q$);
select pg_temp.try('a tied property can''t be untied by making it a part', 'refused',
  $q$update properties set rm_location_id = null, rm_property_id = null, parent_property_id = 'dddddddd-0000-4000-8000-000000000002' where id = 'dddddddd-0000-4000-8000-000000000001'$q$);
select pg_temp.try('a Rent Manager property can''t be made a part, even by a manager', 'refused',
  $q$update properties set parent_property_id = 'dddddddd-0000-4000-8000-000000000003' where id = 'dddddddd-0000-4000-8000-000000000001'$q$);
select pg_temp.try('a manager adds a Rent Manager property', 'allowed',
  $q$insert into properties (name, rm_location_id, rm_property_id) values ('anything', 961, 2)$q$);
select pg_temp.note('it takes Rent Manager''s name', 'Source Towers',
  (select name from properties where rm_location_id = 961 and rm_property_id = 2));
select pg_temp.try('marking a Rent Manager entry not a property is recorded', 'allowed',
  $q$update rm_properties set is_property = false where location_id = 962 and property_id = 1$q$);
select pg_temp.note('who marked it is the signed-in person', 'true',
  ((select marked_by from rm_properties where location_id = 962 and property_id = 1) = (select id from profiles where perm_template = 'administrator' order by full_name limit 1))::text);
select pg_temp.try('nobody signed in writes Rent Manager''s list', 'refused',
  $q$insert into rm_properties (location_id, property_id, name) values (961, 9, 'Fake')$q$);

-- The morning read (no one signed in) keeps names in step.
reset role;
select set_config('request.jwt.claims', '', true);
update rm_properties set name = 'Source Apartments LLC' where location_id = 961 and property_id = 1;
update properties set name = 'Source Apartments LLC' where id = 'dddddddd-0000-4000-8000-000000000001';
select pg_temp.note('the morning read renames a tied property', 'Source Apartments LLC',
  (select name from properties where id = 'dddddddd-0000-4000-8000-000000000001'));

-- A Rent Manager location in someone's limit covers its tied properties and their parts.
insert into perm_scope (profile_id, kind, ref) select id, 'rm_location', '961' from profiles where perm_template = 'office_editor';
select pg_temp.as_user('office_editor');
select pg_temp.note('location limit covers the tied property and its part', 'true,true',
  private.property_ok('dddddddd-0000-4000-8000-000000000001')::text || ',' || private.property_ok('dddddddd-0000-4000-8000-000000000002')::text);
select pg_temp.note('codes come from Rent Manager''s list, in their own location only', 'true,false',
  private.rm_code_ok(961, 'srca')::text || ',' || private.rm_code_ok(962, 'SRCA')::text);
select pg_temp.note('a limited person sees only their part of Rent Manager''s list', '3',
  (select count(*) from rm_properties where location_id in (961, 962))::text);

reset role;
select count(*) filter (where ok) passed, count(*) total,
       string_agg(case when not ok then check_name || ': ' || actual end, '; ') failures from results;
rollback;
