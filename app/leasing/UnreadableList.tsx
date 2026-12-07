'use client';

import { dismissUnreadable } from '@/lib/leasing-actions';
import { useAct } from '@/components/leasing/useAct';
import type { Skipped } from '@/lib/leasing-data';
import { Button, Card, CardHead, QueueRow, fmtDateTime, plural } from '@/components/ui';

/**
 * Zillow emails the inbox reader couldn't make sense of: left in the inbox for a person, listed here
 * until someone sets each aside (after adding the lead by hand, if it was one).
 */
export default function UnreadableList({ rows, canEdit }: { rows: Skipped[]; canEdit: boolean }) {
  const { run, busy } = useAct();
  return (
    <Card aria-label="Emails the portal couldn’t read">
      <CardHead title={`${plural(rows.length, 'Zillow email')} the portal couldn’t read`}
        sub="Each is still in the leasing inbox. Open it there, add the lead by hand if it is one, then set it aside here." />
      {rows.map((r) => (
        <QueueRow key={r.gmail_id} state="attention" title={r.subject || 'No subject'} line={`From ${r.from_addr || 'an unknown sender'}`}
          where={[`Arrived ${fmtDateTime(r.received_at)}`]}
          badge={canEdit ? <Button size="sm" busy={busy} onClick={() => run(() => dismissUnreadable(r.gmail_id))}>Set aside</Button> : null} />
      ))}
    </Card>
  );
}
