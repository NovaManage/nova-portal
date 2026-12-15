/**
 * The office mailbox (owner, Nov 26 2026): every email in the renewal process asks for replies to it,
 * whoever sends it and however it goes; renewal and notice reminders go to it when no one is set in
 * Renewals › Reminder settings; the email signature shows it when the sender has no address of their own.
 *
 * One constant, so it can't drift (it was written out four times). A role address, so it may sit in the
 * repository; NEXT_PUBLIC_OFFICE_MAILBOX (a Vercel setting) changes it, and it is public on purpose
 * because the renewal pages show it in the emails they draft.
 */
export const OFFICE_MAILBOX: string = process.env.NEXT_PUBLIC_OFFICE_MAILBOX?.trim() || 'Office@NovaManage.com';
