/**
 * Reading a whole table, for every module (shared since Dec 15 2026; it began in Payroll).
 *
 * PostgREST answers with a page, not a table: it stops at its own row limit
 * whether or not a bigger one was asked for. The code list is over two thousand
 * rows, so a single request silently returns part of it and the codes that fall
 * off the end look like codes nobody has mapped. This asks for one page at a
 * time until a short page comes back, which is the end of the data whatever the
 * limit happens to be set to.
 */
const PAGE = 1000;

type Query = {
  range: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>;
};

/** After a full first page, how many more pages are asked for at once. */
const AHEAD = 4;

export async function readAll<T = any>(
  build: () => Query,
): Promise<{ data: T[]; error: any }> {
  // The first page alone: most reads end there.
  const first = await build().range(0, PAGE - 1);
  if (first.error) return { data: [], error: first.error };
  const out: T[] = [...((first.data ?? []) as T[])];
  if (out.length < PAGE) return { data: out, error: null };
  // Then the next pages a few at a time, side by side (owner, Dec 16 2026: "Make sure all pages load quick"): one page
  // after another, a read of ten thousand rows was ten waits in a row. Each page is its own fixed range of the same
  // ordered query, so the rows come back in order however the requests finish; a page past the end is simply empty.
  for (let from = PAGE; ; from += PAGE * AHEAD) {
    const pages = await Promise.all(Array.from({ length: AHEAD }, (_, i) => build().range(from + i * PAGE, from + (i + 1) * PAGE - 1)));
    for (const { data, error } of pages) {
      if (error) return { data: out, error };
      const page = (data ?? []) as T[];
      out.push(...page);
      if (page.length < PAGE) return { data: out, error: null };
    }
    // A table with no order is not guaranteed to page consistently, so every
    // caller orders; this guard just stops a runaway loop.
    if (out.length > 200_000) return { data: out, error: null };
  }
}
