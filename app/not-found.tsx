import NotFoundMark from '@/components/NotFoundMark';
import { Card, CardBody, Empty, LinkButton, Page, PageHead } from '@/components/ui';

/* A link that leads nowhere (an old bookmark, a record that was deleted, a mistyped address):
   say so plainly and offer the way back, inside the portal's own frame. */
export default function NotFound() {
  return (
    <Page template="reading">
      <NotFoundMark />
      <PageHead title="This page isn’t here" lede="The address may be from an old link, or the record it pointed to was removed." />
      <Card className="n-reading"><CardBody>
        <Empty title="Nothing at this address"
          action={<LinkButton href="/home" variant="primary">Go to Home</LinkButton>}>
          Use Find anything at the top to look up a policy, case, run or person.
        </Empty>
      </CardBody></Card>
    </Page>
  );
}
