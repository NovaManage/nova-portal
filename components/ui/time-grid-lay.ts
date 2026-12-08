/**
 * Where each event of one day goes in the TimeGrid: side-by-side columns for events that overlap, each with
 * the count of its overlapping group. Kept apart from the component so a test can run it without React.
 *
 * An event takes the room its words need, not only its minutes (owner, Dec 8 2026: "If an agent has a
 * showing 30 minutes apart from each other the tiles overlap each other on the calendar"). A block is never
 * cut short, so a 30-minute showing with a name, a time and a place grows down past its half hour; laid out
 * by its minutes alone it sat on top of the next one. Each event is counted as lasting at least as long as
 * its lines take to show (`lines`, at `minPerLine` minutes a line), so blocks that would touch go side by side.
 */
export type Lay = { start: number; end: number; lines?: number };

/** The minutes one line of a block takes at the calendar's scale (a 15px line at 1.2px a minute), and its padding. */
export const MIN_PER_LINE = 13;
const PAD_MIN = 5;

export function shownEnd(e: Lay, minPerLine = MIN_PER_LINE): number {
  const need = e.lines ? Math.ceil(e.lines * minPerLine + PAD_MIN) : 0;
  return Math.max(e.end, e.start + need);
}

export function layDay<E extends Lay>(evs: E[], minPerLine = MIN_PER_LINE): Array<E & { col: number; cols: number }> {
  const sorted = [...evs].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Array<E & { col: number; cols: number }> = [];
  let group: Array<E & { col: number; cols: number; until: number }> = [];
  let groupEnd = -1;
  const close = () => {
    const n = Math.max(1, ...group.map((g) => g.col + 1));
    for (const g of group) { g.cols = n; const { until, ...rest } = g; out.push(rest as any); }
    group = [];
  };
  for (const e of sorted) {
    const until = shownEnd(e, minPerLine);
    if (group.length && e.start >= groupEnd) { close(); groupEnd = -1; }
    const used = new Set(group.filter((g) => g.until > e.start).map((g) => g.col));
    let col = 0; while (used.has(col)) col++;
    group.push({ ...e, col, cols: 1, until });
    groupEnd = Math.max(groupEnd, until);
  }
  if (group.length) close();
  return out;
}
