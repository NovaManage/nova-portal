/*
 * Compliance › Make-ready board, following AppWork as it changes (owner, Nov 18 2026).
 *
 *  - A task can be assigned to someone else from the portal: the task keeps who has it in AppWork by
 *    kind and id (a technician, a vendor or an office user), and the board's people list is kept on
 *    the state row (names and ids only; no emails or phone numbers).
 *  - A card keeps its unit's occupancy as AppWork says it, so an occupied unit never enters the board.
 *  - AppWork sends no notice when its make-ready board changes (its webhooks cover work orders only),
 *    so every five minutes the portal asks AppWork's change feed whether anything changed since its
 *    last read, and reads the board again when it has (or every half hour regardless, for removals the
 *    feed doesn't report). The call has its own trigger with one fixed path, like the others, and is
 *    logged in cron_calls; public.cron_call is left as it is.
 */
begin;

alter table public.compliance_mr_items add column if not exists assignee_kind text check (assignee_kind in ('tech', 'vendor', 'admin'));
alter table public.compliance_mr_items add column if not exists assignee_id bigint;
alter table public.compliance_mr_cards add column if not exists occupancy text;
alter table public.compliance_mr_state add column if not exists people jsonb not null default '[]'::jsonb;
alter table public.compliance_mr_state add column if not exists checked_at timestamptz;

create or replace function public.trigger_make_ready()
returns void language plpgsql security definer set search_path = public
as $$
declare
  token text;
  req bigint;
begin
  select decrypted_secret into token from vault.decrypted_secrets where name = 'renewal_cron_secret';
  if token is null then raise exception 'renewal_cron_secret is not in the vault'; end if;
  select net.http_get(
    url := 'https://nova-realty-portal.vercel.app/api/cron/make-ready?source=postgres',
    headers := jsonb_build_object('Authorization', 'Bearer ' || token),
    timeout_milliseconds := 120000
  ) into req;
  insert into public.cron_calls (path, request_id) values ('/api/cron/make-ready', req);
end $$;
revoke execute on function public.trigger_make_ready() from public, anon, authenticated;

select cron.unschedule('make-ready') where exists (select 1 from cron.job where jobname = 'make-ready');
select cron.schedule('make-ready', '*/5 * * * *', 'select public.trigger_make_ready()');

commit;
