/*
 * The change log moves from Insurance to Administration (owner, Nov 26 2026: "Move Change log to
 * Administration and make sure it records changes for all sections"). Step 1 of 3; then
 * 2026-11-26-change-log-sections.sql (who reads which section, and the Collections and Compliance
 * tables it records) and 2026-11-26-change-log-retention.sql (rows kept 12 months).
 *
 *   - The catalog gains Administration › Change log (admin.changelog) with a part per section:
 *     Insurance, Payroll, Collections, Compliance and Administration changes. It keeps its path
 *     (/changelog) and its property cap (not shown to someone limited to certain properties).
 *   - Everyone's settings move to the new keys: every role's grant and every person's own setting on
 *     insurance.changelog, …insurance and …payroll is written on admin.changelog, …insurance and
 *     …payroll with the same level, and each person's moved setting is in the permissions audit. An open
 *     invitation's planned settings are renamed the same way. Nobody gains or loses a level: proven below
 *     for every active person on every key.
 *   - The old keys stay as derived areas (lib/permissions/legacy.ts MOVED_KEYS): each is worked out from
 *     its new key and can't be granted, so an older check still means what it meant. As areas they are
 *     not pages, so nothing counts the old one as an Insurance page (private.sees_module).
 *   - The new Collections, Compliance and Administration parts follow the page, like any part; what they
 *     show also needs a page in that section (the next file).
 *
 * Applied once, on test first, then live (the coordinating session dry-runs it inside a rolled-back
 * transaction). Refuses to run twice.
 */
begin;

do $$ begin
  if exists (select 1 from public.perm_catalog where key = 'admin.changelog') then
    raise exception '2026-11-26-change-log-administration.sql is already applied.';
  end if;
  if not exists (select 1 from public.perm_catalog where key = 'insurance.changelog' and kind = 'page' and not derived) then
    raise exception 'insurance.changelog is not a page here: nothing to move.';
  end if;
end $$;

-- Everyone's levels on the old keys before anything changes (with their property cap, as checks see them).
create temp table cl_before on commit drop as
select p.id, k.old, k.new, private.perm_level_for(p.id, k.old) as level
  from public.profiles p
 cross join (values ('insurance.changelog', 'admin.changelog'),
                    ('insurance.changelog.insurance', 'admin.changelog.insurance'),
                    ('insurance.changelog.payroll', 'admin.changelog.payroll')) as k(old, new)
 where p.active;
-- And on every other key, to prove the move changes nothing else.
create temp table cl_before_all on commit drop as
select p.id, l.key, l.level from public.profiles p cross join lateral private.perm_levels_for(p.id) l
 where p.active and l.key not like '%changelog%';

-- The catalog: the page after Permissions and roles, then its parts.
update public.perm_catalog set sort = sort + 6
 where sort > (select sort from public.perm_catalog where key = 'admin.permissions.ties');
insert into public.perm_catalog (key, kind, module, area_key, label, description, sensitive, sort, limited_cap, needs, default_off)
select x.key, x.kind, 'admin', x.area_key, x.label, x.description, false, t.sort + x.n, x.cap, null, false
  from public.perm_catalog t,
       (values
         (1, 'admin.changelog', 'page', null, 'Change log', 'Every change in every section, who made it and when.', 'part'),
         (2, 'admin.changelog.insurance', 'part', 'admin.changelog', 'Insurance changes', 'Every change to Insurance records.', null),
         (3, 'admin.changelog.payroll', 'part', 'admin.changelog', 'Payroll changes', 'Every change to Payroll records. Values need Pay and rates.', null),
         (4, 'admin.changelog.collections', 'part', 'admin.changelog', 'Collections changes',
          'Changes to cases, review decisions and Collections setup. Balances and tenant identity need their own parts.', null),
         (5, 'admin.changelog.compliance', 'part', 'admin.changelog', 'Compliance changes',
          'Changes to make-ready plans, crews, move-out reasons and Compliance setup.', null),
         (6, 'admin.changelog.admin', 'part', 'admin.changelog', 'Administration changes', 'Changes to people, invitations and sign-in times.', null)
       ) as x(n, key, kind, area_key, label, description, cap)
 where t.key = 'admin.permissions.ties'
 order by x.n;

-- Roles: the same level on the new key.
insert into public.perm_template_grants (template_key, perm_key, level)
select g.template_key, m.new, g.level
  from public.perm_template_grants g
  join (values ('insurance.changelog', 'admin.changelog'), ('insurance.changelog.insurance', 'admin.changelog.insurance'),
               ('insurance.changelog.payroll', 'admin.changelog.payroll')) as m(old, new) on m.old = g.perm_key
on conflict (template_key, perm_key) do update set level = excluded.level;
delete from public.perm_template_grants where perm_key like 'insurance.changelog%';

-- People's own settings: the same level on the new key, each move in the permissions audit.
with moved as (
  insert into public.perm_overrides (profile_id, perm_key, level, note, set_by)
  select o.profile_id, m.new, o.level, 'Moved from Insurance when the change log moved to Administration (Nov 26 2026)', o.set_by
    from public.perm_overrides o
    join (values ('insurance.changelog', 'admin.changelog'), ('insurance.changelog.insurance', 'admin.changelog.insurance'),
                 ('insurance.changelog.payroll', 'admin.changelog.payroll')) as m(old, new) on m.old = o.perm_key
  on conflict (profile_id, perm_key) do update set level = excluded.level, note = excluded.note
  returning profile_id, perm_key, level, note)
insert into public.perm_audit (actor, profile_id, what, perm_key, before, after, note)
select null, profile_id, 'override', perm_key, null, level, note from moved;
delete from public.perm_overrides where perm_key like 'insurance.changelog%';

-- An open invitation's planned settings, renamed the same way. The invitation guard
-- (private.guard_invite_access) refuses any change to a plan when nobody who manages permissions is signed
-- in, as in a migration, and on a change it would stamp the plan as set by that (null) caller; the plan is
-- applied on acceptance as the person who set it (profile_start_template), so that would break it. This
-- rename changes no level and no planner, so the guard is set aside for this one statement only, in this
-- transaction, and the proof below checks every renamed invitation keeps who planned it and when
-- (the live dry-run of Nov 26 2026 stopped here on an open invitation planning insurance.changelog).
create temp table cl_invites_before on commit drop as
select id, perm_changes, access_set_by, access_set_at from public.signup_invites
 where claimed_at is null and revoked_at is null and perm_changes is not null
   and perm_changes ?| array['insurance.changelog', 'insurance.changelog.insurance', 'insurance.changelog.payroll'];
alter table public.signup_invites disable trigger signup_invites_guard_access;
update public.signup_invites i
   set perm_changes = (select jsonb_object_agg(case e.key when 'insurance.changelog' then 'admin.changelog'
                                                          when 'insurance.changelog.insurance' then 'admin.changelog.insurance'
                                                          when 'insurance.changelog.payroll' then 'admin.changelog.payroll'
                                                          else e.key end, e.value)
                         from jsonb_each(i.perm_changes) e)
 where i.id in (select id from cl_invites_before);
alter table public.signup_invites enable trigger signup_invites_guard_access;

-- Older keys worked out from the old ones (the change log's payroll fields, payroll.runs.change_log.*) are
-- worked out from the new ones: a derived key's source is always a key of its own (lib/permissions/legacy.ts).
update public.perm_catalog c set source = m.new
  from (values ('insurance.changelog', 'admin.changelog'), ('insurance.changelog.insurance', 'admin.changelog.insurance'),
               ('insurance.changelog.payroll', 'admin.changelog.payroll')) as m(old, new)
 where c.derived and c.source = m.old;

-- The old keys: derived areas, worked out from the new ones, never granted (lib/permissions/legacy.ts MOVED_KEYS).
-- Their new key carries the property cap, so they need none of their own.
update public.perm_catalog c
   set kind = 'area', area_key = null, derived = true, source = m.new, need = null, needs = null, limited_cap = null, default_off = false
  from (values ('insurance.changelog', 'admin.changelog'), ('insurance.changelog.insurance', 'admin.changelog.insurance'),
               ('insurance.changelog.payroll', 'admin.changelog.payroll')) as m(old, new)
 where c.key = m.old;

-- Until the next file rewrites them, the change log's read rules name the new keys.
do $$
declare pol record; qual text;
begin
  for pol in select * from pg_policies where schemaname = 'public' and tablename = 'change_log' and permissive = 'PERMISSIVE' loop
    qual := replace(replace(pol.qual, '''insurance.changelog.payroll''', '''admin.changelog.payroll'''),
                    '''insurance.changelog.insurance''', '''admin.changelog.insurance''');
    if qual is distinct from pol.qual then execute format('alter policy %I on public.change_log using (%s)', pol.policyname, qual); end if;
  end loop;
end $$;

-- The proofs: everyone holds on each new key what they held on its old one, the old key still says the
-- same, and nothing else moved.
do $$
declare bad text;
begin
  select string_agg(p.full_name || ' ' || b.new || ' ' || b.level || '→' || private.perm_level_for(b.id, b.new), '; ') into bad
    from cl_before b join public.profiles p on p.id = b.id
   where private.perm_level_for(b.id, b.new) is distinct from b.level or private.perm_level_for(b.id, b.old) is distinct from b.level;
  if bad is not null then raise exception 'Moving the change log would change people''s access: %', left(bad, 3000); end if;
  create temp table cl_after_all on commit drop as
  select p.id, l.key, l.level from public.profiles p cross join lateral private.perm_levels_for(p.id) l where p.active;
  select string_agg(p.full_name || ' ' || b.key || ' ' || b.level || '→' || coalesce(a.level, 'missing'), '; ') into bad
    from cl_before_all b join public.profiles p on p.id = b.id
    left join cl_after_all a on a.id = b.id and a.key = b.key
   where a.level is distinct from b.level;
  if bad is not null then raise exception 'Moving the change log would change other keys: %', left(bad, 3000); end if;
  -- The new parts follow the page like any part.
  select string_agg(p.full_name || ' ' || k, '; ') into bad
    from public.profiles p cross join unnest(array['admin.changelog.collections', 'admin.changelog.compliance', 'admin.changelog.admin']) k
   where p.active and private.perm_rank(private.perm_level_for(p.id, k)) > private.perm_rank(private.perm_level_for(p.id, 'admin.changelog'));
  if bad is not null then raise exception 'A change log part above its page: %', bad; end if;
  select string_agg(c.key, ', ') into bad from public.perm_catalog c join public.perm_catalog s on s.key = c.source
   where c.derived and s.derived;
  if bad is not null then raise exception 'Derived keys whose source is not a new key: %', left(bad, 3000); end if;
  -- Every renamed invitation: the same plan under the new keys, the same planner and time, and the guard back on.
  select string_agg(i.email, ', ') into bad
    from cl_invites_before b join public.signup_invites i on i.id = b.id
   where i.access_set_by is distinct from b.access_set_by or i.access_set_at is distinct from b.access_set_at
      or i.perm_changes ?| array['insurance.changelog', 'insurance.changelog.insurance', 'insurance.changelog.payroll']
      or (select count(*) from jsonb_object_keys(i.perm_changes)) <> (select count(*) from jsonb_object_keys(b.perm_changes))
      or i.perm_changes->'admin.changelog' is distinct from b.perm_changes->'insurance.changelog'
      or i.perm_changes->'admin.changelog.insurance' is distinct from b.perm_changes->'insurance.changelog.insurance'
      or i.perm_changes->'admin.changelog.payroll' is distinct from b.perm_changes->'insurance.changelog.payroll';
  if bad is not null then raise exception 'An open invitation''s plan did not move as it was: %', bad; end if;
  if exists (select 1 from pg_trigger where tgname = 'signup_invites_guard_access' and tgenabled = 'D') then
    raise exception 'The invitation guard is still off.';
  end if;
  -- Nothing still grants an old key, and no policy names one.
  if exists (select 1 from public.perm_template_grants where perm_key like 'insurance.changelog%')
     or exists (select 1 from public.perm_overrides where perm_key like 'insurance.changelog%') then
    raise exception 'A setting still names insurance.changelog.';
  end if;
  if exists (select 1 from pg_policies where coalesce(qual, '') || coalesce(with_check, '') ~ 'insurance\.changelog') then
    raise exception 'A policy still names insurance.changelog.';
  end if;
end $$;

commit;
