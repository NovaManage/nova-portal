/*
 * Leasing: the time between units in a showing is chosen when booking, from none to an hour (owner, Dec 14 2026:
 * "I don't want so much time in between showings, give the user the option to choose the time between from nothing
 * to 5 minutes to an hour").
 *
 * leasing_showings.gap_minutes keeps that choice, so moving the showing later starts from it. Null for a showing
 * booked before the choice existed (its length used the estimated drive). The table's policies and grants cover the
 * new column (grants are table-wide). Applied once; never edited afterwards.
 */
alter table public.leasing_showings add column if not exists gap_minutes smallint;
alter table public.leasing_showings drop constraint if exists leasing_showings_gap_minutes_range;
alter table public.leasing_showings add constraint leasing_showings_gap_minutes_range check (gap_minutes is null or gap_minutes between 0 and 60);
comment on column public.leasing_showings.gap_minutes is
  'Minutes between one unit and the next, as chosen when booking (0 to 60). Null: booked before the choice; its length used the estimated drive.';
