/*
 * The 10/25–11/07 run was closed by mistake on 2026-11-09: Fingercheck's general ledger had
 * not been recorded in Rent Manager and the MyCTSavings contribution had not been submitted.
 * The MyCTSavings box had been ticked 14 seconds before the close, which is what let Step 10
 * through, so it comes back off with the run.
 *
 * Run against the live database on 2026-11-09 at the owner's request; kept here as the record.
 */
update public.payroll_runs set status = 'open', closed_at = null
where id = '901f255d-a4fe-4c10-bc96-b36b88ca4f1e';

update public.payroll_run_guide
set state = state #- '{checklist,cts_submit}', updated_at = now()
where run_id = '901f255d-a4fe-4c10-bc96-b36b88ca4f1e';

insert into public.payroll_run_events (run_id, user_id, step, kind, text)
values ('901f255d-a4fe-4c10-bc96-b36b88ca4f1e',
        (select id from public.profiles where email = 'owner@example.com'),
        'close', 'reopened',
        'Reopened at the owner''s request: Fingercheck''s general ledger has not been recorded in Rent Manager and this payroll''s MyCTSavings contribution has not been submitted. The MyCTSavings tick was taken back off, so Step 10 waits on it again.');
