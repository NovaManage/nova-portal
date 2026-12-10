/*
 * iPhone photos come from AppWork as HEIC (43 of 46 recent tub work-order photos, Dec 10 2026),
 * which only Safari shows: Chrome and Edge showed a broken image. The photo routes turn them into
 * JPEG on the way through (owner, Dec 10 2026), so every browser shows them. A download keeps the
 * original file.
 */
const HEIC_TYPE = /^image\/(heic|heif)(-sequence)?$/i;
/* The file's own "ftyp" brand, for a HEIC that storage serves as application/octet-stream. */
const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

export function looksHeic(type: string | null | undefined, head: Uint8Array): boolean {
  if (HEIC_TYPE.test(String(type ?? '').split(';')[0].trim())) return true;
  if (head.length < 12) return false;
  const box = String.fromCharCode(...head.slice(4, 8));
  const brand = String.fromCharCode(...head.slice(8, 12)).toLowerCase();
  return box === 'ftyp' && HEIC_BRANDS.has(brand);
}

/** The photo as JPEG when it is HEIC; null when it is not (send it as it came). */
export async function heicToJpeg(type: string | null | undefined, bytes: Uint8Array): Promise<Uint8Array | null> {
  if (!looksHeic(type, bytes.subarray(0, 16))) return null;
  const { default: convert } = await import('heic-convert');
  const out = await convert({ buffer: bytes as any, format: 'JPEG', quality: 0.85 });
  return new Uint8Array(out as ArrayBuffer);
}
