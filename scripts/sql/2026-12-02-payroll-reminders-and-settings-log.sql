/*
 * Payroll: standing reminders on every run, and a record of every change to an employee's defaults
 * (owner, Nov 23 2026).
 *
 *   payroll_reminders   Things to do on every pay run that no time card or check will bring up by
 *                       itself — "Pay Arrive Taxi" — kept on Payroll setup › Reminders and ticked off
 *                       on the run, on the step they belong to (Payroll Entry, or with the wire to
 *                       Fingercheck after processing). Each can be changed, paused or removed there.
 *
 *   An employee's defaults (gas, "Always bill as", MyCTSavings required, left out of the early/late
 *   check) are kept in payroll_employee_settings, which until now kept only the latest value. Every
 *   change is now written to change_log, field by field, with the person's name beside it and who
 *   made it, so it shows on the Change log under Payroll changes and can be audited later. The
 *   portal sometimes writes the row for the person (lib/payroll-review-actions settingsWriter), so
 *   who made the change is the row's own updated_by when the database has no signed-in user.
 *
 * Reminders are read with View on Pay runs › Approvals, posting and close (they show on the run) or
 * on Payroll setup › Emails and notices, and changed with Edit on Emails and notices.
 */
begin;

create table if not exists public.payroll_reminders (
  id          uuid primary key default gen_random_uuid(),
  text        text not null check (length(btrim(text)) between 1 and 300),
  -- The run step it is ticked off on: Payroll Entry (Step 4), or the wire to Fingercheck after processing.
  step_key    text not null default 'entry' check (step_key in ('entry', 'wire')),
  -- Which runs it is on: the fortnightly payroll, the commission payroll, or both.
  run_type    text not null default 'regular' check (run_type in ('regular', 'commission', 'both')),
  active      boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz,
  updated_by  uuid
);

insert into public.payroll_reminders (text, step_key, run_type, sort_order)
select 'Pay Arrive Taxi.', 'entry', 'regular', 1
 where not exists (select 1 from public.payroll_reminders where text ilike '%arrive taxi%');

alter table public.payroll_reminders enable row level security;

drop policy if exists payroll_reminders_read on public.payroll_reminders;
create policy payroll_reminders_read on public.payroll_reminders for select to authenticated
  using ((select private.can_any(array['payroll.runs.approvals', 'payroll.setup.emails'], 'view')));
drop policy if exists payroll_reminders_insert on public.payroll_reminders;
create policy payroll_reminders_insert on public.payroll_reminders for insert to authenticated
  with check ((select private.can('payroll.setup.emails', 'edit')));
drop policy if exists payroll_reminders_update on public.payroll_reminders;
create policy payroll_reminders_update on public.payroll_reminders for update to authenticated
  using ((select private.can('payroll.setup.emails', 'edit'))) with check ((select private.can('payroll.setup.emails', 'edit')));
drop policy if exists payroll_reminders_delete on public.payroll_reminders;
create policy payroll_reminders_delete on public.payroll_reminders for delete to authenticated
  using ((select private.can('payroll.setup.emails', 'edit')));
-- As every payroll table: not for someone limited to certain properties.
drop policy if exists payroll_reminders_scope on public.payroll_reminders;
create policy payroll_reminders_scope on public.payroll_reminders as restrictive for all to authenticated
  using ((select private.scope_all())) with check ((select private.scope_all()));

grant select, insert, update, delete on public.payroll_reminders to authenticated;
grant select, insert, update, delete on public.payroll_reminders to service_role;
revoke all on public.payroll_reminders from anon;

-- Who added or changed a reminder is the database's to say, not the request's.
create or replace function private.payroll_reminders_stamp() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now(); new.created_by := coalesce(auth.uid(), new.created_by);
    new.updated_at := null; new.updated_by := null;
  else
    new.created_at := old.created_at; new.created_by := old.created_by;
    new.updated_at := now(); new.updated_by := coalesce(auth.uid(), new.updated_by);
  end if;
  return new;
end $$;
drop trigger if exists payroll_reminders_stamp on public.payroll_reminders;
create trigger payroll_reminders_stamp before insert or update on public.payroll_reminders
  for each row execute function private.payroll_reminders_stamp();

-- A changed reminder changes what every open run shows: the stored copies are worked out again.
drop trigger if exists payroll_touch on public.payroll_reminders;
create trigger payroll_touch after insert or delete or update or truncate on public.payroll_reminders
  for each statement execute function private.payroll_touch();
drop trigger if exists payroll_reminders_log on public.payroll_reminders;
create trigger payroll_reminders_log after insert or delete or update on public.payroll_reminders
  for each row execute function private.log_changes();

/*
 * An employee's defaults, field by field, into change_log. The row's key is the Fingercheck
 * employee id (text), so the log's record id is a fixed uuid made from it: every change to one
 * person groups together. A field-level row carries no snapshot, so the person's name is written
 * beside each change (as "employee_name", before and after the same when it did not change).
 */
create or replace function private.log_employee_settings() returns trigger language plpgsql
  security definer set search_path = public as $$
declare k text; oldj jsonb; newj jsonb; rid uuid; who uuid; changed int := 0;
begin
  newj := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  oldj := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  rid := md5('payroll_employee_settings:' || coalesce(newj->>'employee_id', oldj->>'employee_id'))::uuid;
  who := coalesce(auth.uid(), nullif(coalesce(newj->>'updated_by', oldj->>'updated_by'), '')::uuid);

  if tg_op = 'INSERT' then
    insert into change_log (table_name, record_id, operation, row_snapshot, changed_by)
    values (tg_table_name, rid, 'INSERT', newj, who);
    return new;
  elsif tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(newj) loop
      continue when k in ('updated_at', 'updated_by');
      if coalesce(oldj->>k, '') is distinct from coalesce(newj->>k, '') then
        insert into change_log (table_name, record_id, operation, field_name, old_value, new_value, changed_by)
        values (tg_table_name, rid, 'UPDATE', k, oldj->>k, newj->>k, who);
        changed := changed + 1;
      end if;
    end loop;
    if changed > 0 and coalesce(oldj->>'employee_name', '') = coalesce(newj->>'employee_name', '') then
      insert into change_log (table_name, record_id, operation, field_name, old_value, new_value, changed_by)
      values (tg_table_name, rid, 'UPDATE', 'employee_name', oldj->>'employee_name', newj->>'employee_name', who);
    end if;
    return new;
  else
    insert into change_log (table_name, record_id, operation, row_snapshot, changed_by)
    values (tg_table_name, rid, 'DELETE', oldj, who);
    return old;
  end if;
end $$;
revoke all on function private.log_employee_settings() from public, anon, authenticated;

drop trigger if exists payroll_employee_settings_log on public.payroll_employee_settings;
create trigger payroll_employee_settings_log after insert or delete or update on public.payroll_employee_settings
  for each row execute function private.log_employee_settings();

commit;
