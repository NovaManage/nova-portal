/**
 * The pure half of reading a batch of served NTQs (lib/collections-batch.ts): how the PDF is
 * cut into parts for reading, and how the parts' answers are put back together. Kept apart so
 * the tests can check it without the model or a database.
 */

export type BatchGroup = {
  pages: number[];                 // 1-based, in order
  tenant_name: string | null; address: string | null;
  served_on: string | null; quit_on: string | null;
  is_ntq: boolean; signed: boolean; marshal_return: boolean; notarized: boolean;
  problems: string;
};
/**
 * Pages read in one call. Each notice is about 130 tokens of answer: the 61 one-page NTQs of
 * October 2026 in a single call ran past its 6,000-token answer, came back cut off, and the whole
 * batch failed with "did not answer in the shape that was asked for". Fifteen pages answer in
 * about 2,000, and the parts are read side by side, so a 100-page batch also stays inside the
 * page's five minutes.
 */
export const PART_PAGES = 15;

/** Where each part starts and ends (1-based, inclusive). */
export function partsOf(pages: number, size = PART_PAGES): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (let from = 1; from <= pages; from += size) out.push({ from, to: Math.min(pages, from + size - 1) });
  return out;
}

export type PartGroup = BatchGroup & { continues_previous?: boolean };

/**
 * The parts' groups as one list. A notice can straddle two parts (its return of service or Right
 * to Counsel on the next part's first page): the group the next part marks as carrying on is folded
 * into the last notice before it, keeping what that notice already says and taking what it lacked.
 */
export function joinParts(parts: { from: number; groups: PartGroup[] }[]): BatchGroup[] {
  const out: BatchGroup[] = [];
  for (const part of parts) {
    for (const g of part.groups ?? []) {
      const { continues_previous, ...rest } = g;
      const prev = out[out.length - 1];
      const startsPart = (rest.pages ?? []).map(Number).includes(part.from);
      if (continues_previous && startsPart && prev?.is_ntq) {
        prev.pages = [...prev.pages, ...(rest.pages ?? [])];
        prev.served_on = prev.served_on ?? rest.served_on;
        prev.quit_on = prev.quit_on ?? rest.quit_on;
        prev.signed = prev.signed || rest.signed;
        prev.marshal_return = prev.marshal_return || rest.marshal_return;
        prev.notarized = prev.notarized || rest.notarized;
        continue;
      }
      out.push({ ...rest, pages: [...(rest.pages ?? [])] });
    }
  }
  return out;
}


/**
 * A served NTQ already uploaded on the case (a file kept on it): a batch skips that case rather
 * than add a second one (owner, Nov 2026). Returns the day it was uploaded, or '' when the day
 * is not known, or null when the case has none. One found only in Rent Manager is not a file here.
 */
export function servedFileOn(c: { signed_ntq?: any }): string | null {
  const s = c?.signed_ntq;
  if (!s?.path) return null;
  return typeof s.uploaded_on === 'string' ? s.uploaded_on : '';
}

/** A case matches the search when every word typed is in its name, property or unit. */
export function caseMatchesSearch(c: { name?: string | null; unit?: string | null; property_short?: string | null }, q: string): boolean {
  const words = q.toLowerCase().split(/[\s,#]+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${c.name ?? ''} ${c.property_short ?? ''} ${c.unit ?? ''}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}
