'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Icon from './Icon';
import { Empty } from './core';
import { fmtMoney } from './format';
import { useSticky } from './useSticky';

export type Column<R> = {
  key: string;
  label: string;
  /** What the cell shows. Defaults to row[key]. */
  render?: (row: R) => React.ReactNode;
  /** The value sorted on. Defaults to row[key]. */
  sortValue?: (row: R) => string | number | null | undefined;
  /** money: mono, right-aligned, brackets for negatives; num: mono, right-aligned. */
  kind?: 'text' | 'money' | 'num' | 'date';
  /** A column that should not sort (an action cell). Every other column sorts. */
  noSort?: boolean;
  /** Footer cell for the totals row: a number is summed money; a node is shown as given. */
  total?: 'sum' | React.ReactNode;
  /** Hide on a phone's card view (still in the table on a desk). */
  phoneHide?: boolean;
  /** On a phone's card view, take the card's whole width (a choice whose words would be cut at half width). */
  phoneWide?: boolean;
  className?: string;
  width?: number | string;
};

/**
 * One table design for every register and money table: every column sorts (the order is
 * remembered for the session), money is mono and lined up with brackets for negatives,
 * a totals row sums what is shown, rows can open a record, and on a phone each row becomes
 * a card with every cell labelled (labels written here, never added after load).
 */
/**
 * The rows in a table's sort order, as the table shows them. Exported so a download of a
 * table (a PDF or a workbook) lists its rows in the order the person sorted them on screen.
 */
export function sortRows<R extends Record<string, any>>(rows: R[], columns: Column<R>[], sort: { key: string; dir: 'asc' | 'desc' } | null): R[] {
  if (!sort) return rows;
  const col = columns.find((c) => c.key === sort.key);
  if (!col) return rows;
  const val = (r: R) => (col.sortValue ? col.sortValue(r) : r[col.key]);
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;          // empty values always last
    if (y == null) return -1;
    // Numbers as numbers; text (and ISO dates) in natural order, so "Unit 9" comes before "Unit 10".
    const cmp = typeof x === 'number' && typeof y === 'number'
      ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true, sensitivity: 'base' });
    return sort.dir === 'asc' ? cmp : -cmp;
  });
}

export default function DataTable<R extends Record<string, any>>({
  columns, rows, rowKey, rowHref, onRowClick, defaultSort, stickyKey, caption, empty, totalsLabel,
  attention, selected, cards = true, compact, groupBy, groupBand, expanded, pageSize, showAll, totalsTop, loading, rowClass,
}: {
  columns: Column<R>[];
  rows: R[];
  rowKey: (r: R) => string;
  rowHref?: (r: R) => string | null;
  onRowClick?: (r: R) => void;
  defaultSort?: { key: string; dir: 'asc' | 'desc' } | null;
  /** Remember the sort for the session under this name (usually the page). */
  stickyKey?: string;
  caption?: string;
  /** What shows with no rows: an <Empty> saying why and what to do next. Left out, it says "Nothing to show here". */
  empty?: React.ReactNode;
  /** Show a totals row: the first column's text, e.g. "Total, 12 claims". */
  totalsLabel?: (rows: R[]) => React.ReactNode;
  attention?: (r: R) => boolean;
  selected?: (r: R) => boolean;
  cards?: boolean;
  compact?: boolean;
  /** Group rows under a band (only when not re-sorted by the person). */
  groupBy?: (r: R) => string;
  /** What a group's band shows (its name, counts, badges, actions). Defaults to the group's key. */
  groupBand?: (key: string, rows: R[]) => React.ReactNode;
  /** A row opened in place: what shows under it, across the table (null when it is closed). */
  expanded?: (r: R) => React.ReactNode;
  /** Show this many rows, then "Show more". Sorting and totals still cover every row. */
  pageSize?: number;
  /** With pageSize: one button, "Show all 25 technicians" (this is the noun), then "Show the first 10",
   *  in place of Show more. For a short list held back so what is under it stays near. */
  showAll?: string;
  /** The totals row heads the rows instead of closing them: the whole team first, then each person. */
  totalsTop?: boolean;
  /** Still being read: this many rows are held open, with the totals row and Show all, so nothing under
   *  the table moves when the rows arrive. */
  loading?: number;
  /** A row's own look: 'dim' (a row with nothing in it yet, or one that no longer applies), 'strong'
   *  (a header row among its lines), 'total' (a summary row that heads its lines and must catch the
   *  eye: tinted and bold), 'gone' (a row left out: dim and struck through). */
  rowClass?: (r: R) => 'dim' | 'strong' | 'total' | 'gone' | undefined;
}) {
  const [shown, setShown] = useState(pageSize ?? Infinity);
  /* A tint marks the exception (owner, Nov 19 2026): when more than a fifth of the rows would be tinted it
     marks nothing, so none is, and the row's own badge (Late, overdue, above average) says it. */
  const tints = useMemo(() => !!attention && rows.filter(attention).length <= rows.length * 0.2, [attention, rows]);
  const router = useRouter();
  const [sort, setSort] = useSticky<{ key: string; dir: 'asc' | 'desc' } | null>(
    `sort.${stickyKey ?? caption ?? columns.map((c) => c.key).join('.')}`, defaultSort ?? null);

  const sorted = useMemo(() => sortRows(rows, columns, sort), [rows, sort, columns]);

  const toggle = (key: string) => setSort((s) => (s?.key === key ? (s.dir === 'asc' ? { key, dir: 'desc' } : null) : { key, dir: 'asc' }));
  const showTotals = !!totalsLabel && columns.some((c) => c.total != null) && (rows.length > 0 || loading != null);
  const holding = <span className="n-skel word" aria-hidden="true" />;
  const count = loading ?? sorted.length;
  const cell = (c: Column<R>, r: R) => {
    if (c.render) return c.render(r);
    const v = r[c.key];
    if (c.kind === 'money') return fmtMoney(v);
    return v ?? '—';
  };
  const numeric = (c: Column<R>) => c.kind === 'money' || c.kind === 'num';
  const go = (r: R) => {
    if (onRowClick) return onRowClick(r);
    const h = rowHref?.(r);
    if (h) router.push(h);
  };
  const clickable = !!(rowHref || onRowClick);
  const grouped = groupBy && !sort;
  let lastGroup: string | null = null;
  // Each group's rows, found once, for its band.
  const groupRows = useMemo(() => {
    const m = new Map<string, R[]>();
    if (groupBy && groupBand) for (const r of rows) { const k = groupBy(r); m.set(k, [...(m.get(k) ?? []), r]); }
    return m;
  }, [rows, groupBy, groupBand]);

  /* A table with nothing in it always says so: headings over nothing look like a page that isn't working
     (owner, Dec 28 2026). `empty` says it better, with the reason and the next step; null shows nothing. */
  if (!rows.length && loading == null) return <>{empty === undefined ? <Empty title="Nothing to show here" /> : empty}</>;

  const totalsRow = showTotals && (
    <tr className={totalsTop ? 'total' : undefined}>
      {columns.map((c, i) => {
        const label = i === 0 ? totalsLabel!(sorted) : null;
        let v: React.ReactNode = label;
        if (i > 0 && c.total === 'sum') {
          // Summed in cents so the total ties to the rows shown.
          const cents = sorted.reduce((t, r) => {
            const x = c.sortValue ? c.sortValue(r) : r[c.key];
            const n = typeof x === 'number' ? x : Number(x);
            return t + (Number.isFinite(n) ? Math.round(n * 100) : 0);
          }, 0);
          v = c.kind === 'money' ? fmtMoney(cents / 100) : (cents / 100).toLocaleString('en-US');
        } else if (i > 0 && c.total != null && c.total !== 'sum') v = c.total;
        if (loading != null && (i === 0 || c.total != null)) v = holding;
        return (
          <td key={c.key} data-label={i === 0 ? 'Total' : (v ? c.label : '')}
            className={[numeric(c) && 'num', c.kind === 'money' && 'money'].filter(Boolean).join(' ') || undefined}>{v}</td>
        );
      })}
    </tr>
  );

  return (
    /* `short`: six columns or fewer, held to a reading width; its card ends with it (system.css). */
    <div className={columns.length <= 6 ? 'n-table-wrap short' : 'n-table-wrap'} aria-busy={loading != null || undefined}>
      <table className={['n-table', cards && 'cards', compact && 'compact'].filter(Boolean).join(' ')}>
        {caption && <caption className="n-sr">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => {
              const on = sort?.key === c.key;
              return (
                <th key={c.key} scope="col" className={[numeric(c) && 'num', c.className].filter(Boolean).join(' ') || undefined}
                  style={c.width ? { width: c.width } : undefined}
                  aria-sort={on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : c.noSort ? undefined : 'none'}>
                  {c.noSort || !c.label ? (c.label ? c.label : <span className="n-sr">Actions</span>) : (
                    <button type="button" className="n-sort" onClick={() => toggle(c.key)}>
                      {c.label}
                      <span className="n-sort-dir"><Icon name={on ? (sort!.dir === 'asc' ? 'sortUp' : 'sortDown') : 'sort'} size={10} strokeWidth={2.2} /></span>
                    </button>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        {totalsTop && showTotals && <tbody>{totalsRow}</tbody>}
        <tbody>
          {loading != null && Array.from({ length: Math.min(loading, shown) }, (_, i) => (
            <tr key={`hold-${i}`}>{columns.map((c) => <td key={c.key} data-label={c.label} className={numeric(c) ? 'num' : undefined}>{holding}</td>)}</tr>
          ))}
          {loading == null && sorted.slice(0, shown).map((r) => {
            const g = grouped ? groupBy!(r) : null;
            const band = grouped && g !== lastGroup ? (lastGroup = g, (
              <tr key={`g-${g}`} className="group"><td colSpan={columns.length}>
                {groupBand ? groupBand(g!, groupRows.get(g!) ?? []) : g}
              </td></tr>
            )) : null;
            const more = expanded?.(r);
            const cls = [clickable && 'link', tints && attention?.(r) && 'attention', selected?.(r) && 'selected', rowClass?.(r)].filter(Boolean).join(' ');
            return [band, (
              <tr key={rowKey(r)} className={cls || undefined}
                onClick={clickable ? (e) => {
                  // A click on a link, button or field inside the row does its own thing.
                  if ((e.target as HTMLElement).closest('a, button, input, select, textarea, label, [role=menu], [role=menuitem]')) return;
                  go(r);
                } : undefined}>
                {columns.map((c) => (
                  <td key={c.key} data-label={c.label}
                    className={[numeric(c) && 'num', c.kind === 'money' && 'money', c.phoneWide && 'n-phone-wide', c.className].filter(Boolean).join(' ') || undefined}>
                    {cell(c, r)}
                  </td>
                ))}
              </tr>
            ), more ? (
              <tr key={`${rowKey(r)}-open`} className="n-expanded-row">
                <td colSpan={columns.length} data-label="" className="n-expanded">{more}</td>
              </tr>
            ) : null];
          })}
        </tbody>
        {!totalsTop && showTotals && <tfoot>{totalsRow}</tfoot>}
      </table>
      {showAll && pageSize != null && count > pageSize && (
        <div className="n-table-more">
          <button type="button" className="n-btn sm" disabled={loading != null} aria-expanded={shown > pageSize}
            onClick={() => setShown(shown > pageSize ? pageSize : Infinity)}>
            {shown > pageSize ? `Show the first ${pageSize}` : `Show all ${count.toLocaleString('en-US')} ${showAll}`}</button>
        </div>
      )}
      {!showAll && loading == null && sorted.length > shown && (
        <div className="n-table-more">
          <span className="n-sub">Showing {shown.toLocaleString('en-US')} of {sorted.length.toLocaleString('en-US')}, in the order above.</span>
          <button type="button" className="n-btn sm" onClick={() => setShown(shown + (pageSize ?? 100))}>
            Show {Math.min(pageSize ?? 100, sorted.length - shown).toLocaleString('en-US')} more</button>
          <button type="button" className="n-btn sm ghost" onClick={() => setShown(Infinity)}>Show all</button>
        </div>
      )}
    </div>
  );
}
