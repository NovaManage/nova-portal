/** The Policies list's state pills, shared by the list page, the list beside a record and the server. */

/**
 * Current is the default: policies actually providing cover today, plus any
 * not yet started. Expired, cancelled and rewritten records stay in the system
 * for history but are out of the way until asked for.
 */
export const STATES = [
  { key: 'current', label: 'Current', match: (s: string) => s === 'in force' || s === 'upcoming' },
  { key: 'draft', label: 'Drafts', match: (s: string) => s === 'draft' },
  // A past policy, for the record (lib/past-policy), ended before the portal tracked it: with the ended ones.
  { key: 'ended', label: 'Ended', match: (s: string) => ['expired', 'cancelled', 'rewritten', 'past'].includes(s) },
  { key: 'all', label: 'All', match: () => true },
] as const;
export type StateKey = typeof STATES[number]['key'];

/** The state pill a policy's effective status falls under (All aside). */
export const stateOf = (s: string): StateKey => (STATES.find((x) => x.key !== 'all' && x.match(s))?.key ?? 'all');

