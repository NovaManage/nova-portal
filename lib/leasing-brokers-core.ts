/** Leasing's outside brokers: rules shared by the server and the pages (no database here). */

/** What Leasing needs from a broker (owner, Dec 30 2026): their name and a phone to reach them; a firm when they have one. */
export const brokerMissing = (b: { name?: string | null; phone?: string | null } | null) =>
  [!b?.name?.trim() && 'name', !b?.phone?.trim() && 'phone'].filter(Boolean) as string[];

