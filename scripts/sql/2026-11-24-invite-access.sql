/*
 * People: a person's access is set when they are invited, and applied when they accept
 * (review finding ADM-10, owner Nov 2026).
 *
 * Until now an invitation carried only a role (which picked the starting template) and the
 * sections, and everything else waited until the person had joined, so onboarding meant
 * inviting, waiting, then going to Permissions. Now the invitation can hold the same draft
 * Permissions applies: a template, own settings (area key -> level), and a property limit.
 *
 *   - Only someone who manages permissions can plan access, and only on an invitation not yet
 *     used or withdrawn (private.guard_invite_access). Who planned it is recorded by the
 *     database (access_set_by), never taken from the caller.
 *   - When the person accepts, private.profile_start_template applies the plan through
 *     public.apply_access_changes, as the person who planned it, so every rule Permissions
 *     holds is held here too (a valid template and levels, nobody who manages permissions
 *     limited to some properties, the audit trail).
 *   - If the plan can't be applied (for example its planner no longer manages permissions),
 *     the new person gets no access at all until someone sets it on Permissions, and the
 *     audit says why. Fails closed.
 *   - An invitation without a plan behaves as before: the role picks the template and the
 *     sections left off are closed.
 *
 * Sign-up stays by invitation only (private.handle_new_auth_user is unchanged): single-use,
 * expiring tokens, and invite_for_token tells the sign-up page nothing about the plan.
 */
begin;

alter table public.signup_invites
  add column if not exists perm_template text references public.perm_templates(key),
  add column if not exists perm_changes jsonb,
  add column if not exists perm_scope jsonb,
  add column if not exists access_set_by uuid references public.profiles(id),
  add column if not exists access_set_at timestamptz;

alter table public.signup_invites
  add constraint signup_invites_perm_changes_object check (perm_changes is null or jsonb_typeof(perm_changes) = 'object'),
  add constraint signup_invites_perm_scope_array check (perm_scope is null or jsonb_typeof(perm_scope) = 'array');

comment on column public.signup_invites.perm_template is 'The template the person will start from, planned at invite time.';
comment on column public.signup_invites.perm_changes is 'Own settings planned at invite time: permission key -> level, as Permissions saves them.';
comment on column public.signup_invites.perm_scope is 'The property limit planned at invite time: [{kind, ref}]; empty or null is every property.';
comment on column public.signup_invites.access_set_by is 'Who planned the access (set by the database). The plan is applied as them when the person accepts.';

create or replace function private.guard_invite_access() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and (new.perm_template is not null or new.perm_changes is not null or new.perm_scope is not null))
     or (tg_op = 'UPDATE' and (new.perm_template, new.perm_changes, new.perm_scope)
                              is distinct from (old.perm_template, old.perm_changes, old.perm_scope)) then
    if auth.uid() is null or not private.is_perm_admin() then
      raise exception 'Only someone who manages permissions can plan what a person will have.';
    end if;
    if tg_op = 'UPDATE' and (old.claimed_at is not null or old.revoked_at is not null) then
      raise exception 'That invitation has been used or withdrawn. Change their access on Permissions.';
    end if;
    new.access_set_by := auth.uid();
    new.access_set_at := now();
  elsif tg_op = 'INSERT' then
    new.access_set_by := null;
    new.access_set_at := null;
  else
    -- Who planned it is never written by anyone else.
    new.access_set_by := old.access_set_by;
    new.access_set_at := old.access_set_at;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_invite_access() from public, anon, authenticated;

drop trigger if exists signup_invites_guard_access on public.signup_invites;
create trigger signup_invites_guard_access before insert or update on public.signup_invites
  for each row execute function private.guard_invite_access();

create or replace function private.profile_start_template() returns trigger
  language plpgsql security definer set search_path = public as $$
declare
  inv record; m text;
  claims text; sub text; failed text;
begin
  if new.perm_template is not null then return new; end if;
  select id, modules, perm_template, perm_changes, perm_scope, access_set_by into inv
    from signup_invites where lower(email) = lower(new.email)
   order by created_at desc limit 1;

  if inv.perm_template is not null then
    claims := current_setting('request.jwt.claims', true);
    sub := current_setting('request.jwt.claim.sub', true);
    begin
      if inv.access_set_by is null then raise exception 'nobody is recorded as having planned it'; end if;
      -- As the person who planned it: apply_access_changes checks they still manage permissions.
      perform set_config('request.jwt.claims', json_build_object('sub', inv.access_set_by, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', inv.access_set_by::text, true);
      perform public.apply_access_changes(new.id, inv.perm_template, coalesce(inv.perm_changes, '{}'::jsonb),
                                          coalesce(inv.perm_scope, '[]'::jsonb), 'Set on the invitation');
    exception when others then
      failed := sqlerrm;
    end;
    perform set_config('request.jwt.claims', coalesce(claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(sub, ''), true);
    -- Applied: apply_access_changes recorded each change, as the planner, noted "Set on the invitation".
    if failed is null then return new; end if;
    -- Fails closed: no access until someone sets it on Permissions.
    update profiles set perm_template = 'read_only' where id = new.id;
    insert into perm_overrides (profile_id, perm_key, level, note)
    select new.id, c.key, 'none', 'The access planned on the invitation could not be applied'
      from perm_catalog c where c.kind in ('area', 'action')
    on conflict do nothing;
    insert into perm_audit (actor, profile_id, what, after, note)
    values (null, new.id, 'template', 'read_only',
            'Joined from an invitation, but the access planned on it could not be applied (' || failed || '): no access until it is set on Permissions');
    return new;
  end if;

  -- No plan on the invitation: as before, the role picks the template and the sections left off are closed.
  update profiles set perm_template = case new.role::text
      when 'admin' then 'administrator' when 'editor' then 'office_editor'
      when 'reviewer' then 'time_card_reviewer' else 'read_only' end
   where id = new.id;
  if new.role::text <> 'reviewer' then
  foreach m in array array['insurance', 'payroll', 'collections', 'compliance'] loop
    if inv.modules is null or not (m = any(inv.modules)) then
      insert into perm_overrides (profile_id, perm_key, level, note)
      select new.id, c.key, 'none', 'Not on the invitation' from perm_catalog c
       where c.module = m and c.kind in ('area', 'action')
      on conflict do nothing;
    end if;
  end loop;
  end if;
  insert into perm_audit (actor, profile_id, what, after, note)
  values (null, new.id, 'template', (select perm_template from profiles where id = new.id), 'Joined from an invitation');
  return new;
end;
$$;

commit;
