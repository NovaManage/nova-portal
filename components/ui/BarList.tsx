/**
 * Counts as horizontal bars, one row each: the label, the bar, the count and its share.
 * A bar can be split into parts (evictions and everyone else). With `onPick` each row is a
 * button that filters the list below, shown pressed when picked. The figures are the row's
 * words, so the chart reads the same to a screen reader.
 */
export type BarTone = 'ink' | 'gold' | 'rose' | 'slate' | 'plum' | 'teal' | 'stop' | 'warn' | 'mute';
export type BarItem = {
  key: string; label: React.ReactNode; n: number; tone?: BarTone;
  /** Split the bar: parts add up to n. */
  parts?: Array<{ n: number; tone: BarTone }>;
  /** Words after the count ("1 eviction"). */
  note?: React.ReactNode;
};

export default function BarList({ items, label, onPick, picked, share = true }: {
  items: BarItem[]; label: string; onPick?: (key: string) => void; picked?: string | null; share?: boolean;
}) {
  const max = Math.max(1, ...items.map((i) => i.n));
  const total = items.reduce((a, i) => a + i.n, 0);
  return (
    <ul className="n-barlist" aria-label={label}>
      {items.map((i) => {
        const pct = total ? Math.round((i.n / total) * 100) : 0;
        const inner = (
          <>
            <span className="n-barlist-label">{i.label}</span>
            <span className="n-barlist-track" aria-hidden="true">
              {(i.parts ?? [{ n: i.n, tone: i.tone ?? 'ink' }]).map((p, k) => (
                <span key={k} className={`n-barlist-fill ${p.tone}`} style={{ '--w': `${(p.n / max) * 100}%` } as React.CSSProperties} />
              ))}
            </span>
            <span className="n-barlist-n">{i.n}{share && <span className="n-barlist-pct"> {pct}%</span>}
              {i.note && <span className="n-barlist-note">{i.note}</span>}</span>
          </>
        );
        return (
          <li key={i.key}>
            {onPick
              ? <button type="button" className="n-barlist-row" aria-pressed={picked === i.key} disabled={!i.n} onClick={() => onPick(i.key)}>{inner}</button>
              : <div className="n-barlist-row">{inner}</div>}
          </li>
        );
      })}
    </ul>
  );
}
