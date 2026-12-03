/**
 * The time-card review's notes in English (scripts/sql/2026-12-22-payroll-note-english.sql).
 *
 * The reviewer often passes on a tech's own words from the punch, in Spanish ("me quedé arreglando
 * la puerta…"). The office reads them in English, with what was written beneath. The translating is
 * the tubs' translator (lib/translate.ts); the English is kept on the note's own row, so a note is
 * sent once and a reload sends nothing.
 *
 * Display only: nothing decides anything from the English.
 */

import { hashOf, looksEnglish, translateConfigured, translateOne } from '@/lib/translate';

export type NoteEnglish = { of: string; text: string; lang: string | null };

/** The kept English, when it was made from this very note and says something else. */
export function englishOf(note: string | null | undefined, kept: NoteEnglish | null | undefined): string | null {
  if (!note?.trim() || !kept || typeof kept.text !== 'string' || kept.of !== hashOf(note)) return null;
  return kept.text.trim() && kept.text.trim() !== note.trim() ? kept.text : null;
}

/** Whether a note needs the translator: not kept yet and not plainly English. */
export const needsEnglish = (note: string | null | undefined, kept: NoteEnglish | null | undefined) =>
  Boolean(note?.trim()) && !(kept && kept.of === hashOf(note!)) && !looksEnglish(note!);

/* A page load waits for the translator, so a first look at a long list sends a handful at a time
   and no more than this many; the rest follow on the next load. */
const MOST = 40;
const AT_ONCE = 4;

/**
 * Puts `noteEnglish` on each flag of the review whose note has English. Call it only for someone who
 * sees the notes as written (all pay): anyone else is shown "Note hidden", and must not get its English.
 * `keep`: whoever may change the time-card review sends new notes and keeps the answers; anyone else
 * sees only what is kept. Returns the translator's trouble, if any, in words.
 */
export async function addNoteEnglish(db: any, runId: string, x: any, keep: boolean): Promise<string | null> {
  const flags = (x?.rules ?? []).flatMap((r: any) => (r.flags ?? []).map((f: any) => ({ rule: r.key, f })));
  if (!flags.some((e: any) => e.f.note)) return null;
  const { data, error } = await db.from('payroll_exception_reviews').select('rule, record_key, note, note_english')
    .eq('run_id', runId).not('note', 'is', null);
  if (error) return null;
  const rows: any[] = data ?? [];
  const byNote = new Map<string, string>();
  for (const r of rows) { const en = englishOf(r.note, r.note_english); if (en) byNote.set(r.note.trim(), en); }

  let trouble: string | null = null;
  const todo = rows.filter((r) => needsEnglish(r.note, r.note_english) && !byNote.has(r.note.trim()));
  if (keep && todo.length && translateConfigured()) {
    const queue = todo.slice(0, MOST);
    const work = async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        const text = r.note.trim();
        const one = byNote.has(text) ? { translated: byNote.get(text)!, lang: null } : await translateOne(text);
        if ('error' in one) { trouble = one.error; continue; }
        if (one.translated.trim() && one.translated.trim() !== text) byNote.set(text, one.translated);
        const kept: NoteEnglish = { of: hashOf(r.note), text: one.translated, lang: one.lang };
        // Only onto the note it was made from: one changed meanwhile is left for the next load.
        await db.from('payroll_exception_reviews').update({ note_english: kept })
          .eq('run_id', runId).eq('rule', r.rule).eq('record_key', r.record_key).eq('note', r.note);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
  }

  for (const { f } of flags) {
    const en = f.note ? byNote.get(String(f.note).trim()) : undefined;
    if (en) f.noteEnglish = en;
  }
  return trouble;
}
