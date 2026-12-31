/**
 * When each technician last used the AppWork app, kept for the Technicians page (compliance_tech_activity).
 * Read with the make-ready board (at least every half hour) and with every Compliance read, Refresh now included.
 */
import { boardConfigured, boardSession, boardTechActivity } from '@/lib/appwork-board';
import { todayNY } from '@/lib/dates';

type Db = any;

/** Reads and keeps it. Its trouble is given back in words, never thrown: the page then keeps the last answer. */
export async function readTechActivity(db: Db): Promise<string | null> {
  if (!boardConfigured()) return null;
  try {
    const rows = await boardTechActivity(await boardSession(db), todayNY());
    const seen_at = new Date().toISOString();
    const { error } = await db.from('compliance_tech_activity').upsert(rows.map((r) => ({ ...r, seen_at })), { onConflict: 'tech_id' });
    if (error) throw new Error(error.message);
    return null;
  } catch (e: any) {
    return `When each technician last used the AppWork app could not be read: ${String(e?.message ?? e).slice(0, 300)}`;
  }
}
