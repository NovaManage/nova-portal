/** An invitation as the People page lists it: everything but the join link's token, which
 *  alone lets someone create the account. The database refuses the token to every signed-in
 *  session too (scripts/sql/2026-11-18-security-people-invitations.sql); the link is read
 *  through inviteLink() in lib/actions.ts, which checks who is asking. */
export const INVITE_COLUMNS = 'id, email, full_name, note, invited_by, created_at, expires_at, claimed_at, revoked_at, '
  + 'modules, perm_template, perm_changes, perm_scope, time_card_reviewer, access_set_by, access_set_at';
