/*
 * Property scope enforcement test (permissions part 4, step 3). TEST project only, as
 * postgres; everything invented and rolled back. A person limited to one portfolio must
 * see, add and change only records at its properties; someone unlimited sees everything.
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

-- Invented: two properties in a portfolio (In, In Annex under it) and one outside (Out).
-- Rent Manager's list, and the portal properties tied to it. "Enf In Two" has the code ENIN2;
-- "Enf Out Two", outside the limit, has ENIN2 as its NAME: one must never match the other.
insert into rm_properties (location_id, property_id, location_name, short_name, name) values
  (951, 1, 'Enf Loc', 'ENIN', 'Enf In Apartments'), (951, 2, 'Enf Loc', 'ENOUT', 'Enf Out Apartments'),
  (951, 3, 'Enf Loc', 'ZZZ', 'ENIN2'), (951, 4, 'Enf Loc', 'ENIN2', 'Enf In Two');
insert into properties (id, name, rm_location_id, rm_property_id) values
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'Enf In Apartments', 951, 1), ('aaaaaaaa-0000-4000-8000-0000000000a3', 'Enf Out Apartments', 951, 2),
  ('aaaaaaaa-0000-4000-8000-0000000000a4', 'Enf In Two', 951, 4), ('aaaaaaaa-0000-4000-8000-0000000000a5', 'ENIN2', 951, 3);
insert into properties (id, name, parent_property_id) values ('aaaaaaaa-0000-4000-8000-0000000000a2', 'Enf In Annex', 'aaaaaaaa-0000-4000-8000-0000000000a1');
insert into property_groups (id, name, kind) values ('bbbbbbbb-0000-4000-8000-0000000000b1', 'Enf Portfolio', 'portfolio');
insert into property_group_members values ('bbbbbbbb-0000-4000-8000-0000000000b1', 'aaaaaaaa-0000-4000-8000-0000000000a1'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'aaaaaaaa-0000-4000-8000-0000000000a4');
insert into property_links (system, ext_id, ext_name, property_id, status) values
  ('appwork', '9501', 'Enf In', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'proposed');
update property_links set status = 'confirmed' where ext_name = 'Enf In';

-- A policy over both properties, one only over Out.
insert into policies (id, policy_number, carrier_id, policy_type_id, effective_date, expiration_date, total_premium, is_draft)
values ('cccccccc-0000-4000-8000-0000000000c1', 'ENF-BOTH', (select id from carriers limit 1), (select id from policy_types limit 1), '2026-01-01', '2027-01-01', 1000, true),
       ('cccccccc-0000-4000-8000-0000000000c2', 'ENF-OUT', (select id from carriers limit 1), (select id from policy_types limit 1), '2026-01-01', '2027-01-01', 500, true);
insert into policy_allocations (policy_id, entity_id, property_id, premium) values
  ('cccccccc-0000-4000-8000-0000000000c1', (select id from entities limit 1), 'aaaaaaaa-0000-4000-8000-0000000000a2', 400),
  ('cccccccc-0000-4000-8000-0000000000c1', (select id from entities limit 1), 'aaaaaaaa-0000-4000-8000-0000000000a3', 600),
  ('cccccccc-0000-4000-8000-0000000000c2', (select id from entities limit 1), 'aaaaaaaa-0000-4000-8000-0000000000a3', 500);
insert into claims (policy_id, property_id, date_of_loss, claim_number) values
  ('cccccccc-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-0000000000a2', '2026-03-01', 'ENF-CLAIM-IN'),
  ('cccccccc-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-0000000000a3', '2026-03-01', 'ENF-CLAIM-OUT'),
  ('cccccccc-0000-4000-8000-0000000000c1', null, '2026-03-01', 'ENF-CLAIM-POLICY');
insert into collections_cases (location_id, tenant_id, property_short, name) values
  (951, 1, 'ENIN', 'Enf tenant in'), (951, 2, 'ENOUT', 'Enf tenant out'), (952, 3, 'ENIN', 'Enf other location'), (951, 4, null, 'Enf no property');
insert into collections_calls (call_id, location_id, tenant_id, at) values ('enf-call-1', 951, 1, now()), ('enf-call-2', 951, 2, now());
insert into compliance_move_outs (location_id, lease_id, loc, tenant_id, tenant, portfolio, property, move_out, eviction, reason_auto)
values (951, 9001, 'nova', 1, 'Enf A', 'X', 'Enf In Apartments', '2026-10-01', 'no', 'x'),
       (951, 9002, 'nova', 2, 'Enf B', 'X', 'Enf Out Apartments', '2026-10-01', 'no', 'x');
insert into compliance_work_orders (order_id, property_id, state) values (95001, 9501, 'open'), (95002, 9502, 'open');
-- a move-out stored by the NAME 'ENIN2', which belongs to the property outside the limit
insert into compliance_move_outs (location_id, lease_id, loc, tenant_id, tenant, portfolio, property, move_out, eviction, reason_auto)
values (951, 9003, 'nova', 3, 'Enf C', 'X', 'ENIN2', '2026-10-01', 'no', 'x');
-- files stored under each case
insert into storage.objects (bucket_id, name) select 'collections-docs', id::text || '/enf-test.pdf' from collections_cases where name like 'Enf tenant %';
insert into storage.objects (bucket_id, name) select 'collections-docs', 'letters/' || id::text || '/enf-letter.pdf' from collections_cases where name = 'Enf tenant out';

-- The editor is limited to the portfolio.
select pg_temp.as_user('administrator');
select public.apply_access_changes((select id from profiles where perm_template = 'office_editor' limit 1), null, '{}'::jsonb,
  '[{"kind":"group","ref":"bbbbbbbb-0000-4000-8000-0000000000b1"}]'::jsonb, null);
select pg_temp.note('admin (unlimited) sees all three claims', '3', (select count(*) from claims where claim_number like 'ENF-%')::text);
select pg_temp.note('admin sees all four cases', '4', (select count(*) from collections_cases where name like 'Enf %')::text);

select pg_temp.as_user('office_editor');
-- The property list is readable (View) but only their own: the two members and the part under one.
select pg_temp.note('the property list: only theirs', '3', (select count(*) from properties where name like 'Enf %' or name = 'ENIN2')::text);
-- Policies and Technicians cover every property, so a limited person can't open them at all
-- (2026-11-17-property-scope-whole-areas.sql) ...
select pg_temp.note('closed area: policies', '0', (select count(*) from policies where policy_number like 'ENF-%')::text);
select pg_temp.note('closed area: work orders', '0', (select count(*) from compliance_work_orders where order_id > 95000)::text);
-- ... and their row rules are ready for when they open: checked directly.
select pg_temp.note('row rule: the member and the one under it', 'true,true,false',
  private.property_ok('aaaaaaaa-0000-4000-8000-0000000000a1')::text || ',' || private.property_ok('aaaaaaaa-0000-4000-8000-0000000000a2')::text
  || ',' || private.property_ok('aaaaaaaa-0000-4000-8000-0000000000a3')::text);
select pg_temp.note('row rule: the shared policy, not the other', 'true,false',
  private.policy_ok('cccccccc-0000-4000-8000-0000000000c1')::text || ',' || private.policy_ok('cccccccc-0000-4000-8000-0000000000c2')::text);
select pg_temp.note('row rule: AppWork property', 'true,false', private.appwork_ok(9501)::text || ',' || private.appwork_ok(9502)::text);
select pg_temp.note('claims: theirs only (one with no property is hidden)', 'ENF-CLAIM-IN', (select string_agg(claim_number, ',' order by claim_number) from claims where claim_number like 'ENF-%'));
select pg_temp.note('cases: by code in its own location only', 'Enf tenant in', (select string_agg(name, ',') from collections_cases where name like 'Enf %'));
select pg_temp.note('calls: by the tenant''s case', 'enf-call-1', (select string_agg(call_id, ',') from collections_calls where call_id like 'enf-%'));
select pg_temp.note('move-outs: by name, never by another property''s code', '9001', (select string_agg(lease_id::text, ',' order by lease_id) from compliance_move_outs where lease_id in (9001, 9002, 9003)));
select pg_temp.note('documents: only their case''s files', '1', (select count(*) from storage.objects where bucket_id = 'collections-docs' and name like '%enf-%')::text);
select pg_temp.note('payroll runs: none while limited', '0', (select count(*) from payroll_runs)::text);
select pg_temp.note('change log: none while limited', '0', (select count(*) from change_log)::text);

-- Writes: can't change, add or delete outside the limit.
do $$ declare n int; begin
  update collections_cases set name = name where name = 'Enf tenant out';
  get diagnostics n = row_count;
  perform pg_temp.note('update outside the limit changes nothing', '0', n::text);
  delete from compliance_work_orders where order_id = 95002;
  get diagnostics n = row_count;
  perform pg_temp.note('delete outside the limit removes nothing', '0', n::text);
end $$;
do $$ declare n int; begin
  update claims set property_id = 'aaaaaaaa-0000-4000-8000-0000000000a3' where claim_number = 'ENF-CLAIM-IN';
  perform pg_temp.note('moving a claim to another property is refused', 'refused', 'allowed');
exception when others then perform pg_temp.note('moving a claim to another property is refused', 'refused', 'refused');
end $$;
do $$ begin
  insert into claims (policy_id, property_id, date_of_loss, claim_number)
  values ('cccccccc-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-0000000000a2', '2026-04-01', 'ENF-CLAIM-NEW');
  perform pg_temp.note('adding a claim at their own property works', 'allowed', 'allowed');
exception when others then perform pg_temp.note('adding a claim at their own property works', 'allowed', 'refused: ' || sqlerrm);
end $$;
do $$ begin
  insert into storage.objects (bucket_id, name) select 'collections-docs', id::text || '/enf-sneaky.pdf' from collections_cases where name = 'Enf tenant in';
  perform pg_temp.note('a file under their own case can be added', 'allowed', 'allowed');
exception when others then perform pg_temp.note('a file under their own case can be added', 'allowed', 'refused: ' || sqlerrm);
end $$;
do $$ begin
  insert into collections_cases (location_id, tenant_id, property_short, name) values (951, 5, 'ENOUT', 'Enf sneaky');
  perform pg_temp.note('adding a case outside the limit is refused', 'refused', 'allowed');
exception when others then perform pg_temp.note('adding a case outside the limit is refused', 'refused', 'refused');
end $$;
do $$ begin
  update collections_cases set property_short = 'ENOUT' where name = 'Enf tenant in';
  perform pg_temp.note('moving a case out of the limit is refused', 'refused', 'allowed');
exception when others then perform pg_temp.note('moving a case out of the limit is refused', 'refused', 'refused');
end $$;

reset role;
select * from results order by ok, check_name;
rollback;
