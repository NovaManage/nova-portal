/**
 * A journey: where a long-running piece of work has got to, day by day, set against how
 * long it usually takes. A day count, a track (the typical milestones as ticks, today as
 * the marker), then each milestone in order: done ones with the day they happened and a
 * pace badge, the one in hand, and the road ahead with what to expect. Steps can be
 * grouped by phase (NTQ, then Legal). The track fills and the steps arrive in order: the
 * motion shows progress, and stops under reduced motion.
 */
import { Badge, type Tone } from './core';

export type JourneyStep = {
  key: string;
  label: React.ReactNode;
  /** Its phase: a heading is drawn where the phase changes. */
  phase?: string;
  state: 'done' | 'now' | 'ahead' | 'fold';
  /** When: "Nov 14", "around Dec 7", "not yet". */
  when?: React.ReactNode;
  /** The right-hand figures: "day 31", "typical 28". */
  day?: React.ReactNode; typical?: React.ReactNode;
  /** A short badge: the pace ("on pace", "+9d"), or "now". */
  badge?: { text: React.ReactNode; tone?: Tone };
  /** What it is and what to expect (shown for the step in hand and the road ahead). */
  about?: React.ReactNode;
  /** A folded group of steps (state "fold"): opens them. */
  onClick?: () => void;
};

export default function Journey({ day, dayLabel = 'Day', headline, sub, track, steps, foot, label = 'Journey' }: {
  day: React.ReactNode; dayLabel?: string; headline: React.ReactNode; sub?: React.ReactNode;
  /** 0–100 positions: `now` is today; `ticks` the typical milestones; `legend` labels under the track. */
  track?: { now: number; ticks: Array<{ at: number; on?: boolean; label?: string }>; legend?: Array<{ at: number; label: React.ReactNode; end?: boolean }> };
  steps: JourneyStep[]; foot?: React.ReactNode; label?: string;
}) {
  const clamp = (n: number) => Math.max(0, Math.min(100, n));
  let lastPhase: string | undefined;
  return (
    <div className="n-journey" aria-label={label} role="group">
      <div className="n-journey-hero">
        <div className="n-journey-day"><span>{dayLabel}</span><b>{day}</b></div>
        <div className="n-grow"><div className="n-journey-headline">{headline}</div>{sub && <div className="n-sub">{sub}</div>}</div>
      </div>
      {track && (
        <div className="n-journey-track" aria-hidden="true">
          <span className="n-jt-rail" />
          <span className="n-jt-fill" style={{ '--w': `${clamp(track.now)}%` } as React.CSSProperties} />
          {track.ticks.map((t, i) => <span key={i} className={`n-jt-tick${t.on ? ' on' : ''}`} style={{ '--x': `${clamp(t.at)}%` } as React.CSSProperties} title={t.label} />)}
          <span className="n-jt-me" style={{ '--x': `${clamp(track.now)}%` } as React.CSSProperties} />
          {track.legend && <span className="n-jt-legend">{track.legend.map((l, i) => (
            <span key={i} className={l.end ? 'end' : i === 0 ? 'start' : undefined}
              style={l.end || i === 0 ? undefined : { left: `${clamp(l.at)}%` }}>{l.label}</span>))}</span>}
        </div>
      )}
      <ol className="n-journey-steps">
        {steps.map((s, i) => {
          const head = s.phase && s.phase !== lastPhase
            ? (lastPhase = s.phase, <li key={`p-${s.phase}`} className="n-js-phase" aria-hidden="true">{s.phase}</li>) : null;
          const body = (
            <>
              <span className="n-js-node" aria-hidden="true" />
              <span className="n-js-lbl"><span className="n-js-t">{s.label}</span>{s.when && <span className="n-js-w">{s.when}</span>}
                {s.about && (s.state === 'now' || s.state === 'ahead') && <span className="n-js-about">{s.about}</span>}</span>
              <span className="n-js-nums">{s.day && <span className="n-js-d">{s.day}</span>}{s.typical && <span className="n-js-ty">{s.typical}</span>}</span>
              <span className="n-js-bd">{s.badge && <Badge tone={s.badge.tone}>{s.badge.text}</Badge>}</span>
            </>
          );
          return [head, (
            <li key={s.key} className={`n-js-${s.state}`} style={{ '--i': i } as React.CSSProperties} aria-current={s.state === 'now' ? 'step' : undefined}>
              {s.onClick ? <button type="button" className="n-js-foldbtn" onClick={s.onClick}>{body}</button> : body}
            </li>
          )];
        })}
      </ol>
      {foot && <p className="n-footnote">{foot}</p>}
    </div>
  );
}
