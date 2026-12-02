'use client';

import Icon from './Icon';

/**
 * A short value shown as a pill: a filter in force, or a value picked into a list (a technician
 * left out of the ranking). With `onRemove` it carries a × that takes it away; `removeLabel`
 * says what that does ("Show every move-out"), since the × alone says nothing to a screen reader.
 * On a phone the × is a full 44px target. (The Collections and Compliance audits each drew this
 * part; this is the one both use.)
 */
export default function Chip({ children, onRemove, removeLabel }: {
  children: React.ReactNode; onRemove?: () => void; removeLabel?: string;
}) {
  return (
    <span className={onRemove ? 'n-chip n-chip-removable' : 'n-chip'}>
      {children}
      {onRemove && (
        <button type="button" className="n-chip-x" aria-label={removeLabel ?? 'Remove'} title={removeLabel ?? 'Remove'} onClick={onRemove}>
          <Icon name="close" size={12} />
        </button>
      )}
    </span>
  );
}
