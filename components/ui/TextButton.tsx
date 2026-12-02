/**
 * Two buttons that don't look like buttons (added by the Insurance design audit):
 * - `TextButton`: an action that reads as a link, inline in text or a table row ("Edit",
 *   "Remove", a file's name that opens it). It does something on this page; a link that goes
 *   somewhere is a Link or LinkButton. `arrow` adds →, `size="sm"` (or `sm`, `small`) a size down. On a phone it
 *   keeps a 44px target without growing the line around it.
 * - `RowButton`: one row of a `.n-linklist` (a side card's list of things to open), full width.
 * The Insurance, Payroll and Administration audits each drew this part; this is the one all use.
 */
import Icon from './Icon';

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

export function TextButton({ arrow, size, sm, small, className, children, ...rest }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { arrow?: boolean; size?: 'sm'; sm?: boolean; small?: boolean }) {
  return (
    <button type="button" {...rest} className={cx('n-link', 'n-textbtn', arrow && 'arrow', (size === 'sm' || sm || small) && 'sm', className)}>
      {children}
    </button>
  );
}

export function RowButton({ className, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...rest} className={cx('n-rowbtn', className)}>{children}</button>;
}

/**
 * The title of a list row that opens in place (DataTable `expanded`): the name is the button, with a
 * chevron that turns when open, and `aria-expanded` says so. Added for the time-card review by employee.
 */
export function RowToggle({ open, className, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { open: boolean }) {
  return (
    <button type="button" {...rest} aria-expanded={open} className={cx('n-rowtoggle', className)}>
      <span className="n-rowtoggle-chev" aria-hidden="true"><Icon name="chevronRight" size={13} strokeWidth={2.2} /></span>
      <span>{children}</span>
    </button>
  );
}
