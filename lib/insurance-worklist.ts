/**
 * The Worklist: which policies are on it, what each needs next, and the counts its page leads with.
 *
 * Every draft is on it, and every live policy with a field still empty. A draft with every field
 * filled is still a draft: what it needs is to go live (its shares have to add up to the premium,
 * which goLive in lib/actions checks). It used to fall off the list because nothing was missing,
 * so the page said "25 drafts" and "24 live policies with a field still empty" over a table of 48
 * (visual sweep, Nov 2026). "Drafts" here is the menu badge's, Home's and the Overview's count:
 * every policy with is_draft.
 *
 * Pure: the page, the view and the tests use it.
 */

/** The need a complete draft has: nothing to fill, only to make it live. */
export const GO_LIVE = 'go live';

type Completeness = { is_draft: boolean; missing: string[] | null };

/** What a policy still needs: its empty fields, or for a complete draft, to go live. */
export function needsOf(r: Completeness): string[] {
  const missing = r.missing ?? [];
  if (missing.length) return missing;
  return r.is_draft ? [GO_LIVE] : [];
}

/** The rows on the Worklist and the two counts said above it; rows.length is always drafts + liveWithGaps. */
export function worklist<T extends Completeness>(all: T[]) {
  const rows = all.filter((r) => needsOf(r).length > 0);
  const drafts = rows.filter((r) => r.is_draft).length;
  return { rows, drafts, liveWithGaps: rows.length - drafts };
}
