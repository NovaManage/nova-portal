/*
 * Permissions, part 1: the foundation.
 *
 * Until now access was four fixed roles (admin, editor, viewer, reviewer) plus a
 * per-module on/off switch. Nova wants each person's access set individually:
 * which areas they can see or change, which fields inside them, which high-stakes
 * actions they may take, and (later) which properties. This file adds the tables
 * and functions that hold that, and changes NO existing policy: until part 2
 * moves the row level security policies over, the old roles still decide access.
 *
 * How a person's level for any permission is worked out (private.perm_level):
 *   1. an inactive profile has nothing;
 *   2. a per-person override for that exact key wins;
 *   3. otherwise their template decides: "all access" templates get the top level,
 *      else the template's grant for that key;
 *   4. a field with no grant of its own follows its area.
 * Levels: none < view < edit. Actions use none / allow.
 *
 * Additive only: new tables, one new nullable column on profiles, new functions.
 */

begin;

/* ------------------------------------------------------------------ catalog */

-- Everything that can be granted. Rows are written by the seed that follows
-- (generated from lib/permissions/catalog.ts), never typed by hand.
create table if not exists public.perm_catalog (
  key         text primary key,
  kind        text not null check (kind in ('area', 'field', 'action')),
  module      text not null,
  area_key    text references public.perm_catalog(key) on delete cascade,
  record      text,           -- for fields: the record they sit on ("Policy", "Pay run")
  label       text not null,
  description text,
  sensitive   boolean not null default false,
  sort        int not null default 0,
  check (kind = 'area' or area_key is not null)
);
create index if not exists perm_catalog_area_idx on public.perm_catalog(area_key);

create table if not exists public.perm_templates (
  key         text primary key,
  label       text not null,
  description text,
  all_access  boolean not null default false,
  is_system   boolean not null default true,   -- the seven standard ones can't be deleted
  sort        int not null default 0
);

create table if not exists public.perm_template_grants (
  template_key text not null references public.perm_templates(key) on delete cascade,
  perm_key     text not null references public.perm_catalog(key) on delete cascade,
  level        text not null check (level in ('none', 'view', 'edit', 'allow')),
  primary key (template_key, perm_key)
);

-- Each person's template. Nullable while part 1 is in: nothing reads it for access yet.
alter table public.profiles add column if not exists perm_template text
  references public.perm_templates(key);

/* Everyone may update their own profile row (to change their name), so without this a
   person could set their own template to Administrator. Only someone who manages
   permissions may set or change a template, for anyone, themselves included. The
   sign-up trigger and the service role (no signed-in user) are let through. */
create or replace function private.guard_perm_template()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if (tg_op = 'INSERT' and new.perm_template is not null)
     or (tg_op = 'UPDATE' and new.perm_template is distinct from old.perm_template) then
    if not private.is_perm_admin() then
      raise exception 'Only someone who manages permissions can change a template.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_guard_perm_template on public.profiles;
create trigger profiles_guard_perm_template before insert or update on public.profiles
  for each row execute function private.guard_perm_template();

-- Where one person differs from their template.
create table if not exists public.perm_overrides (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  perm_key   text not null references public.perm_catalog(key) on delete cascade,
  level      text not null check (level in ('none', 'view', 'edit', 'allow')),
  note       text,
  set_by     uuid references public.profiles(id),
  set_at     timestamptz not null default now(),
  primary key (profile_id, perm_key)
);

/* Jobs are who does a step, not what they may see: the exception reviewer, the run
   preparer, the approver. Labels and notifications name the job ("Waiting for
   review"), and whoever holds it is set here. The approver may have no account and
   answers from an emailed link, so a job can point at an email instead of a person. */
create table if not exists public.job_assignments (
  job_key        text primary key check (job_key in
                   ('exception_reviewer', 'run_preparer', 'approver', 'overseer')),
  profile_id     uuid references public.profiles(id) on delete set null,
  external_name  text,
  external_email text,
  set_by         uuid references public.profiles(id),
  set_at         timestamptz not null default now(),
  check (profile_id is not null or external_email is not null)
);

-- Every change to anyone's access, kept for good.
create table if not exists public.perm_audit (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor      uuid references public.profiles(id),
  profile_id uuid references public.profiles(id) on delete set null,
  what       text not null,            -- 'template', 'override', 'override_cleared', 'job'
  perm_key   text,
  before     text,
  after      text,
  note       text
);

/* ---------------------------------------------------------------- functions */

create or replace function private.perm_rank(level text)
returns int language sql immutable as $$
  select case level when 'edit' then 2 when 'allow' then 2 when 'view' then 1 else 0 end;
$$;

-- The level one person holds for one key. Security definer so a policy can call it
-- without the caller needing to read the permission tables themselves.
create or replace function private.perm_level_for(uid uuid, k text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  me record;
  cat record;
  lvl text;
begin
  select id, active, perm_template into me from profiles where id = uid;
  if me.id is null or not me.active then return 'none'; end if;

  select kind, area_key into cat from perm_catalog where key = k;
  if not found then return 'none'; end if;     -- an unknown key grants nothing

  select level into lvl from perm_overrides where profile_id = uid and perm_key = k;
  if lvl is not null then return lvl; end if;

  if exists (select 1 from perm_templates t where t.key = me.perm_template and t.all_access) then
    return case when cat.kind = 'action' then 'allow' else 'edit' end;
  end if;

  select level into lvl from perm_template_grants
   where template_key = me.perm_template and perm_key = k;
  if lvl is not null then return lvl; end if;

  -- A field nobody set follows its area.
  if cat.kind = 'field' then return private.perm_level_for(uid, cat.area_key); end if;
  return 'none';
end;
$$;

create or replace function private.perm_level(k text)
returns text language sql stable security definer set search_path = public as $$
  select private.perm_level_for(auth.uid(), k);
$$;

-- What policies (part 2) and server code ask: may the signed-in person do this?
create or replace function private.can(k text, need text default 'view')
returns boolean language sql stable security definer set search_path = public as $$
  select private.perm_rank(private.perm_level(k)) >= private.perm_rank(need);
$$;

create or replace function private.is_perm_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select private.can('admin.permissions', 'edit');
$$;

/* Everything one person holds, in one query rather than one call per key, because the
   app reads this on every page load. The same order of precedence as perm_level_for:
   inactive → none; own setting; all-access template; template grant; a field follows
   its area. scripts/test-permissions.mts and the access test keep the two in step. */
create or replace function private.perm_levels_for(uid uuid)
returns table (key text, level text, source text)
language sql stable security definer set search_path = public as $$
  with me as (
    select p.id, p.active, p.perm_template, coalesce(t.all_access, false) as all_access
      from profiles p left join perm_templates t on t.key = p.perm_template
     where p.id = uid
  ), base as (
    select c.key, c.kind, c.area_key,
           o.level as own,
           case when (select all_access from me) then case when c.kind = 'action' then 'allow' else 'edit' end
                else g.level end as tpl
      from perm_catalog c
      left join perm_overrides o on o.profile_id = uid and o.perm_key = c.key
      left join perm_template_grants g on g.template_key = (select perm_template from me) and g.perm_key = c.key
  )
  select b.key,
         case when not coalesce((select active from me), false) then 'none'
              else coalesce(b.own, b.tpl, coalesce(a.own, a.tpl), 'none') end,
         case when b.own is not null then 'override' when b.tpl is not null then 'template'
              when b.kind = 'field' then 'area' else 'template' end
    from base b left join base a on a.key = b.area_key and b.kind = 'field';
$$;

-- Everything the signed-in person holds, in one call, for the interface.
create or replace function public.my_permissions()
returns table (key text, level text)
language sql stable security definer set search_path = public as $$
  select key, level from private.perm_levels_for(auth.uid());
$$;

-- Someone else's, for the People page. Only people who manage permissions get rows.
create or replace function public.permissions_of(uid uuid)
returns table (key text, level text, source text)
language sql stable security definer set search_path = public as $$
  select * from private.perm_levels_for(uid) where private.is_perm_admin();
$$;

-- For server code that checks before it writes, so a refusal can say why.
create or replace function public.i_can(k text, need text default 'view')
returns boolean language sql stable security definer set search_path = public as $$
  select private.can(k, need);
$$;

create or replace function public.can_manage_permissions()
returns boolean language sql stable security definer set search_path = public as $$
  select private.is_perm_admin();
$$;

-- How many active people can still manage permissions. Changes that would bring this
-- to zero are undone, so the portal can never be left with nobody holding the keys.
create or replace function public.permission_managers_count()
returns int language sql stable security definer set search_path = public as $$
  select case when private.is_perm_admin() then
    (select count(*)::int from profiles p
      where p.active and private.perm_level_for(p.id, 'admin.permissions') = 'edit')
  end;
$$;

/* Nobody may lock the door from the inside. After any change to templates, grants,
   overrides or who is active, at least one active person must still manage
   permissions, and the person making the change must not have removed that from
   themselves. Checked in the database so no screen or script can get round it; the
   raise undoes the whole statement. */
create or replace function private.check_perm_managers()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Migrations and server jobs (no signed-in person) set things up; people can't run those.
  if auth.uid() is null then return null; end if;
  if not exists (select 1 from profiles p
                  where p.active and private.perm_level_for(p.id, 'admin.permissions') = 'edit') then
    raise exception 'That would leave nobody who can manage permissions.';
  end if;
  if private.perm_level_for(auth.uid(), 'admin.permissions') <> 'edit'
     and current_setting('nova.perm_manager_before', true) = 'yes' then
    raise exception 'You cannot remove your own permission to manage access. Ask another administrator.';
  end if;
  return null;
end;
$$;

-- Remembers, per statement, whether the person was a permission manager beforehand,
-- so the check above can tell "removed it from themselves" from "never had it".
create or replace function private.note_perm_manager_before()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform set_config('nova.perm_manager_before',
    case when auth.uid() is not null and private.perm_level_for(auth.uid(), 'admin.permissions') = 'edit'
         then 'yes' else 'no' end, true);
  return null;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['perm_templates', 'perm_template_grants', 'perm_overrides', 'profiles'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_perm_before', t);
    execute format('create trigger %I before insert or update or delete on public.%I for each statement execute function private.note_perm_manager_before()', t || '_perm_before', t);
    execute format('drop trigger if exists %I on public.%I', t || '_perm_after', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each statement execute function private.check_perm_managers()', t || '_perm_after', t);
  end loop;
end $$;

/* ------------------------------------------------------------------ security */

alter table public.perm_catalog         enable row level security;
alter table public.perm_templates       enable row level security;
alter table public.perm_template_grants enable row level security;
alter table public.perm_overrides       enable row level security;
alter table public.job_assignments      enable row level security;
alter table public.perm_audit           enable row level security;

-- The catalog and templates are not secret: anyone signed in may read them, so the
-- interface can label things. Only permission managers change them.
create policy perm_catalog_read on public.perm_catalog for select to authenticated using (true);
create policy perm_templates_read on public.perm_templates for select to authenticated using (true);
create policy perm_templates_write on public.perm_templates for all to authenticated
  using ((select private.is_perm_admin())) with check ((select private.is_perm_admin()));
create policy perm_template_grants_read on public.perm_template_grants for select to authenticated using (true);
create policy perm_template_grants_write on public.perm_template_grants for all to authenticated
  using ((select private.is_perm_admin())) with check ((select private.is_perm_admin()));

-- A person may see their own overrides; managers see and change everyone's.
create policy perm_overrides_read on public.perm_overrides for select to authenticated
  using (profile_id = (select auth.uid()) or (select private.is_perm_admin()));
create policy perm_overrides_write on public.perm_overrides for all to authenticated
  using ((select private.is_perm_admin())) with check ((select private.is_perm_admin()));

create policy job_assignments_read on public.job_assignments for select to authenticated using (true);
create policy job_assignments_write on public.job_assignments for all to authenticated
  using ((select private.is_perm_admin())) with check ((select private.is_perm_admin()));

create policy perm_audit_read on public.perm_audit for select to authenticated
  using ((select private.is_perm_admin()));
create policy perm_audit_insert on public.perm_audit for insert to authenticated
  with check ((select private.is_perm_admin()) and actor = (select auth.uid()));

grant select on public.perm_catalog, public.perm_templates, public.perm_template_grants,
                public.job_assignments to authenticated;
grant select, insert, update, delete on public.perm_templates, public.perm_template_grants,
                public.perm_overrides, public.job_assignments to authenticated;
grant select, insert on public.perm_audit to authenticated;
revoke all on public.perm_catalog, public.perm_templates, public.perm_template_grants,
              public.perm_overrides, public.job_assignments, public.perm_audit from anon;
-- Functions are executable by public by default; take that away, then give it back
-- to signed-in people only.
revoke execute on function public.my_permissions(), public.permissions_of(uuid), public.i_can(text, text),
  public.can_manage_permissions(), public.permission_managers_count() from public, anon;
grant execute on function public.my_permissions(), public.permissions_of(uuid), public.i_can(text, text),
  public.can_manage_permissions(), public.permission_managers_count() to authenticated;
revoke execute on function private.perm_level_for(uuid, text), private.perm_levels_for(uuid) from public, anon, authenticated;
-- The database rules call these as the signed-in person, so they must be able to run them.
grant usage on schema private to authenticated;
grant execute on function private.perm_rank(text), private.perm_level(text), private.can(text, text),
  private.is_perm_admin() to authenticated;
revoke execute on function private.perm_rank(text), private.perm_level(text), private.can(text, text),
  private.is_perm_admin() from anon;

commit;
