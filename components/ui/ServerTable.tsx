'use client';

import DataTable, { type Column } from './DataTable';

/** A column a server page can hand over: plain data only (no functions cross to the browser). */
export type ServerColumn = Omit<Column<any>, 'render' | 'sortValue'> & {
  /** The row field holding what the cell shows (a node made on the server). The column still
   *  sorts on row[key], so a figure sorts as a number however it is drawn. */
  show?: string;
};
export type ServerRow = Record<string, any> & {
  id: string;
  /** Tint the row: something on it needs attention. */
  attention?: boolean;
  rowClass?: 'dim' | 'strong' | 'gone';
  href?: string;
};

/**
 * DataTable for a page rendered on the server. A server component cannot pass functions to
 * the browser, so each row carries its own id, the value each column sorts on (row[key]) and,
 * where the cell is drawn rather than plain, that drawing in row[show]. Everything else is
 * DataTable: every column sorts, money is mono, totals, card rows on a phone.
 */
export default function ServerTable({ columns, rows, totalsLabel, ...rest }: {
  columns: ServerColumn[];
  rows: ServerRow[];
  totalsLabel?: React.ReactNode;
  stickyKey?: string;
  caption?: string;
  empty?: React.ReactNode;
  cards?: boolean;
  compact?: boolean;
  pageSize?: number;
  defaultSort?: { key: string; dir: 'asc' | 'desc' } | null;
}) {
  const cols: Column<ServerRow>[] = columns.map(({ show, ...c }) => (show
    ? { ...c, render: (r: ServerRow) => r[show] ?? '—' } : c));
  return (
    <DataTable<ServerRow> {...rest} columns={cols} rows={rows} rowKey={(r) => r.id}
      rowHref={rows.some((r) => r.href) ? (r) => r.href ?? null : undefined}
      attention={(r) => !!r.attention} rowClass={(r) => r.rowClass}
      totalsLabel={totalsLabel === undefined ? undefined : () => totalsLabel} />
  );
}
