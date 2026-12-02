/**
 * A value for an exact, case-blind match with `.ilike()`. In a LIKE pattern `%` and `_` match
 * anything, so an address such as `a_b@x.com` would also match `axb@x.com`, and `%` everyone.
 * The reviewer's email is matched this way to find their runs (security review L4, Nov 2026).
 */
export const exactIlike = (s: string | null | undefined) => String(s ?? '').replace(/[\\%_]/g, (c) => `\\${c}`);
