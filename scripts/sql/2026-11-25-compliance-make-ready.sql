/*
 * Compliance: the make-ready board (owner, Nov 18 2026).
 *
 * Nova stopped using AppWork's make-ready board (2026-11-20-drop-make-ready.sql) and has started
 * using it again. The portal's Make-ready board joins AppWork's board with the operations lead's "Vacants" sheet,
 * which it replaces: once a unit's move-out inspection is done, Ivan (with the operations lead) decides the work,
 * enters the items on the unit's card in AppWork, and the two of them give each item to a crew and
 * plan the week. Crews (Gil, Leo, Jace, Cobi/JP, Jory) are decided by the operations lead and Ivan and live in
 * the portal only; AppWork's own assignee is never used for them.
 *
 *   compliance_mr_cards       AppWork's cards, as last read (service role writes; AppWork is the source).
 *   compliance_mr_items       The items (tasks) on them, as last read.
 *   compliance_make_readies   The portal's board: a unit enters once its move-out inspection is done
 *                             (or from the sheet, or added by hand), with the plan the operations lead kept on the sheet.
 *   compliance_mr_crews       The crews.
 *   compliance_mr_item_crews  Which crew has which item (portal only).
 *   compliance_mr_writes      Every change the portal sent to AppWork, and how it went.
 *   compliance_mr_state       When the board was last read, and whether the sheet was brought in.
 *   appwork_board_session     The portal's own AppWork sign-in (encrypted), read only by the server.
 *
 * Reading needs View on Move-out inspections, changing the plan Edit on it. Every table that names an
 * AppWork property follows a person's property limit by it (aw_property_id, as appwork_rm_units).
 */
begin;

create table if not exists public.compliance_mr_cards (
  card_id           bigint primary key,
  aw_property_id    bigint not null,
  property_name     text,
  unit_id           bigint,
  unit_number       text,
  floor_plan        text,
  board_status      text,             -- notice, vacant or archived, as AppWork's board lists it
  move_out_date     date,
  move_in_date      date,
  completed_on      date,             -- the unit marked ready on the board
  reno_type         text,             -- the board's Renovation Type tag (Full Reno, Quick Turn, Down)
  aw_note           text,             -- the board's Notes column
  inspection_id     bigint,
  inspection_status text,
  inserted_at       timestamptz,
  seen_at           timestamptz not null default now()
);
create index if not exists compliance_mr_cards_unit on public.compliance_mr_cards (aw_property_id, unit_number);

create table if not exists public.compliance_mr_items (
  item_id         bigint primary key,
  card_id         bigint not null,
  aw_property_id  bigint not null,
  category_id     bigint,
  name            text not null,
  status          text,               -- null while open; "Admin Completed"; "N/A"
  scheduled       date,
  completed       date,
  created_at_aw   timestamptz,
  created_by      text,
  comments        jsonb not null default '[]'::jsonb,   -- [{at, by, text}]
  seen_at         timestamptz not null default now()
);
create index if not exists compliance_mr_items_card on public.compliance_mr_items (card_id);

create table if not exists public.compliance_mr_crews (
  id      uuid primary key default gen_random_uuid(),
  name    text not null unique check (length(btrim(name)) between 1 and 60),
  active  boolean not null default true,
  sort    int not null default 0
);
insert into public.compliance_mr_crews (name, sort) values
  ('Gil', 1), ('Leo', 2), ('Jace', 3), ('Cobi/JP', 4), ('Jory', 5)
on conflict (name) do nothing;

create table if not exists public.compliance_make_readies (
  id                 bigint generated always as identity primary key,
  card_id            bigint unique,                 -- null for a unit on the sheet that AppWork's board doesn't hold
  aw_property_id     bigint,
  unit_label         text not null,                 -- the unit as people say it ("166-211")
  loc                text,                          -- the sheet's tab (Nova South, Carriage, SBM) for a unit not on the board
  bedrooms           int check (bedrooms between 0 and 9),
  leased             boolean not null default false,
  priority           int check (priority between 1 and 999),
  plan_status        text not null default 'not_started' check (plan_status in ('not_started', 'in_process', 'on_hold', 'done')),
  crew_id            uuid references public.compliance_mr_crews(id) on delete set null,
  note               text check (length(note) <= 1000),
  source             text not null check (source in ('inspection', 'sheet', 'added')),
  inspection_done_at timestamptz,
  added_at           timestamptz not null default now(),
  added_by           uuid,
  updated_at         timestamptz,
  updated_by         uuid
);

create table if not exists public.compliance_mr_item_crews (
  item_id         bigint primary key,
  card_id         bigint not null,
  aw_property_id  bigint not null,
  crew_id         uuid not null references public.compliance_mr_crews(id) on delete cascade,
  set_at          timestamptz not null default now(),
  set_by          uuid
);

create table if not exists public.compliance_mr_writes (
  id              bigint generated always as identity primary key,
  at              timestamptz not null default now(),
  by              uuid,
  card_id         bigint,
  item_id         bigint,
  aw_property_id  bigint,
  action          text not null,
  detail          jsonb,
  ok              boolean not null,
  error           text
);
create index if not exists compliance_mr_writes_card on public.compliance_mr_writes (card_id, at desc);

create table if not exists public.compliance_mr_state (
  id                 boolean primary key default true check (id),
  read_at            timestamptz,
  read_ok            boolean,
  error              text,
  cards              int,
  items              int,
  categories         jsonb not null default '[]'::jsonb,   -- AppWork's item kinds [{id, name}], as last read
  started_on         date,              -- inspections done from a week before this day enter the board by themselves
  sheet_imported_at  timestamptz,
  sheet_result       jsonb
);
insert into public.compliance_mr_state (id) values (true) on conflict (id) do nothing;

-- The portal's AppWork sign-in. Only the server (service role) reads or writes it; nobody signed in has any grant.
create table if not exists public.appwork_board_session (
  id          boolean primary key default true check (id),
  data        text not null,
  updated_at  timestamptz not null default now()
);

alter table public.compliance_mr_cards       enable row level security;
alter table public.compliance_mr_items       enable row level security;
alter table public.compliance_mr_crews       enable row level security;
alter table public.compliance_make_readies   enable row level security;
alter table public.compliance_mr_item_crews  enable row level security;
alter table public.compliance_mr_writes      enable row level security;
alter table public.compliance_mr_state       enable row level security;
alter table public.appwork_board_session     enable row level security;

-- Reading: View on Move-out inspections.
do $$
declare t text;
begin
  foreach t in array array['compliance_mr_cards', 'compliance_mr_items', 'compliance_mr_crews', 'compliance_make_readies',
                           'compliance_mr_item_crews', 'compliance_mr_writes', 'compliance_mr_state'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.can(''compliance.move_outs'', ''view'')))', t || '_read', t);
  end loop;
end $$;

-- Changing the plan, the crews and who has which item: Edit on Move-out inspections.
drop policy if exists compliance_make_readies_insert on public.compliance_make_readies;
create policy compliance_make_readies_insert on public.compliance_make_readies for insert to authenticated
  with check ((select private.can('compliance.move_outs', 'edit')));
drop policy if exists compliance_make_readies_update on public.compliance_make_readies;
create policy compliance_make_readies_update on public.compliance_make_readies for update to authenticated
  using ((select private.can('compliance.move_outs', 'edit'))) with check ((select private.can('compliance.move_outs', 'edit')));

drop policy if exists compliance_mr_crews_insert on public.compliance_mr_crews;
create policy compliance_mr_crews_insert on public.compliance_mr_crews for insert to authenticated
  with check ((select private.can('compliance.move_outs', 'edit')));
drop policy if exists compliance_mr_crews_update on public.compliance_mr_crews;
create policy compliance_mr_crews_update on public.compliance_mr_crews for update to authenticated
  using ((select private.can('compliance.move_outs', 'edit'))) with check ((select private.can('compliance.move_outs', 'edit')));

drop policy if exists compliance_mr_item_crews_insert on public.compliance_mr_item_crews;
create policy compliance_mr_item_crews_insert on public.compliance_mr_item_crews for insert to authenticated
  with check ((select private.can('compliance.move_outs', 'edit')));
drop policy if exists compliance_mr_item_crews_update on public.compliance_mr_item_crews;
create policy compliance_mr_item_crews_update on public.compliance_mr_item_crews for update to authenticated
  using ((select private.can('compliance.move_outs', 'edit'))) with check ((select private.can('compliance.move_outs', 'edit')));
drop policy if exists compliance_mr_item_crews_delete on public.compliance_mr_item_crews;
create policy compliance_mr_item_crews_delete on public.compliance_mr_item_crews for delete to authenticated
  using ((select private.can('compliance.move_outs', 'edit')));

-- The property limit, by AppWork property. A unit from the sheet that AppWork's board doesn't hold
-- has no property and is seen only by people with no limit.
do $$
declare t text;
begin
  foreach t in array array['compliance_mr_cards', 'compliance_mr_items', 'compliance_make_readies', 'compliance_mr_item_crews', 'compliance_mr_writes'] loop
    execute format('drop policy if exists %I on public.%I', t || '_scope', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated '
      || 'using ((select private.scope_all()) or (aw_property_id in (select private.scoped_appwork_ids()))) '
      || 'with check ((select private.scope_all()) or (aw_property_id in (select private.scoped_appwork_ids())))', t || '_scope', t);
  end loop;
end $$;

grant select on public.compliance_mr_cards, public.compliance_mr_items, public.compliance_mr_writes, public.compliance_mr_state to authenticated;
grant select, insert, update on public.compliance_make_readies, public.compliance_mr_crews to authenticated;
grant select, insert, update, delete on public.compliance_mr_item_crews to authenticated;

-- Which card a unit is, how it entered, when it was inspected and who added it are the server's: a
-- person signed in adds a unit only by hand, as themselves, and changes only the plan. (A grant on
-- some columns would do the same, but check-security rule 4 counts only whole-table write grants.)
create or replace function private.make_ready_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user <> 'authenticated' then return new; end if;
  if tg_op = 'INSERT' then
    new.source := 'added'; new.added_by := auth.uid(); new.added_at := now(); new.inspection_done_at := null;
  else
    new.card_id := old.card_id; new.aw_property_id := old.aw_property_id; new.unit_label := old.unit_label; new.loc := old.loc;
    new.source := old.source; new.inspection_done_at := old.inspection_done_at; new.added_at := old.added_at; new.added_by := old.added_by;
    new.updated_by := auth.uid(); new.updated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists make_ready_guard on public.compliance_make_readies;
create trigger make_ready_guard before insert or update on public.compliance_make_readies
  for each row execute function private.make_ready_guard();

grant select, insert, update, delete on public.compliance_mr_cards, public.compliance_mr_items, public.compliance_mr_crews,
  public.compliance_make_readies, public.compliance_mr_item_crews, public.compliance_mr_writes, public.compliance_mr_state,
  public.appwork_board_session to service_role;
revoke all on public.appwork_board_session from anon, authenticated;

commit;
