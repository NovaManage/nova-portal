/**
 * Something kept folded until it is wanted: the details behind a summary line (a call's
 * transcript, the notes behind an audit, "how it runs"). `row` draws it as one row in a
 * list inside a card; otherwise it is a quiet fold in the page's flow.
 */
export default function Disclosure({ summary, children, open, row, className }: {
  summary: React.ReactNode; children: React.ReactNode; open?: boolean; row?: boolean; className?: string;
}) {
  return (
    <details className={['n-disclosure', row && 'row', className].filter(Boolean).join(' ')} open={open}>
      <summary>{summary}</summary>
      <div className="n-disclosure-body">{children}</div>
    </details>
  );
}
