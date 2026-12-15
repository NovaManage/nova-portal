/**
 * Who is copied on each email collections sends (owner, Dec 9 2026: "the option to assign who I want
 * cc'd on the emails to the attorney and the quit day review"). Set in Collections setup › People,
 * one list per email, kept in `collections_settings.email_cc` as { email key: [addresses] }.
 * Pure, so the rules are tested (npm run test:collections) and the screen and the server agree.
 */

/** The emails a CC list can be set for, in the order Setup shows them (lib/collections-emails MAILS). */
export const CC_KEYS = ['attorney', 'prequit', 'review', 'digest', 'marshal', 'pm_reinstatement', 'owes_check'] as const;
export type CcKey = typeof CC_KEYS[number];
export type EmailCc = Partial<Record<CcKey, string[]>>;

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
/** The most addresses one email is copied to: a list longer than this is a mistake, not a team. */
export const CC_MAX = 10;

/** Addresses typed in a box, split on commas, semicolons or spaces. */
export const splitAddresses = (text: string): string[] => text.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

/**
 * The CC lists as saved: known emails only, each address checked, no repeats (in any case), at most
 * CC_MAX. A bad address is refused with words a person can act on, never dropped quietly.
 */
export function cleanCc(raw: unknown): EmailCc {
  const out: EmailCc = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of CC_KEYS) {
    const v = (raw as any)[k];
    const list = Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : typeof v === 'string' ? splitAddresses(v) : [];
    const seen = new Set<string>(); const keep: string[] = [];
    for (const a of list) {
      if (!EMAIL.test(a)) throw new Error(`“${a}” is not an email address.`);
      if (seen.has(a.toLowerCase())) continue;
      seen.add(a.toLowerCase()); keep.push(a);
    }
    if (keep.length > CC_MAX) throw new Error(`An email can be copied to at most ${CC_MAX} people.`);
    if (keep.length) out[k] = keep;
  }
  return out;
}

/**
 * The CC line for one email: the list set in Setup plus any extra (the person pressing send on a
 * case's email), less anyone the email already goes to, with no one twice. Undefined when no one.
 */
export function ccFor(cc: EmailCc | null | undefined, key: CcKey, to: string, extra: (string | null | undefined)[] = []): string | undefined {
  const taken = new Set(splitAddresses(to).map((x) => x.toLowerCase()));
  const out: string[] = [];
  for (const a of [...extra, ...(cc?.[key] ?? [])]) {
    const x = String(a ?? '').trim();
    if (!x || taken.has(x.toLowerCase())) continue;
    taken.add(x.toLowerCase()); out.push(x);
  }
  return out.length ? out.join(', ') : undefined;
}

/** What each email is, in Setup's words (the same emails as MAILS in lib/collections-emails, which is server-only). */
export const CC_LABELS: Record<CcKey, string> = {
  attorney: 'New eviction, to the attorney',
  prequit: 'Last calls before the quit date (the PM call list)',
  review: 'The monthly review is ready',
  digest: 'Collections today',
  marshal: 'NTQ to serve, to the marshal',
  pm_reinstatement: 'Reinstatement letter, to the PM',
  owes_check: 'Who still owes, the 11th and the 14th',
};
