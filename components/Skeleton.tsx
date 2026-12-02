/**
 * What a page looks like while it loads: placeholders in the page's own shape (the system's
 * `.n-skel`), shown the moment a link is clicked, so a click never seems to do nothing.
 * `run` is a pay run (the map of steps beside the step); `list` a register (figures, then
 * rows); `page` anything else. The words say what is loading, for a screen reader.
 */
export function SkeletonPage({ title = 'Loading…', kind = 'page' }: { title?: string; kind?: 'page' | 'run' | 'list' }) {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => <span key={i} className="n-skel line" />);
  return (
    <div className="n-page n-skel-page" aria-busy="true" aria-live="polite">
      <span className="n-sr">{title}</span>
      <div className="n-stack tight" aria-hidden="true"><span className="n-skel title" /><span className="n-skel line short" /></div>
      {kind === 'run' ? (
        <div className="n-flow" aria-hidden="true">
          <div className="n-flow-map n-stack tight">{lines(10)}</div>
          <div className="n-flow-main"><span className="n-skel block tall" /></div>
        </div>
      ) : kind === 'list' ? (
        <div className="n-stack" aria-hidden="true">
          <div className="n-grid c4">{Array.from({ length: 4 }, (_, i) => <span key={i} className="n-skel block" />)}</div>
          <span className="n-skel block tall" />
        </div>
      ) : (
        <div className="n-stack" aria-hidden="true">
          <span className="n-skel block" />
          <div className="n-grid c3">{Array.from({ length: 3 }, (_, i) => <span key={i} className="n-skel block" />)}</div>
          <span className="n-skel block tall" />
        </div>
      )}
    </div>
  );
}
