/**
 * Leasing: words in Spanish read in English, with what was written beneath (owner, Dec 8 2026: "We need
 * the translation here too for any Spanish, we already have it for the payroll notes").
 *
 * Texts, emails, Zillow messages, notes and a lead's own message. The translating is the tubs' and the
 * time-card review's translator (lib/translate.ts, Nova's Apps Script). The English is kept beside the
 * words (`leasing_events.english`, `leasing_leads.message_english`, scripts/sql/2027-01-01-leasing-english.sql)
 * and counts only while it was made from those very words, so each is sent once, ever. Words found
 * English already are marked {lang: 'en'} and never looked at again.
 *
 * Display only: nothing decides anything from the English.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { hashOf, looksEnglish, translateConfigured, translateOne } from '@/lib/translate';

export type KeptEnglish = { of?: string; text?: string; lang?: string | null };

/* Renters' everyday Spanish, which the techs' word list (lib/translate.ts) doesn't have: greetings,
   thanks, asking about an apartment, times and days. Whole words only, accented or not. */
const RENTERS = /\b(hola|gracias|buenos|buenas|dias|días|tardes|noches|quiero|quisiera|necesito|tengo|tiene|tienen|estoy|estare|estaré|usted|ustedes|apartamento|apartamentos|departamento|cuarto|cuartos|habitaci[oó]n|renta|alquiler|disponible|manana|mañana|ma[nñ]ana|ver|cuando|cuándo|donde|dónde|cu[aá]nto|nosotros|ahora|despu[eé]s|tambi[eé]n|pero|bien|claro|llamar|llame|favor|senor|señor|se[nñ]ora|direcci[oó]n|direcion|contrato|aplicaci[oó]n|solicitud|camino|luz|agua)\b/i;

/** Whether words are worth sending to the translator: not plainly English. */
export function looksSpanish(text: string | null | undefined): boolean {
  const t = (text ?? '').trim();
  if (t.length < 2) return false;
  return !looksEnglish(t) || RENTERS.test(t);
}

/** The kept English, when it was made from these very words and says something else. */
export function englishOf(text: string | null | undefined, kept: KeptEnglish | null | undefined): string | null {
  if (!text?.trim() || !kept || typeof kept.text !== 'string' || kept.of !== hashOf(text)) return null;
  const en = kept.text.trim();
  return en && en.toLowerCase() !== text.trim().toLowerCase() ? en : null;
}

/* A run waits for the translator, so it sends a few at a time and no more than this many; the rest
   follow on the next run, five minutes later. */
const MOST = 80;
const AT_ONCE = 4;
const SCAN = 1000;

type Job = { table: 'leasing_events' | 'leasing_leads'; id: string; text: string; col: 'english' | 'message_english' };

/**
 * Looks at the words not looked at yet: marks the English ones, and sends the rest to the translator
 * and keeps its English. Run by the five-minute read (app/api/cron/leasing-sync) with the service client.
 */
export async function translateLeasing(db: SupabaseClient, o: { until?: number } = {}): Promise<{ looked: number; english: number; translated: number; left: number; error?: string }> {
  const counts = { looked: 0, english: 0, translated: 0, left: 0 };
  const [{ data: evs, error: e1 }, { data: leads, error: e2 }] = await Promise.all([
    db.from('leasing_events').select('id, body').is('english', null).not('body', 'is', null)
      .in('kind', ['text', 'email', 'zillow', 'zillow_reply', 'note', 'call', 'visit']).order('at', { ascending: false }).limit(SCAN),
    db.from('leasing_leads').select('id, message').is('message_english', null).not('message', 'is', null)
      .order('received_at', { ascending: false }).limit(SCAN),
  ]);
  if (e1 || e2) return { ...counts, error: (e1 ?? e2)!.message };
  const jobs: Job[] = [
    ...(evs ?? []).map((e: any) => ({ table: 'leasing_events' as const, id: e.id, text: String(e.body), col: 'english' as const })),
    ...(leads ?? []).map((l: any) => ({ table: 'leasing_leads' as const, id: l.id, text: String(l.message), col: 'message_english' as const })),
  ];
  counts.looked = jobs.length;

  // English already: marked in one write per table, never looked at again.
  const plain = jobs.filter((j) => !looksSpanish(j.text));
  for (const table of ['leasing_events', 'leasing_leads'] as const) {
    const ids = plain.filter((j) => j.table === table).map((j) => j.id);
    const col = table === 'leasing_events' ? 'english' : 'message_english';
    for (let i = 0; i < ids.length; i += 200) await db.from(table).update({ [col]: { lang: 'en' } }).in('id', ids.slice(i, i + 200));
  }
  counts.english = plain.length;

  const spanish = jobs.filter((j) => looksSpanish(j.text));
  if (!spanish.length) return counts;
  if (!translateConfigured()) return { ...counts, left: spanish.length, error: 'The translator is not set up (TRANSLATE_URL and TRANSLATE_SECRET in Vercel).' };
  const queue = spanish.slice(0, MOST);
  counts.left = spanish.length - queue.length;
  let error: string | undefined;
  // The same words (a "Gracias" texted twice) go to the translator once.
  const done = new Map<string, { translated: string; lang: string | null }>();
  const work = async () => {
    for (let j = queue.shift(); j; j = queue.shift()) {
      if (o.until && Date.now() > o.until) { counts.left++; continue; }
      const key = j.text.trim();
      const one = done.get(key) ?? await translateOne(key);
      if ('error' in one) { error = one.error; counts.left++; continue; }
      done.set(key, one);
      const kept: KeptEnglish = { of: hashOf(j.text), text: one.translated, lang: one.lang };
      // Kept with the hash of the words it was made from: words changed since show as written.
      await db.from(j.table).update({ [j.col]: kept }).eq('id', j.id);
      counts.translated++;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return error ? { ...counts, error } : counts;
}

/** The whole of an email in English, for the lead page when it is opened; nothing kept. Null when it's English or the translator can't. */
export async function emailEnglish(text: string): Promise<string | null> {
  if (!looksSpanish(text) || !translateConfigured()) return null;
  const one = await translateOne(text.slice(0, 8000));
  if ('error' in one) return null;
  const en = one.translated.trim();
  return en && en.toLowerCase() !== text.trim().toLowerCase() ? en : null;
}
