/*
 * Collections performance: sharing outside the portal is gone (owner, Nov 30 2026).
 *
 * The page was shared read-only with people who have no portal account, by an emailed invitation
 * and a one-time code (2026-11-09-collections-performance-share.sql). It is no longer needed: a
 * person can now be given access to this page alone on Permissions. This takes away everything
 * that sharing kept in the database:
 *   - the action "Share outside Nova" (collections.share) and the hidden-column entries for the
 *     invitations, with every person's own setting for them (each removal written to the
 *     permissions audit) and any template's;
 *   - the invitations and the shared sign-ins, and the tables that held them (their policy, grants
 *     and change log trigger go with them).
 * The change log keeps what it recorded about past invitations, as history.
 *
 * Apply after the code without sharing is live: the old code reads these tables on the page.
 */
begin;

-- Each person's own setting for the share action, written to the audit before it goes.
with gone as (
  delete from public.perm_overrides
   where perm_key = 'collections.share' or perm_key like 'collections.performance.collections_share_invites.%'
  returning profile_id, perm_key, level
)
insert into public.perm_audit (actor, profile_id, what, perm_key, before, after, note)
select null, profile_id, 'override', perm_key, level, null,
       'Removed with sharing Collections performance outside the portal' from gone;

delete from public.perm_template_grants
 where perm_key = 'collections.share' or perm_key like 'collections.performance.collections_share_invites.%';
delete from public.perm_catalog
 where key = 'collections.share' or key like 'collections.performance.collections_share_invites.%';

-- The shared sign-ins first (they point at the invitations), then the invitations.
drop table if exists public.collections_share_sessions;
drop table if exists public.collections_share_invites;

commit;
