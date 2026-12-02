import { fmtMoney } from './format';

/**
 * The twelve-month strip: one bar per month (gold; brick for a negative month, hatched
 * for a month with nothing), the months under it (one letter each where three would collide). The figures are its accessible name,
 * so a screen reader hears every month rather than a picture.
 */
export default function Months({ data, label }: {
  data: Array<{ label: string; value: number }>; label: string;
}) {
  const peak = Math.max(1, ...data.map((d) => Math.abs(d.value)));
  const named = `${label}: ${data.map((d) => `${d.label} ${fmtMoney(d.value, { whole: true })}`).join(', ')}`;
  return (
    <div className="n-months-wrap">
      <div className="n-months" role="img" aria-label={named}>
        {data.map((d) => (
          <span key={d.label} className={d.value === 0 ? 'none' : d.value < 0 ? 'neg' : undefined}
            title={`${d.label}: ${fmtMoney(d.value, { whole: true })}`}
            style={d.value === 0 ? undefined : { height: `${Math.max(3, Math.round((Math.abs(d.value) / peak) * 100))}%` }} />
        ))}
      </div>
      <div className="n-months-axis" aria-hidden="true">
        {data.map((d) => <span key={d.label}><span className="long">{d.label.slice(0, 3)}</span><span className="short">{d.label.slice(0, 1)}</span></span>)}
      </div>
    </div>
  );
}
