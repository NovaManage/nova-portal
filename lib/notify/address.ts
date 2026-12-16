/**
 * One check for an email address, everywhere in the portal (portal consistency sweep B6, Dec 15 2026).
 * Before, the same pattern was typed again in a dozen files, and some lists dropped a bad address without
 * a word. Pure, so it is tested in scripts/test-notify.mts.
 */

/** A plausible address: something, an @, a domain with a dot, no spaces, at most 254 characters. */
export const isEmail = (s: string | null | undefined): boolean => {
  const v = String(s ?? '').trim();
  return v.length > 0 && v.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(v);
};

/**
 * A typed list of addresses (one per line, or separated by commas or semicolons), split into the good
 * ones and the ones that are not addresses, so a form can say which it refused instead of dropping them.
 * The same address twice counts once (case does not matter).
 */
export function emailList(v: string | null | undefined): { emails: string[]; invalid: string[] } {
  const emails: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const raw of String(v ?? '').split(/[\s,;]+/)) {
    const s = raw.trim();
    if (!s) continue;
    if (!isEmail(s)) { invalid.push(s); continue; }
    if (seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    emails.push(s);
  }
  return { emails, invalid };
}
