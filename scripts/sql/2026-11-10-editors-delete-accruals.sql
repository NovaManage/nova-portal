/*
  Editors may rebuild a schedule, undo an action and reopen a policy. All three
  remove accrual entries, and the delete policy let only an admin do that — so
  an editor's delete removed nothing, without an error, and the code went on to
  write the replacement rows on top of the old ones.

  The app now checks every such delete took (lib/actions.ts, removeRows), and
  this lets the editor's delete actually happen. Deleting a policy itself, and a
  policy's documents, stays an admin's.
*/
drop policy if exists accrual_entries_delete_admin on public.accrual_entries;
drop policy if exists accrual_entries_delete on public.accrual_entries;
create policy accrual_entries_delete on public.accrual_entries
  for delete to authenticated
  using ((select private.has_module('insurance'))
         and private.current_role_is(array['admin', 'editor']::user_role[]));
