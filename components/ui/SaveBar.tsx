import { Button } from './core';

/**
 * Changes not saved yet: a bar that stays at the foot of the window until they are saved,
 * applied or undone. Shown only while something has changed.
 * Simple form: onSave plus onUndo (labelled Undo) or onDiscard (labelled Discard), and a note.
 * Draft form: a title, a line under it and your own actions (permissions review before applying).
 */
export default function SaveBar({ onSave, onUndo, onDiscard, busy, saveLabel = 'Save changes', note = 'Unsaved changes', title, line, actions }: {
  onSave?: () => void; onUndo?: () => void; onDiscard?: () => void; busy?: boolean; saveLabel?: string; note?: React.ReactNode;
  title?: React.ReactNode; line?: React.ReactNode; actions?: React.ReactNode;
}) {
  return (
    <div className="n-savebar" role="region" aria-label="Changes not saved yet">
      <div className="n-grow">
        <div className="n-savebar-title">{title ?? note}</div>
        {line && <div className="n-savebar-line">{line}</div>}
      </div>
      <div className="n-btn-group">
        {actions ?? (<>
          {onUndo && <Button onClick={onUndo} disabled={busy}>Undo</Button>}
          {onDiscard && <Button onClick={onDiscard} disabled={busy}>Discard</Button>}
          {onSave && <Button variant="primary" onClick={onSave} busy={busy}>{saveLabel}</Button>}
        </>)}
      </div>
    </div>
  );
}
