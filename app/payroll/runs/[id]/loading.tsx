import { Page, Skeleton } from '@/components/ui';

/* A run while it loads: the map of steps on the left and the step in hand beside it, the
   Flow template's own shape, so the page does not jump when it arrives. */
export default function Loading() {
  return (
    <Page template="flow" label="Loading the run…">
      <div role="status" aria-busy="true" aria-label="Loading the run…" className="n-stack loose">
        <Skeleton lines={1} />
        <div className="n-flow">
          <div className="n-flow-map"><Skeleton lines={8} /></div>
          <div className="n-flow-main"><Skeleton block /><Skeleton block /><Skeleton block /></div>
        </div>
      </div>
    </Page>
  );
}
