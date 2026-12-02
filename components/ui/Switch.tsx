/**
 * An on/off setting that takes effect when the form is saved. Its label says what "on" does.
 * `mixed` is for a switch that sets several settings at once when only some of them are on
 * (Permissions' "Can send emails"): it reads "Some", and switching it turns them all on.
 */
export default function Switch({ on, onChange, disabled, label, id, mixed }: {
  on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string; id?: string; mixed?: boolean;
}) {
  const some = !!mixed && !on;
  return (
    <button type="button" id={id} role="switch" aria-checked={some ? 'mixed' : on} aria-label={label} disabled={disabled}
      className="n-switch" onClick={() => onChange(some ? true : !on)}>
      <span className="n-switch-knob" aria-hidden="true" /><span className="n-switch-text">{some ? 'Some' : on ? 'On' : 'Off'}</span>
    </button>
  );
}
