/*
 * Permissions: fixes from the independent security review (docs/permissions-review.md, Nov 2026).
 * Step 12 of the pages-and-parts migrations: apply after 2026-11-25-permissions-owner-writes.sql.
 *
 *   C2  An invitation's plan is applied only from the invitation being accepted (open, not withdrawn,
 *       not expired), never from an older or withdrawn one for the same address. Together with
 *       2026-11-18-security-people-invitations.sql (the address, link and dates of an invitation can't
 *       be changed), planned access reaches only the address it was planned for.
 *   H1  Saving on Permissions works: the check that a part isn't above its page reads the person's
 *       settings through a function only someone who manages permissions may call, instead of one
 *       no signed-in person may call. (Every save failed with "permission denied".)
 *   R1  A switched-off person's settings are read as they are, not as None: they can be edited, and
 *       "Save as role" from them saves what they have.
 *   R2  The all-access role (Administrator) has no settings of its own to save: it gives everything.
 *   R3  A role that open invitations plan can't be deleted without choosing where they move.
 *   L3  "Save as role" never overwrites an existing role.
 *   L1  Whether an address may get portal links is asked by the server only (portal_readers).
 *   H6  A review row's tenant, balance, flags and case come from the monthly pull (the server) only:
 *       people set the decision, its date and note, and a row points only at the case it opened.
 *   H7  The test tenant is one marked as a test tenant (collections_test_tenants), which only someone
 *       who manages permissions marks; the server refuses any other.
 *   M2  Each settings section is enforced in the database too: Edit on Letters can't change
 *       Automation. The test tenant is changed only by the server.
 */
begin;

do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 11) then
    raise exception 'Apply the pages-and-parts migrations in order: step 11 (2026-11-25-permissions-owner-writes.sql) first.';
  end if;
  if exists (select 1 from private.perm_migrations where step = 12) then
    raise exception 'Step 12 (2026-11-25-permissions-review-fixes.sql) is already applied.';
  end if;
end $$;

-- Changes one piece of an existing function, refusing if the piece isn't there as expected.
create or replace function pg_temp.patch(f regprocedure, a text, b text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(f);
begin
  if position(a in d) = 0 then raise exception 'Can''t change %: the text to change isn''t there.', f; end if;
  execute replace(d, a, b);
end $$;

/* ------------------------------------------------------------- H1, R1 */

-- A person's levels as if switched on and before any property cap: what their settings give.
do $$
declare d text := pg_get_functiondef('private.perm_levels_new(uuid,boolean)'::regprocedure);
begin
  if position('coalesce(p.active, false) as active' in d) = 0 then raise exception 'perm_levels_new is not as expected.'; end if;
  execute replace(replace(d, 'FUNCTION private.perm_levels_new(', 'FUNCTION private.perm_levels_as_active('),
                  'coalesce(p.active, false) as active', 'true as active');
end $$;
revoke all on function private.perm_levels_as_active(uuid, boolean) from public, anon, authenticated;

create or replace function private.perm_levels_settings(uid uuid)
returns table (key text, level text, source text)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not private.is_perm_admin() then
    raise exception 'Only someone who manages permissions can read a person''s settings.';
  end if;
  return query select * from private.perm_levels_as_active(uid, false);
end;
$$;
revoke all on function private.perm_levels_settings(uuid) from public, anon;
grant execute on function private.perm_levels_settings(uuid) to authenticated;

select pg_temp.patch('public.apply_permission_changes(uuid,text,jsonb,text)',
  'private.perm_levels_new(p_profile, false)', 'private.perm_levels_settings(p_profile)');

/* ------------------------------------------------------------ R2, R3, L3 */

select pg_temp.patch('public.save_role(text,text,text,jsonb,text)',
  'if p_key !~ ''^[a-z][a-z0-9_]{1,40}$'' then raise exception ''That role key isn''''t valid.''; end if;',
  'if p_key !~ ''^[a-z][a-z0-9_]{1,40}$'' then raise exception ''That role key isn''''t valid.''; end if;
  if exists (select 1 from perm_templates where key = p_key and all_access) and coalesce(p_grants, ''{}''::jsonb) <> ''{}''::jsonb then
    raise exception ''This role gives everything, including pages added later, so it has no settings of its own.'';
  end if;');

select pg_temp.patch('public.save_role_from_person(uuid,text,text,text)',
  'if not private.is_perm_admin() then raise exception ''Only someone who manages permissions can change roles.''; end if;',
  'if not private.is_perm_admin() then raise exception ''Only someone who manages permissions can change roles.''; end if;
  if exists (select 1 from perm_templates where key = p_key) then
    raise exception ''There is already a role like that. Give the new role another name.'';
  end if;');
-- Both reads of the person's levels, as for Apply.
do $$
declare d text := pg_get_functiondef('public.save_role_from_person(uuid,text,text,text)'::regprocedure);
begin
  if (length(d) - length(replace(d, 'private.perm_levels_new(p_profile, false)', ''))) / length('private.perm_levels_new(p_profile, false)') <> 2 then
    raise exception 'save_role_from_person is not as expected.';
  end if;
  execute replace(d, 'private.perm_levels_new(p_profile, false)', 'private.perm_levels_settings(p_profile)');
end $$;

select pg_temp.patch('public.delete_role(text,text)',
  '  update signup_invites set perm_template = p_move_to',
  '  if exists (select 1 from signup_invites where perm_template = p_key and claimed_at is null and revoked_at is null)
     and (p_move_to is null or not exists (select 1 from perm_templates where key = p_move_to)) then
    raise exception ''Open invitations plan this role. Choose a role to move them to first.'';
  end if;
  update signup_invites set perm_template = p_move_to');

/* -------------------------------------------------------------------- C2 */

select pg_temp.patch('private.profile_start_template()',
  '    from signup_invites where lower(email) = lower(new.email)
   order by created_at desc limit 1;',
  '    from signup_invites where lower(email) = lower(new.email)
     and claimed_at is null and revoked_at is null and expires_at > now()
   order by created_at desc limit 1;');

/* -------------------------------------------------------------------- L1 */

revoke execute on function public.portal_readers(text[], text) from authenticated;

/* -------------------------------------------------------------------- H6 */

drop policy if exists collections_reviews_insert on public.collections_reviews;
revoke insert, update on public.collections_reviews from authenticated;
grant update (decision, wait_until, decision_note, decided_by, decided_at, case_id) on public.collections_reviews to authenticated;

create or replace function private.guard_review_row() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if new.case_id is distinct from old.case_id and new.case_id is not null
     and not exists (select 1 from collections_cases c where c.id = new.case_id and c.review_id = new.id) then
    raise exception 'A review row can only point at the case it opened.';
  end if;
  if new.decided_by is distinct from old.decided_by and new.decided_by is not null and new.decided_by <> auth.uid() then
    raise exception 'A decision is recorded as the person who made it.';
  end if;
  return new;
end;
$$;
drop trigger if exists collections_reviews_guard on public.collections_reviews;
create trigger collections_reviews_guard before update on public.collections_reviews
  for each row execute function private.guard_review_row();

/* -------------------------------------------------------------------- H7 */

create table if not exists public.collections_test_tenants (
  location_id int not null,
  tenant_id int not null,
  name text not null,
  marked_by uuid references public.profiles(id),
  marked_at timestamptz not null default now(),
  primary key (location_id, tenant_id));
alter table public.collections_test_tenants enable row level security;
drop policy if exists collections_test_tenants_read on public.collections_test_tenants;
create policy collections_test_tenants_read on public.collections_test_tenants for select to authenticated
  using ((select private.can('collections.settings.testing', 'view')));
drop policy if exists collections_test_tenants_write on public.collections_test_tenants;
create policy collections_test_tenants_write on public.collections_test_tenants for all to authenticated
  using ((select private.is_perm_admin())) with check ((select private.is_perm_admin()));
-- Test tenants are a whole-portal setting: not for someone limited to certain properties.
drop policy if exists collections_test_tenants_scope on public.collections_test_tenants;
create policy collections_test_tenants_scope on public.collections_test_tenants as restrictive for all to authenticated
  using ((select private.scope_all())) with check ((select private.scope_all()));
revoke all on public.collections_test_tenants from anon, authenticated;
grant select, insert, update, delete on public.collections_test_tenants to authenticated;
-- The test tenant chosen today is the one a manager already chose: it stays marked.
insert into public.collections_test_tenants (location_id, tenant_id, name)
select (test_tenant->>'location_id')::int, (test_tenant->>'tenant_id')::int, coalesce(test_tenant->>'name', 'Test tenant')
  from public.collections_settings where test_tenant ? 'tenant_id'
on conflict do nothing;

/* -------------------------------------------------------------------- M2 */

-- Which columns each settings section holds (lib/collections-settings-sections.ts and
-- lib/compliance-settings-sections.ts say the same; test:permissions keeps them equal).
create or replace function private.guard_settings_sections() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := to_jsonb(old); n jsonb := to_jsonb(new); s record;
begin
  if auth.uid() is null then return new; end if;
  for s in select * from (values
    ('collections_settings', 'collections.settings.timeline', 'Timeline', array['review_day', 'review_friday_to_monday', 'min_balance', 'quit_days', 'validity_days', 'reinstatement_wait_days', 'prequit_days', 'quit_from', 'excluded_codes', 'location_ids', 'excluded_properties', 'paid_threshold']),
    ('collections_settings', 'collections.settings.people', 'People', array['lead_email', 'supervisor_email', 'attorney_email', 'marshal_email']),
    ('collections_settings', 'collections.settings.letters', 'Letters', array['ntq_template_name', 'reinstatement_template_name', 'ntq_fee', 'letter_merge_path', 'letter_profiles', 'right_to_counsel_path']),
    ('collections_settings', 'collections.settings.payments', 'Payments', array['online_refs', 'alloc_lookback_days', 'alloc_auto_fix', 'rm_tenant_url', 'calls_per_run']),
    ('collections_settings', 'collections.settings.automation', 'Automation', array['automation_on', 'ai_on']),
    ('compliance_settings', 'compliance.settings.move_outs', 'Move-out inspection', array['inspect_days', 'move_out_templates']),
    ('compliance_settings', 'compliance.settings.technicians', 'Technician', array['open_limit', 'stale_days', 'min_to_rank', 'exclude_techs'])
  ) v(tbl, part, label, cols) where v.tbl = tg_table_name loop
    if exists (select 1 from unnest(s.cols) c where (o -> c) is distinct from (n -> c))
       and not private.can(s.part, 'edit') then
      raise exception 'You may not change the % settings.', s.label;
    end if;
  end loop;
  if tg_table_name = 'collections_settings' and (o -> 'test_tenant') is distinct from (n -> 'test_tenant') then
    raise exception 'The test tenant is chosen on Collections setup › Testing.';
  end if;
  return new;
end;
$$;
drop trigger if exists collections_settings_sections on public.collections_settings;
create trigger collections_settings_sections before update on public.collections_settings
  for each row execute function private.guard_settings_sections();
drop trigger if exists compliance_settings_sections on public.compliance_settings;
create trigger compliance_settings_sections before update on public.compliance_settings
  for each row execute function private.guard_settings_sections();

insert into private.perm_migrations (step, name) values (12, '2026-11-25-permissions-review-fixes.sql');

commit;
