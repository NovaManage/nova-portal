import { Alert, Page, PageHead } from '@/components/ui';

/**
 * Shown instead of a page that covers every property (setup and lists that apply to all of
 * them) to someone limited to certain properties. Their own work still reads these settings;
 * they just aren't shown every property's details here.
 */
export default function PropertyLimitNote({ what }: { what: string }) {
  return (
    <Page template="reading">
      <PageHead title={what} />
      <div className="n-reading"><Alert tone="info" title="Not shown to people limited to certain properties">
        {what} applies to every property, so it isn&rsquo;t shown to people limited to certain properties.
        Ask whoever manages permissions if you need something changed here.
      </Alert></div>
    </Page>
  );
}
