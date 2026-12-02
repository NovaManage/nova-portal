/*
 * Payroll › the run sign-off says exactly what needs changing, and the office says it fixed it (owner, Nov 23 2026).
 *
 * A "Needs change" answer used to be a note alone. The reviewer now picks the field or fields that
 * are wrong (gas, position, department, the SBM properties worked) and keeps the note saying what
 * they should be; the office fixes each from the sign-off and records that it did, with a note,
 * which the reviewer then sees on her row.
 *
 *   fields     what needs changing: any of gas, position, department, properties
 *   fixed_at   when the office marked the change done (null: not yet)
 *   fixed_by   who did
 *   fix_note   what the office changed, typed (hidden like the reviewer's note: redact `typedNote`)
 *
 * Same table, same policies: written through the server actions (lib/payroll-review-actions), read
 * as the rest of the row is. Each new column is granted as the table's other columns are, since
 * the table's grants are by column and a column with no grant reads as an error.
 */
begin;

alter table public.payroll_review_rows
  add column if not exists fields text[] not null default '{}',
  add column if not exists fixed_at timestamptz,
  add column if not exists fixed_by uuid,
  add column if not exists fix_note text;

alter table public.payroll_review_rows drop constraint if exists payroll_review_rows_fields_check;
alter table public.payroll_review_rows add constraint payroll_review_rows_fields_check
  check (fields <@ array['gas', 'position', 'department', 'properties']::text[]);

grant select (fields, fixed_at, fixed_by, fix_note), insert (fields, fixed_at, fixed_by, fix_note),
  update (fields, fixed_at, fixed_by, fix_note) on public.payroll_review_rows to authenticated;

commit;
