/*
 * Compliance: city violations and Section 8 failed inspections (owner, Dec 9 2026; docs/violations-plan.md).
 *
 * A letter from a city, the state or a housing authority that orders work in a unit becomes a case: its
 * items (each deficiency with its own comply-by date), the AppWork work order that sends it to a
 * technician, the letters themselves (read by AI from the scan, checked by a person), and a timeline.
 * The office follows each case until the city closes it or the unit passes.
 *
 * Pages and parts (lib/permissions/pages.ts):
 *   compliance.violations   /compliance/violations (the list, a case, Add letters)
 *     part compliance.violations.cases owns every compliance_vio_* table but the settings
 *     action compliance.create_orders   creates the work order in AppWork (needs Edit)
 *     action compliance.read_letters    reads an uploaded letter with AI (needs Edit; spends the AI budget)
 *   compliance.today        part compliance.today.violations reads the cases for Today
 *   compliance.settings     part compliance.settings.violations owns compliance_vio_settings (the morning
 *                           email, off until someone turns it on, and the due-soon window)
 *
 * Reads with View on a part that shows the table; writes with Edit on the part that owns it. A case names
 * a property (a Rent Manager property, rule 9), so it follows a person's property limit; a letter not yet
 * tied to a property is seen only by whoever uploaded it and people with no limit.
 */
begin;

/* ------------------------------------------------------------------ settings (one row) */
create table if not exists public.compliance_vio_settings (
  id int primary key default 1 check (id = 1),
  -- The morning email of late and due cases: off until someone turns it on (owner, Dec 9 2026).
  email_on boolean not null default false,
  email_to text[] not null default '{}',
  email_cc text[] not null default '{}',
  email_last_on date,
  -- "Due soon" on the list, Today and the email.
  due_soon_days int not null default 7 check (due_soon_days between 1 and 60),
  -- When a city letter gives no time for an item: Hartford's notice says 21 days of receipt.
  city_default_days int not null default 21 check (city_default_days between 1 and 365),
  -- A housing authority's fail letter: repairs due within 30 days unless an item says 24 hours.
  s8_default_days int not null default 30 check (s8_default_days between 1 and 365),
  -- AppWork's priority id for the work orders the portal makes (null: AppWork's own default).
  order_priority_id int,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into public.compliance_vio_settings (id) values (1) on conflict (id) do nothing;

/* ------------------------------------------------------------------ who sends the letters */
-- Cities, state offices and housing authorities, with their contacts (the old sheet's pop-up). Names and
-- emails are rows, never code: the repository is public.
create table if not exists public.compliance_vio_issuers (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('city', 'section8')),
  name text not null check (length(trim(name)) > 0),
  -- The department (Housing Code Enforcement) or, for a housing authority, the firm that inspects for it.
  department text,
  inspection_firm text,
  phone text,
  email text,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);
create unique index if not exists compliance_vio_issuers_name on public.compliance_vio_issuers (kind, lower(name));

/* ------------------------------------------------------------------ a case */
create table if not exists public.compliance_vio_cases (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('city', 'section8')),
  -- City: housing, fire, blight, building, boiler, sanitation, other.
  -- Section 8: annual, initial, reinspection, complaint, quality_control, special.
  category text not null,
  issuer_id uuid references public.compliance_vio_issuers(id) on delete set null,
  -- Their number: a city's case number, a housing authority's inspection id.
  ref_no text,
  -- Where: a Rent Manager property, and the unit (none for a whole building).
  property_id uuid not null references public.properties(id),
  rm_location_id int,
  rm_unit_id int,
  unit_name text,
  address text,
  -- The person on their side: the inspector (city) or the caseworker (Section 8), and the S8 inspector.
  contact_name text,
  contact_email text,
  contact_phone text,
  inspector_name text,
  -- Dates as the letter has them; received is the day the office logged it (a person can change it).
  letter_date date,
  inspection_date date,
  received_on date not null,
  -- The re-inspection, asked for and scheduled.
  reinspect_requested_on date,
  reinspect_on date,
  reinspect_window text,
  -- What the case came to.
  cited_on date,
  closed_on date,
  closed_how text check (closed_how in ('complied', 'passed', 'withdrawn', 'moved_out', 'other')),
  -- City: a fine actually assessed (never a threat), in cents, and when it was paid. Recorded only.
  fine_assessed boolean not null default false,
  fine_cents bigint check (fine_cents is null or fine_cents >= 0),
  fine_paid_on date,
  fine_threat text,
  -- Section 8: the tenant (from Rent Manager), the housing authority's monthly payment, the abatement.
  rm_tenant_id int,
  tenant_name text,
  hap_cents bigint check (hap_cents is null or hap_cents >= 0),
  hap_read_at timestamptz,
  abated_from date,
  contract_ends date,
  -- Who in the office follows it (chosen per case, owner Dec 9 2026).
  follow_by uuid references auth.users(id),
  summary text,
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  check ((kind = 'city') or (fine_assessed = false and fine_cents is null))
);
create index if not exists compliance_vio_cases_open on public.compliance_vio_cases (kind) where closed_on is null;
create index if not exists compliance_vio_cases_property on public.compliance_vio_cases (property_id);
create index if not exists compliance_vio_cases_ref on public.compliance_vio_cases (lower(ref_no)) where ref_no is not null;

/* ------------------------------------------------------------------ each deficiency */
create table if not exists public.compliance_vio_items (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.compliance_vio_cases(id) on delete cascade,
  seq int not null default 1,
  code text,
  description text not null,
  action text,
  location text,
  -- Section 8 letters say whose it is; a tenant's item is tracked only (owner, Dec 9 2026).
  responsible text not null default 'owner' check (responsible in ('owner', 'tenant', 'both')),
  -- Paperwork (a certificate to send) rather than a repair: the office does it, no technician.
  paperwork boolean not null default false,
  -- The time to comply as the letter says it, and the date worked out from it.
  comply_text text,
  comply_days int check (comply_days is null or comply_days >= 0),
  comply_hours int check (comply_hours is null or comply_hours >= 0),
  due_on date,
  state text not null default 'open' check (state in ('open', 'fixed', 'accepted', 'not_fixed')),
  fixed_on date,
  created_at timestamptz not null default now()
);
create index if not exists compliance_vio_items_case on public.compliance_vio_items (case_id);

/* ------------------------------------------------------------------ the letters */
-- One row per file uploaded. Made before the file is stored, so the file's path (<doc id>/<name>) can be
-- held to the same property limit as the row. The reading is what the AI found, document by document.
create table if not exists public.compliance_vio_docs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.compliance_vio_cases(id) on delete set null,
  property_id uuid references public.properties(id),
  storage_path text,
  file_name text not null,
  mime text,
  size_bytes bigint,
  pages int,
  sha256 text,
  -- uploading → read (waiting for a person) → filed (on a case) or set aside (not a case, or a copy).
  status text not null default 'uploading' check (status in ('uploading', 'read', 'filed', 'set_aside')),
  reading jsonb,
  read_error text,
  read_at timestamptz,
  set_aside_why text,
  uploaded_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  filed_by uuid references auth.users(id),
  filed_at timestamptz
);
create index if not exists compliance_vio_docs_case on public.compliance_vio_docs (case_id);
create index if not exists compliance_vio_docs_waiting on public.compliance_vio_docs (status) where status in ('uploading', 'read');
create index if not exists compliance_vio_docs_sha on public.compliance_vio_docs (sha256);

/* ------------------------------------------------------------------ the AppWork work orders */
-- Each order on a case, with what AppWork last said about it (its webhook and the morning read).
create table if not exists public.compliance_vio_orders (
  case_id uuid not null references public.compliance_vio_cases(id) on delete cascade,
  order_id bigint not null,
  ticket text,
  made_here boolean not null default false,
  status text,
  state text check (state in ('open', 'completed', 'cancelled')),
  assigned_to text,
  assigned_at timestamptz,
  completed_at timestamptz,
  seen_at timestamptz,
  linked_at timestamptz not null default now(),
  linked_by uuid references auth.users(id),
  primary key (case_id, order_id)
);
create index if not exists compliance_vio_orders_order on public.compliance_vio_orders (order_id);

/* ------------------------------------------------------------------ the timeline */
create table if not exists public.compliance_vio_events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.compliance_vio_cases(id) on delete cascade,
  at timestamptz not null default now(),
  by uuid references auth.users(id),
  kind text not null,
  text text not null
);
create index if not exists compliance_vio_events_case on public.compliance_vio_events (case_id, at desc);

/* ------------------------------------------------------------------ every write to AppWork */
create table if not exists public.compliance_vio_writes (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.compliance_vio_cases(id) on delete set null,
  at timestamptz not null default now(),
  by uuid references auth.users(id),
  action text not null,
  request jsonb,
  status int,
  response jsonb,
  ok boolean not null default false,
  order_id bigint
);
create index if not exists compliance_vio_writes_case on public.compliance_vio_writes (case_id, at desc);

/* ------------------------------------------------------------------ row level security */
alter table public.compliance_vio_settings enable row level security;
alter table public.compliance_vio_issuers enable row level security;
alter table public.compliance_vio_cases enable row level security;
alter table public.compliance_vio_items enable row level security;
alter table public.compliance_vio_docs enable row level security;
alter table public.compliance_vio_orders enable row level security;
alter table public.compliance_vio_events enable row level security;
alter table public.compliance_vio_writes enable row level security;

-- The settings: read by every part that shows the cases (the due-soon window), written on Setup.
drop policy if exists compliance_vio_settings_read on public.compliance_vio_settings;
create policy compliance_vio_settings_read on public.compliance_vio_settings for select to authenticated
  using ((select private.can_any(array['compliance.violations.cases', 'compliance.today.violations', 'compliance.settings.violations'], 'view')));
drop policy if exists compliance_vio_settings_update on public.compliance_vio_settings;
create policy compliance_vio_settings_update on public.compliance_vio_settings for update to authenticated
  using ((select private.can('compliance.settings.violations', 'edit'))) with check ((select private.can('compliance.settings.violations', 'edit')));
grant select, update on public.compliance_vio_settings to authenticated;

-- Who sends the letters: a reference list, read with the cases; Edit on the cases adds and changes them.
drop policy if exists compliance_vio_issuers_read on public.compliance_vio_issuers;
create policy compliance_vio_issuers_read on public.compliance_vio_issuers for select to authenticated
  using ((select private.can_any(array['compliance.violations.cases', 'compliance.today.violations', 'compliance.settings.violations'], 'view')));
drop policy if exists compliance_vio_issuers_insert on public.compliance_vio_issuers;
create policy compliance_vio_issuers_insert on public.compliance_vio_issuers for insert to authenticated
  with check ((select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_vio_issuers_update on public.compliance_vio_issuers;
create policy compliance_vio_issuers_update on public.compliance_vio_issuers for update to authenticated
  using ((select private.can('compliance.violations.cases', 'edit'))) with check ((select private.can('compliance.violations.cases', 'edit')));
grant select, insert, update on public.compliance_vio_issuers to authenticated;

-- The cases, within a person's properties.
drop policy if exists compliance_vio_cases_read on public.compliance_vio_cases;
create policy compliance_vio_cases_read on public.compliance_vio_cases for select to authenticated
  using ((select private.can_any(array['compliance.violations.cases', 'compliance.today.violations'], 'view')));
drop policy if exists compliance_vio_cases_insert on public.compliance_vio_cases;
create policy compliance_vio_cases_insert on public.compliance_vio_cases for insert to authenticated
  with check ((select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_vio_cases_update on public.compliance_vio_cases;
create policy compliance_vio_cases_update on public.compliance_vio_cases for update to authenticated
  using ((select private.can('compliance.violations.cases', 'edit'))) with check ((select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_vio_cases_delete on public.compliance_vio_cases;
create policy compliance_vio_cases_delete on public.compliance_vio_cases for delete to authenticated
  using ((select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_vio_cases_scope on public.compliance_vio_cases;
create policy compliance_vio_cases_scope on public.compliance_vio_cases as restrictive for all to authenticated
  using ((select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check ((select private.scope_all()) or property_id in (select private.scoped_property_ids()));
grant select, insert, update, delete on public.compliance_vio_cases to authenticated;

-- A case's items, orders and timeline: seen and changed with the case (its row level security decides).
do $$
declare t text;
begin
  foreach t in array array['compliance_vio_items', 'compliance_vio_orders', 'compliance_vio_events'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.can_any(array[''compliance.violations.cases'', ''compliance.today.violations''], ''view'')))', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select private.can(''compliance.violations.cases'', ''edit'')))', t || '_insert', t);
  end loop;
end $$;
-- Within a person's properties: a row follows its case, which the case's own scope policy limits.
drop policy if exists compliance_vio_items_scope on public.compliance_vio_items;
create policy compliance_vio_items_scope on public.compliance_vio_items as restrictive for all to authenticated
  using (case_id in (select c.id from public.compliance_vio_cases c)) with check (case_id in (select c.id from public.compliance_vio_cases c));
drop policy if exists compliance_vio_orders_scope on public.compliance_vio_orders;
create policy compliance_vio_orders_scope on public.compliance_vio_orders as restrictive for all to authenticated
  using (case_id in (select c.id from public.compliance_vio_cases c)) with check (case_id in (select c.id from public.compliance_vio_cases c));
drop policy if exists compliance_vio_events_scope on public.compliance_vio_events;
create policy compliance_vio_events_scope on public.compliance_vio_events as restrictive for all to authenticated
  using (case_id in (select c.id from public.compliance_vio_cases c)) with check (case_id in (select c.id from public.compliance_vio_cases c));
drop policy if exists compliance_vio_items_update on public.compliance_vio_items;
create policy compliance_vio_items_update on public.compliance_vio_items for update to authenticated
  using ((select private.can('compliance.violations.cases', 'edit'))) with check ((select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_vio_items_delete on public.compliance_vio_items;
create policy compliance_vio_items_delete on public.compliance_vio_items for delete to authenticated
  using ((select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_vio_orders_update on public.compliance_vio_orders;
create policy compliance_vio_orders_update on public.compliance_vio_orders for update to authenticated
  using ((select private.can('compliance.violations.cases', 'edit'))) with check ((select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_vio_orders_delete on public.compliance_vio_orders;
create policy compliance_vio_orders_delete on public.compliance_vio_orders for delete to authenticated
  using ((select private.can('compliance.violations.cases', 'edit')));
grant select, insert, update, delete on public.compliance_vio_items to authenticated;
grant select, insert, update, delete on public.compliance_vio_orders to authenticated;
-- A timeline line is never changed or taken back.
grant select, insert on public.compliance_vio_events to authenticated;

-- The letters: within a person's properties; one not yet on a property is its uploader's (and theirs with no limit).
drop policy if exists compliance_vio_docs_read on public.compliance_vio_docs;
create policy compliance_vio_docs_read on public.compliance_vio_docs for select to authenticated
  using ((select private.can('compliance.violations.cases', 'view')));
drop policy if exists compliance_vio_docs_insert on public.compliance_vio_docs;
create policy compliance_vio_docs_insert on public.compliance_vio_docs for insert to authenticated
  with check ((select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_vio_docs_update on public.compliance_vio_docs;
create policy compliance_vio_docs_update on public.compliance_vio_docs for update to authenticated
  using ((select private.can('compliance.violations.cases', 'edit'))) with check ((select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_vio_docs_delete on public.compliance_vio_docs;
create policy compliance_vio_docs_delete on public.compliance_vio_docs for delete to authenticated
  using ((select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_vio_docs_scope on public.compliance_vio_docs;
create policy compliance_vio_docs_scope on public.compliance_vio_docs as restrictive for all to authenticated
  using ((select private.scope_all()) or property_id in (select private.scoped_property_ids())
         or (property_id is null and uploaded_by = (select auth.uid())))
  with check ((select private.scope_all()) or property_id in (select private.scoped_property_ids())
         or (property_id is null and uploaded_by = (select auth.uid())));
grant select, insert, update, delete on public.compliance_vio_docs to authenticated;

-- What the portal sent AppWork: written by the server only, read with the cases.
drop policy if exists compliance_vio_writes_read on public.compliance_vio_writes;
create policy compliance_vio_writes_read on public.compliance_vio_writes for select to authenticated
  using ((select private.can('compliance.violations.cases', 'view')));
drop policy if exists compliance_vio_writes_scope on public.compliance_vio_writes;
create policy compliance_vio_writes_scope on public.compliance_vio_writes as restrictive for all to authenticated
  using ((case_id is null and (select private.scope_all())) or case_id in (select c.id from public.compliance_vio_cases c));
grant select on public.compliance_vio_writes to authenticated;

revoke all on public.compliance_vio_settings, public.compliance_vio_issuers, public.compliance_vio_cases, public.compliance_vio_items,
  public.compliance_vio_docs, public.compliance_vio_orders, public.compliance_vio_events, public.compliance_vio_writes from anon;
grant select, insert, update, delete on public.compliance_vio_settings, public.compliance_vio_issuers, public.compliance_vio_cases,
  public.compliance_vio_items, public.compliance_vio_docs, public.compliance_vio_orders, public.compliance_vio_events,
  public.compliance_vio_writes to service_role;

-- Rent Manager's units (with their street addresses) are how a letter's address finds its unit, so the
-- cases read them too. Leasing's own parts as before, plus the cases.
drop policy if exists leasing_units_read on public.leasing_units;
create policy leasing_units_read on public.leasing_units for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'leasing.leads.leads', 'leasing.reports.reports', 'leasing.calendar.showings',
                                       'compliance.violations.cases'], 'view')));

/* ------------------------------------------------------------------ the files */
-- A private bucket: the scans of the letters. A file lives at <doc id>/<name>, and follows its letter's row:
-- a person limited to some properties opens only files of letters they can see. PDFs and the pictures the
-- reader can open, up to 20 MB (sent to the reader whole, a larger file passes its request limit).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('compliance-docs', 'compliance-docs', false, 20971520,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.compliance_doc_ok(path text)
returns boolean language sql stable security definer set search_path = public as $$
  select private.scope_all() or coalesce((
    select d.property_id in (select private.scoped_property_ids())
           or (d.property_id is null and d.uploaded_by = auth.uid())
      from public.compliance_vio_docs d
     where split_part(path, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and d.id = split_part(path, '/', 1)::uuid), false);
$$;
revoke execute on function private.compliance_doc_ok(text) from public, anon;
grant execute on function private.compliance_doc_ok(text) to authenticated;

drop policy if exists compliance_docs_read on storage.objects;
create policy compliance_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'compliance-docs' and (select private.can('compliance.violations.cases', 'view')));
drop policy if exists compliance_docs_insert on storage.objects;
create policy compliance_docs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'compliance-docs' and (select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_docs_delete on storage.objects;
create policy compliance_docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'compliance-docs' and (select private.can('compliance.violations.cases', 'edit')));
drop policy if exists compliance_docs_scope on storage.objects;
create policy compliance_docs_scope on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'compliance-docs' or (select private.scope_all()) or private.compliance_doc_ok(name))
  with check (bucket_id <> 'compliance-docs' or (select private.scope_all()) or private.compliance_doc_ok(name));

/* ------------------------------------------------------------------ the change log */
-- What people change on a case and in setup. The timeline is its own record; the write log is the server's.
do $$
declare t text;
begin
  foreach t in array array['compliance_vio_settings', 'compliance_vio_issuers', 'compliance_vio_cases', 'compliance_vio_items', 'compliance_vio_orders'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_log', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.log_changes()', t || '_log', t);
  end loop;
end $$;

/* ------------------------------------------------------------------ the catalog */
insert into public.perm_catalog (key, kind, module, area_key, record, label, description, sensitive, sort, limited_cap, needs, default_off)
values
  ('compliance.violations', 'page', 'compliance', null, null, 'Violations and Section 8',
   'City violations and Section 8 failed inspections: each case, its items, its work orders and its letters.', false, 140, null, null, false),
  ('compliance.violations.cases', 'part', 'compliance', 'compliance.violations', null, 'Cases',
   'Each case, its items and dates, its work orders, its letters and timeline; who sends the letters.', false, 141, null, null, false),
  ('compliance.create_orders', 'action', 'compliance', 'compliance.violations', null, 'Create work orders in AppWork',
   'Makes a case’s work order in AppWork, with the letter attached.', false, 142, null, 'edit', false),
  ('compliance.read_letters', 'action', 'compliance', 'compliance.violations', null, 'Read letters with AI',
   'Reads an uploaded letter with AI to fill in a case (it spends the month’s AI budget).', false, 143, null, 'edit', false),
  ('compliance.today.violations', 'part', 'compliance', 'compliance.today', null, 'Violations and Section 8',
   'Cases late or due soon, and units whose payment is abated.', false, 144, null, null, false),
  ('compliance.settings.violations', 'part', 'compliance', 'compliance.settings', null, 'Violations and Section 8',
   'The morning email of late and due cases, and the default times to comply.', false, 145, null, null, false)
on conflict (key) do nothing;

-- The built-in roles, as lib/permissions/templates.ts has them: an editor works the cases, makes the
-- work orders and reads letters; Read-only sees them. Setup stays View for an editor, as the rest of it.
insert into public.perm_template_grants (template_key, perm_key, level)
values ('office_editor', 'compliance.violations', 'edit'),
       ('office_editor', 'compliance.create_orders', 'allow'), ('office_editor', 'compliance.read_letters', 'allow'),
       ('read_only', 'compliance.violations', 'view')
on conflict (template_key, perm_key) do nothing;

/* ------------------------------------------------------------------ the weekly security check */
-- Rule 8 names every bucket and how it follows the property limit (check-security.sql has the same
-- words): compliance-docs follows its letter's row. As 2026-12-05-security-check-hidden-columns.sql
-- left the function, with only that changed.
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
  select string_agg(id, ', ') into more from storage.buckets where id not in ('collections-docs', 'policy-documents', 'compliance-docs');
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
end $$;
revoke all on function private.security_check() from public, anon, authenticated;
grant execute on function private.security_check() to service_role;

commit;
