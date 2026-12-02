/*
 * Permissions: pages and parts, step 4. profiles.role decides nothing (owner, Nov 2026).
 *
 * Access comes only from a person's role (perm_templates), their own settings, the reviewer switch
 * and their property limit. The old role column (admin/editor/viewer/reviewer) and module_access
 * stay in the table until 2026-12-xx-drop-old-roles.sql, applied a week after the new code is live
 * with no problems (answer 6); nothing reads them for access after this file.
 *
 *   - guard_self_profile_edit: someone who doesn't manage permissions still can't change their own
 *     active flag or email (or the old role); "manages permissions" replaces "is an admin".
 *   - protect_last_admin: gone. check_perm_managers (2026-11-15) already keeps at least one active
 *     person who manages permissions, and stops anyone taking it from themselves.
 *   - handle_new_auth_user: the very first account starts as Administrator; module_access is no
 *     longer written. Sign-up stays by invitation only.
 *   - profile_start_template: an invitation's plan (role, settings, property limit, reviewer switch)
 *     is applied as before, as the person who planned it. An invitation without a plan gives no
 *     access until someone sets it on Permissions (the old role no longer picks a template).
 */
begin;

-- Step 4 of the pages-and-parts migrations (docs/permissions-plan.md §6): refuse out of order.
do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 3) then
    raise exception 'Apply the pages-and-parts migrations in order: step 3 (2026-11-25-permissions-shared-reads.sql) first.';
  end if;
  if exists (select 1 from private.perm_migrations where step = 4) then
    raise exception 'Step 4 (2026-11-25-permissions-no-roles.sql) is already applied.';
  end if;
end $$;

create or replace function private.guard_self_profile_edit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return new;                                   -- service role or a trigger
  end if;
  if new.id = auth.uid() and not private.is_perm_admin() then
    if new.role is distinct from old.role
       or new.active is distinct from old.active
       or new.email is distinct from old.email then
      raise exception 'You can change your name, not your access or email address.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_protect_admin on public.profiles;
drop function if exists private.protect_last_admin();

create or replace function private.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  inv signup_invites%rowtype;
  first_user boolean;
begin
  select count(*) = 0 into first_user from profiles;

  select * into inv from signup_invites
   where lower(email) = lower(new.email)
     and claimed_at is null and revoked_at is null and expires_at > now()
   order by created_at desc limit 1;

  if inv.id is null and not first_user then
    raise exception 'Sign-ups are by invitation only. Ask an administrator to invite %.', new.email;
  end if;

  -- The old role column is still filled (it is dropped later) but decides nothing.
  insert into profiles (id, full_name, email, role, active, invited_by, perm_template)
  values (
    new.id,
    coalesce(inv.full_name, new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    new.email,
    case when first_user then 'admin' else coalesce(inv.role, 'viewer') end,
    true,
    inv.invited_by,
    case when first_user then 'administrator' end
  )
  on conflict (id) do nothing;

  if inv.id is not null then
    update signup_invites set claimed_at = now() where id = inv.id;
  end if;
  return new;
end;
$$;

create or replace function private.profile_start_template() returns trigger
  language plpgsql security definer set search_path = public as $$
declare
  inv record;
  claims text; sub text; failed text;
begin
  if new.perm_template is not null then return new; end if;
  select id, perm_template, perm_changes, perm_scope, access_set_by, time_card_reviewer into inv
    from signup_invites where lower(email) = lower(new.email)
   order by created_at desc limit 1;

  if inv.perm_template is not null or coalesce(inv.time_card_reviewer, false) then
    claims := current_setting('request.jwt.claims', true);
    sub := current_setting('request.jwt.claim.sub', true);
    begin
      if inv.access_set_by is null then raise exception 'nobody is recorded as having planned it'; end if;
      -- As the person who planned it: apply_access_changes checks they still manage permissions.
      perform set_config('request.jwt.claims', json_build_object('sub', inv.access_set_by, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', inv.access_set_by::text, true);
      perform public.apply_access_changes(new.id, coalesce(inv.perm_template, 'no_access'), coalesce(inv.perm_changes, '{}'::jsonb),
                                          coalesce(inv.perm_scope, '[]'::jsonb), 'Set on the invitation',
                                          coalesce(inv.time_card_reviewer, false));
    exception when others then
      failed := sqlerrm;
    end;
    perform set_config('request.jwt.claims', coalesce(claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(sub, ''), true);
    if failed is null then return new; end if;
    -- Fails closed: no access until someone sets it on Permissions.
    update profiles set perm_template = 'no_access', time_card_reviewer = false where id = new.id;
    delete from perm_overrides where profile_id = new.id;
    insert into perm_audit (actor, profile_id, what, after, note)
    values (null, new.id, 'template', 'no_access',
            'Joined from an invitation, but the access planned on it could not be applied (' || failed || '): no access until it is set on Permissions');
    return new;
  end if;

  -- No plan on the invitation: no access until someone sets it (the old role picks nothing).
  update profiles set perm_template = 'no_access' where id = new.id;
  insert into perm_audit (actor, profile_id, what, after, note)
  values (null, new.id, 'template', 'no_access', 'Joined from an invitation with no access planned: none until it is set on Permissions');
  return new;
end;
$$;

-- Nothing in the database reads the old role or module switch for access any more.
do $$
declare bad text;
begin
  select string_agg(n.nspname || '.' || p.proname, ', ') into bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and p.prokind = 'f'
     and p.proname not in ('current_role_is', 'has_module', 'handle_new_auth_user', 'guard_self_profile_edit')
     and p.prosrc ~* '(current_role_is|has_module|module_access|\.role\M|role::text)';
  if bad is not null then raise exception 'Still reading the old role: %', bad; end if;
  select string_agg(tablename || '.' || policyname, ', ') into bad from pg_policies
   where (coalesce(qual, '') || coalesce(with_check, '')) ~* '(current_role_is|has_module|module_access|\mrole\M)';
  if bad is not null then raise exception 'A policy still reads the old role: %', bad; end if;
end $$;

insert into private.perm_migrations (step, name) values (4, '2026-11-25-permissions-no-roles.sql');

commit;
