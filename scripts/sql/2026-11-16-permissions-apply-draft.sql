/*
 * Permissions: apply a reviewed draft of changes to one person in one go.
 *
 * The People & permissions page now collects changes as a draft and shows what the
 * person gains and loses before anything is saved. Applying must be all or nothing:
 * if the database refuses any part (for example removing your own right to manage
 * permissions), none of it may stick. One function call is one transaction, so a
 * refusal anywhere undoes the lot.
 *
 * Security invoker: it runs as the signed-in person, so the perm_* row level security,
 * the template guard and the lock-out check all apply exactly as for single changes.
 *
 * changes: {"<perm key>": "none"|"view"|"edit"|"allow"|null, ...}; null clears the
 * person's own setting so they follow the template again.
 */
begin;

create or replace function public.apply_permission_changes(p_profile uuid, p_template text, p_changes jsonb, p_note text default null)
returns int language plpgsql security invoker set search_path = public as $$
declare
  me uuid := auth.uid();
  k text;
  v jsonb;
  prev text;
  n int := 0;
  before_tpl text;
begin
  if me is null or not private.is_perm_admin() then
    raise exception 'Only someone who manages permissions can change access.';
  end if;

  if p_template is not null then
    select perm_template into before_tpl from profiles where id = p_profile;
    if before_tpl is distinct from p_template then
      update profiles set perm_template = p_template where id = p_profile;
      if not found then raise exception 'That person was not found.'; end if;
      insert into perm_audit (actor, profile_id, what, before, after, note)
      values (me, p_profile, 'template', before_tpl, p_template, p_note);
      n := n + 1;
    end if;
  end if;

  for k, v in select * from jsonb_each(coalesce(p_changes, '{}'::jsonb)) loop
    if not exists (select 1 from perm_catalog where key = k) then
      raise exception 'Unknown permission: %', k;
    end if;
    select level into prev from perm_overrides where profile_id = p_profile and perm_key = k;
    if v = 'null'::jsonb then
      if prev is not null then
        delete from perm_overrides where profile_id = p_profile and perm_key = k;
        if exists (select 1 from perm_overrides where profile_id = p_profile and perm_key = k) then
          raise exception 'The change was not saved. You may no longer manage permissions.';
        end if;
        insert into perm_audit (actor, profile_id, what, perm_key, before, after, note)
        values (me, p_profile, 'override_cleared', k, prev, null, p_note);
        n := n + 1;
      end if;
    else
      if prev is distinct from (v #>> '{}') then
        insert into perm_overrides (profile_id, perm_key, level, note, set_by, set_at)
        values (p_profile, k, v #>> '{}', p_note, me, now())
        on conflict (profile_id, perm_key) do update
          set level = excluded.level, note = excluded.note, set_by = excluded.set_by, set_at = excluded.set_at;
        insert into perm_audit (actor, profile_id, what, perm_key, before, after, note)
        values (me, p_profile, 'override', k, prev, v #>> '{}', p_note);
        n := n + 1;
      end if;
    end if;
  end loop;
  return n;
end;
$$;

revoke execute on function public.apply_permission_changes(uuid, text, jsonb, text) from public, anon;
grant execute on function public.apply_permission_changes(uuid, text, jsonb, text) to authenticated;

-- A job can be set back to nobody.
create or replace function public.clear_job(p_job text)
returns void language plpgsql security invoker set search_path = public as $$
declare prev record;
begin
  if not private.is_perm_admin() then
    raise exception 'Only someone who manages permissions can change jobs.';
  end if;
  select profile_id, external_email into prev from job_assignments where job_key = p_job;
  delete from job_assignments where job_key = p_job;
  insert into perm_audit (actor, profile_id, what, perm_key, before, after)
  values (auth.uid(), null, 'job', p_job, coalesce(prev.profile_id::text, prev.external_email), null);
end;
$$;
revoke execute on function public.clear_job(text) from public, anon;
grant execute on function public.clear_job(text) to authenticated;

commit;
