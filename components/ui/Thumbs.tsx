/**
 * A row of photo thumbnails, each a button that opens the photo (the tubs' and the unit paints'
 * AppWork photos). The row scrolls sideways when there are more than fit; each has a short caption
 * (when it was taken, by whom). `n-thumbs` in system.css.
 */
export type Thumb = { key: string; src: string; alt: string; caption?: React.ReactNode };

export default function Thumbs({ items, onOpen, label = 'Open the photo' }: {
  items: Thumb[]; onOpen: (index: number) => void; label?: string;
}) {
  return (
    <div className="n-thumbs">
      {items.map((t, i) => (
        <button key={t.key} type="button" onClick={() => onOpen(i)} title={label}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={t.src} alt={t.alt} loading="lazy" />
          {t.caption != null && <span>{t.caption}</span>}
        </button>
      ))}
    </div>
  );
}
