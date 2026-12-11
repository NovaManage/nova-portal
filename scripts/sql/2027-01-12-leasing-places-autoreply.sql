/*
 * Leasing: where every building is, automatic replies to new leads, and the email signature
 * (owner, Dec 10 2026: "Make sure the portal knows where every building, property and unit is ... so a reply
 * can offer the prospect other offered units"; "When a new lead arrives ... draft and, once the owner turns it
 * on, send a reply in Nova's voice"; "Give email replies a proper signature").
 *
 *   leasing_places        one row per street address in a Rent Manager location: a property's own address or
 *                         a building its units are at (the unit's street without "Unit 3"), with the city, state
 *                         and ZIP Rent Manager gives, the latitude and longitude from the geocoder, and the
 *                         neighbourhood the team types. Units (leasing.units.units) owns it; View on Units,
 *                         Leads, the calendar or Reports reads it; the units read writes it with the service
 *                         client; Edit on Units sets the neighbourhood, or a position by hand. Scoped by property.
 *   leasing_units         city, state, zip from Rent Manager's unit address, and the place the unit is at.
 *   leasing_autoreplies   the one automatic reply to a lead (unique per lead, so it is never sent twice): drafted
 *                         by the leasing sync with Claude, approved and sent by a person with Edit on Leads, or
 *                         sent by the sync once Leasing setup allows it. Leads (leasing.leads.leads) owns it.
 *   leasing_settings      autoreply_draft / autoreply_send (both off), autoreply_since (only leads that came in
 *                         after drafting was turned on), autoreply_sources; and the signature's parts.
 *   leasing_events.kind   'autoreply': a draft made, discarded or held back, on the lead's timeline; source
 *                         'portal' for what the sync does on its own.
 * Applied once; never edited afterwards.
 */

/* ------------------------------------------------------------------ where things are */

create table if not exists public.leasing_places (
  id              uuid primary key default gen_random_uuid(),
  rm_location_id  int not null,
  rm_property_id  int not null,
  property_id     uuid not null references public.properties (id) on delete cascade,
  -- location, then the street, city and ZIP compared without case or punctuation: one row per address.
  place_key       text not null unique,
  is_property     boolean not null default false,
  street          text not null check (length(street) <= 200),
  city            text check (city is null or length(city) <= 100),
  state           text check (state is null or length(state) <= 30),
  zip             text check (zip is null or length(zip) <= 12),
  lat             numeric(9, 6) check (lat is null or (lat between -90 and 90)),
  lng             numeric(9, 6) check (lng is null or (lng between -180 and 180)),
  -- 'census' (the US Census geocoder) or 'person' (typed on Units, never overwritten by the geocoder).
  located_by      text check (located_by is null or located_by in ('census', 'person')),
  located_at      timestamptz,
  locate_error    text check (locate_error is null or length(locate_error) <= 300),
  locate_tries    int not null default 0,
  neighbourhood   text check (neighbourhood is null or length(neighbourhood) <= 80),
  seen_at         timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid references auth.users (id) on delete set null,
  check ((lat is null) = (lng is null))
);
create index if not exists leasing_places_property on public.leasing_places (property_id);
comment on table public.leasing_places is
  'Each street address of a Rent Manager property or a building its units are at, with city, ZIP, latitude/longitude and the team''s neighbourhood. Read for offering nearby units.';

alter table public.leasing_places enable row level security;
drop policy if exists leasing_places_read on public.leasing_places;
create policy leasing_places_read on public.leasing_places for select to authenticated
  using ((select private.can_any(array['leasing.units.units', 'leasing.leads.leads', 'leasing.calendar.showings', 'leasing.reports.reports'], 'view')));
drop policy if exists leasing_places_update on public.leasing_places;
create policy leasing_places_update on public.leasing_places for update to authenticated
  using ((select private.can('leasing.units.units', 'edit'))) with check ((select private.can('leasing.units.units', 'edit')));
drop policy if exists leasing_places_scope on public.leasing_places;
create policy leasing_places_scope on public.leasing_places as restrictive for all to authenticated
  using ((select private.scope_all()) or property_id in (select private.scoped_property_ids()))
  with check ((select private.scope_all()) or property_id in (select private.scoped_property_ids()));
-- Rows come from Rent Manager through the units read; a person only names the neighbourhood or places it by hand.
grant select on public.leasing_places to authenticated;
grant update (neighbourhood, lat, lng, located_by, located_at, locate_error, updated_at, updated_by) on public.leasing_places to authenticated;
revoke all on public.leasing_places from anon;
grant select, insert, update, delete on public.leasing_places to service_role;

drop trigger if exists leasing_places_log on public.leasing_places;
create trigger leasing_places_log after update on public.leasing_places
  for each row execute function private.log_changes();

alter table public.leasing_units add column if not exists city text;
alter table public.leasing_units add column if not exists state text;
alter table public.leasing_units add column if not exists zip text;
alter table public.leasing_units add column if not exists place_id uuid references public.leasing_places (id) on delete set null;
create index if not exists leasing_units_place on public.leasing_units (place_id);

/* ------------------------------------------------------------------ automatic replies */

create table if not exists public.leasing_autoreplies (
  id            uuid primary key default gen_random_uuid(),
  -- One per lead, ever: a lead is answered automatically once (owner, Dec 10 2026: "never sent twice").
  lead_id       uuid not null unique references public.leasing_leads (id) on delete cascade,
  -- draft: waiting for a person; sending: claimed by one sender; sent; discarded by a person;
  -- held: drafted but kept for a person (a question it can't answer, or a wording check); failed: the send failed.
  status        text not null default 'draft' check (status in ('draft', 'held', 'sending', 'sent', 'discarded', 'failed')),
  to_email      text check (to_email is null or length(to_email) <= 320),
  subject       text not null check (length(subject) <= 200),
  body          text not null check (length(body) <= 10000),
  -- what the draft was made from: the unit asked about and its status, the units offered, the times offered.
  facts         jsonb not null default '{}'::jsonb,
  -- why it is held for a person, in words (Fair Housing wording, a question only a person can answer).
  flags         text[] not null default '{}',
  model         text,
  drafted_at    timestamptz not null default now(),
  sent_at       timestamptz,
  sent_by       uuid references auth.users (id) on delete set null,
  sent_auto     boolean not null default false,
  gmail_id      text,
  message_id    text,
  error         text check (error is null or length(error) <= 500),
  updated_at    timestamptz not null default now(),
  updated_by    uuid references auth.users (id) on delete set null,
  check (status <> 'sent' or sent_at is not null)
);
create index if not exists leasing_autoreplies_status on public.leasing_autoreplies (status, drafted_at desc);
comment on table public.leasing_autoreplies is
  'The one automatic reply drafted for a new lead: approved and sent by a person, or sent by the leasing sync when Leasing setup allows.';

alter table public.leasing_autoreplies enable row level security;
drop policy if exists leasing_autoreplies_read on public.leasing_autoreplies;
create policy leasing_autoreplies_read on public.leasing_autoreplies for select to authenticated
  using ((select private.can_any(array['leasing.today.queue', 'leasing.leads.leads'], 'view')));
drop policy if exists leasing_autoreplies_update on public.leasing_autoreplies;
create policy leasing_autoreplies_update on public.leasing_autoreplies for update to authenticated
  using ((select private.can('leasing.leads.leads', 'edit'))) with check ((select private.can('leasing.leads.leads', 'edit')));
drop policy if exists leasing_autoreplies_scope on public.leasing_autoreplies;
create policy leasing_autoreplies_scope on public.leasing_autoreplies as restrictive for all to authenticated
  using (exists (select 1 from public.leasing_leads l where l.id = leasing_autoreplies.lead_id))
  with check (exists (select 1 from public.leasing_leads l where l.id = leasing_autoreplies.lead_id));
-- Drafts are made by the server; a person edits, sends or discards one.
grant select on public.leasing_autoreplies to authenticated;
grant update (status, subject, body, sent_at, sent_by, sent_auto, gmail_id, message_id, error, updated_at, updated_by) on public.leasing_autoreplies to authenticated;
revoke all on public.leasing_autoreplies from anon;
grant select, insert, update, delete on public.leasing_autoreplies to service_role;

drop trigger if exists leasing_autoreplies_log on public.leasing_autoreplies;
create trigger leasing_autoreplies_log after update on public.leasing_autoreplies
  for each row execute function private.log_changes();

alter table public.leasing_events drop constraint if exists leasing_events_kind_check;
alter table public.leasing_events add constraint leasing_events_kind_check
  check (kind in ('zillow', 'zillow_reply', 'call', 'text', 'email', 'visit', 'note', 'stage', 'assigned', 'answered', 'showing', 'rm', 'autoreply'));
-- 'portal': written by the portal on its own (the automatic reply drafted or sent by the sync), not by a person or a reader.
alter table public.leasing_events drop constraint if exists leasing_events_source_check;
alter table public.leasing_events add constraint leasing_events_source_check
  check (source in ('inbox', 'person', 'telebroad', 'rm', 'calendar', 'sheet', 'portal'));

/* ------------------------------------------------------------------ the switches and the signature */

alter table public.leasing_settings add column if not exists autoreply_draft boolean not null default false;
alter table public.leasing_settings add column if not exists autoreply_send boolean not null default false;
alter table public.leasing_settings add column if not exists autoreply_since timestamptz;
alter table public.leasing_settings add column if not exists autoreply_sources text[] not null default '{zillow,website,email}'
  check (autoreply_sources <@ array['zillow', 'website', 'email', 'other_site']::text[]);
alter table public.leasing_settings drop constraint if exists leasing_settings_autoreply_send_check;
alter table public.leasing_settings add constraint leasing_settings_autoreply_send_check check (not autoreply_send or autoreply_draft);
alter table public.leasing_settings add column if not exists signature_closing text not null default 'Best regards,' check (length(signature_closing) <= 60);
alter table public.leasing_settings add column if not exists signature_company text not null default 'Nova Realty Management' check (length(signature_company) <= 100);
alter table public.leasing_settings add column if not exists signature_phone text check (signature_phone is null or length(signature_phone) <= 30);
alter table public.leasing_settings add column if not exists signature_website text check (signature_website is null or length(signature_website) <= 200);
alter table public.leasing_settings add column if not exists signature_email text check (signature_email is null or length(signature_email) <= 320);
-- Covered by leasing_settings' table-wide select and update grants (Edit on Leasing setup's general part).
