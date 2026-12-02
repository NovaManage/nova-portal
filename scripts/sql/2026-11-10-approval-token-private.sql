/*
  The approval link's token is the whole of the permission to approve a payroll,
  and to see it. The table's read policy let every payroll admin, editor and
  viewer select it, so a viewer could read the token, open the link and approve
  "from his link".

  The token column is no longer readable through a signed-in session. The app
  reads the other columns by name (lib/payroll-approval.ts, SAFE_COLUMNS) and
  writes and looks up the token with the service client only.

  Applied 2026-11-10, after the code that goes with it was deployed.
*/
revoke all on public.payroll_approvals from anon;
revoke select on public.payroll_approvals from authenticated;
grant select (id, run_id, for_email, for_name, fingerprint, sent_by, sent_at, opened_at,
              answered_at, answer, note, notified_at, revoked_at)
  on public.payroll_approvals to authenticated;
