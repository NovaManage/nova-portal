import { Card, CardBody, Skeleton } from '@/components/ui';

/** What each step's own work is called while it loads. */
const WHAT: Record<string, string> = {
  review: 'the time-card review',
  tubs: 'the tub jobs and unit paints',
  tovi: 'the approval packet',
  post: 'the documents to post',
};

/**
 * A step's own work (./panels) while the server reads it: in the very place it will appear and
 * named, so a click on a step never shows a stand-in that then disappears and pushes the page
 * down (owner, Nov 2026: "confusing the user of where things are"). Used both by the page while
 * it streams and by the guide between the click and the server's answer.
 */
export default function PanelLoading({ step }: { step: string }) {
  const label = `Loading ${WHAT[step] ?? 'this step'}…`;
  return (
    <Card>
      <CardBody>
        <div role="status" aria-busy="true" aria-label={label} className="n-stack">
          <span className="n-sub">{label}</span>
          <Skeleton lines={4} />
        </div>
      </CardBody>
    </Card>
  );
}
