import { fmtMoney, fmtPct } from './format';

/**
 * Charts: few, plain, and readable without the picture. Every chart carries its figures as
 * its accessible name, prints them beside the marks, and draws in ink (gold for the one
 * series that matters). Category colours are not used for magnitude.
 */

type Datum = { label: string; value: number; note?: string };
const named = (title: string, data: Datum[], f: (n: number) => string) =>
  `${title}: ${data.map((d) => `${d.label} ${f(d.value)}`).join(', ')}`;

/** Vertical bars over a time axis (a value per year or month), the figure over each bar. */
export function BarChart({ data, title, gold, whole = true, height = 180 }: {
  data: Datum[]; title: string; gold?: boolean; whole?: boolean; height?: number;
}) {
  const f = (n: number) => fmtMoney(n, { whole });
  if (!data.length) return null;
  const peak = Math.max(...data.map((d) => Math.abs(d.value)), 1);
  return (
    <figure className="n-barchart" role="img" aria-label={named(title, data, f)} style={{ '--n-bar-h': `${height}px` } as React.CSSProperties}>
      {data.map((d) => (
        <div key={d.label} className="n-barchart-col" aria-hidden="true">
          <span className="n-barchart-fig">{f(d.value)}</span>
          <span className={`n-barchart-bar${gold ? ' gold' : ''}${d.value < 0 ? ' neg' : ''}`}
            style={{ '--h': `${Math.max(1, (Math.abs(d.value) / peak) * 100)}%` } as React.CSSProperties} />
          <span className="n-barchart-label">{d.label}</span>
        </div>
      ))}
    </figure>
  );
}

/** A ranked list: label, figure, and a bar for its size against the largest. */
export function RankList({ data, title, max = 8, kind = 'money' }: {
  data: Datum[]; title: string; max?: number; kind?: 'money' | 'pct' | 'num';
}) {
  const f = (n: number) => (kind === 'pct' ? fmtPct(n) : kind === 'num' ? n.toLocaleString('en-US') : fmtMoney(n));
  const rows = data.slice(0, max);
  if (!rows.length) return null;
  const peak = Math.max(...rows.map((r) => Math.abs(r.value)), 1);
  return (
    <ol className="n-ranklist" aria-label={named(title, rows, f)}>
      {rows.map((r) => (
        <li key={r.label}>
          <span className="n-ranklist-label">{r.label}{r.note && <span className="n-sub">&nbsp;· {r.note}</span>}</span>
          <span className="n-tabular">{f(r.value)}</span>
          <span className="n-meter" aria-hidden="true"><span style={{ '--w': `${Math.max(2, (Math.abs(r.value) / peak) * 100)}%` } as React.CSSProperties} /></span>
        </li>
      ))}
    </ol>
  );
}

/** Shares of a whole: each part's figure and its percentage (in place of a pie). */
export function ShareList({ data, title }: { data: Datum[]; title: string }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (!total) return null;
  const pct = (v: number) => (v / total) * 100;
  return (
    <ol className="n-ranklist" aria-label={`${title}: ${data.map((d) => `${d.label} ${fmtPct(pct(d.value), 0)}`).join(', ')}`}>
      {data.map((d) => (
        <li key={d.label}>
          <span className="n-ranklist-label">{d.label}</span>
          <span className="n-tabular">{fmtMoney(d.value)}&nbsp;· {fmtPct(pct(d.value), 0)}</span>
          <span className="n-meter gold" aria-hidden="true"><span style={{ '--w': `${Math.max(1, pct(d.value))}%` } as React.CSSProperties} /></span>
        </li>
      ))}
    </ol>
  );
}

/** A small line of a figure over time, in a table cell. Its figures are its name. */
export function Spark({ values, label, width = 74, height = 22 }: { values: number[]; label?: string; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * width},${height - 2 - ((v - min) / span) * (height - 4)}`).join(' ');
  return (
    <svg className="n-spark inline" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label={label ?? values.map((v) => fmtMoney(v, { whole: true })).join(', ')}>
      <polyline points={pts} fill="none" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
