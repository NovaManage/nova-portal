-- Leasing: Rent Manager's reservations read every ten minutes in the office's day (owner, Dec 30 2026: a reservation made
-- or taken off in Rent Manager shows in the portal too), between the two-hourly units reads. Calls
-- /api/cron/leasing-reservations, which reads Rent Manager only. Applied once; never edited afterwards.
begin;

create or replace function public.trigger_leasing_reservations()
returns void language plpgsql security definer set search_path to 'public'
as $$ begin perform public.cron_call('/api/cron/leasing-reservations', 120000); end; $$;
revoke execute on function public.trigger_leasing_reservations() from public, anon, authenticated;

-- 6:05 AM to 6:55 PM New York time in winter (11:05 to 23:55 UTC), every ten minutes.
select cron.unschedule('leasing-reservations') where exists (select 1 from cron.job where jobname = 'leasing-reservations');
select cron.schedule('leasing-reservations', '5-59/10 11-23 * * *', 'select public.trigger_leasing_reservations()');

commit;
