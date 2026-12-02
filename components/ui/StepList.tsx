import Link from 'next/link';
import { Mark, type MarkState } from './core';

export type StepItem = {
  key: string; label: React.ReactNode;
  state: MarkState;
  /** Where it happens or who has it: "In Fingercheck", "Waiting", "12 open". */
  tag?: React.ReactNode;
  href?: string;
  onClick?: () => void;
  current?: boolean;
  /** The step's number, shown in its mark while it is in hand or still to come. */
  n?: number;
};

/**
 * The map of a long piece of work, always in view beside the step in hand: phases, then
 * steps, each with its mark (done, the one you're on, attention, blocked, not yet, locked).
 */
export default function StepList({ phases, label = 'Steps' }: {
  phases: Array<{ title: React.ReactNode; steps: StepItem[] }>; label?: string;
}) {
  return (
    <ol className="n-steplist n-card" aria-label={label}>
      {phases.map((ph, i) => (
        <li key={i}>
          <div className="n-steplist-phase">{ph.title}</div>
          <ol className="n-steplist-steps">
            {ph.steps.map((s) => {
              const inner = (
                <>
                  <Mark state={s.state}>{(s.state === 'now' || s.state === 'todo') && s.n != null ? s.n : undefined}</Mark>
                  <span>{s.label}</span>
                  {s.tag ? <span className="n-step-tag">{s.tag}</span> : <span />}
                </>
              );
              const cur = s.current ? 'step' : undefined;
              return (
                <li key={s.key}>
                  {s.href ? <Link href={s.href} aria-current={cur}>{inner}</Link>
                    : <button type="button" className="n-step" aria-current={cur} onClick={s.onClick}>{inner}</button>}
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}
