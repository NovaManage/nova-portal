/*
  The property structure, edited in one place (owner, Dec 15 2026; portal consistency sweep B6,
  docs/portal-consistency-plan.md and docs/property-foundation-plan.md phase 4): Administration ›
  Properties adds, edits and deletes portfolios, groups and building breakdowns (parts). Each traces back
  to its Rent Manager location and property; nothing top-level is made by hand (properties_source still
  says so).

  1. Groups are of two kinds: 'portfolio' or 'group'. 'location' and anything else become 'group', and
     "Nova South" is a group, not a portfolio (owner). A group's members are properties, so each is a Rent
     Manager property or a part under one (properties_source).

  2. A part lists its street addresses (property_streets), so a unit is placed in it by its street:
     Rent Manager's unit address, normalised the way Leasing places units (private.street_key here,
     streetKey in lib/property-foundation.ts; the same rule as normStreet in lib/leasing-units-core.ts).
     A street belongs to one part within its Rent Manager property (top_property_id, filled by trigger).

  3. Deleting a part moves what points at it to its parent (public.delete_property_part): every column
     naming a property, in every table, is moved up; the parts under it move up too. Insurance's records are the
     exception (Insurance session B1): a part that a policy allocation, accrual, claim, recommendation or notice
     points at can't be deleted, only hidden, since each part's premium is its own line and was posted. What only describes
     the part itself goes with it: its group memberships (a group never widens to the whole property by
     itself), what modules leave out of it (module_exclusions), and its street addresses. Only someone who
     manages permissions does it, and every change is logged by each table's own change-log trigger.

  4. Loading the owner's approved spreadsheet as a migration: private.structure_part and
     private.structure_group find each property by its Rent Manager location and PropertyID and each part
     by its name path under it, create or update what is missing, and never make a top-level property.
     scripts/property-structure-sql.mts writes such a migration from the spreadsheet's CSV.

  Apply on the test project, then the live project, after 2027-01-27-shared-module-exclusions.sql, and run
  check-security.sql after each.
*/
begin;

/* ------------------------------------------------------------------ 1. two kinds of group */
update public.property_groups set kind = 'group' where kind is distinct from 'portfolio' or name = 'Nova South';
alter table public.property_groups alter column kind set default 'group';
alter table public.property_groups alter column kind set not null;
alter table public.property_groups drop constraint if exists property_groups_kind_check;
alter table public.property_groups add constraint property_groups_kind_check check (kind in ('portfolio', 'group'));

/* ------------------------------------------------------------------ 2. a part's street addresses */
-- The one street rule, in the database: lower case, punctuation to spaces, the common words shortened,
-- spaces squeezed. Keep it word for word as lib/property-foundation.ts streetKey (test:property-foundation).
create or replace function private.street_key(s text) returns text
language sql immutable set search_path = public as $$
  select array_to_string(array(
    select w from unnest(regexp_split_to_array(
      regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
        regexp_replace(lower(coalesce(s, '')), '[^a-z0-9 ]+', ' ', 'g'),
        '\mstreet\M', 'st', 'g'), '\mavenue\M', 'ave', 'g'), '\mroad\M', 'rd', 'g'), '\mboulevard\M', 'blvd', 'g'),
        '\mplace\M', 'pl', 'g'), '\mcourt\M', 'ct', 'g'), '\mdrive\M', 'dr', 'g'), '\mlane\M', 'ln', 'g'),
      '\s+')) with ordinality as t(w, i)
    where w <> '' order by i), ' ');
$$;
revoke all on function private.street_key(text) from public, anon;
grant execute on function private.street_key(text) to authenticated, service_role;

-- The Rent Manager property a property sits under (itself, for a top-level one).
create or replace function private.top_property(p uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare cur uuid := p; up uuid; hops int := 0;
begin
  loop
    select parent_property_id into up from properties where id = cur;
    exit when up is null or hops > 12;
    cur := up; hops := hops + 1;
  end loop;
  return cur;
end $$;
revoke all on function private.top_property(uuid) from public, anon;
grant execute on function private.top_property(uuid) to authenticated, service_role;

create table if not exists public.property_streets (
  id              uuid primary key default gen_random_uuid(),
  property_id     uuid not null references public.properties (id) on delete cascade,
  top_property_id uuid not null references public.properties (id) on delete cascade,
  street          text not null check (length(btrim(street)) between 1 and 200),
  street_key      text not null,
  at              timestamptz not null default now(),
  by              uuid default auth.uid() references public.profiles (id)
);
comment on table public.property_streets is
  'A part''s street addresses: a unit at one of them is placed in the part (lib/property-foundation.ts partForStreet).';
create unique index if not exists property_streets_one_part on public.property_streets (top_property_id, street_key);
create index if not exists property_streets_by_property on public.property_streets (property_id);

create or replace function private.fill_property_street() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from properties where id = new.property_id and parent_property_id is not null) then
    raise exception 'Street addresses belong to a part (a building) under a property, not to the Rent Manager property itself.';
  end if;
  new.street := btrim(regexp_replace(new.street, '\s+', ' ', 'g'));
  new.street_key := private.street_key(new.street);
  if new.street_key = '' then raise exception 'That is not a street address.'; end if;
  new.top_property_id := private.top_property(new.property_id);
  return new;
end $$;
revoke all on function private.fill_property_street() from public, anon, authenticated;
drop trigger if exists property_streets_fill on public.property_streets;
create trigger property_streets_fill before insert or update on public.property_streets
  for each row execute function private.fill_property_street();

alter table public.property_streets enable row level security;
drop policy if exists property_streets_read on public.property_streets;
-- Read wherever the property list is read (a reference table every module uses to place a unit).
create policy property_streets_read on public.property_streets for select to authenticated
  using ((select (private.can_any(array['insurance.lists.properties'], 'view') or private.works_in_a_module())));
drop policy if exists property_streets_write on public.property_streets;
create policy property_streets_write on public.property_streets for all to authenticated
  using ((select private.can('insurance.lists.properties', 'edit')))
  with check ((select private.can('insurance.lists.properties', 'edit')));
drop policy if exists property_streets_scope on public.property_streets;
create policy property_streets_scope on public.property_streets as restrictive for all to authenticated
  using ((select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check ((select private.scope_all()) or property_id in (select private.scoped_property_ids()));
revoke all on public.property_streets from anon;
grant select, insert, update, delete on public.property_streets to authenticated;
grant select, insert, update, delete on public.property_streets to service_role;

drop trigger if exists property_streets_log on public.property_streets;
create trigger property_streets_log after insert or update or delete on public.property_streets
  for each row execute function private.log_keyed_changes('except', 'anyone', 'id', 'at', 'by', 'street_key', 'top_property_id');

-- A part moved under another property takes its streets with it.
create or replace function private.restamp_streets_after_move() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.parent_property_id is distinct from old.parent_property_id then
    update property_streets s set top_property_id = private.top_property(s.property_id)
     where s.property_id in (select p.id from properties p where private.top_property(p.id) = private.top_property(new.id));
  end if;
  return null;
end $$;
revoke all on function private.restamp_streets_after_move() from public, anon, authenticated;
drop trigger if exists properties_restamp_streets on public.properties;
create trigger properties_restamp_streets after update of parent_property_id on public.properties
  for each row execute function private.restamp_streets_after_move();

/* ------------------------------------------------------------------ 3. deleting a part */
create or replace function public.delete_property_part(part uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p properties%rowtype;
  r record;
  n int;
  moved jsonb := '{}'::jsonb;
  blockers text;
begin
  if auth.uid() is not null and not private.is_perm_admin() then
    raise exception 'Only someone who manages permissions deletes a part.';
  end if;
  select * into p from properties where id = part;
  if p.id is null then raise exception 'That part is not on the list.'; end if;
  if p.parent_property_id is null then
    raise exception 'A Rent Manager property is never deleted here: switch it to No longer managed instead.';
  end if;
  if p.rm_property_id is not null then
    raise exception '% is tied to its own Rent Manager property, so it stays.', p.name;
  end if;

  -- Insurance's records stay on their part (Insurance session B1, Dec 15 2026): a part's premium is its own
  -- line on the policy and its journals are posted to Rent Manager, so moving them up would merge premiums
  -- and break what was posted. A part they point at is hidden (No longer managed), not deleted.
  select string_agg(x.what || ' (' || x.n || ')', ', ') into blockers from (
    select 'policy allocations' as what, count(*) as n from policy_allocations where property_id = part
    union all select 'accrual entries', count(*) from accrual_entries where property_id = part
    union all select 'claims', count(*) from claims where property_id = part
    union all select 'recommendations', count(*) from recommendations where property_id = part
    union all select 'policy notices', count(*) from policy_notices where property_id = part) x where x.n > 0;
  if blockers is not null then
    raise exception '% has Insurance records: %. Those stay on it, so it can''t be deleted; hide it instead.', p.name, blockers;
  end if;

  -- The parts under it move up to its parent.
  update properties set parent_property_id = p.parent_property_id where parent_property_id = part;
  get diagnostics n = row_count;
  if n > 0 then moved := moved || jsonb_build_object('properties', n); end if;

  -- Every other column naming a property moves up, in every table. What describes only the part goes with it.
  for r in
    select c.conrelid::regclass as tbl, a.attname as col
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
     where c.contype = 'f' and c.confrelid = 'public.properties'::regclass
       and not (c.conrelid = 'public.properties'::regclass)
       and c.conrelid not in ('public.property_group_members'::regclass, 'public.module_exclusions'::regclass, 'public.property_streets'::regclass)
  loop
    begin
      execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using p.parent_property_id, part;
    exception when unique_violation then
      raise exception '% can''t be deleted: % already has the same record at the property above it. Move or remove that record first.', p.name, r.tbl;
    end;
    get diagnostics n = row_count;
    if n > 0 then moved := moved || jsonb_build_object(r.tbl::text, n); end if;
  end loop;

  -- Its group memberships go with it: a group holding a part never widens to the whole property by itself.
  delete from property_group_members where property_id = part;
  get diagnostics n = row_count;
  if n > 0 then moved := moved || jsonb_build_object('groups_left', n); end if;
  delete from properties where id = part;
  return jsonb_build_object('name', p.name, 'parent', p.parent_property_id, 'moved', moved);
end $$;
revoke all on function public.delete_property_part(uuid) from public, anon;
grant execute on function public.delete_property_part(uuid) to authenticated, service_role;

/* ------------------------------------------------------------------ 4. loading the approved lists */
-- A part by its Rent Manager property and its name path under it ("North Wing" > "Building A"), made where
-- missing, with these street addresses (any it had that are not listed are taken off). Returns its id.
create or replace function private.structure_part(loc int, rm_property int, path text[], streets text[] default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare cur uuid; nxt uuid; nm text;
begin
  select id into cur from properties where rm_location_id = loc and rm_property_id = rm_property and parent_property_id is null;
  if cur is null then raise exception 'Rent Manager property % in location % is not in the portal.', rm_property, loc; end if;
  if coalesce(array_length(path, 1), 0) = 0 then raise exception 'A part needs a name.'; end if;
  foreach nm in array path loop
    nm := btrim(nm);
    select id into nxt from properties where parent_property_id = cur and lower(name) = lower(nm);
    -- A part of that name elsewhere under the same Rent Manager property is the same building: it moves here and
    -- keeps its id, so nothing pointing at it moves (the owner's sheet reorganises, it doesn't recreate).
    if nxt is null then
      select p.id into nxt from properties p
       where lower(p.name) = lower(nm) and p.parent_property_id is not null and private.top_property(p.id) = private.top_property(cur)
       limit 1;
      if nxt is not null then update properties set parent_property_id = cur where id = nxt; end if;
    end if;
    if nxt is null then
      -- Property names are unique across the portal: a part is named with its property ("Maple Court - Building A").
      if exists (select 1 from properties where lower(name) = lower(nm)) then
        raise exception 'A part can''t be called "%": another property or part already has that name. Name it with its property, such as "% - %".',
          nm, (select name from properties where id = cur), nm;
      end if;
      insert into properties (name, parent_property_id) values (nm, cur) returning id into nxt;
    end if;
    cur := nxt;
  end loop;
  if streets is not null then
    delete from property_streets where property_id = cur and street_key <> all (select private.street_key(x) from unnest(streets) x);
    insert into property_streets (property_id, top_property_id, street, street_key)
    select cur, cur, x, '' from unnest(streets) x
     where btrim(x) <> '' and private.street_key(x) not in (select street_key from property_streets where property_id = cur);
  end if;
  return cur;
end $$;
revoke all on function private.structure_part(int, int, text[], text[]) from public, anon, authenticated;

-- A portfolio or group by name, made where missing, holding exactly these members: each a Rent Manager
-- property ({"loc":…, "rm":…}) or a part of one ({"loc":…, "rm":…, "path":[…]}). Returns its id.
create or replace function private.structure_group(group_name text, group_kind text, members jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare g uuid; m jsonb; pid uuid; ids uuid[] := '{}';
begin
  if group_kind not in ('portfolio', 'group') then raise exception 'A group is a portfolio or a group, not %.', group_kind; end if;
  select id into g from property_groups where lower(name) = lower(btrim(group_name));
  if g is null then
    insert into property_groups (name, kind) values (btrim(group_name), group_kind) returning id into g;
  else
    update property_groups set kind = group_kind, active = true where id = g;
  end if;
  for m in select * from jsonb_array_elements(coalesce(members, '[]'::jsonb)) loop
    if m ? 'path' and jsonb_array_length(m->'path') > 0 then
      pid := private.structure_part((m->>'loc')::int, (m->>'rm')::int, array(select jsonb_array_elements_text(m->'path')));
    else
      select id into pid from properties where rm_location_id = (m->>'loc')::int and rm_property_id = (m->>'rm')::int and parent_property_id is null;
      if pid is null then raise exception 'Rent Manager property % in location % is not in the portal.', m->>'rm', m->>'loc'; end if;
    end if;
    ids := ids || pid;
  end loop;
  delete from property_group_members where group_id = g and property_id <> all (ids);
  insert into property_group_members (group_id, property_id)
  select g, x from unnest(ids) x on conflict do nothing;
  return g;
end $$;
revoke all on function private.structure_group(text, text, jsonb) from public, anon, authenticated;

/* ------------------------------------------------------------------ the change log's sections */
-- Regenerated from lib/change-log.ts: property_streets is the property foundation's, so Administration's.
create or replace function private.change_log_section(t text) returns text
language sql immutable set search_path = public as $$
  select case
    when t in ('buildings', 'job_assignments', 'module_access', 'module_exclusions', 'modules', 'perm_audit', 'perm_overrides', 'perm_scope', 'perm_template_grants', 'perm_templates', 'profiles', 'properties', 'property_group_members', 'property_groups', 'property_links', 'property_streets', 'rm_properties', 'signup_invites') then 'admin'
    when t in ('appwork_paint_jobs', 'appwork_rm_units', 'appwork_translations', 'appwork_tub_jobs', 'appwork_tub_orders', 'payroll_approvals', 'payroll_bill_groups', 'payroll_commission_types', 'payroll_ctsavings_matches', 'payroll_ctsavings_roster', 'payroll_ctsavings_uploads', 'payroll_data_stamp', 'payroll_departments', 'payroll_employee_settings', 'payroll_employee_work_state', 'payroll_employees', 'payroll_exception_reviews', 'payroll_exception_sends', 'payroll_fc_pull_log', 'payroll_fc_snapshots', 'payroll_gl', 'payroll_gl_accounts', 'payroll_invoice_targets', 'payroll_listing_locations', 'payroll_locations', 'payroll_manager_assignments', 'payroll_notifications_sent', 'payroll_options', 'payroll_period_notes', 'payroll_periods', 'payroll_properties', 'payroll_punch_edits', 'payroll_rate_kinds', 'payroll_rates', 'payroll_reminders', 'payroll_review_confirmations', 'payroll_review_rows', 'payroll_rm_discovery', 'payroll_rm_gl_overrides', 'payroll_rm_jobs', 'payroll_rm_location_checks', 'payroll_rm_mappings', 'payroll_rm_postings', 'payroll_run_adjustments', 'payroll_run_cache', 'payroll_run_demos', 'payroll_run_events', 'payroll_run_guide', 'payroll_run_inputs', 'payroll_run_types', 'payroll_runs', 'payroll_settings', 'payroll_units', 'payroll_wc_types') then 'payroll'
    when t in ('collections_alloc_groups', 'collections_calls', 'collections_cases', 'collections_court_docs', 'collections_cycles', 'collections_dashboard_runs', 'collections_events', 'collections_mail_log', 'collections_pm_contacts', 'collections_previews', 'collections_reviews', 'collections_rm_writes', 'collections_settings', 'collections_sheet_import') then 'collections'
    when t in ('compliance_accepted_time', 'compliance_inspections', 'compliance_make_readies', 'compliance_move_outs', 'compliance_mr_cards', 'compliance_mr_crews', 'compliance_mr_items', 'compliance_mr_state', 'compliance_mr_week_units', 'compliance_mr_writes', 'compliance_runs', 'compliance_settings', 'compliance_tech_inspections', 'compliance_vio_cases', 'compliance_vio_docs', 'compliance_vio_events', 'compliance_vio_issuers', 'compliance_vio_items', 'compliance_vio_orders', 'compliance_vio_settings', 'compliance_vio_writes', 'compliance_work_orders') then 'compliance'
    when t in ('leasing_agent_properties', 'leasing_agents', 'leasing_autoreplies', 'leasing_calls', 'leasing_events', 'leasing_inbox_runs', 'leasing_inbox_skipped', 'leasing_job_runs', 'leasing_knowledge', 'leasing_lead_rm', 'leasing_leads', 'leasing_listings', 'leasing_offers', 'leasing_places', 'leasing_research_runs', 'leasing_research_threads', 'leasing_settings', 'leasing_showings', 'leasing_unit_facts', 'leasing_unit_reads', 'leasing_unit_types', 'leasing_units') then 'leasing'
    when t in ('inventory_count_lines', 'inventory_counts', 'inventory_documents', 'inventory_excluded', 'inventory_flags', 'inventory_items', 'inventory_lots', 'inventory_move_costs', 'inventory_moves', 'inventory_piece_costs', 'inventory_pieces', 'inventory_purchase_lines', 'inventory_purchases', 'inventory_rm_customers', 'inventory_rm_map', 'inventory_rm_postings', 'inventory_run_bills', 'inventory_run_lines', 'inventory_runs', 'inventory_settings', 'inventory_units', 'inventory_vendor_lines') then 'inventory'
    when t in ('accrual_entries', 'ai_settings', 'broker_contacts', 'broker_emails', 'brokerages', 'carriers', 'cash_events', 'claim_communications', 'claim_documents', 'claims', 'coverage_standards', 'document_readings', 'entities', 'exclusions', 'finance_agreement_policies', 'finance_companies', 'gl_accounts', 'notice_conditions', 'notice_reminders_sent', 'policies', 'policy_actions', 'policy_allocations', 'policy_coverage_terms', 'policy_documents', 'policy_finance_terms', 'policy_links', 'policy_notices', 'policy_types', 'quote_comparisons', 'quote_documents', 'quote_exclusions', 'quote_review_answers', 'quote_revisions', 'quote_standards', 'quote_sublimits', 'rec_events', 'rec_letters', 'rec_settings', 'rec_submission_items', 'rec_submissions', 'recommendation_documents', 'recommendations', 'renewal_briefs', 'renewal_comparisons', 'renewal_cycles', 'renewal_events', 'renewal_learnings', 'renewal_quotes', 'renewal_reminders_sent', 'renewal_runs', 'renewal_settings', 'renewal_side_by_side', 'renewal_tasks', 'sublimits') then 'insurance'
    when t like 'payroll\_%' then 'payroll'
    when t like 'collections\_%' then 'collections'
    when t like 'compliance\_%' then 'compliance'
    when t like 'leasing\_%' then 'leasing'
    when t like 'inventory\_%' then 'inventory'
    when t like 'perm\_%' then 'admin'
    else 'insurance'
  end;
$$;
revoke all on function private.change_log_section(text) from public, anon;
grant execute on function private.change_log_section(text) to authenticated, service_role;

commit;
