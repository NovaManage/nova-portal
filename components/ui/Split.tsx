/**
 * A list beside the record it opens, on one page: the list on the left, the chosen record
 * on the right (kept in view as the list scrolls). For work that moves down a list and
 * decides each item in turn (the monthly review). Below 1100px the record panel is hidden;
 * pages open the record in a Drawer there instead.
 */
export default function Split({ list, record, label }: { list: React.ReactNode; record: React.ReactNode; label?: string }) {
  return (
    <div className="n-split">
      <div className="n-split-list">{list}</div>
      <aside className="n-split-record" aria-label={label ?? 'The chosen record'}>{record}</aside>
    </div>
  );
}
