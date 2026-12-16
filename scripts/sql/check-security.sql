/*
  A check, not a migration: it changes nothing and fails loudly.

  Run it in the SQL editor after any schema change. It raises an error naming
  the first thing that breaks one of the portal's standing rules:

    1. every table in public has row level security on;
    2. every view in public has security_invoker = on;
    3. anon holds no privilege on any table or view outside the syd_* board;
    4. every table that has a policy for signed-in people also has the grant
       that policy needs (a policy without its grant silently does nothing);
    5. nobody signed in can TRUNCATE;
    6. only the functions a signed-out visitor needs are callable signed out;
    7. no policy on a payroll table mentions the reviewer role or the time-card reviewer switch
       (profiles.time_card_reviewer) — the reviewer reads only through the server, which strips
       every amount (gas included), and the switch grants nothing on any table (owner, Nov 2026);
    8. every table with a property-shaped column follows a person's property limit
       (a restrictive "<table>_scope" policy), unless named below with its reason;
    9. Rent Manager is the source of every property: every property_id column points at
       the portal's properties (each a Rent Manager property or a part under one) unless it
       is another system's id named below, every property in the portal is tied, and a table
       that names a property by another key (a short code, a name, AppWork's or Payroll's id)
       has property_id beside it (docs/property-foundation-plan.md);
   10. pages and parts decide every rule (owner, Nov 2026): no policy checks an older area on its
       own (those are worked out from pages and parts, and kept only for older code), no policy
       reads the old role or module switch, and the old role decides no function.
   11. no write rule can be met by a read permission alone (security review C1, Nov 2026): a
       permissive INSERT, UPDATE, DELETE or ALL policy for signed-in people never checks View
       ('view', sees_module, works_in_a_module), and always checks Edit, an action or managing
       permissions. (The syd_* board's rules are for signed-out visitors, rule 3.)
   12. every column signed-in people can't read is hidden on purpose: on a table read column by
       column, a column added after its grant is refused, and a read naming it fails whole
       (signup_invites.time_card_reviewer on live hid every open invitation, Nov 25 2026). Hidden
       on purpose means in private.hidden_columns or on the list below, with why.
   13. a trigger function that reads a table with hidden columns runs with the owner's rights
       (security definer), or every write it guards fails for everyone.
   14. a new function starts closed to signed-out visitors: the role running this check (postgres,
       which applies every migration) gives new functions to nobody through PUBLIC, and not to anon
       in public (2026-12-17-functions-closed-to-signed-out-by-default.sql; seed_renewal_tasks was
       open signed out on live, Nov 30 2026).
   15. every table signed-in people can write keeps a change log: a trigger that writes change_log, or
       a line on private.change_log_exempt saying why not (2027-01-26-shared-change-log.sql; Dec 15 2026,
       Rent Manager's property marks, tub and paint pay and documents had none).
*/
do $$
declare bad text;
begin
  select string_agg(c.relname, ', ') into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  if bad is not null then raise exception '1. Tables without row level security: %', bad; end if;

  select string_agg(c.relname, ', ') into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'v'
     and not coalesce(c.reloptions::text[] @> array['security_invoker=on'], false);
  if bad is not null then raise exception '2. Views without security_invoker: %', bad; end if;

  select string_agg(distinct table_name, ', ') into bad
    from information_schema.role_table_grants
   where table_schema = 'public' and grantee = 'anon' and table_name not like 'syd\_%';
  if bad is not null then raise exception '3. anon holds privileges on: %', bad; end if;

  select string_agg(distinct p.tablename || ' (' || x.priv || ')', ', ') into bad
    from pg_policies p
    cross join lateral (select unnest(case p.cmd when 'ALL' then array['SELECT', 'INSERT', 'UPDATE', 'DELETE']
                                                 else array[p.cmd] end) as priv) x
   where p.schemaname = 'public' and p.tablename not like 'syd\_%'
     -- portal_credentials carries no DELETE grant and the app never deletes one: left as found.
     and not (p.tablename = 'portal_credentials' and x.priv = 'DELETE')
     and (p.roles && array['authenticated', 'public']::name[])
     -- Only a policy that grants needs its grant; a restrictive one (property limits) only
     -- narrows, and with no grant the action is refused anyway.
     and p.permissive = 'PERMISSIVE'
     -- A grant on some columns counts: payroll_approvals is readable except for its token, a review
     -- row's decision columns are writable and the rest only by the monthly pull.
     and not has_table_privilege('authenticated', format('%I.%I', p.schemaname, p.tablename), x.priv)
     and not (x.priv in ('SELECT', 'UPDATE')
              and has_any_column_privilege('authenticated', format('%I.%I', p.schemaname, p.tablename), x.priv));
  if bad is not null then raise exception '4. Policies whose grant is missing: %', bad; end if;

  select string_agg(distinct table_name, ', ') into bad
    from information_schema.role_table_grants
   where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type = 'TRUNCATE';
  if bad is not null then raise exception '5. TRUNCATE is granted on: %', bad; end if;

  select string_agg(p.proname, ', ') into bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and has_function_privilege('anon', p.oid, 'execute')
     and p.proname not in ('claim_reset_link', 'invite_for_token', 'syd_key_ok');
  if bad is not null then raise exception '6. Callable signed out with the owner''s rights: %', bad; end if;

  select string_agg(distinct tablename, ', ') into bad
    from pg_policies
   where schemaname = 'public' and tablename like 'payroll\_%'
     and (coalesce(qual, '') || coalesce(with_check, '')) ~* '(reviewer|time_card_reviewer)';
  if bad is not null then raise exception '7. The reviewer role or switch is named in a policy on: %', bad; end if;

  -- Property scope (permissions part 4). A new table that names a property, a policy, a
  -- case, a run... must say how a limited person's part is decided, or be listed here.
  select string_agg(distinct c.table_name, ', ') into bad
    from information_schema.columns c
    join pg_class k on k.relname = c.table_name and k.relnamespace = 'public'::regnamespace and k.relkind in ('r', 'p')
   where c.table_schema = 'public'
     and c.column_name in ('property_id', 'location_id', 'property_short', 'aw_property_id', 'policy_id', 'case_id',
       'claim_id', 'recommendation_id', 'notice_id', 'cycle_id', 'quote_id', 'order_id', 'run_id', 'short_name',
       'location_key', 'tenant_id', 'property', 'property_name', 'building_id', 'allocation_id', 'letter_id',
       'review_id', 'entity_id')
     and c.table_name not in (
       'property_links',  -- read only by people who manage permissions
       'rm_session')      -- the portal's own Rent Manager login, not property data
     and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.table_name
                       and p.policyname = c.table_name || '_scope' and p.permissive = 'RESTRICTIVE');
  if bad is not null then raise exception '8. Tables that ignore property limits: %', bad; end if;
  -- Files follow the limit too: collections-docs by its case (collections_docs_scope),
  -- policy-documents only for people with no limit (policy_docs_scope: a policy's files cover
  -- every property on it). inventory-files has no policy for signed-in people at all: the server
  -- signs each upload and download after its own check (2027-01-10-inventory.sql), and the next
  -- check keeps it so. A new bucket must say how before it is added here.
  select string_agg(id, ', ') into bad from storage.buckets where id not in ('collections-docs', 'policy-documents', 'compliance-docs', 'inventory-files');
  if bad is not null then raise exception '8. Storage buckets with no property-limit decision: %', bad; end if;
  if exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
              and (coalesce(qual, '') || coalesce(with_check, '')) like '%inventory-files%') then
    raise exception '8. The inventory-files bucket has a policy for signed-in people; the server signs its files instead.';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                  and policyname = 'collections_docs_scope' and permissive = 'RESTRICTIVE') then
    raise exception '8. The collections-docs bucket ignores property limits.';
  end if;
  -- compliance-docs follows the limit by its own restrictive policy, as collections-docs does.
  if exists (select 1 from storage.buckets where id = 'compliance-docs')
     and not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                      and policyname = 'compliance_docs_scope' and permissive = 'RESTRICTIVE') then
    raise exception '8. The compliance-docs bucket ignores property limits.';
  end if;
  -- Once an area shows limited people their part (limited_cap 'part'), the policy files must
  -- stay with people who have no limit (scripts/sql/2026-11-19-property-scope-their-part.sql).
  if exists (select 1 from public.perm_catalog where limited_cap = 'part' and key = 'insurance.policies')
     and not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                      and policyname = 'policy_docs_scope' and permissive = 'RESTRICTIVE') then
    raise exception '8. The policy-documents bucket ignores property limits.';
  end if;

  -- Rent Manager is the source (scripts/sql/2026-11-18-rm-property-source.sql). A new table
  -- that names a property points at public.properties, or names a Rent Manager location and
  -- property itself (location_id with property_short / property, as Collections and
  -- Compliance do), never a property of its own making.
  select string_agg(c.table_name, ', ') into bad
    from information_schema.columns c
    join pg_class k on k.relname = c.table_name and k.relnamespace = 'public'::regnamespace and k.relkind in ('r', 'p')
   where c.table_schema = 'public' and c.column_name = 'property_id'
     and c.table_name not in (
       'compliance_inspections', 'compliance_work_orders', 'appwork_tub_orders',  -- AppWork's own property ids, linked on the property list
       'compliance_tech_inspections',
       'rm_properties')                                                             -- Rent Manager's own list: the source itself
     and not exists (
       select 1 from pg_constraint f
        where f.conrelid = k.oid and f.contype = 'f' and f.confrelid = 'public.properties'::regclass
          and f.conkey = array[(select attnum from pg_attribute where attrelid = k.oid and attname = 'property_id')]);
  if bad is not null then raise exception '9. property_id columns that don''t point at the property list: %', bad; end if;

  -- One property foundation (docs/property-foundation-plan.md, owner Dec 15 2026): a table that names a
  -- property by another key (Rent Manager's short code or name, AppWork's id, Payroll's short name) also
  -- carries property_id -> properties, filled from that key (private.property_for_rm, property_for_appwork),
  -- so every module filters, groups and limits by the same id. The tables named below move in the plan's
  -- later phases; this list only shrinks.
  select string_agg(distinct k.relname, ', ') into bad
    from pg_class k join pg_attribute a on a.attrelid = k.oid and a.attnum > 0 and not a.attisdropped
   where k.relnamespace = 'public'::regnamespace and k.relkind in ('r', 'p')
     and a.attname in ('property_short', 'property_name', 'property', 'aw_property_id', 'aw_property_name', 'short_name', 'short_names', 'rm_property')
     and k.relname not in (
       'rm_properties',                                                         -- Rent Manager's own list: the source itself
       -- phase 2: their property_id is AppWork's id, renamed aw_property_id beside a new property_id
       'compliance_work_orders', 'compliance_inspections', 'compliance_tech_inspections', 'compliance_make_readies',
       'appwork_tub_orders', 'appwork_rm_units', 'appwork_paint_jobs',
       'compliance_mr_items', 'compliance_mr_item_crews', 'compliance_mr_writes',
       -- phase 3: Payroll's own short names, moved onto properties with the pay runs replayed
       -- (payroll_properties carries property_id from its confirmed link since Dec 16 2026)
       'payroll_units', 'payroll_invoice_targets', 'payroll_manager_assignments')
     and not exists (
       select 1 from pg_constraint f join pg_attribute fa on fa.attrelid = f.conrelid and fa.attnum = any (f.conkey)
        where f.conrelid = k.oid and f.contype = 'f' and f.confrelid = 'public.properties'::regclass and fa.attname = 'property_id');
  if bad is not null then
    raise exception '9. Tables that name a property by another key without property_id beside it (docs/property-foundation-plan.md): %', bad;
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'properties_source' and tgrelid = 'public.properties'::regclass) then
    raise exception '9. The property list no longer keeps Rent Manager as its source (trigger properties_source is missing).';
  end if;
  select string_agg(name, ', ') into bad from public.properties
   where parent_property_id is null and rm_property_id is null and active and source is distinct from 'insurance';   -- Insurance's own, not in Rent Manager yet
  if bad is not null then
    raise exception '9. Properties not tied to Rent Manager yet (Administration > Properties): %', bad;
  end if;

  -- 10. Pages and parts, not the older areas or the old role.
  select string_agg(distinct p.schemaname || '.' || p.tablename || ': ' || m[1], ', ') into bad
    from pg_policies p
    cross join lateral regexp_matches(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''),
                                      'private\.can\(''([a-z_.]+)''::text', 'g') m
    -- A retired key (no source: carrier portal logins, owner Nov 2026) is None for everyone, so a rule
    -- naming it opens nothing: the data is kept and no one reads it until a page is built for it.
    join public.perm_catalog c on c.key = m[1] and c.derived and c.kind = 'area' and c.source is not null
   where p.permissive = 'PERMISSIVE';
  if bad is not null then raise exception '10. Policies checking an older area instead of a page or part: %', bad; end if;
  select string_agg(tablename || '.' || policyname, ', ') into bad from pg_policies
   where (coalesce(qual, '') || coalesce(with_check, '')) ~* '(current_role_is|has_module|module_access)';
  if bad is not null then raise exception '10. Policies reading the old role or module switch: %', bad; end if;
  select string_agg(n.nspname || '.' || p.proname, ', ') into bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and p.prokind = 'f'
     -- On pg_proc itself, so Postgres drops the extensions' 3,000-odd functions before the pattern below
     -- (it ran on every function first: 2.3 s on the throttled test project, which timed CI out on Dec 16 2026).
     and p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
     and p.proname not in ('current_role_is', 'has_module', 'handle_new_auth_user', 'guard_self_profile_edit')
     -- Comments and quoted strings are taken out first, in one pass so a quote inside a comment can't
     -- throw it: private.shows says "not the old profiles.role" in a comment and was flagged for it on
     -- live, and private.security_check() holds these very words as its own pattern (Nov 2026).
     -- Code that reads the role is still caught (scripts/sql/test-security-check.sql).
     and regexp_replace(p.prosrc, '''([^'']|'''')*''|--[^\n]*|/\*([^*]|\*+[^*/])*\*+/', ' ', 'g')
         ~* '(current_role_is|has_module|module_access|\.role\M|role::text)';
  if bad is not null then raise exception '10. Functions deciding by the old role: %', bad; end if;

  -- 11. Writes need Edit on the part that owns the table (or an action that itself needs Edit).
  select string_agg(schemaname || '.' || tablename || '.' || policyname, ', ') into bad
    from pg_policies
   where schemaname in ('public', 'storage') and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ '''view''::text|sees_module\(|works_in_a_module\(';
  if bad is not null then raise exception '11. Write rules a read permission meets: %', bad; end if;
  select string_agg(schemaname || '.' || tablename || '.' || policyname, ', ') into bad
    from pg_policies
   where schemaname in ('public', 'storage') and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
     and roles && array['authenticated', 'public']::name[]
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) !~ '''edit''::text|''allow''::text|is_perm_admin\(';
  if bad is not null then raise exception '11. Write rules that check no permission: %', bad; end if;

  -- 12. Columns signed-in people can't read are hidden on purpose (keep the list as
  -- private.security_check() has it: 2026-12-05-security-check-hidden-columns.sql).
  select string_agg(c.relname || '.' || a.attname, ', ' order by c.relname, a.attname) into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
   where c.relkind in ('r', 'p', 'v', 'm')
     and has_any_column_privilege('authenticated', c.oid, 'SELECT')
     and not has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT')
     and not exists (select 1 from private.hidden_columns h where h.tbl = c.relname and h.col = a.attname)
     and (c.relname, a.attname::text) not in (
       ('signup_invites', 'token'), ('payroll_approvals', 'token'),
       ('change_log', 'old_value'), ('change_log', 'new_value'), ('change_log', 'row_snapshot'),
       ('collections_events', 'text'), ('policy_actions', 'summary'), ('policy_actions', 'prior'));
  if bad is not null then raise exception '12. Columns signed-in people can''t read, not hidden on purpose: %', bad; end if;

  -- 13. A trigger function that reads a table with hidden columns runs with the owner's rights.
  --     Run as the signed-in person it can't read them, and every write it guards fails with
  --     "permission denied" (assert_allocations_tie, then assert_policy_ready: going live,
  --     Nov 25-26 2026). A comment or a quoted word naming the table is not a read.
  select string_agg(distinct n.nspname || '.' || p.proname || ' reads ' || h.tbl, ', ') into bad
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join (select distinct tbl from private.hidden_columns) h
      on regexp_replace(p.prosrc, '''([^'']|'''')*''|--[^\n]*|/\*([^*]|\*+[^*/])*\*+/', ' ', 'g') ~* ('\m' || h.tbl || '\M')
   where n.nspname in ('public', 'private') and not p.prosecdef
     and exists (select 1 from pg_trigger t where t.tgfoid = p.oid and not t.tgisinternal);
  if bad is not null then raise exception '13. Trigger functions that read hidden columns as the signed-in person: %', bad; end if;

  -- 14. New functions start closed to signed-out visitors. With no global default for this role,
  --     Postgres gives every new function to PUBLIC; Supabase's default for public adds anon.
  select string_agg(x, '; ') into bad from (
    select 'new functions are executable by everyone (PUBLIC)' as x
     where not exists (select 1 from pg_default_acl d
                        where d.defaclrole = (select oid from pg_roles where rolname = current_user)
                          and d.defaclnamespace = 0 and d.defaclobjtype = 'f')
        or exists (select 1 from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a
                    where d.defaclrole = (select oid from pg_roles where rolname = current_user)
                      and d.defaclnamespace = 0 and d.defaclobjtype = 'f' and a.grantee = 0)
    union all
    select 'new functions in public are executable by anon'
     where exists (select 1 from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a
                    where d.defaclrole = (select oid from pg_roles where rolname = current_user)
                      and d.defaclnamespace = 'public'::regnamespace and d.defaclobjtype = 'f'
                      and a.grantee = 'anon'::regrole)) s;
  if bad is not null then raise exception '14. New functions start open signed out: %', bad; end if;

  -- 15. Every table people can write keeps a change log (keep as private.security_check() rule 13 has it:
  --     2027-01-26-shared-change-log-security-check.sql).
  select string_agg(c.relname, ', ' order by c.relname) into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname not like 'syd\_%'
     and (has_table_privilege('authenticated', c.oid, 'INSERT') or has_any_column_privilege('authenticated', c.oid, 'UPDATE'))
     and not exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                      where t.tgrelid = c.oid and not t.tgisinternal and t.tgenabled <> 'D'
                        and p.prosrc ~* 'insert\s+into\s+(public\.)?change_log\M')
     and not exists (select 1 from private.change_log_exempt e where e.tbl = c.relname);
  if bad is not null then raise exception '15. Tables people can change with no change-log trigger (add one, or list it on private.change_log_exempt with why): %', bad; end if;

  raise notice 'All fifteen checks pass.';
end $$;
