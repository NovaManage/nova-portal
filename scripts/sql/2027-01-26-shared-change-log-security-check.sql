/*
 * The weekly security check (private.security_check) gets rule 13, the same as check-security.sql rule 15:
 * every table signed-in people can write has a change-log trigger, or is on private.change_log_exempt with
 * why (portal consistency sweep B6, Dec 15 2026). Otherwise the function is exactly as
 * 2027-01-25-property-foundation-security-check.sql has it.
 * Apply after 2027-01-26-shared-change-log.sql (which makes private.change_log_exempt).
 */
begin;

create or replace function private.security_check()
returns table (rule int, title text, ok boolean, detail text)
language plpgsql stable security definer set search_path = public, pg_catalog as $$
declare bad text; more text;
begin
  -- 1. Every table in public has row level security on.
  select string_agg(c.relname, ', ' order by c.relname) into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  rule := 1; title := 'Every table has row level security on'; ok := bad is null;
  detail := case when bad is null then null else 'Tables without row level security: ' || bad end; return next;

  -- 2. Every view has security_invoker = on.
  select string_agg(c.relname, ', ' order by c.relname) into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'v'
     and not coalesce(c.reloptions::text[] @> array['security_invoker=on'], false);
  rule := 2; title := 'Every view runs as the person reading it (security_invoker)'; ok := bad is null;
  detail := case when bad is null then null else 'Views without security_invoker: ' || bad end; return next;

  -- 3. anon holds nothing outside the syd_* board.
  select string_agg(distinct table_name, ', ') into bad
    from information_schema.role_table_grants
   where table_schema = 'public' and grantee = 'anon' and table_name not like 'syd\_%';
  rule := 3; title := 'Signed-out visitors hold nothing outside the board'; ok := bad is null;
  detail := case when bad is null then null else 'anon holds privileges on: ' || bad end; return next;

  -- 4. A policy for signed-in people has the grant it needs.
  select string_agg(distinct p.tablename || ' (' || x.priv || ')', ', ') into bad
    from pg_policies p
    cross join lateral (select unnest(case p.cmd when 'ALL' then array['SELECT', 'INSERT', 'UPDATE', 'DELETE']
                                                 else array[p.cmd] end) as priv) x
   where p.schemaname = 'public' and p.tablename not like 'syd\_%'
     and not (p.tablename = 'portal_credentials' and x.priv = 'DELETE')
     and (p.roles && array['authenticated', 'public']::name[])
     and p.permissive = 'PERMISSIVE'
     and not has_table_privilege('authenticated', format('%I.%I', p.schemaname, p.tablename), x.priv)
     and not (x.priv in ('SELECT', 'UPDATE')
              and has_any_column_privilege('authenticated', format('%I.%I', p.schemaname, p.tablename), x.priv));
  rule := 4; title := 'Every rule has the grant it needs'; ok := bad is null;
  detail := case when bad is null then null else 'Policies whose grant is missing: ' || bad end; return next;

  -- 5. Nobody signed in can TRUNCATE.
  select string_agg(distinct table_name, ', ') into bad
    from information_schema.role_table_grants
   where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type = 'TRUNCATE';
  rule := 5; title := 'Nobody signed in can empty a table'; ok := bad is null;
  detail := case when bad is null then null else 'TRUNCATE is granted on: ' || bad end; return next;

  -- 6. Only the functions a signed-out visitor needs are callable signed out.
  select string_agg(p.proname, ', ' order by p.proname) into bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and has_function_privilege('anon', p.oid, 'execute')
     and p.proname not in ('claim_reset_link', 'invite_for_token', 'syd_key_ok');
  rule := 6; title := 'Signed-out visitors can call only what they need'; ok := bad is null;
  detail := case when bad is null then null else 'Callable signed out with the owner''s rights: ' || bad end; return next;

  -- 7. No payroll rule names the reviewer role or switch.
  select string_agg(distinct tablename, ', ') into bad
    from pg_policies
   where schemaname = 'public' and tablename like 'payroll\_%'
     and (coalesce(qual, '') || coalesce(with_check, '')) ~* '(reviewer|time_card_reviewer)';
  rule := 7; title := 'The time-card reviewer reads no payroll table'; ok := bad is null;
  detail := case when bad is null then null else 'The reviewer role or switch is named in a policy on: ' || bad end; return next;

  -- 8. Property limits: every table with a property-shaped column, the storage buckets.
  select string_agg(distinct c.table_name, ', ') into bad
    from information_schema.columns c
    join pg_class k on k.relname = c.table_name and k.relnamespace = 'public'::regnamespace and k.relkind in ('r', 'p')
   where c.table_schema = 'public'
     and c.column_name in ('property_id', 'location_id', 'property_short', 'aw_property_id', 'policy_id', 'case_id',
       'claim_id', 'recommendation_id', 'notice_id', 'cycle_id', 'quote_id', 'order_id', 'run_id', 'short_name',
       'location_key', 'tenant_id', 'property', 'property_name', 'building_id', 'allocation_id', 'letter_id',
       'review_id', 'entity_id')
     and c.table_name not in ('property_links', 'rm_session')
     and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.table_name
                       and p.policyname = c.table_name || '_scope' and p.permissive = 'RESTRICTIVE');
  detail := case when bad is null then null else 'Tables that ignore property limits: ' || bad end;
  -- inventory-files has no policy for signed-in people: the server signs each upload and download
  -- after its own check (2027-01-10-inventory.sql), so a policy on it would be a way around that.
  -- compliance-docs is kept as the test project already has it: it does nothing where that bucket
  -- doesn't exist.
  select string_agg(id, ', ') into more from storage.buckets
   where id not in ('collections-docs', 'policy-documents', 'compliance-docs', 'inventory-files');
  if more is not null then detail := concat_ws('. ', detail, 'Storage buckets with no property-limit decision: ' || more); end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                  and policyname = 'collections_docs_scope' and permissive = 'RESTRICTIVE') then
    detail := concat_ws('. ', detail, 'The collections-docs bucket ignores property limits');
  end if;
  if exists (select 1 from public.perm_catalog where limited_cap = 'part' and key = 'insurance.policies')
     and not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                      and policyname = 'policy_docs_scope' and permissive = 'RESTRICTIVE') then
    detail := concat_ws('. ', detail, 'The policy-documents bucket ignores property limits');
  end if;
  if exists (select 1 from storage.buckets where id = 'compliance-docs')
     and not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                      and policyname = 'compliance_docs_scope' and permissive = 'RESTRICTIVE') then
    detail := concat_ws('. ', detail, 'The compliance-docs bucket ignores property limits');
  end if;
  if exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
              and (coalesce(qual, '') || coalesce(with_check, '')) like '%inventory-files%') then
    detail := concat_ws('. ', detail, 'The inventory-files bucket has a policy for signed-in people; the server signs its files instead');
  end if;
  rule := 8; title := 'Every table and file follows a person''s property limit'; ok := detail is null; return next;

  -- 9. Rent Manager is the source of every property.
  select string_agg(c.table_name, ', ') into bad
    from information_schema.columns c
    join pg_class k on k.relname = c.table_name and k.relnamespace = 'public'::regnamespace and k.relkind in ('r', 'p')
   where c.table_schema = 'public' and c.column_name = 'property_id'
     and c.table_name not in ('compliance_inspections', 'compliance_work_orders', 'appwork_tub_orders',
       'compliance_tech_inspections', 'rm_properties')
     and not exists (
       select 1 from pg_constraint f
        where f.conrelid = k.oid and f.contype = 'f' and f.confrelid = 'public.properties'::regclass
          and f.conkey = array[(select attnum from pg_attribute where attrelid = k.oid and attname = 'property_id')]);
  detail := case when bad is null then null else 'property_id columns that don''t point at the property list: ' || bad end;
  -- One property foundation (docs/property-foundation-plan.md): a table naming a property by another key
  -- (a short code, a name, AppWork's or Payroll's id) carries property_id beside it. The exceptions move
  -- in the plan's later phases; this list only shrinks.
  select string_agg(distinct k.relname, ', ') into more
    from pg_class k join pg_attribute a on a.attrelid = k.oid and a.attnum > 0 and not a.attisdropped
   where k.relnamespace = 'public'::regnamespace and k.relkind in ('r', 'p')
     and a.attname in ('property_short', 'property_name', 'property', 'aw_property_id', 'aw_property_name', 'short_name', 'short_names', 'rm_property')
     and k.relname not in (
       'rm_properties',
       'compliance_work_orders', 'compliance_inspections', 'compliance_tech_inspections', 'compliance_make_readies',
       'appwork_tub_orders', 'appwork_rm_units', 'appwork_paint_jobs',
       'compliance_mr_items', 'compliance_mr_item_crews', 'compliance_mr_writes',
       'payroll_properties', 'payroll_units', 'payroll_invoice_targets', 'payroll_manager_assignments')
     and not exists (
       select 1 from pg_constraint f join pg_attribute fa on fa.attrelid = f.conrelid and fa.attnum = any (f.conkey)
        where f.conrelid = k.oid and f.contype = 'f' and f.confrelid = 'public.properties'::regclass and fa.attname = 'property_id');
  if more is not null then detail := concat_ws('. ', detail, 'Tables that name a property by another key without property_id beside it: ' || more); end if;
  if not exists (select 1 from pg_trigger where tgname = 'properties_source' and tgrelid = 'public.properties'::regclass) then
    detail := concat_ws('. ', detail, 'The property list no longer keeps Rent Manager as its source (trigger properties_source is missing)');
  end if;
  select string_agg(name, ', ' order by name) into more from public.properties
   where parent_property_id is null and rm_property_id is null and active;
  if more is not null then detail := concat_ws('. ', detail, 'Properties not tied to Rent Manager yet (Administration › Properties): ' || more); end if;
  rule := 9; title := 'Every property comes from Rent Manager'; ok := detail is null; return next;

  -- 10. Pages and parts decide every rule, not the older areas or the old role.
  select string_agg(distinct p.schemaname || '.' || p.tablename || ': ' || m[1], ', ') into bad
    from pg_policies p
    cross join lateral regexp_matches(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''),
                                      'private\.can\(''([a-z_.]+)''::text', 'g') m
    join public.perm_catalog c on c.key = m[1] and c.derived and c.kind = 'area' and c.source is not null
   where p.permissive = 'PERMISSIVE';
  detail := case when bad is null then null else 'Policies checking an older area instead of a page or part: ' || bad end;
  select string_agg(tablename || '.' || policyname, ', ') into more from pg_policies
   where (coalesce(qual, '') || coalesce(with_check, '')) ~* '(current_role_is|has_module|module_access)';
  if more is not null then detail := concat_ws('. ', detail, 'Policies reading the old role or module switch: ' || more); end if;
  -- Comments and quoted strings are taken out first, in one pass: private.shows mentions "the old
  -- profiles.role" in a comment, and this function holds these very words as its pattern.
  select string_agg(n.nspname || '.' || p.proname, ', ') into more
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and p.prokind = 'f'
     and p.proname not in ('current_role_is', 'has_module', 'handle_new_auth_user', 'guard_self_profile_edit')
     and regexp_replace(p.prosrc, '''([^'']|'''')*''|--[^\n]*|/\*([^*]|\*+[^*/])*\*+/', ' ', 'g')
         ~* '(current_role_is|has_module|module_access|\.role\M|role::text)';
  if more is not null then detail := concat_ws('. ', detail, 'Functions deciding by the old role: ' || more); end if;
  rule := 10; title := 'Pages and parts decide every rule'; ok := detail is null; return next;

  -- 11. A write needs Edit, an action or managing permissions; View never meets one.
  select string_agg(schemaname || '.' || tablename || '.' || policyname, ', ') into bad
    from pg_policies
   where schemaname in ('public', 'storage') and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ '''view''::text|sees_module\(|works_in_a_module\(';
  detail := case when bad is null then null else 'Write rules a read permission meets: ' || bad end;
  select string_agg(schemaname || '.' || tablename || '.' || policyname, ', ') into more
    from pg_policies
   where schemaname in ('public', 'storage') and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
     and roles && array['authenticated', 'public']::name[]
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) !~ '''edit''::text|''allow''::text|is_perm_admin\(';
  if more is not null then detail := concat_ws('. ', detail, 'Write rules that check no permission: ' || more); end if;
  rule := 11; title := 'Every write needs Edit on the part that owns it'; ok := detail is null; return next;

  -- 12. A column signed-in people can't read is hidden on purpose. A table read column by column
  -- (signup_invites, payroll_approvals, the money tables) only grants the columns that existed when
  -- its grant was written; a column added later is refused, and a read that names it fails whole.
  -- signup_invites.time_card_reviewer had no grant on live, so People listed no open invitation
  -- (Nov 25 2026). Each column below is kept from the session on purpose, and says why.
  select string_agg(c.relname || '.' || a.attname, ', ' order by c.relname, a.attname) into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
   where c.relkind in ('r', 'p', 'v', 'm')
     and has_any_column_privilege('authenticated', c.oid, 'SELECT')
     and not has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT')
     -- A part's columns inside another part's table, read through <table>_seen.
     and not exists (select 1 from private.hidden_columns h where h.tbl = c.relname and h.col = a.attname)
     and (c.relname, a.attname::text) not in (
       ('signup_invites', 'token'),        -- the join link alone creates the account (security review C3)
       ('payroll_approvals', 'token'),     -- the approval link (2026-11-10-approval-token-private.sql)
       ('change_log', 'old_value'),        -- read through v_change_log, which hides a hidden column's
       ('change_log', 'new_value'),        --   before and after (2026-11-25-permissions-column-parts.sql)
       ('change_log', 'row_snapshot'),
       ('collections_events', 'text'),     -- read through collections_events_seen (same migration)
       ('policy_actions', 'summary'),      -- read through the policy actions view (same migration)
       ('policy_actions', 'prior'));
  detail := case when bad is null then null
    else 'Columns signed-in people can''t read, and nothing says they are hidden on purpose (grant select on the column, or list it here with why): ' || bad end;
  rule := 12; title := 'Every column signed-in people can''t read is hidden on purpose'; ok := detail is null; return next;

  -- 13. Every table signed-in people can write keeps a record of what they change: a change-log trigger
  -- (any trigger function that inserts into change_log), or a line on private.change_log_exempt saying
  -- why not (a log of its own, a run, a copy of another system). Before Dec 15 2026 tables people edit
  -- (Rent Manager's property marks, tub and paint pay, unit types, documents) had none, and nobody noticed.
  select string_agg(c.relname, ', ' order by c.relname) into bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname not like 'syd\_%'
     and (has_table_privilege('authenticated', c.oid, 'INSERT') or has_any_column_privilege('authenticated', c.oid, 'UPDATE'))
     and not exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                      where t.tgrelid = c.oid and not t.tgisinternal and t.tgenabled <> 'D'
                        and p.prosrc ~* 'insert\s+into\s+(public\.)?change_log\M')
     and not exists (select 1 from private.change_log_exempt e where e.tbl = c.relname);
  detail := case when bad is null then null
    else 'Tables people can change with no change-log trigger (add one, or list the table on private.change_log_exempt with why): ' || bad end;
  rule := 13; title := 'Every table people change keeps a change log'; ok := detail is null; return next;
end $$;
revoke all on function private.security_check() from public, anon, authenticated;
grant execute on function private.security_check() to service_role;

commit;
