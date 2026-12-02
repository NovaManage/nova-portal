'use client';

import { useRef, useState } from 'react';
import Icon from './Icon';
import { Button } from './core';

/** The file's own bytes, base64'd, so the server can tell .xlsx from .csv itself. */
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error('That file could not be read.'));
    r.onload = () => {
      const buf = new Uint8Array(r.result as ArrayBuffer);
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      resolve(btoa(s));
    };
    r.readAsArrayBuffer(file);
  });
}

/**
 * Taking in a file: a dashed area to drop it on or click, or with `compact` one button
 * for a screen where the upload is incidental (`primary` when taking the file in is the page's
 * main action). The file is handed on base64'd with its name; what was taken (or why it wasn't)
 * is said under it in words.
 */
export function FileDrop({ accept, onFile, busy, label, hint, compact, primary }: {
  accept?: string; onFile: (base64: string, name: string) => void | Promise<void>;
  busy?: boolean; label: string; hint?: React.ReactNode; compact?: boolean; primary?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const take = async (file: File | undefined | null) => {
    if (!file) return;
    setError(null);
    try { const b64 = await readBase64(file); setName(file.name); await onFile(b64, file.name); }
    catch (e: any) { setError(e?.message ?? 'That file could not be read.'); }
  };
  const field = <input ref={input} type="file" accept={accept} hidden onChange={(e) => { take(e.target.files?.[0]); e.target.value = ''; }} />;

  if (compact) {
    return (
      <div className="n-row">
        {field}
        <Button size={primary ? undefined : 'sm'} variant={primary ? 'primary' : undefined} className="wrap" busy={busy} onClick={() => input.current?.click()}><Icon name="upload" size={15} />{label}</Button>
        {(name || hint) && <span className="n-sub">{name ?? hint}</span>}
        {error && <span className="n-error" role="alert">{error}</span>}
      </div>
    );
  }
  return (
    <div className="n-stack tight">
      <div className={`n-drop${over ? ' over' : ''}`} role="button" tabIndex={0} aria-busy={busy || undefined}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files?.[0]); }}
        onClick={() => !busy && input.current?.click()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.current?.click(); } }}>
        {field}
        <Icon name="upload" size={20} />
        <span className="n-drop-title">{busy ? 'Reading…' : label}</span>
        <span className="n-drop-hint">{name ?? 'Drop the file here, or click to choose one'}</span>
      </div>
      {hint && <div className="n-sub">{hint}</div>}
      {error && <div className="n-error" role="alert">{error}</div>}
    </div>
  );
}

/**
 * A section that says what is in it in one line, and opens on a click: the long parts of a
 * page (a breakdown, the history, the answered items) without hiding that they are there.
 */
export function Fold({ title, summary, children, open, onToggle, flat }: {
  title: React.ReactNode; summary?: React.ReactNode; children: React.ReactNode; open?: boolean;
  onToggle?: (open: boolean) => void;
  /** Inside a card: a section between hairlines rather than a card of its own (cards never nest). */
  flat?: boolean;
}) {
  return (
    <details className={flat ? 'n-fold flat' : 'n-card n-fold'} open={open} onToggle={onToggle ? (e) => onToggle((e.target as HTMLDetailsElement).open) : undefined}>
      <summary>
        <Icon name="chevronRight" size={14} />
        <span className="n-fold-title">{title}</span>
        {summary != null && <span className="n-fold-sum">{summary}</span>}
      </summary>
      <div className="n-fold-body">{children}</div>
    </details>
  );
}
