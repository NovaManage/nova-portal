import { Page, Skeleton } from '@/components/ui';

/* Payroll's pages while they load: grey blocks in the overview's own shape (the open run
   first, the other open runs beside it), so a click never seems to do nothing. */
export default function Loading() {
  return (
    <Page template="dashboard" label="Loading payroll…">
      <div role="status" aria-busy="true" aria-label="Loading payroll…" className="n-stack loose">
        <Skeleton lines={1} />
        <div className="n-dash">
          <div><Skeleton block /><Skeleton block /></div>
          <div><Skeleton block /></div>
        </div>
      </div>
    </Page>
  );
}
