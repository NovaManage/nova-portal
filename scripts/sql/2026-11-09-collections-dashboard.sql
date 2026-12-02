/*
 * The Collections Dashboard, worked out by the portal from Rent Manager
 * (lib/collections-dashboard.ts) instead of the 5 AM emailed reports.
 *
 * One row per run: the morning's (for yesterday) and any Refresh (for today).
 * The page shows the latest run that finished. Rows are written by the service
 * client only, after the server has checked who pressed Refresh; people with
 * the collections module can read them.
 */
create table if not exists public.collections_dashboard_runs (
  id           uuid primary key default gen_random_uuid(),
  as_of        date not null,
  trigger      text not null check (trigger in ('schedule', 'refresh')),
  started_by   uuid references public.profiles(id),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  status       text not null default 'running' check (status in ('running', 'done', 'failed')),
  data         jsonb,
  counts       jsonb,
  issues       jsonb,
  error        text
);

create index if not exists collections_dashboard_runs_latest
  on public.collections_dashboard_runs (status, started_at desc);

alter table public.collections_dashboard_runs enable row level security;

drop policy if exists collections_dashboard_runs_read on public.collections_dashboard_runs;
create policy collections_dashboard_runs_read on public.collections_dashboard_runs for select
  using ((select private.has_module('collections')));

grant select on public.collections_dashboard_runs to authenticated;
grant select, insert, update, delete on public.collections_dashboard_runs to service_role;

/*
 * Each morning at 10:15 and 11:15 UTC (6:15 and 7:15 in New York in summer,
 * 5:15 and 6:15 in winter); the first call works out yesterday, the second
 * finds it done. The emailed reports went out at 5:00; the portal reads Rent
 * Manager after the overnight postings and the early ePay allocations.
 *
 * Schedule only once the route is deployed (after the pull request is merged).
 */
create or replace function public.trigger_collections_dashboard()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/collections-dashboard', 290000); end; $$;

-- select cron.schedule('collections-dashboard', '15 10,11 * * *', 'select public.trigger_collections_dashboard()');
