/**
 * The Collections emails that go once (the review's, the morning digest's): claimed before they are sent.
 * Its own file so it can be tested without the mail server (scripts/test-collections.mts).
 */
type Db = any;

/**
 * Sends an email once, really once: the log row is claimed first (its key is the table's primary key),
 * and only the run that claimed it sends. Until Dec 2026 it looked, sent, then wrote the row, so two
 * runs at once (the schedule's two calls, a button) could both send. A send that fails gives the claim
 * back, so the next run tries again (payroll_notifications_sent works the same way).
 */
export async function once(db: Db, key: string, recipients: string, send: () => Promise<void>, detail?: any) {
  const { error } = await db.from('collections_mail_log').insert({ key, recipients, detail: detail ?? null });
  if (error) return false; // already sent (the key is taken), or not recordable: never twice
  try {
    await send();
  } catch (e) {
    await db.from('collections_mail_log').delete().eq('key', key);
    throw e;
  }
  return true;
}
