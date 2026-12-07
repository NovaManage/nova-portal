'use client';

/**
 * A calendar (DESIGN.md, Calendar): the days side by side with the hours down the side, each event a block
 * as long as it lasts, the way a desk calendar reads (owner, Dec 7 2026: "Make the Calendar look more like a
 * calendar"). Events at the same time share the day's width. All-day events sit in a strip above the hours.
 * MonthGrid is the month: a square per day, its date in the corner, its first few events, then "+N more".
 *
 * Times are minutes after midnight on the event's day (New York, worked out by the page): the grid does no
 * time-zone arithmetic of its own.
 */

import React from 'react';
import Link from 'next/link';

export type CalTone = 'info' | 'plum' | 'teal' | 'rose' | 'slate' | 'gold' | 'quiet' | 'free' | 'warn' | 'stop';
export type TimeGridEvent = {
  id: string; day: string; start: number; end: number; title: React.ReactNode; sub?: React.ReactNode;
  /** Said in full on hover and to a screen reader: the time, who, what. */
  label: string; href?: string; tone?: CalTone; struck?: boolean;
};
export type AllDayEvent = { id: string; day: string; title: React.ReactNode; label: string; tone?: CalTone; href?: string };
export type CalDay = { key: string; label: React.ReactNode; today?: boolean; muted?: boolean };

const hourWords = (h: number) => (h === 0 || h === 24 ? '12 AM' : h === 12 ? '12 PM' : h < 12 ? `${h} AM` : `${h - 12} PM`);

/** Side-by-side columns for events that overlap: each gets a column and the count of its overlapping group. */
function lay(evs: TimeGridEvent[]): Array<TimeGridEvent & { col: number; cols: number }> {
  const sorted = [...evs].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Array<TimeGridEvent & { col: number; cols: number }> = [];
  let group: Array<TimeGridEvent & { col: number; cols: number }> = [];
  let groupEnd = -1;
  const close = () => { const n = Math.max(1, ...group.map((g) => g.col + 1)); for (const g of group) g.cols = n; out.push(...group); group = []; };
  for (const e of sorted) {
    if (group.length && e.start >= groupEnd) { close(); groupEnd = -1; }
    const used = new Set(group.filter((g) => g.end > e.start).map((g) => g.col));
    let col = 0; while (used.has(col)) col++;
    group.push({ ...e, col, cols: 1 });
    groupEnd = Math.max(groupEnd, e.end);
  }
  if (group.length) close();
  return out;
}

export function TimeGrid({ caption, days, events, allDay = [], from = 8 * 60, to = 20 * 60, now }: {
  caption: string; days: CalDay[]; events: TimeGridEvent[]; allDay?: AllDayEvent[];
  /** The first and last minute shown; an event outside is drawn at the edge. */
  from?: number; to?: number;
  /** Today's key and the minute now: a line across today at the time. */
  now?: { day: string; minute: number };
}) {
  const start = Math.floor(from / 60) * 60, end = Math.ceil(to / 60) * 60;
  const hours = Array.from({ length: (end - start) / 60 }, (_, i) => start / 60 + i);
  const block = (e: TimeGridEvent & { col: number; cols: number }) => {
    const s = Math.max(start, Math.min(e.start, end - 15)), f = Math.max(s + 15, Math.min(e.end, end));
    const vars = { '--top': s - start, '--len': f - s, '--col': e.col, '--cols': e.cols } as React.CSSProperties;
    const cls = `n-cal-event ${e.tone ?? 'info'}${e.struck ? ' struck' : ''}`;
    const inner = <><span className="n-cal-event-title">{e.title}</span>{e.sub && <span className="n-cal-event-sub">{e.sub}</span>}</>;
    return e.href
      ? <Link key={e.id} href={e.href} className={cls} style={vars} title={e.label} aria-label={e.label}>{inner}</Link>
      : <div key={e.id} className={cls} style={vars} title={e.label} role="note" aria-label={e.label}>{inner}</div>;
  };
  const strip = allDay.length > 0;
  // A day with showings side by side is wider, so each keeps room for a name (about 7rem each).
  const laid = new Map(days.map((d) => [d.key, lay(events.filter((e) => e.day === d.key))]));
  const tpl = ['3.75rem', ...days.map((d) => `minmax(${Math.max(7.5, 7 * Math.max(1, ...laid.get(d.key)!.map((e) => e.cols)))}rem, ${Math.max(1, ...laid.get(d.key)!.map((e) => e.cols))}fr)`)].join(' ');
  return (
    <div className="n-cal-wrap" role="group" aria-label={caption}>
      <div className="n-cal" style={{ '--days': days.length, '--span': end - start, '--cal-cols': tpl } as React.CSSProperties}>
        <div className="n-cal-corner" aria-hidden="true" />
        {days.map((d) => <div key={d.key} className={`n-cal-dayhead${d.today ? ' today' : ''}`}>{d.label}</div>)}
        {strip && <>
          <div className="n-cal-axis-label">All day</div>
          {days.map((d) => (
            <div key={d.key} className={`n-cal-allday${d.today ? ' today' : ''}`}>
              {allDay.filter((a) => a.day === d.key).map((a) => a.href
                ? <Link key={a.id} href={a.href} className={`n-cal-chip ${a.tone ?? 'quiet'}`} title={a.label}>{a.title}</Link>
                : <span key={a.id} className={`n-cal-chip ${a.tone ?? 'quiet'}`} title={a.label}>{a.title}</span>)}
            </div>))}
        </>}
        <div className="n-cal-axis" aria-hidden="true">
          {hours.map((h) => <span key={h} style={{ '--top': h * 60 - start } as React.CSSProperties}>{hourWords(h)}</span>)}
        </div>
        {days.map((d) => (
          <div key={d.key} className={`n-cal-day${d.today ? ' today' : ''}${d.muted ? ' muted' : ''}`}>
            {laid.get(d.key)!.map(block)}
            {now && now.day === d.key && now.minute >= start && now.minute <= end
              && <span className="n-cal-now" style={{ '--top': now.minute - start } as React.CSSProperties} aria-hidden="true" />}
          </div>))}
      </div>
    </div>
  );
}

export type MonthItem = { id: string; title: React.ReactNode; label: string; tone?: CalTone; href?: string; struck?: boolean };

/** A month as a calendar: a square per day (Monday first), its date, its first `max` items and how many more. */
export function MonthGrid({ caption, days, itemsFor, max = 4, moreHref, dayHref }: {
  caption: string; days: CalDay[]; itemsFor: (day: string) => MonthItem[]; max?: number;
  /** Where "+N more" and the date go: the day's week, say. */
  moreHref?: (day: string) => string; dayHref?: (day: string) => string;
}) {
  return (
    <div className="n-cal-wrap" role="group" aria-label={caption}>
      <div className="n-month">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => <div key={w} className="n-month-head">{w}</div>)}
        {days.map((d) => {
          const items = itemsFor(d.key);
          const shown = items.slice(0, max);
          const date = <span className="n-month-date">{d.label}</span>;
          return (
            <div key={d.key} className={`n-month-day${d.today ? ' today' : ''}${d.muted ? ' muted' : ''}`}>
              {dayHref ? <Link href={dayHref(d.key)} scroll={false} className="n-month-datelink">{date}</Link> : date}
              {shown.map((i) => i.href
                ? <Link key={i.id} href={i.href} className={`n-cal-chip ${i.tone ?? 'info'}${i.struck ? ' struck' : ''}`} title={i.label}>{i.title}</Link>
                : <span key={i.id} className={`n-cal-chip ${i.tone ?? 'info'}${i.struck ? ' struck' : ''}`} title={i.label}>{i.title}</span>)}
              {items.length > max && (moreHref
                ? <Link href={moreHref(d.key)} scroll={false} className="n-month-more">+{items.length - max} more</Link>
                : <span className="n-month-more">+{items.length - max} more</span>)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
