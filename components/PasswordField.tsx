'use client';

import { useId, useState } from 'react';
import { PASSWORD_RULES } from '@/lib/password-words';
import Icon from '@/components/ui/Icon';

export { PASSWORD_RULES, PASSWORD_SYMBOLS, passwordOk, passwordProblem }
  from '@/lib/password-words';

/**
 * A password field on the design system: label tied to the input, a Show/Hide switch that
 * says what it does, and (when choosing a password) the rules ticked off as they are met,
 * turned red only once the person has tried to go on with one unmet.
 */
export default function PasswordField({ label, value, onChange, autoFocus, showRules,
  flagUnmet, autoComplete = 'new-password', error }: {
  label: string; value: string; onChange: (v: string) => void;
  autoFocus?: boolean; showRules?: boolean; flagUnmet?: boolean; autoComplete?: string;
  /** What is wrong with it, said under it in words, with aria-invalid on the input (DESIGN.md Field). */
  error?: string | null;
}) {
  const [show, setShow] = useState(false);
  const id = useId();
  return (
    <div className="n-field">
      <label htmlFor={id}>{label}</label>
      <div className="n-password">
        <input id={id} className="n-input" type={show ? 'text' : 'password'} value={value} autoFocus={autoFocus}
          autoComplete={autoComplete} onChange={(e) => onChange(e.target.value)} required
          aria-invalid={error ? true : undefined}
          aria-describedby={[error ? `${id}-err` : null, showRules ? `${id}-rules` : null].filter(Boolean).join(' ') || undefined} />
        <button type="button" className="n-password-toggle" onClick={() => setShow(!show)} aria-pressed={show}
          aria-label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}>
          {show ? 'Hide' : 'Show'}
        </button>
      </div>
      {showRules && (
        <ul className="n-rules" id={`${id}-rules`}>
          {PASSWORD_RULES.map((r) => {
            const met = r.test(value);
            const state = met ? 'met' : flagUnmet ? 'unmet' : '';
            return (
              <li key={r.key} className={state}>
                <span aria-hidden="true">{met ? <Icon name="check" size={12} strokeWidth={2.4} /> : flagUnmet ? <Icon name="close" size={12} strokeWidth={2.4} /> : <span className="n-rule-dot" />}</span>
                {r.label}<span className="n-sr">{met ? ', done' : ', not yet'}</span>
              </li>
            );
          })}
        </ul>
      )}
      {error && <div className="n-error" id={`${id}-err`} role="alert">{error}</div>}
    </div>
  );
}
