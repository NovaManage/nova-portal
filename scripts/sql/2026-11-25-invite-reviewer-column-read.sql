/*
 * People › Invitations: signed-in people may read an invitation's time-card reviewer switch
 * (Nov 25 2026).
 *
 * signup_invites is read column by column: everything but the join link's token
 * (2026-11-18-security-people-invitations.sql granted the columns that existed then). The reviewer
 * switch was added later (2026-11-25-permissions-pages.sql) without its grant. The test project had
 * it, the live one did not, so on live the People page's read of open invitations was refused as a
 * whole: no invitation showed as waiting, and Reid Moran's invitation looked as if it had vanished.
 * The weekly security check now names any column like this (rule 12,
 * 2026-12-05-security-check-hidden-columns.sql).
 *
 * Who can read the rows is unchanged: the signup_invites_read policy (View on People › Invitations).
 */
grant select (time_card_reviewer) on public.signup_invites to authenticated;
