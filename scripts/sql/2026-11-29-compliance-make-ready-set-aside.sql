/*
 * Compliance › Make-ready board: setting a unit aside (owner, Nov 18 2026).
 *
 * Some units need too much work to start now; Nova does them later, when there is less work. A unit
 * set aside leaves the working list, the flags, Compliance today and the week plan, until the day
 * chosen (or until someone brings it back, when no day was chosen). Who set it aside, when and why
 * are kept with it.
 */
begin;

alter table public.compliance_make_readies add column if not exists set_aside_at timestamptz;
alter table public.compliance_make_readies add column if not exists set_aside_until date;
alter table public.compliance_make_readies add column if not exists set_aside_note text check (length(set_aside_note) <= 500);
alter table public.compliance_make_readies add column if not exists set_aside_by uuid;

-- The guard of 2026-11-25, as it was, and now also: who set a unit aside is the person signed in.
create or replace function private.make_ready_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user <> 'authenticated' then return new; end if;
  if tg_op = 'INSERT' then
    new.source := 'added'; new.added_by := auth.uid(); new.added_at := now(); new.inspection_done_at := null;
    new.set_aside_at := null; new.set_aside_until := null; new.set_aside_note := null; new.set_aside_by := null;
  else
    new.card_id := old.card_id; new.aw_property_id := old.aw_property_id; new.unit_label := old.unit_label; new.loc := old.loc;
    new.source := old.source; new.inspection_done_at := old.inspection_done_at; new.added_at := old.added_at; new.added_by := old.added_by;
    new.updated_by := auth.uid(); new.updated_at := now();
    if new.set_aside_at is distinct from old.set_aside_at then
      new.set_aside_by := case when new.set_aside_at is null then null else auth.uid() end;
    else
      new.set_aside_by := old.set_aside_by;
    end if;
  end if;
  return new;
end $$;

commit;
