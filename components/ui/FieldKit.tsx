'use client';

/**
 * Parts for phone pages used by people who are not comfortable with technology (Inventory's field pages,
 * owner Dec 9 2026: "simplified and self understood"): one question per screen, big targets (at least
 * 56px), a picture or a word on each choice, a count you change with − and +, a camera that opens
 * directly, a unit found by the shorthand people already use, and a full-screen "done" that can't be
 * missed. Every word comes from the page (so a page can show them in Spanish); nothing here is English.
 */
import { useEffect, useRef, useState } from 'react';

/* ------------------------------------------------------------ big choices */

export type BigChoice = { key: string; label: string; line?: string; icon?: React.ReactNode; tone?: 'main' };

/** One question's answers as big buttons, a column on a phone and a grid on a wide screen. */
export function BigChoices({ items, onPick, label, value }: {
  items: BigChoice[]; onPick: (key: string) => void; label: string; value?: string | null;
}) {
  return (
    <div className="n-bigchoices" role="group" aria-label={label}>
      {items.map((c) => (
        <button key={c.key} type="button" className="n-bigchoice" data-main={c.tone === 'main' || undefined}
          aria-pressed={value != null ? value === c.key : undefined} onClick={() => onPick(c.key)}>
          {c.icon && <span className="n-bigchoice-icon" aria-hidden="true">{c.icon}</span>}
          <span className="n-bigchoice-text">
            <span className="n-bigchoice-label">{c.label}</span>
            {c.line && <span className="n-bigchoice-line">{c.line}</span>}
          </span>
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ how many */

/** A whole number changed with big − and + (typing works too). */
export function QtyStepper({ value, onChange, min = 1, max = 9999, unit, less, more, label }: {
  value: number; onChange: (n: number) => void; min?: number; max?: number; unit?: string; less: string; more: string; label: string;
}) {
  const set = (n: number) => onChange(Math.max(min, Math.min(max, Number.isFinite(n) ? Math.round(n) : min)));
  return (
    <div className="n-qty" role="group" aria-label={label}>
      <button type="button" className="n-qty-btn" aria-label={less} disabled={value <= min} onClick={() => set(value - 1)}>−</button>
      <label className="n-qty-value">
        <input className="n-qty-input" inputMode="numeric" pattern="[0-9]*" aria-label={label} value={String(value)}
          onChange={(e) => set(Number(e.target.value.replace(/\D/g, '') || min))} />
        {unit && <span className="n-qty-unit">{unit}</span>}
      </label>
      <button type="button" className="n-qty-btn" aria-label={more} disabled={value >= max} onClick={() => set(value + 1)}>+</button>
    </div>
  );
}

/* ------------------------------------------------------------ a picture */

/**
 * Shrinks a photo on the phone before it is sent (about 1600px on the long side, JPEG), so a picture
 * goes up quickly on a weak signal.
 */
export async function shrinkPhoto(file: File, longSide = 1600): Promise<Blob> {
  if (!/^image\//.test(file.type) || typeof createImageBitmap !== 'function') return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, longSide / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    // Off the page's own canvas where the phone has one, so the screen doesn't stall while it encodes.
    // A phone with no 2D drawing on it falls through to the page canvas, never to a blank picture.
    const off = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : null;
    const offCtx = off?.getContext('2d');
    if (off && offCtx) {
      offCtx.drawImage(bmp, 0, 0, w, h);
      bmp.close();
      return await off.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
    }
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) { bmp.close(); return file; }
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    return await new Promise<Blob>((ok) => canvas.toBlob((b) => ok(b ?? file), 'image/jpeg', 0.8));
  } catch {
    return file;
  }
}

/** The camera, opened directly on a phone (a file picker on a desk), with the picture shown once taken. */
export function PhotoField({ label, again, line, onPhoto, onPicking, busy, required, longSide = 1600 }: {
  label: string; again: string; line?: string; onPhoto: (photo: Blob) => void; busy?: boolean; required?: boolean;
  /** Told the moment a picture is taken, before it is made smaller: the page holds its Next until onPhoto. */
  onPicking?: () => void;
  /** The long side it is sent at: a sticker to be read keeps 1600px; a proof photo needs less. */
  longSide?: number;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  // Two pictures taken close together can finish shrinking out of order: only the latest one counts.
  const pick = useRef(0);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  async function picked(f: File | undefined) {
    if (!f) return;
    // The picture shows the moment it is taken; it is made smaller for sending after that.
    const mine = ++pick.current;
    setPreview(URL.createObjectURL(f));
    onPicking?.();
    const small = await shrinkPhoto(f, longSide);
    if (mine === pick.current) onPhoto(small);
  }
  return (
    <div className="n-photo">
      {preview && <img className="n-photo-preview" src={preview} alt="" />}
      <input ref={ref} className="n-photo-input" type="file" accept="image/*" capture="environment" aria-label={label}
        aria-required={required || undefined} onChange={(e) => picked(e.target.files?.[0])} />
      <button type="button" className="n-bigchoice" data-main={!preview || undefined} disabled={busy} onClick={() => ref.current?.click()}>
        <span className="n-bigchoice-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
        </span>
        <span className="n-bigchoice-text">
          <span className="n-bigchoice-label">{preview ? again : label}</span>
          {line && !preview && <span className="n-bigchoice-line">{line}</span>}
        </span>
      </button>
    </div>
  );
}

/* ------------------------------------------------------------ a unit */

export type PickUnit = { id: string; name: string; where?: string | null };

/** Units used lately first, then a search as you type ("73-C06"); each answer shows the address in words. */
export function UnitPicker({ recent, recentLabel, placeholder, empty, onSearch, onPick, label }: {
  recent: PickUnit[]; recentLabel: string; placeholder: string; empty: string; label: string;
  onSearch: (typed: string) => Promise<PickUnit[]>; onPick: (u: PickUnit) => void;
}) {
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<PickUnit[] | null>(null);
  useEffect(() => {
    if (typed.trim().length < 2) { setFound(null); return; }
    let live = true;
    const t = setTimeout(() => { onSearch(typed.trim()).then((u) => { if (live) setFound(u); }); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [typed, onSearch]);
  const list = found ?? recent;
  return (
    <div className="n-unitpick">
      <input className="n-input n-unitpick-input" type="search" autoComplete="off" autoCapitalize="characters" aria-label={label}
        placeholder={placeholder} value={typed} onChange={(e) => setTyped(e.target.value)} />
      {!found && recent.length > 0 && <p className="n-unitpick-head">{recentLabel}</p>}
      {found && !found.length && <p className="n-unitpick-head">{empty}</p>}
      <div className="n-bigchoices" role="group" aria-label={label}>
        {list.map((u) => (
          <button key={u.id} type="button" className="n-bigchoice" onClick={() => onPick(u)}>
            <span className="n-bigchoice-text">
              <span className="n-bigchoice-label">{u.name}</span>
              {u.where && <span className="n-bigchoice-line">{u.where}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ done */

/** Done means done: a full-screen green check and one sentence, then back home on its own. */
export function DoneMark({ title, line, onDone, after = 2200 }: { title: string; line?: string; onDone: () => void; after?: number }) {
  useEffect(() => { const t = setTimeout(onDone, after); return () => clearTimeout(t); }, [onDone, after]);
  return (
    <div className="n-done" role="status" aria-live="polite" onClick={onDone}>
      <svg className="n-done-mark" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22" /><path d="M14 25l7 7 13-15" /></svg>
      <p className="n-done-title">{title}</p>
      {line && <p className="n-done-line">{line}</p>}
    </div>
  );
}
