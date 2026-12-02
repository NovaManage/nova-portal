import { Card, CardBody, Empty, Page, PageHead, Standalone } from '@/components/ui';

/* A wrong or old approval link. The owner who opens it has no account, so the portal's own
   "not here" page (Find anything, Go to Home) means nothing to them (VER-15, PAY-24). */
export default function ApprovalNotFound() {
  return (
    <Standalone label="Payroll for approval" reading>
      <Page template="reading">
        {/* The marker check:layout looks for, so a page meant to say "not found" is told apart. */}
        <span hidden data-page-state="not-found" />
        <PageHead title="This approval link no longer works" />
        {/* In a reading card, as the portal's own "not here" page: the message sits across the page, not in a
            strip at its left with the rest of the screen empty (check:layout, very large screens). */}
        <Card className="n-reading"><CardBody>
          <Empty title="Open the newest email about this payroll">
            The office sends a fresh link whenever the figures change. If the newest one doesn’t work either, ask the office to send it again.
          </Empty>
        </CardBody></Card>
      </Page>
    </Standalone>
  );
}
