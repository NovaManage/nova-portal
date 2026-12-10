/**
 * An appliance's own serial number is its identity: no stickers of our own (owner, Dec 9 2026). A serial is
 * read from a photo of the rating sticker, and a photo misreads look-alike characters, so serials are
 * compared in a folded form where 0/O, 1/I/L, 5/S, 8/B and 2/Z are the same character. A read that is one
 * character off from exactly one known appliance still finds it; more than one is shown to pick from.
 */

const FOLD: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8', Z: '2' };

/** As stored: upper case, letters and digits only ("sn: 4a1-23 b" → "4A123B"). */
export function cleanSerial(raw: string | null | undefined): string {
  return String(raw ?? '').toUpperCase().replace(/^\s*(S\/?N|SERIAL(\s*NO\.?|\s*NUMBER)?)\s*[:#]?\s*/, '').replace(/[^A-Z0-9]/g, '');
}

/** For comparing only: look-alike characters folded to one. */
export function foldSerial(raw: string | null | undefined): string {
  return cleanSerial(raw).replace(/[OQDILSBZ]/g, (c) => FOLD[c]);
}

export type Known = { id: string; serial: string };
export type SerialMatch =
  | { kind: 'exact'; id: string }
  | { kind: 'near'; id: string }
  | { kind: 'choose'; ids: string[] }
  | { kind: 'none' };

/**
 * Find a read serial among the known appliances: exact, then the same once folded, then one character off
 * (a smudge). Serials shorter than 6 characters are too short to guess at: only an exact match counts.
 */
export function matchSerial(read: string, known: Known[]): SerialMatch {
  const clean = cleanSerial(read);
  if (!clean) return { kind: 'none' };
  const exact = known.filter((k) => cleanSerial(k.serial) === clean);
  if (exact.length === 1) return { kind: 'exact', id: exact[0].id };
  if (exact.length > 1) return { kind: 'choose', ids: exact.map((k) => k.id) };
  if (clean.length < 6) return { kind: 'none' };
  const folded = foldSerial(clean);
  const same = known.filter((k) => foldSerial(k.serial) === folded);
  if (same.length) return pick(same);
  return pick(known.filter((k) => oneOff(foldSerial(k.serial), folded)));
}

/** "Type the last 4 characters": every appliance whose serial ends that way, folded. */
export function matchLast(chars: string, known: Known[]): string[] {
  const tail = foldSerial(chars);
  if (tail.length < 3) return [];
  return known.filter((k) => foldSerial(k.serial).endsWith(tail)).map((k) => k.id);
}

function pick(ks: Known[]): SerialMatch {
  if (!ks.length) return { kind: 'none' };
  return ks.length === 1 ? { kind: 'near', id: ks[0].id } : { kind: 'choose', ids: ks.map((k) => k.id) };
}

/** Same length and one character different, or one character missing or extra. */
function oneOff(a: string, b: string): boolean {
  if (a === b) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) return [...a].filter((c, i) => c !== b[i]).length === 1;
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  for (let i = 0; i < long.length; i++) if (long.slice(0, i) + long.slice(i + 1) === short) return true;
  return false;
}
