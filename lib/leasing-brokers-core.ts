/** Leasing's outside brokers: rules shared by the server and the pages (no database here). */

/** What Leasing needs from a broker (owner, Dec 30 2026): their name and a phone to reach them; a firm when they have one. */
export const brokerMissing = (b: { name?: string | null; phone?: string | null } | null) =>
  [!b?.name?.trim() && 'name', !b?.phone?.trim() && 'phone'].filter(Boolean) as string[];


/**
 * A US phone number that can be dialled, formatted as (203) 555-0147, or null (owner, Dec 30 2026: the portal checks a
 * broker's phone and email and formats the phone). Ten digits, or eleven starting with 1; the area code and the exchange
 * can't start with 0 or 1 (the North American plan), and the area code is not an N11 service code such as 411.
 */
export function usPhone(s: string | null | undefined): string | null {
  const d = String(s ?? '').replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  if (ten.length !== 10) return null;
  if (!/^[2-9]\d\d[2-9]\d{6}$/.test(ten) || /^[2-9]11/.test(ten)) return null;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

/** An email address that can be written to: one address, a name, an @ and a domain with a dot and a real ending. */
export function goodEmail(s: string | null | undefined): string | null {
  const e = String(s ?? '').trim().toLowerCase();
  if (!e || e.length > 254) return null;
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/.test(e) && !e.includes('..') ? e : null;
}

/** A broker's details checked and tidied, or the field that is wrong and what to say. */
export function checkBroker(x: { name?: string | null; firm?: string | null; phone?: string | null; email?: string | null }, opts: { emailRequired?: boolean } = {}):
  { ok: true; name: string; firm: string | null; phone: string; email: string | null } | { ok: false; field: 'name' | 'phone' | 'email' | 'firm'; error: string } {
  const name = String(x.name ?? '').replace(/\s+/g, ' ').trim();
  const firm = String(x.firm ?? '').replace(/\s+/g, ' ').trim();
  if (!name) return { ok: false, field: 'name', error: 'Give the name.' };
  if (name.length > 120) return { ok: false, field: 'name', error: 'Keep the name under 120 characters.' };
  if (firm.length > 120) return { ok: false, field: 'firm', error: 'Keep the firm under 120 characters.' };
  if (!String(x.phone ?? '').trim()) return { ok: false, field: 'phone', error: 'Give a phone number with its area code.' };
  const phone = usPhone(x.phone);
  if (!phone) return { ok: false, field: 'phone', error: 'That isn’t a US phone number: give ten digits with the area code, like (203) 555-0147.' };
  const typed = String(x.email ?? '').trim();
  if (!typed && opts.emailRequired) return { ok: false, field: 'email', error: 'Give an email address.' };
  const email = typed ? goodEmail(typed) : null;
  if (typed && !email) return { ok: false, field: 'email', error: 'That email address doesn’t look right: check it for a typo, like name@firm.com.' };
  return { ok: true, name, firm: firm || null, phone, email };
}
