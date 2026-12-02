'use client';

/**
 * A period read day by day (DESIGN.md, Day grid): a column per day, labelled rows down the side in
 * groups, the labels held still while the days move sideways inside the grid's own box. Built for the
 * time card in the portal, laid out the way Fingercheck's Time Card is.
 */

import React from 'react';

export type DayGridDay = { key: string; label: React.ReactNode; today?: boolean };
export type DayGridRow =
  | { key: string; group: React.ReactNode }
  | { key: string; label: React.ReactNode; title?: string; cell: (day: string) => React.ReactNode; tone?: (day: string) => 'in' | 'out' | 'warn' | undefined };

export function DayGrid({ caption, days, rows }: { caption: string; days: DayGridDay[]; rows: DayGridRow[] }) {
  return (
    <div className="n-daygrid-wrap">
      <table className="n-daygrid">
        <caption className="n-sr">{caption}</caption>
        <thead>
          <tr>
            <th scope="col"><span className="n-sr">Row</span></th>
            {days.map((d) => <th key={d.key} scope="col" className={d.today ? 'today' : undefined}>{d.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => ('group' in r ? (
            <tr key={r.key} className="group"><th colSpan={days.length + 1} scope="colgroup"><span>{r.group}</span></th></tr>
          ) : (
            <tr key={r.key}>
              <th scope="row" title={r.title}>{r.label}</th>
              {days.map((d) => {
                const tone = r.tone?.(d.key);
                const cls = [tone, d.today && 'today'].filter(Boolean).join(' ') || undefined;
                return <td key={d.key} className={cls}>{r.cell(d.key)}</td>;
              })}
            </tr>
          )))}
        </tbody>
      </table>
    </div>
  );
}

/** A cell that opens its detail (a punch, the day's schedule, its exceptions). */
export function DayCell({ onClick, label, children, edited, warn }: {
  onClick: () => void; label: string; children: React.ReactNode; edited?: boolean; warn?: boolean;
}) {
  return (
    <>
      <button type="button" className={`n-daygrid-cell${warn ? ' warn' : ''}`} onClick={onClick} aria-label={label}>{children}</button>
      {edited && <span className="n-daygrid-mark" title="Edited in Fingercheck" aria-label="edited">✎</span>}
    </>
  );
}

/** Several things in one cell, one under another (two pairs of punches on a day). */
export function DayStack({ children }: { children: React.ReactNode }) {
  return <span className="n-daygrid-stack">{children}</span>;
}
