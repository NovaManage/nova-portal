import { Page, Skeleton } from '@/components/ui';

/* The time-card review while it loads: the head, then the exceptions list. */
export default function Loading() {
  return (
    <Page template="list" label="Loading the time-card review…">
      <div role="status" aria-busy="true" aria-label="Loading the time-card review…" className="n-stack loose">
        <Skeleton lines={1} />
        <Skeleton block /><Skeleton block /><Skeleton block />
      </div>
    </Page>
  );
}
