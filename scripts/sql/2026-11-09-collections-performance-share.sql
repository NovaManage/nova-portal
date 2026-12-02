/*
 * Collections performance, shared read-only with people who have no portal
 * account — by invitation only.
 *
 * An admin invites a person by email. The invitation alone opens nothing: the
 * person asks for a one-time code, which goes only to that email address, and
 * signs in with it. A forwarded link is therefore useless to anyone else. The
 * sign-in lasts 30 days on that browser; revoking the invitation ends it at once.
 *
 * Codes and session tokens are stored only as SHA-256 hashes. Both tables are
 * read and written by the service client alone, after the server has checked
 * who is asking; admins with the collections module may read the invitations.
 *
 * Applied to the live database on 2026-11-09; kept here as the record.
 */
create table if not exists public.collections_share_invites (
  id             uuid primary key default gen_random_uuid(),
  email          text not null,
  name           text,
  invited_by     uuid references public.profiles(id),
  invited_at     timestamptz not null default now(),
  revoked_at     timestamptz,
  revoked_by     uuid references public.profiles(id),
  code_hash      text,
  code_sent_at   timestamptz,
  code_expires_at timestamptz,
  code_attempts  int not null default 0,
  last_seen_at   timestamptz,
  views          int not null default 0
);

-- One live invitation per address; a revoked one stays as the record.
create unique index if not exists collections_share_invites_live_email
  on public.collections_share_invites (lower(email)) where revoked_at is null;

create table if not exists public.collections_share_sessions (
  id          uuid primary key default gen_random_uuid(),
  invite_id   uuid not null references public.collections_share_invites(id) on delete cascade,
  token_hash  text not null unique,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists collections_share_sessions_invite on public.collections_share_sessions (invite_id);

alter table public.collections_share_invites enable row level security;
alter table public.collections_share_sessions enable row level security;

drop policy if exists collections_share_invites_read on public.collections_share_invites;
create policy collections_share_invites_read on public.collections_share_invites for select
  using ((select private.has_module('collections'))
     and (select private.current_role_is(array['admin']::user_role[])));

-- No policies on sessions: only the service client touches them.
grant select on public.collections_share_invites to authenticated;
grant select, insert, update, delete on public.collections_share_invites to service_role;
grant select, insert, update, delete on public.collections_share_sessions to service_role;
