/**
 * A sparkline of counts (jobs a week, cases a month), drawn from zero. The system Spark scales
 * between a series' own low and high, which suits money but makes a steady 10 a week and a
 * steady 0 look the same; counts need the floor. The figures are its name, so a screen reader
 * (and a hover) gets the numbers, not the picture. The last point is marked.
 */
export default function CountSpark({ values, label, width = 84, height = 22 }: {
  values: number[]; label: string; width?: number; height?: number;
}) {
  if (values.length < 2) return null;
  const max = Math.max(1, ...values);
  const step = width / (values.length - 1);
  const y = (v: number) => (height - 2 - (v / max) * (height - 4)).toFixed(1);
  const said = `${label}: ${values.join(', ')}`;
  return (
    <svg className="n-spark inline n-spark-count" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={said}>
      <title>{said}</title>
      <polyline points={values.map((v, i) => `${(i * step).toFixed(1)},${y(v)}`).join(' ')} fill="none" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={((values.length - 1) * step).toFixed(1)} cy={y(values[values.length - 1])} r="2.2" />
    </svg>
  );
}
