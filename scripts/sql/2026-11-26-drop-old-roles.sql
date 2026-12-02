/*
 * Permissions: drop the old roles (owner, Nov 2026, answer 6).
 *
 * APPLY ONLY AFTER the pages-and-parts code has been live for a week with no problems. Give this
 * file that day's date when it is applied (it is named 2026-12-xx until then), and apply it once.
 *
 * Since 2026-11-25-permissions-no-roles.sql nothing reads these for access: the role column on
 * profiles and invitations (admin / editor / viewer / reviewer), the per-module switch
 * (module_access) and the functions that read them. This takes them away so nothing can start
 * reading them again. The `modules` table stays: it is the list of modules and their labels.
 * signup_invites.modules stays: it only words the invitation email (payroll only or not).
 */
begin;

-- The last step of the pages-and-parts migrations: only once every one of them is applied.
do $$ begin
  if not exists (select 1 from private.perm_migrations where step = 14) then
    raise exception 'Apply every pages-and-parts migration first (step 14, 2026-11-25-permissions-make-ready.sql).';
  end if;
end $$;

-- Sign-up without the role column: the very first account is Administrator.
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
  insert into profiles (id, full_name, email, active, invited_by, perm_template)
  values (new.id, coalesce(inv.full_name, new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
          new.email, true, inv.invited_by, case when first_user then 'administrator' end)
  on conflict (id) do nothing;
  if inv.id is not null then
    update signup_invites set claimed_at = now() where id = inv.id;
  end if;
  return new;
end;
$$;

-- Someone who doesn't manage permissions still can't change their own active flag or email.
create or replace function private.guard_self_profile_edit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if new.id = auth.uid() and not private.is_perm_admin() then
    if new.active is distinct from old.active or new.email is distinct from old.email then
      raise exception 'You can change your name, not your access or email address.';
    end if;
  end if;
  return new;
end;
$$;

-- The People list (v_users) named the role: it comes back without it, as before otherwise.
drop view if exists public.v_users;
create view public.v_users with (security_invoker = on) as
  select p.id, p.full_name, p.email, p.active, p.created_at, p.last_sign_in_at,
         (p.email_confirmed_at is not null) as email_confirmed,
         inviter.full_name as invited_by_name,
         (select count(*) from change_log c where c.changed_by = p.id) as changes_made
    from profiles p left join profiles inviter on inviter.id = p.invited_by;
revoke all on public.v_users from anon;
grant select on public.v_users to authenticated;

-- Any other view that names the column has to be changed here first.
do $$
declare v record;
begin
  for v in select distinct c.relname from pg_depend d join pg_rewrite r on r.oid = d.objid
             join pg_class c on c.oid = r.ev_class
            where d.refobjid in ('public.profiles'::regclass, 'public.signup_invites'::regclass)
              and d.refobjsubid in (select attnum from pg_attribute where attname = 'role'
                                     and attrelid in ('public.profiles'::regclass, 'public.signup_invites'::regclass))
              and c.relkind = 'v' loop
    raise exception 'The view % still uses the old role column: change it in this file before dropping the column.', v.relname;
  end loop;
end $$;

-- Payroll's stored copies are marked stale when a profile's name, email or active flag changes; the
-- trigger also watched the old role. A person's access is in each stored copy's key (audienceOf),
-- so nothing is lost: it comes back watching the rest.
drop trigger if exists payroll_touch_profiles on public.profiles;
create trigger payroll_touch_profiles after update on public.profiles for each row
  when (old.full_name is distinct from new.full_name or old.email is distinct from new.email
        or old.active is distinct from new.active)
  execute function private.payroll_touch();

alter table public.profiles drop column if exists role;
alter table public.signup_invites drop column if exists role;
drop table if exists public.module_access;
drop function if exists private.current_role_is(public.user_role[]);
drop function if exists private.has_module(text);
drop type if exists public.user_role;

commit;
