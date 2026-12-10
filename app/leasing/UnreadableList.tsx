'use client';

import { dismissUnreadable, ignoreSender } from '@/lib/leasing-actions';
import { isWebsiteForm, senderKey, whereFrom } from '@/lib/leasing-contacts-core';
import { useAct } from '@/components/leasing/useAct';
import type { Skipped } from '@/lib/leasing-data';
import { Badge, Button, Card, CardHead, Disclosure, LinkButton, QueueRow, fmtDateTime, plural } from '@/components/ui';

/**
 * Emails in the leasing inbox that didn't become a lead: Zillow's the reader couldn't make sense of, and others
 * that may be a renter writing in (owner, Dec 9 2026). Each stays in the inbox; it is listed here, with the start
 * of what it says, until someone adds the lead by hand or sets it aside.
 */
/** `bare`: the rows alone, for a card that holds them under a tab (Today's "To sort" card). */
export default function UnreadableList({ rows, canEdit, canSetup, bare }: { rows: Skipped[]; canEdit: boolean; canSetup?: boolean; bare?: boolean }) {
  const { run, busy } = useAct();
  const list = rows.map((r) => { const never = senderKey(r.from_addr, { person: isWebsiteForm(r.subject) }); return (
        <QueueRow key={r.gmail_id} state="attention" title={r.subject || 'No subject'}
          line={<span className="n-stack tight">
            <span>From {r.from_addr || 'an unknown sender'}</span>
            {/* The start only, so the list stays short; the rest folded (owner, Dec 10 2026). */}
            {r.snippet && <span className="n-sub">{r.snippet.length > 220 ? `${r.snippet.slice(0, 220).replace(/\s+\S*$/, '')}…` : r.snippet}</span>}
            {r.snippet && r.snippet.length > 220 && <Disclosure summary="All of it">{r.snippet}</Disclosure>}
          </span>}
          where={[`Arrived ${fmtDateTime(r.received_at)}`]}
          badge={<>
            <Badge tone={r.reason === 'unreadable' ? 'warn' : 'info'}>{whereFrom(r)}</Badge>
            {canEdit && <LinkButton size="sm" href="/leasing/leads?add=1">Add as a lead</LinkButton>}
            {canEdit && <Button size="sm" busy={busy} onClick={() => run(() => dismissUnreadable(r.gmail_id))}>Set aside</Button>}
            {canEdit && canSetup && r.reason === 'other' && never &&
              <Button size="sm" variant="ghost" busy={busy} onClick={() => run(() => ignoreSender(r.gmail_id))}>Never list {never}</Button>}
          </>} />
      ); });
  if (bare) return <>{list}</>;
  return (
    <Card aria-label="Emails that didn’t become a lead">
      <CardHead title={`${plural(rows.length, 'email')} that didn’t become a lead`}
        sub="Each is still in the leasing inbox. If it is a renter, add the lead by hand; then set it aside here. Tenants in Rent Manager and the senders Leasing setup lists as not renters are left off." />
      {list}
    </Card>
  );
}
