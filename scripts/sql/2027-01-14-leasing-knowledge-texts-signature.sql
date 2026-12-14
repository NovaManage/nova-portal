/*
 * Leasing: what each building comes with, replies by text, and the email signature as the team's own
 * (owner, Dec 14 2026: "my intention was to see how and what we answer and learn more about the properties and
 * what is included"; "when drafting a reply to a text it gives it to me as an email, should be a reply to text
 * via text"; "The email signature ... I want it to be like the attached, obviously with the user's info").
 *
 *   leasing_knowledge     what a renter may be told about a building (heat included, parking, laundry...) or about
 *                         renting with Nova in general (how to apply, the fee, the deposit...), one row per building
 *                         and topic (place_id null: every building). The inbox reading suggests them from what the
 *                         team wrote; a person confirms, changes or sets one aside on Units, and only a confirmed
 *                         one reaches a reply. Units (leasing.units.units) owns it; View on Units or Leads reads it.
 *                         Scoped by the building's property; the general rows (no property) are everyone's.
 *   leasing_autoreplies   channel 'email' or 'text': a lead who texted is answered by text, through Telebroad.
 *   leasing_agents        title ("Leasing Coordinator") and phone extension, for their signature.
 *   leasing_settings      the signature's address and fax (the logo is the one the portal's mail carries); texts and calls as
 *                         sources the automatic reply may answer.
 * Applied once; never edited afterwards.
 */

/* ------------------------------------------------------------------ what each building comes with */

create table if not exists public.leasing_knowledge (
  id            uuid primary key default gen_random_uuid(),
  -- null: true of every building (how to apply, the application fee).
  place_id      uuid references public.leasing_places (id) on delete cascade,
  property_id   uuid references public.properties (id) on delete cascade,
  topic         text not null check (topic in ('heat', 'hot_water', 'cooking_gas', 'electricity', 'water_sewer', 'trash', 'parking', 'laundry',
                  'appliances', 'air_conditioning', 'storage', 'outdoor_space', 'elevator', 'internet', 'smoking', 'application', 'application_fee',
                  'security_deposit', 'move_in_costs', 'documents', 'lease_length', 'showings', 'office_hours', 'other')),
  -- what a reply may say: set only by a person (confirmed), never by the reading.
  answer        text check (answer is null or length(answer) <= 500),
  -- what the reading made of the team's emails, and how often and when the team said it.
  suggested     text check (suggested is null or length(suggested) <= 500),
  status        text not null default 'suggested' check (status in ('suggested', 'confirmed', 'dismissed')),
  said_count    int not null default 0 check (said_count >= 0),
  said_first    date,
  said_last     date,
  -- the team said different things (one email "heat included", another "tenant pays heat"), in words.
  conflict      text check (conflict is null or length(conflict) <= 300),
  -- up to ten of the team's statements as kept by the reading: { said, month }.
  evidence      jsonb not null default '[]'::jsonb,
  updated_at    timestamptz not null default now(),
  updated_by    uuid references auth.users (id) on delete set null,
  check ((place_id is null) = (property_id is null)),
  check (status <> 'confirmed' or answer is not null)
);
create unique index if not exists leasing_knowledge_one
  on public.leasing_knowledge (coalesce(place_id, '00000000-0000-0000-0000-000000000000'::uuid), topic);
create index if not exists leasing_knowledge_property on public.leasing_knowledge (property_id);
comment on table public.leasing_knowledge is
  'What a renter may be told about a building or about renting in general: suggested by reading the leasing inbox, confirmed by a person.';

alter table public.leasing_knowledge enable row level security;
drop policy if exists leasing_knowledge_read on public.leasing_knowledge;
create policy leasing_knowledge_read on public.leasing_knowledge for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'leasing.leads.leads'], 'view')));
drop policy if exists leasing_knowledge_insert on public.leasing_knowledge;
create policy leasing_knowledge_insert on public.leasing_knowledge for insert to authenticated
  with check ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_knowledge_update on public.leasing_knowledge;
create policy leasing_knowledge_update on public.leasing_knowledge for update to authenticated
  using ((select private.can('leasing.units.units', 'edit'))) with check ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_knowledge_delete on public.leasing_knowledge;
create policy leasing_knowledge_delete on public.leasing_knowledge for delete to authenticated
  using ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_knowledge_scope on public.leasing_knowledge;
create policy leasing_knowledge_scope on public.leasing_knowledge as restrictive for all to authenticated
  using (property_id is null or (select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check (property_id is null or (select private.scope_all()) or property_id in (select private.scoped_property_ids()));
grant select, insert, update, delete on public.leasing_knowledge to authenticated;
revoke all on public.leasing_knowledge from anon;
grant select, insert, update, delete on public.leasing_knowledge to service_role;

drop trigger if exists leasing_knowledge_log on public.leasing_knowledge;
create trigger leasing_knowledge_log after insert or update or delete on public.leasing_knowledge
  for each row execute function private.log_changes();

/* ------------------------------------------------------------------ replies by text */

alter table public.leasing_autoreplies add column if not exists channel text not null default 'email' check (channel in ('email', 'text'));
alter table public.leasing_autoreplies add column if not exists to_phone text check (to_phone is null or length(to_phone) <= 30);
alter table public.leasing_autoreplies add column if not exists text_line text check (text_line is null or length(text_line) <= 30);
alter table public.leasing_autoreplies add column if not exists sms_id text check (sms_id is null or length(sms_id) <= 200);
grant update (channel, sms_id) on public.leasing_autoreplies to authenticated;

alter table public.leasing_settings drop constraint if exists leasing_settings_autoreply_sources_check;
alter table public.leasing_settings add constraint leasing_settings_autoreply_sources_check
  check (autoreply_sources <@ array['zillow', 'website', 'email', 'other_site', 'text', 'phone']::text[]);

/* ------------------------------------------------------------------ the signature */

alter table public.leasing_agents add column if not exists title text check (title is null or length(title) <= 80);
alter table public.leasing_agents add column if not exists phone_ext text check (phone_ext is null or phone_ext ~ '^[0-9]{1,6}$');
alter table public.leasing_settings add column if not exists signature_address text check (signature_address is null or length(signature_address) <= 200);
alter table public.leasing_settings add column if not exists signature_fax text check (signature_fax is null or length(signature_fax) <= 30);
-- Covered by leasing_agents' and leasing_settings' table-wide select and update grants.
