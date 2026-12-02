/*
 * Gas on a 1099 is allowed where it is agreed for that person by name.
 *
 * The rule was that a 1099 never gets gas, and the database held it as a check
 * constraint so it could not even be recorded. One person is paid gas and is on a
 * 1099 — Rufus Pell — so the mark has to be possible to set. The judgement moves
 * back to the exception rule, which flags gas on any 1099 who is not marked eligible,
 * and says so in those words.
 *
 * Applied to the live database on 2026-11-09; kept here as the record. Rufus Pell
 * (employee 1219909) was marked eligible at the same time.
 */
alter table public.payroll_employee_settings drop constraint if exists no_gas_for_1099;
