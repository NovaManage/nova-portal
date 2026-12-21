/**
 * Every word on Inventory's phone pages, in English and Spanish (owner, Dec 9 2026: "I need their view to
 * have the option of showing everything they see in Spanish"). One dictionary; a test fails when a key
 * lacks either language (scripts/test-inventory-words.mts). What is stored and what the office sees stays
 * English: lists (reasons, items) are stored as keys and shown here in the person's language.
 *
 * Plain words for people who are not comfortable with technology (owner): short, no abbreviations, no
 * money, one question per screen.
 */

export type Lang = 'en' | 'es';

/** What the field flagged, in the office's words: one wording on Today and on Appliances. */
export const FLAG_WORDS: Record<string, string> = {
  unexpected_box: 'A box arrived that nothing expected', unknown_appliance: 'An appliance not in the portal',
  other_unit: 'Installed or moved somewhere unplanned',
};

export const WORDS = {
  // home
  hello: { en: 'What did you do?', es: '¿Qué hiciste?' },
  took: { en: 'I took flooring, locks or detectors', es: 'Saqué piso, cerraduras o detectores' },
  appliance: { en: 'Appliance', es: 'Electrodoméstico' },
  appliance_line: { en: 'Take a picture of its sticker', es: 'Tómale una foto a su etiqueta' },
  mine: { en: 'What I did', es: 'Lo que hice' },
  count: { en: 'Count the warehouse', es: 'Contar el almacén' },
  count_line: { en: 'This month’s count is open', es: 'El conteo de este mes está abierto' },
  language: { en: 'Español', es: 'English' },
  language_label: { en: 'Language', es: 'Idioma' },

  // steps
  step_of: { en: 'Step {n} of {of}', es: 'Paso {n} de {of}' },
  back: { en: 'Back', es: 'Atrás' },
  next: { en: 'Next', es: 'Siguiente' },
  save: { en: 'Save', es: 'Guardar' },
  saving: { en: 'Saving…', es: 'Guardando…' },
  home: { en: 'Home', es: 'Inicio' },
  cancel: { en: 'Cancel', es: 'Cancelar' },
  yes: { en: 'Yes', es: 'Sí' },
  no: { en: 'No', es: 'No' },

  // take
  take_or_back: { en: 'Did you take it, or bring it back?', es: '¿Lo sacaste o lo devolviste?' },
  i_took: { en: 'I took it', es: 'Lo saqué' },
  i_brought: { en: 'I brought it back', es: 'Lo devolví' },
  which_item: { en: 'What did you take?', es: '¿Qué sacaste?' },
  which_item_back: { en: 'What did you bring back?', es: '¿Qué devolviste?' },
  how_many: { en: 'How many?', es: '¿Cuántos?' },
  cases: { en: 'cases', es: 'cajas' },
  pieces: { en: 'pieces', es: 'piezas' },
  less: { en: 'One less', es: 'Uno menos' },
  more: { en: 'One more', es: 'Uno más' },
  which_unit: { en: 'Which unit?', es: '¿Qué apartamento?' },
  unit_search: { en: 'Type the unit, like 73-C06', es: 'Escribe el apartamento, como 73-C06' },
  recent_units: { en: 'Units you used lately', es: 'Apartamentos que usaste hace poco' },
  common_area: { en: 'Common area of a building', es: 'Área común de un edificio' },
  no_unit_found: { en: 'No unit matches. Try fewer letters.', es: 'Ningún apartamento coincide. Escribe menos letras.' },
  why: { en: 'Why?', es: '¿Por qué?' },
  photo: { en: 'Take a picture', es: 'Toma una foto' },
  photo_line: { en: 'A picture of the work, so the office can see it.', es: 'Una foto del trabajo, para que la oficina lo vea.' },
  photo_again: { en: 'Take another picture', es: 'Tomar otra foto' },
  photo_needed: { en: 'A picture is needed for this one.', es: 'Para esto se necesita una foto.' },
  note: { en: 'Anything to add? (you can skip this)', es: '¿Algo más? (puedes saltar esto)' },
  check: { en: 'Is this right?', es: '¿Está bien?' },
  another_unit: { en: 'Same thing for another unit', es: 'Lo mismo para otro apartamento' },

  // reasons (stored as the key)
  reason_make_ready: { en: 'Getting a unit ready', es: 'Preparando un apartamento' },
  reason_repair: { en: 'Repair', es: 'Reparación' },
  reason_tenant_request: { en: 'Tenant asked', es: 'Lo pidió el inquilino' },
  reason_emergency: { en: 'Emergency', es: 'Emergencia' },
  reason_not_needed: { en: 'The other unit doesn’t need it now', es: 'El otro apartamento no lo necesita ahora' },
  reason_other: { en: 'Something else', es: 'Otra cosa' },

  // done
  saved: { en: 'Saved. Thank you.', es: 'Guardado. Gracias.' },
  waiting_signal: { en: 'No signal. It is kept on this phone and sent when the signal is back.', es: 'No hay señal. Se guarda en este teléfono y se envía cuando vuelva la señal.' },
  sent_later: { en: '{n} waiting to be sent', es: '{n} esperando para enviarse' },
  failed: { en: 'It wasn’t saved:', es: 'No se guardó:' },

  // appliances
  sticker_where: { en: 'The sticker is inside a fridge on the side wall, and on a range behind the drawer or by the oven door.', es: 'La etiqueta está dentro del refrigerador en la pared del lado, y en la estufa detrás de la gaveta o junto a la puerta del horno.' },
  sticker_photo: { en: 'Picture of the sticker', es: 'Foto de la etiqueta' },
  reading: { en: 'Reading the sticker…', es: 'Leyendo la etiqueta…' },
  not_read: { en: 'The sticker couldn’t be read. Take the picture closer, with more light.', es: 'No se pudo leer la etiqueta. Toma la foto más cerca, con más luz.' },
  type_last: { en: 'Type the last 4 letters or numbers of the serial', es: 'Escribe las últimas 4 letras o números del serial' },
  find: { en: 'Find it', es: 'Buscar' },
  pick_one: { en: 'Which one is it?', es: '¿Cuál es?' },
  not_in_portal: { en: 'It’s not in the portal', es: 'No está en el portal' },
  not_in_portal_done: { en: 'The office was told. Keep the appliance where it is for now.', es: 'Se le avisó a la oficina. Deja el electrodoméstico donde está por ahora.' },
  what_now: { en: 'What are you doing with it?', es: '¿Qué vas a hacer con él?' },
  it_arrived: { en: 'It just arrived at the warehouse', es: 'Acaba de llegar al almacén' },
  i_installed: { en: 'I installed it', es: 'Lo instalé' },
  i_moved: { en: 'I moved it to another unit', es: 'Lo cambié a otro apartamento' },
  planned_for: { en: 'It was set aside for {unit}.', es: 'Estaba reservado para {unit}.' },
  why_other_unit: { en: 'Why a different unit?', es: '¿Por qué otro apartamento?' },
  old_one_out: { en: 'Did you take an old one out?', es: '¿Sacaste uno viejo?' },
  photo_installed: { en: 'A picture of it installed', es: 'Una foto ya instalado' },
  status_ordered: { en: 'Ordered, not here yet', es: 'Pedido, todavía no llega' },
  status_in_stock: { en: 'In the warehouse', es: 'En el almacén' },
  status_installed: { en: 'Installed in {unit}', es: 'Instalado en {unit}' },
  status_damaged: { en: 'Damaged', es: 'Dañado' },
  status_returned: { en: 'Returned to the vendor', es: 'Devuelto al vendedor' },
  serial: { en: 'Serial', es: 'Serial' },
  no_box_match: { en: 'No appliance like this was expected. The office was told; keep it in the warehouse.', es: 'No se esperaba un electrodoméstico así. Se le avisó a la oficina; déjalo en el almacén.' },

  // count
  count_item: { en: '{item}: how many are on the shelf?', es: '{item}: ¿cuántos hay en el estante?' },
  count_appliances: { en: 'Take a picture of the sticker of every appliance on the shelf', es: 'Toma una foto de la etiqueta de cada electrodoméstico en el estante' },
  count_seen: { en: '{n} appliances seen', es: '{n} electrodomésticos vistos' },
  count_done: { en: 'I counted everything', es: 'Conté todo' },
  no_count: { en: 'There is no count open now.', es: 'No hay un conteo abierto ahora.' },

  // mine
  mine_title: { en: 'What I did this month', es: 'Lo que hice este mes' },
  mine_empty: { en: 'Nothing yet this month.', es: 'Nada todavía este mes.' },
  kind_take: { en: 'Took', es: 'Saqué' },
  kind_return: { en: 'Brought back', es: 'Devolví' },
  kind_install: { en: 'Installed', es: 'Instalé' },
  kind_move: { en: 'Moved', es: 'Cambié' },
  kind_receive: { en: 'Received', es: 'Recibí' },
  kind_count: { en: 'Counted', es: 'Conté' },
  voided: { en: 'Cancelled by the office', es: 'Cancelado por la oficina' },

  // refusals in words
  only_on_hand: { en: 'There are only {n} in the warehouse.', es: 'Solo hay {n} en el almacén.' },
  only_took: { en: 'This unit has only {n} to bring back.', es: 'Este apartamento solo tiene {n} para devolver.' },
} as const satisfies Record<string, Record<Lang, string>>;

export type WordKey = keyof typeof WORDS;

/** A word in the person's language, with {placeholders} filled. */
export function t(lang: Lang, key: WordKey, vars: Record<string, string | number> = {}): string {
  const w = WORDS[key][lang] ?? WORDS[key].en;
  return w.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}

export const isLang = (v: unknown): v is Lang => v === 'en' || v === 'es';

/** Reasons a person picks when taking stock, as stored keys, in order. */
export const TAKE_REASONS = ['make_ready', 'repair', 'tenant_request', 'other'] as const;
/** Reasons an appliance went somewhere other than planned. */
export const OTHER_UNIT_REASONS = ['emergency', 'not_needed', 'other'] as const;
export const REASON_KEYS = ['make_ready', 'repair', 'tenant_request', 'emergency', 'not_needed', 'other'] as const;
export type Reason = (typeof REASON_KEYS)[number];
export const isReason = (v: unknown): v is Reason => typeof v === 'string' && (REASON_KEYS as readonly string[]).includes(v);

/** A stored reason key in the office's words (English). */
export const reasonWords = (key: string | null | undefined, lang: Lang = 'en'): string =>
  key && isReason(key) ? t(lang, `reason_${key}` as WordKey) : key ?? '';

/**
 * Does a note look Spanish? The office sees it with a translation when it does. A guess from common words
 * and letters; a wrong guess only means a note is or isn't offered for translation.
 */
export function looksSpanish(text: string | null | undefined): boolean {
  const s = ` ${String(text ?? '').toLowerCase()} `;
  if (/[ñ¿¡]/.test(s)) return true;
  const hits = [' el ', ' la ', ' los ', ' las ', ' que ', ' para ', ' con ', ' una ', ' del ', ' está ', ' apartamento ', ' cocina ', ' baño ', ' piso ']
    .filter((w) => s.includes(w)).length;
  return hits >= 2;
}
