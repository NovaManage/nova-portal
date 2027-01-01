/**
 * English for a note, translated once and kept.
 *
 * The translating is done by a small Apps Script under Nova's Google Workspace (see
 * scripts/appwork-translate.gs). Every answer is kept in appwork_translations by the hash
 * of the original, so a note is sent once, ever, and a reload sends nothing.
 *
 * A note that is plainly English already is not sent at all. When the translator is not
 * set up or does not answer, the note is shown as written and nothing is kept, so it is
 * tried again next time rather than stored as untranslatable.
 */

import { createHash } from 'node:crypto';

export const translateConfigured = () => Boolean(process.env.TRANSLATE_URL && process.env.TRANSLATE_SECRET);

export const hashOf = (text: string) => createHash('sha256').update(text.trim()).digest('hex');

/* Words the techs' Spanish notes are full of and English ones never have. Unaccented
   forms too: a phone keyboard drops the accents half the time. The painters' short notes on the
   make-ready board ("En proceso", "2 cuartos", "2 manos") name none of the words above, so their
   words are here too (owner, Dec 10 2026). So are the everyday words of a repair told by phone. */
const SPANISH = /\b(el|la|los|las|de|del|mas|más|y|con|para|esta|está|listo|pintar|bañera|banera|baño|bano|envolvente|losa|azulejo|terminado|cambiar|arreglar|puerta|pared|piso|que|por|una|hoy|estaba|porque|oficina|trabajando|en|proceso|cuartos?|habitacion(es)?|dormitorios?|recamaras?|pintura|pintad[oa]s?|manos?|capas?|techos?|terminad[oa]s?|falta|hecho|unidad|apartamento|tengo|agua|caliente|nevera|refrigerador|estufa|horno|calefaccion|calentador|inodoro|gotea|ventana|cocina|funciona|sirve|enfria)\b|[ñáéíóú¿¡]/i;
export const looksEnglish = (text: string) => !SPANISH.test(text);

export type Translation = { translated: string; lang: string | null; cached: boolean };

/** Translations already kept, for many notes at once. Never calls the translator. */
export async function cachedTranslations(db: any, texts: string[]): Promise<Map<string, Translation>> {
  const out = new Map<string, Translation>();
  const wanted = [...new Set(texts.map((t) => t.trim()).filter(Boolean))];
  if (!wanted.length) return out;
  const byHash = new Map(wanted.map((t) => [hashOf(t), t]));
  const { data } = await db.from('appwork_translations').select('hash, translated, source_lang')
    .in('hash', [...byHash.keys()]);
  for (const r of data ?? []) {
    const t = byHash.get(r.hash);
    if (t) out.set(t, { translated: r.translated, lang: r.source_lang, cached: true });
  }
  return out;
}

/**
 * One note through the translator, nothing kept: the caller keeps the answer where its note lives
 * (the tubs in appwork_translations, the time-card review beside the note itself). Only call it
 * once translateConfigured() is true.
 */
export async function translateOne(text: string): Promise<{ translated: string; lang: string | null } | { error: string }> {
  try {
    const res = await fetch(process.env.TRANSLATE_URL!, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, secret: process.env.TRANSLATE_SECRET }),
      cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(20_000),
    });
    const body: any = await res.json().catch(() => null);
    if (!res.ok || !body || body.error || typeof body.translated !== 'string')
      return { error: `The translator did not answer properly${body?.error ? `: ${body.error}` : ''}.` };
    return { translated: body.translated, lang: body.detectedLanguage ?? null };
  } catch (e: any) {
    return { error: `The translator did not answer: ${String(e?.message ?? e)}` };
  }
}

/** Translate whatever is not kept yet, keep it, and return every note's English. */
export async function translateAll(db: any, texts: string[]): Promise<{ map: Map<string, Translation>; sent: number; error: string | null }> {
  const map = await cachedTranslations(db, texts);
  const missing = [...new Set(texts.map((t) => t.trim()).filter(Boolean))].filter((t) => !map.has(t));
  let sent = 0;
  let error: string | null = null;
  for (const t of missing) {
    if (looksEnglish(t)) { map.set(t, { translated: t, lang: 'en', cached: false }); continue; }
    if (!translateConfigured()) { error = 'The translator is not set up yet, so notes are shown as written.'; break; }
    const one = await translateOne(t);
    sent++;
    if ('error' in one) { error = one.error; continue; }
    const row = { hash: hashOf(t), original: t, translated: one.translated, source_lang: one.lang };
    await db.from('appwork_translations').upsert(row, { onConflict: 'hash' });
    map.set(t, { translated: one.translated, lang: one.lang, cached: false });
  }
  return { map, sent, error };
}
