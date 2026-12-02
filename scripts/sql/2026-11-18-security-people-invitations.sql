/*
 * Security fixes for the live portal (independent review of the permissions work, Nov 18, 2026:
 * docs/permissions-review.md, findings C2, C3, H3, H4 and L2 as they exist on live today).
 *
 * Each needs a permission that only people who manage permissions hold on live today, so none is
 * open now; each opens as soon as someone else is given People, Invite people or Lists. Fixed now:
 *
 *   C2  An invitation's address, link and dates are fixed once it is made, and a withdrawn or used
 *       one can't be brought back. Only someone who manages permissions can give an invitation a
 *       role above viewer, or change what it gives; planning access gives it a new link, since
 *       whoever made it knows the old one. (Before: anyone with People and Invite people
 *       could re-point an Administrator's invitation to their own address, or invite an
 *       Administrator outright.)
 *   C3  The join link's token can't be read by any signed-in session. The People page asks for a
 *       link through the server (inviteLink), which checks who is asking.
 *   H3  Switching someone else off or on needs "Switch people off"; changing their email or role
 *       needs managing permissions; and only someone who manages permissions can switch off or
 *       on someone who does.
 *   H4  Adding to a property group that sets someone's property limit needs managing permissions,
 *       so Lists can't widen a limit. (Moving a property under another was already theirs only.)
 *   L2  AI usage is logged only as yourself and never at a negative cost, so nobody can spend or
 *       refill the monthly budget for others.
 *
 * Written against live's schema and the pages-and-parts schema alike (the role and modules
 * columns are read through to_jsonb, so this keeps working once they are dropped). Apply it to
 * live after the code from the same pull request is deployed: the People page then no longer
 * asks for the token.
 */
begin;

-- Someone who manages permissions, judged from their settings even while switched off: an
-- all-access role, or Edit on Permissions from their role or their own setting.
create or replace function private.manages_permissions_by_settings(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select o.level = 'edit' from perm_overrides o where o.profile_id = uid and o.perm_key = 'admin.permissions'),
    (select t.all_access or exists (select 1 from perm_template_grants g where g.template_key = t.key
                                      and g.perm_key = 'admin.permissions' and g.level = 'edit')
       from profiles p join perm_templates t on t.key = p.perm_template where p.id = uid),
    false);
$$;
revoke all on function private.manages_permissions_by_settings(uuid) from public, anon, authenticated;

-- C2. What an invitation is for can't change once it is made.
create or replace function private.guard_invite_identity()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  role_new text := to_jsonb(new)->>'role';
  role_old text := case when tg_op = 'UPDATE' then to_jsonb(old)->>'role' end;
  mods_new text := to_jsonb(new)->>'modules';
  mods_old text := case when tg_op = 'UPDATE' then to_jsonb(old)->>'modules' end;
begin
  -- The service role (sign-up claims the invitation) and the database's own triggers.
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.claimed_at := null;
    new.revoked_at := null;
    new.invited_by := auth.uid();
    if new.expires_at is null or new.expires_at > now() + interval '31 days' then
      new.expires_at := now() + interval '14 days';
    end if;
    if coalesce(role_new, 'viewer') <> 'viewer' and not private.is_perm_admin() then
      raise exception 'Only someone who manages permissions can invite someone as %.', role_new;
    end if;
    return new;
  end if;
  -- A new link is made only by someone who manages permissions, when they plan access on an
  -- invitation someone else made: whoever made it knows the old link.
  if new.token is distinct from old.token
     and (not private.is_perm_admin() or old.claimed_at is not null or old.revoked_at is not null) then
    raise exception 'An invitation''s link can''t be changed. Withdraw it and invite them again.';
  end if;
  if new.email is distinct from old.email
     or new.created_at is distinct from old.created_at or new.expires_at is distinct from old.expires_at
     or new.claimed_at is distinct from old.claimed_at or new.invited_by is distinct from old.invited_by then
    raise exception 'An invitation''s address, link and dates can''t be changed. Withdraw it and invite them again.';
  end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception 'A withdrawn invitation can''t be brought back. Invite them again.';
  end if;
  if role_new is distinct from role_old or mods_new is distinct from mods_old then
    if old.claimed_at is not null or old.revoked_at is not null then
      raise exception 'That invitation has been used or withdrawn. Change their access on Permissions.';
    end if;
    if not private.is_perm_admin() then
      raise exception 'Only someone who manages permissions can change what an invitation gives.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists signup_invites_guard_identity on public.signup_invites;
create trigger signup_invites_guard_identity before insert or update on public.signup_invites
  for each row execute function private.guard_invite_identity();

-- C3. The join link's token is read only by the server.
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'signup_invites' and column_name <> 'token';
  revoke select on public.signup_invites from authenticated;
  execute format('grant select (%s) on public.signup_invites to authenticated', cols);
end $$;

-- H3. Switching someone off and changing their email or role.
create or replace function private.guard_profile_access()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- The service role and triggers; your own row is guard_self_profile_edit's.
  if auth.uid() is null or new.id = auth.uid() then return new; end if;
  if new.active is distinct from old.active then
    if not private.can('admin.deactivate', 'allow') then
      raise exception 'You may not switch people off or back on.';
    end if;
    if private.manages_permissions_by_settings(old.id) and not private.is_perm_admin() then
      raise exception 'Only someone who manages permissions can switch off or on someone who does.';
    end if;
  end if;
  if new.email is distinct from old.email and not private.is_perm_admin() then
    raise exception 'Only someone who manages permissions can change a person''s email address.';
  end if;
  if (to_jsonb(new)->>'role') is distinct from (to_jsonb(old)->>'role') and not private.is_perm_admin() then
    raise exception 'Only someone who manages permissions can change a person''s role.';
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_guard_access on public.profiles;
create trigger profiles_guard_access before update on public.profiles
  for each row execute function private.guard_profile_access();

-- H4. Lists can't widen anyone's property limit.
create or replace function private.guard_limit_widening()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or private.is_perm_admin() then return new; end if;
  -- Moving a property under another, or into another Rent Manager location, is already only
  -- for people who manage permissions (properties_source, 2026-11-18-rm-property-source.sql).
  if tg_table_name = 'property_group_members' then
    if exists (select 1 from perm_scope where kind = 'group' and ref = new.group_id::text) then
      raise exception 'This group sets someone''s property limit, so only someone who manages permissions can add to it (Permissions).';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists property_group_members_guard_limit on public.property_group_members;
create trigger property_group_members_guard_limit before insert or update on public.property_group_members
  for each row execute function private.guard_limit_widening();

-- L2. AI usage is logged as yourself, at no negative cost.
drop policy if exists ai_usage_own_row on public.ai_usage;
create policy ai_usage_own_row on public.ai_usage as restrictive for insert to authenticated
  with check (created_by = (select auth.uid()) and coalesce(cost_usd, 0) >= 0);

commit;
