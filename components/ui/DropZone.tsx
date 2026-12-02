'use client';

import { useRef, useState } from 'react';

/**
 * Drag a file onto an upload instead of finding it in a file window: wraps the upload's own
 * button (or card), which still works as before, and hands a dropped file to the same `onFile`.
 * While a file is over it the area is outlined and says what dropping does. A file of the wrong
 * kind is refused in words, never taken. Use `FileDrop` when the dashed area is the whole upload;
 * use this around an upload that already has its button (Collections' PDFs, Nov 2026).
 */
export default function DropZone({ onFile, accept = 'application/pdf', what = 'the PDF', disabled, children, block }: {
  onFile: (file: File) => void | Promise<void>;
  /** A MIME type, or a list of them separated by commas (`application/pdf`). */
  accept?: string;
  /** What is dropped, in words: "Drop the PDF here" / "Drop the served NTQ here". */
  what?: string;
  disabled?: boolean;
  children: React.ReactNode;
  /** Take the full width (a card), rather than wrapping a button. */
  block?: boolean;
}) {
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const depth = useRef(0);
  const ok = (f: File) => accept.split(',').map((x) => x.trim()).some((t) => t === f.type || (t.endsWith('/*') && f.type.startsWith(t.slice(0, -1))));
  const files = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  return (
    <div className={`n-dropzone${block ? ' block' : ''}${over ? ' over' : ''}`} data-what={`Drop ${what} here`}
      onDragEnter={(e) => { if (disabled || !files(e)) return; e.preventDefault(); depth.current++; setOver(true); }}
      onDragOver={(e) => { if (disabled || !files(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
      onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); }}
      onDrop={async (e) => {
        if (disabled || !files(e)) return;
        e.preventDefault(); depth.current = 0; setOver(false); setError(null);
        const f = e.dataTransfer.files?.[0];
        if (!f) return;
        if (!ok(f)) { setError(`${f.name} is not ${what === 'the PDF' ? 'a PDF' : `the right kind of file for ${what}`}.`); return; }
        await onFile(f);
      }}>
      {children}
      {error && <span className="n-error" role="alert">{error}</span>}
    </div>
  );
}
