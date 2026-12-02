/*
  1. The record of what collections wrote to Rent Manager can be added to, not
     altered.

     collections_rm_writes is the audit trail of every call. Its policy let an
     admin or editor insert, UPDATE and DELETE — the people it audits could
     rewrite it. Now: insert as before; no update at all; delete only the rows
     of a test case (which "finish the test" clears away with the case).

  2. Three indexes for reads that had none:
     - payroll_exception_sends by run (the reviewer's pages and every
       "was this run sent to her?" check);
     - payroll_rm_postings by location and kind (the "is this one of ours?"
       lookup before every post and recheck);
     - payroll_fc_snapshots by time (the latest pull across all runs).

  Applied 2026-11-10 as migration audit_append_only_and_indexes.
*/
drop policy if exists collections_rm_writes_write on public.collections_rm_writes;

create policy collections_rm_writes_insert on public.collections_rm_writes
  for insert
  with check ((select private.has_module('collections'))
              and (select private.current_role_is(array['admin', 'editor']::user_role[])));

create policy collections_rm_writes_delete_test on public.collections_rm_writes
  for delete
  using ((select private.has_module('collections'))
         and (select private.current_role_is(array['admin', 'editor']::user_role[]))
         and exists (select 1 from public.collections_cases c
                      where c.id = collections_rm_writes.case_id and c.is_test));

create index if not exists payroll_exception_sends_run_idx
  on public.payroll_exception_sends (run_id, sent_at desc);
create index if not exists payroll_rm_postings_loc_kind_idx
  on public.payroll_rm_postings (location_id, doc_kind) where rm_id is not null;
create index if not exists payroll_fc_snapshots_pulled_idx
  on public.payroll_fc_snapshots (pulled_at desc);
