'use client';

import { previewReviewNow } from '@/lib/collections-actions';
import ReviewList from '@/components/collections/ReviewList';
import { REC } from '@/components/collections/TenantDetail';
import { useRmRead } from '@/components/collections/useRmRead';
import { Alert, Button, Card, CardBody, CardHead, Empty, Figures, useSticky, fmtDateTime, fmtMoney } from '@/components/ui';
import type { Foundation } from '@/lib/property-foundation';

/**
 * The preview's list: the same list, filters and tenant view as the review itself, with
 * the choices the review will offer described rather than offered. Nothing is saved.
 */
export default function PreviewView({ preview, foundation, canEdit, rmUrl }: { preview: any; foundation: Foundation; canEdit: boolean; rmUrl?: string | null }) {
  const reader = useRmRead(() => previewReviewNow());
  const [rec, setRec] = useSticky<'' | 'ntq' | 'intake' | 'wait' | 'skip'>('coll.preview.rec', '');
  const rows: any[] = preview?.rows ?? [];
  const keyed = rows.map((r, i) => ({ ...r, id: r.id ?? `${r.location_id}:${r.tenant_id}:${i}` }));
  const shown = keyed.filter((r) => !rec || r.recommendation === rec);
  const n = (k: string) => keyed.filter((r) => r.recommendation === k).length;
  const fig = (k: '' | 'ntq' | 'intake' | 'wait' | 'skip', label: string, v: number) => ({ label, value: v, pressed: rec === k, onClick: () => setRec(rec === k ? '' : k),
    sub: k ? fmtMoney(keyed.filter((r) => r.recommendation === k).reduce((a, r) => a + Number(r.owed ?? 0), 0)) : fmtMoney(keyed.reduce((a, r) => a + Number(r.owed ?? 0), 0)) });

  const runButton = <Button variant="primary" busy={reader.reading} onClick={reader.read}>
    {reader.reading ? 'Reading Rent Manager (a minute or two)…' : preview ? 'Run the preview again' : 'Run the preview'}</Button>;

  return (
    <div className="n-stack loose">
      {/* With a preview: when it was read, and the way to run it again beside the words. Without one,
          the empty state says so once and holds the button (it was said twice, the button stranded
          at the far right; the visual sweep). The card keeps a reading width at 2560. */}
      {preview && <div className="n-row">
        <span className="n-sub">{`Read from Rent Manager ${fmtDateTime(preview.run_at)}: ${rows.length} tenants would be listed.`}</span>
        {canEdit && runButton}
      </div>}
      {reader.alert}
      {preview?.failed?.length > 0 && <Alert tone="warn" title="Rent Manager could not be read for every location.">
        Tenants in these locations are missing from the preview; run it again to try once more. What Rent Manager said: {preview.failed.join('; ')}</Alert>}
      {!preview ? <Card className="n-maxw"><Empty title="No preview yet" action={canEdit ? runButton : undefined}>
        {canEdit ? 'Run it to see who the review would list today, and what it would suggest.' : 'Someone who can run the review can run a preview; it shows here once they do.'}</Empty></Card> : <>
        <Figures label="Who would be listed" items={[fig('', 'Listed', keyed.length), fig('ntq', `Suggested ${REC.ntq.label}`, n('ntq')),
          fig('intake', `Suggested ${REC.intake.label}`, n('intake')), fig('wait', `Suggested ${REC.wait.label}`, n('wait')), fig('skip', `Suggested ${REC.skip.label}`, n('skip'))]} />
        <ReviewList rows={shown} foundation={foundation} stickyKey="coll.preview"
          record={(r) => ({ rmUrl, decide: <Alert tone="info" title={r.s8_tenant ? 'On the Section 8 run you choose Attorney intake, Wait or Skip.' : 'On the review day you choose NTQ, Attorney intake, Wait or Skip.'}>This is a preview: nothing here is saved, decided or sent to Rent Manager.</Alert> })} />
        <Card>
          <CardHead title="What you can do on the review day" />
          <CardBody>
            <ul className="n-sub">
              <li><b>NTQ</b>: issued in Rent Manager at once (eviction, fee, note) and the letter is made, ready to print.</li>
              <li><b>Attorney intake</b>: the attorney does the whole process from the NTQ on. The eviction is started in Rent Manager; you fill out the intake from the case. Every Section 8 tenant goes this way.</li>
              <li><b>Wait</b>: give the date and the reason; the tenant comes back to “To decide” on it with fresh figures. The date can be changed later.</li>
              <li><b>Skip</b>: give the reason; off this month’s list. If they still owe next month they are listed again, with this month’s reason shown.</li>
              <li><b>Accept the suggestions</b>: tick tenants and apply each one’s suggestion in one go (never for a “Do NOT issue NTQ” note).</li>
              <li>Choosing other than the suggestion asks for a reason, kept with the decision.</li>
            </ul>
          </CardBody>
        </Card>
      </>}
    </div>
  );
}
