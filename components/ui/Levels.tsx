'use client';

import Icon from './Icon';

export type LevelOption = {
  key: string; label: string;
  /** How the level reads when chosen: none (quiet), view (information blue), edit (ink). */
  tone: 'none' | 'view' | 'edit';
  /** Why this level can't be picked here, said on hover; the option is then disabled. */
  blocked?: string;
};

/**
 * A choice of level on a scale (None / View / Edit, None / Allowed). Each chosen level reads
 * differently, so a page of them can be scanned. `locked` turns a chosen None into a
 * deliberate "No access" with a lock, for something sensitive. A radio group: arrow keys move.
 */
export function Levels({ options, value, onChange, label, disabled, locked }: {
  options: LevelOption[]; value: string; onChange: (k: string) => void; label: string;
  disabled?: boolean; locked?: boolean;
}) {
  const pickable = (o: LevelOption) => !o.blocked && !disabled;
  return (
    <div className="n-levels" role="radiogroup" aria-label={label}>
      {options.map((o, i) => {
        const on = value === o.key;
        const isLocked = on && locked && i === 0;
        return (
          <button key={o.key} type="button" role="radio" aria-checked={on}
            data-tone={isLocked ? 'locked' : o.tone}
            disabled={!on && !pickable(o)} aria-disabled={on && disabled ? true : undefined}
            title={o.blocked}
            tabIndex={on ? 0 : -1}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              if (disabled) return;
              const at = options.findIndex((x) => x.key === value);
              for (let s = 1; s < options.length; s++) {
                const n = options[(at + (e.key === 'ArrowRight' ? s : options.length - s)) % options.length];
                if (pickable(n)) { onChange(n.key); break; }
              }
            }}
            onClick={() => { if (!on && !disabled) onChange(o.key); }}>
            {isLocked && <Icon name="lock" size={12} strokeWidth={2} />}
            {isLocked ? 'No access' : o.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One setting on a settings page: what it is (and a line on what it covers) on the left,
 * its control on the right; `more` holds what opens under it. `sub` for a setting inside
 * a group (a field under its area).
 */
export function SettingRow({ title, hint, meta, control, more, sub }: {
  title: React.ReactNode; hint?: React.ReactNode; meta?: React.ReactNode; control?: React.ReactNode;
  more?: React.ReactNode; sub?: boolean;
}) {
  return (
    <div className={sub ? 'n-setrow sub' : 'n-setrow'}>
      <div className="n-setrow-what">
        <span className="n-setrow-title">{title}</span>
        {meta && <span className="n-setrow-meta">{meta}</span>}
        {hint && <div className="n-setrow-hint">{hint}</div>}
      </div>
      {control && <div className="n-setrow-control">{control}</div>}
      {more && <div className="n-setrow-more">{more}</div>}
    </div>
  );
}

/**
 * Changes made on a page but not saved yet: a bar that stays at the foot of the screen
 * saying what is pending, with the way to review it and the way to throw it away.
 */
