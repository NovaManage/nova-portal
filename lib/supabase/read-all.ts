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

export async function readAll<T = any>(
  build: () => Query,
): Promise<{ data: T[]; error: any }> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) return { data: out, error };
    const page = data ?? [];
    out.push(...(page as T[]));
    if (page.length < PAGE) return { data: out, error: null };
    // A table with no order is not guaranteed to page consistently, so every
    // caller orders; this guard just stops a runaway loop.
    if (out.length > 200_000) return { data: out, error: null };
  }
}
