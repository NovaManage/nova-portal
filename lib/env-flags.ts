/**
 * The switches that let the owner stop the portal writing to, or sending through, another system
 * without a code change: a Vercel environment variable each (portal consistency sweep B6, Dec 15 2026).
 *
 * Rent Manager posting and Fingercheck punch changes were the only two; Telebroad texts and Gmail sends
 * had none. Each switch has a default: the two money and time writes stay OFF unless set to "true", as
 * they always were; the two senders stay ON unless set to "false", so nothing that sends today stops
 * without the owner deciding it.
 *
 * Only "true" and "false" count (any case, spaces ignored); anything else is the default, so a typo
 * never turns a write on.
 */
export const FLAGS = {
  RM_ENABLE_POSTING: { on: false, what: 'Rent Manager writes (payroll bills, Collections, Inventory, Compliance)' },
  FINGERCHECK_ENABLE_WRITES: { on: false, what: 'Fingercheck punch changes from the time card' },
  TELEBROAD_ENABLE_SMS: { on: true, what: 'Texts sent through Telebroad (Leasing, the phone receptionist)' },
  GMAIL_ENABLE_SEND: { on: true, what: 'Emails sent from the leasing inbox through Gmail' },
  APPWORK_ENABLE_ORDERS: { on: false, what: 'AppWork work orders and notes (Compliance › Violations, repairs taken by phone)' },
} as const;
export type FlagName = keyof typeof FLAGS;

/** Is this switch on? Reads the environment each time, so a changed variable takes effect on the next request. */
export function flagOn(name: FlagName, env: Record<string, string | undefined> = process.env): boolean {
  const v = String(env[name] ?? '').trim().toLowerCase();
  if (v === 'true') return true;
  if (v === 'false') return false;
  return FLAGS[name].on;
}

/** The plain sentence a refused send or write says. */
export const flagOffMessage = (name: FlagName) =>
  `${FLAGS[name].what} ${FLAGS[name].what.endsWith('s') ? 'are' : 'is'} switched off for the portal (${name}). Nothing was sent.`;
