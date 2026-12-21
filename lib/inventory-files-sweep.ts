/**
 * Field photos that ended up attached to nothing: a picture taken again (the first one had already gone up), a
 * sticker that couldn't be read, a sticker photographed only to look an appliance up or to count it. They go up
 * the moment they are taken (owner, Dec 21 2026: "the picture upload ... I need it instant"), so some are never
 * used. The morning watch removes them once they are a month old.
 *
 * Only `photos/` and `stickers/` are looked at; a vendor's document or a week's statement is never touched. A
 * photo is kept while any movement or flag names it, and for 30 days whatever happens: an entry can wait on a
 * phone with no signal, its photo already up, and be sent days later.
 */
export const SWEPT = ['photos', 'stickers'] as const;
export const GRACE_DAYS = 30;

export type StoredFile = { name: string; created_at: string | null };

/** The files to remove: under a swept folder, older than the grace, and named by nothing. Pure, for the test. */
export function unusedFiles(files: StoredFile[], named: Set<string>, now: Date, graceDays = GRACE_DAYS): string[] {
  const before = now.getTime() - graceDays * 86400000;
  return files.filter((f) => {
    if (!SWEPT.some((d) => f.name.startsWith(`${d}/`))) return false;
    if (named.has(f.name)) return false;
    const at = f.created_at ? Date.parse(f.created_at) : NaN;
    // A file with no date is kept: better an unused photo than a missing one.
    return Number.isFinite(at) && at < before;
  }).map((f) => f.name);
}

/** The month folders (YYYY-MM) a sweep reads: those old enough to hold a file past the grace. */
function monthsBefore(now: Date, graceDays: number, back = 24): string[] {
  const last = new Date(now.getTime() - graceDays * 86400000);
  const out: string[] = [];
  for (let i = 0; i < back; i++) {
    const d = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

/** Removes the unused field photos. `db` is the service-role client (the watch's own). */
export async function sweepFieldFiles(db: any, now = new Date()): Promise<{ looked: number; removed: number }> {
  const bucket = db.storage.from('inventory-files');
  const files: StoredFile[] = [];
  for (const dir of SWEPT) {
    for (const month of monthsBefore(now, GRACE_DAYS)) {
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await bucket.list(`${dir}/${month}`, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } });
        if (error) throw new Error(`Listing ${dir}/${month}: ${error.message}`);
        files.push(...(data ?? []).filter((f: any) => f.id).map((f: any) => ({ name: `${dir}/${month}/${f.name}`, created_at: f.created_at ?? null })));
        if (!data || data.length < 1000) break;
      }
    }
  }
  if (!files.length) return { looked: 0, removed: 0 };

  // Every path a movement or a flag names, read whole (Supabase stops at 1,000 rows).
  const { readAll } = await import('@/lib/supabase/read-all');
  const [moves, flags] = await Promise.all([
    readAll<{ photos: string[] | null }>(() => db.from('inventory_moves').select('id, photos').neq('photos', '{}').order('id')),
    readAll<{ photo: string | null }>(() => db.from('inventory_flags').select('id, photo').not('photo', 'is', null).order('id')),
  ]);
  if (moves.error || flags.error) throw new Error(`Reading what names a photo: ${(moves.error ?? flags.error).message}`);
  const named = new Set<string>([...moves.data.flatMap((m) => m.photos ?? []), ...flags.data.map((f) => f.photo!).filter(Boolean)]);

  const gone = unusedFiles(files, named, now);
  for (let i = 0; i < gone.length; i += 100) {
    const { error } = await bucket.remove(gone.slice(i, i + 100));
    if (error) throw new Error(`Removing unused photos: ${error.message}`);
  }
  return { looked: files.length, removed: gone.length };
}
