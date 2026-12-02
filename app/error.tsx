'use client';

import { Button, Card, CardBody, Empty, LinkButton, Page, PageHead } from '@/components/ui';

/* Something failed while the page was being read. Nothing was saved by showing this page, so
   trying again is safe; the reference lets whoever looks into it find the matching log entry. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Page template="reading">
      {/* The marker check:layout looks for, so a page that failed never counts as a pass. */}
      <span hidden data-page-state="error" />
      <PageHead title="This page didn’t load" lede="Something went wrong while reading it. Nothing was changed." />
      <Card className="n-reading"><CardBody>
        <Empty title="Try again in a moment"
          action={<div className="n-btn-group"><Button variant="primary" onClick={reset}>Try again</Button><LinkButton href="/home">Go to Home</LinkButton></div>}>
          {error.digest
            ? <>If it keeps happening, send this reference to whoever looks after the portal: <span className="n-tabular">{error.digest}</span></>
            : <>If it keeps happening, tell whoever looks after the portal which page it was and what you clicked.</>}
        </Empty>
      </CardBody></Card>
    </Page>
  );
}
