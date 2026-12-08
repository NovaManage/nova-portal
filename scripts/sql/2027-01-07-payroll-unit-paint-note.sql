/*
 * Unit paints: the reason given when a paint is left out, marked paid outside the portal or declined
 * is kept on the paint itself, as the tubs keep theirs (appwork_tub_jobs.note), so the paint says why
 * wherever it shows, not only in the run's history (owner, Dec 8 2026: the first run's paints were
 * paid with the payroll and back-charged before the portal paid them, and each should say so).
 *
 * The table's rules are unchanged: read with View on Tubs and unit paints, written with Edit on it.
 */
alter table public.appwork_paint_jobs add column if not exists note text;
alter table public.appwork_paint_jobs drop constraint if exists appwork_paint_jobs_note_len;
alter table public.appwork_paint_jobs add constraint appwork_paint_jobs_note_len check (note is null or length(note) <= 500);
