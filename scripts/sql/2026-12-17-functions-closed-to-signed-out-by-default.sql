-- A new function is no longer callable signed out unless its migration says so (Nov 30 2026).
--
-- Postgres gives EXECUTE on every new function to PUBLIC, and Supabase's own default adds anon for
-- functions postgres makes in public. So a function a migration forgot to lock down was callable by
-- anyone, signed out too: public.seed_renewal_tasks() (2026-12-08, owner's rights) was, and the
-- weekly check's rule 6 named it on live on Nov 30 2026. #142 had merged with CI unable to start,
-- so the database job that would have caught it on the test project never ran.
--
-- From now on, for functions made by postgres (the role every migration runs as):
--   * nobody gets EXECUTE through PUBLIC, in any schema;
--   * signed-in people and the server keep it, as they had it through PUBLIC: the permission helpers
--     the row level security policies call (private.can and the like) must stay callable, or every
--     read they guard fails;
--   * anon gets nothing in public. A function a signed-out visitor needs (the syd_* board, an
--     invitation or reset link) is granted to anon by name in its own migration, and added to the
--     list in check-security.sql rule 6.
-- Functions that exist already keep their own grants; this changes only what a new one starts with.
-- Functions made by supabase_admin (extensions) are the platform's and keep its defaults; rule 6
-- still names any of them that runs with the owner's rights and is open signed out.
-- check-security.sql rule 14 fails if these defaults are ever undone.

alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres grant execute on functions to authenticated, service_role;
alter default privileges for role postgres in schema public revoke execute on functions from anon;
