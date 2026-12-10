'use client';

import { dismissUnreadable, ignoreSender } from '@/lib/leasing-actions';
import { senderKey } from '@/lib/leasing-contacts-core';
import { useAct } from '@/components/leasing/useAct';
import type { Skipped } from '@/lib/leasing-data';
import { Badge, Button, Card, CardHead, LinkButton, QueueRow, fmtDateTime, plural } from '@/components/ui';

/**
 * Emails in the leasing inbox that didn't become a lead: Zillow's the reader couldn't make sense of, and others
 * that may be a renter writing in (owner, Dec 9 2026). Each stays in the inbox; it is listed here, with the start
 * of what it says, until someone adds the lead by hand or sets it aside.
 */
export default function UnreadableList({ rows, canEdit, canSetup }: { rows: Skipped[]; canEdit: boolean; canSetup?: boolean }) {
  const { run, busy } = useAct();
  return (
    <Card aria-label="Emails that didn’t become a lead">
      <CardHead title={`${plural(rows.length, 'email')} that didn’t become a lead`}
        sub="Each is still in the leasing inbox. If it is a renter, add the lead by hand; then set it aside here. Tenants in Rent Manager and the senders Leasing setup lists as not renters are left off." />
      {rows.map((r) => (
        <QueueRow key={r.gmail_id} state="attention" title={r.subject || 'No subject'}
          line={r.snippet ? `From ${r.from_addr || 'an unknown sender'}: ${r.snippet}` : `From ${r.from_addr || 'an unknown sender'}`}
          where={[`Arrived ${fmtDateTime(r.received_at)}`]}
          badge={<>
            <Badge tone={r.reason === 'unreadable' ? 'warn' : 'info'}>{r.reason === 'unreadable' ? 'Zillow, not read' : 'Not from Zillow'}</Badge>
            {canEdit && <LinkButton size="sm" href="/leasing/leads?add=1">Add as a lead</LinkButton>}
            {canEdit && <Button size="sm" busy={busy} onClick={() => run(() => dismissUnreadable(r.gmail_id))}>Set aside</Button>}
            {canEdit && canSetup && r.reason === 'other' && senderKey(r.from_addr) &&
              <Button size="sm" variant="ghost" busy={busy} onClick={() => run(() => ignoreSender(r.gmail_id))}>Never list {senderKey(r.from_addr)}</Button>}
          </>} />
      ))}
    </Card>
  );
}
