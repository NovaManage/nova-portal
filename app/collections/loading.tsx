import { Card, CardBody, Page, Skeleton } from '@/components/ui';

/** Shown at once while a Collections page reads its data: the page appears instantly, then fills in. */
export default function Loading() {
  return (
    <Page template="list" label="Loading">
      <Skeleton lines={1} />
      <Card><CardBody><Skeleton lines={4} /></CardBody></Card>
      <Card><CardBody><Skeleton lines={3} /></CardBody></Card>
    </Page>
  );
}
