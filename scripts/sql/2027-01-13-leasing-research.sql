/*
 * Leasing: reading 24 months of the leasing inbox to learn how the team answers renters (owner, Dec 10 2026:
 * "Use the portal job to read the leasing inbox"), for the automatic reply's voice.
 *
 *   leasing_research_runs     one reading of the inbox: which mailbox and months, how far it has got (the month
 *                             and Gmail's page token), what it found, and what it cost. Started from Leasing setup;
 *                             carried on by the five-minute inbox read until done or stopped.
 *   leasing_research_threads  what was learnt from each conversation: counts and times worked out in code, and
 *                             categories and invented paraphrases from Claude. No name, address, phone, email or
 *                             message text is kept: the thread is known only by a hash of its Gmail id.
 *
 * Both belong to Leasing setup's "Inbox reads" part (leasing.settings.inbox): View reads them. Only the server
 * writes them (the inbox read with the service client, and the start/stop actions after the person's
 * permission is checked). Neither names a property, so neither is scoped by property.
 * Applied once; never edited afterwards.
 */
create table if not exists public.leasing_research_runs (
  id            uuid primary key default gen_random_uuid(),
  mailbox       text not null check (length(mailbox) <= 320),
  from_month    date not null,
  to_month      date not null,
  -- How far it has got: the month being read and Gmail's page token within it.
  cursor        jsonb not null default '{}'::jsonb,
  status        text not null default 'running' check (status in ('running', 'done', 'stopped', 'failed')),
  counts        jsonb not null default '{}'::jsonb,
  error         text check (error is null or length(error) <= 500),
  started_by    uuid references auth.users (id) on delete set null,
  started_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  finished_at   timestamptz,
  check (from_month <= to_month)
);
-- One reading at a time.
create unique index if not exists leasing_research_runs_one on public.leasing_research_runs ((true)) where status = 'running';

create table if not exists public.leasing_research_threads (
  id                  uuid primary key default gen_random_uuid(),
  reading_id          uuid not null references public.leasing_research_runs (id) on delete cascade,
  -- sha256 of the mailbox and Gmail's thread id: read once per run, never traceable from here.
  thread_hash         text not null check (length(thread_hash) = 64),
  month               date not null,
  prospect            boolean not null,
  zillow              boolean not null default false,
  messages            int not null default 0,
  inbound             int not null default 0,
  outbound            int not null default 0,
  first_in_at         timestamptz,
  first_reply_minutes int,
  after_hours         boolean,
  -- Claude's reading: categories and invented paraphrases only (lib/leasing-research-core.ts, RESEARCH_SCHEMA).
  facts               jsonb,
  created_at          timestamptz not null default now(),
  unique (reading_id, thread_hash)
);
create index if not exists leasing_research_threads_run on public.leasing_research_threads (reading_id, month);

alter table public.leasing_research_runs enable row level security;
alter table public.leasing_research_threads enable row level security;
drop policy if exists leasing_research_runs_read on public.leasing_research_runs;
create policy leasing_research_runs_read on public.leasing_research_runs for select to authenticated
  using ((select private.can('leasing.settings.inbox', 'view')));
drop policy if exists leasing_research_threads_read on public.leasing_research_threads;
create policy leasing_research_threads_read on public.leasing_research_threads for select to authenticated
  using ((select private.can('leasing.settings.inbox', 'view')));
grant select on public.leasing_research_runs, public.leasing_research_threads to authenticated;
revoke all on public.leasing_research_runs, public.leasing_research_threads from anon;
grant select, insert, update, delete on public.leasing_research_runs, public.leasing_research_threads to service_role;
