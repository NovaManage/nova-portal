import { Fragment } from 'react';
import { HIDDEN, NOTE_HIDDEN, isHiddenText, noteSeed } from '@/lib/permissions/redact';

/**
 * A figure this person is not given. Said as "Hidden" in muted type, never left blank and
 * never shown as 0: zero is a value, and a missing figure read as $0.00 is a wrong one.
 * The value itself never reached the browser (lib/permissions/redact).
 */
export function Hidden({ title = 'You don’t have access to this figure.', label = 'Hidden' }: { title?: string; label?: string }) {
  return (
    <span className="n-withheld" title={title}>{label}</span>
  );
}

/** A note a person typed, not given to someone who does not see every pay figure. */
export function NoteHidden() {
  return <Hidden label="Note hidden" title="Notes typed in payroll can say someone’s pay, so they are shown only to people who see all pay." />;
}

/** Text with the amounts taken out of it, each shown as Hidden, and any note taken out whole as Note hidden. */
export function WithHidden({ text }: { text: string | null | undefined }) {
  if (text == null) return null;
  const s = String(text);
  if (!s.includes(HIDDEN) && !s.includes(NOTE_HIDDEN)) return <>{s}</>;
  const notes = s.split(NOTE_HIDDEN);
  return (
    <>
      {notes.map((n, j) => (
        <Fragment key={j}>
          {n.split(HIDDEN).map((p, i, parts) => (
            <Fragment key={i}>{p}{i < parts.length - 1 && <Hidden />}</Fragment>
          ))}
          {j < notes.length - 1 && <NoteHidden />}
        </Fragment>
      ))}
    </>
  );
}

/** Money, or Hidden when the figure was taken out. */
export function MoneyOr({ v, fmt }: { v: number | null | undefined; fmt: (n: number) => string }) {
  return v == null ? <Hidden /> : <>{fmt(v)}</>;
}

/**
 * A form's note box over a stored note. Over a hidden note it starts empty — never holding the
 * marker — says "Note hidden" beside it, and sends `note_kept`, so leaving it empty keeps the
 * stored note (lib/payroll-actions noteOf) and typing replaces it.
 */
export function NoteInput({ stored, name = 'note', placeholder, id }: { stored: string | null | undefined; name?: string; placeholder?: string; id?: string }) {
  const hidden = isHiddenText(stored);
  return (
    <>
      <input id={id} name={name} defaultValue={noteSeed(stored)}
        placeholder={hidden ? 'Leave empty to keep the note, or type a new one' : placeholder} />
      {hidden && <><input type="hidden" name="note_kept" value="1" /><span className="n-small"><NoteHidden /></span></>}
    </>
  );
}
