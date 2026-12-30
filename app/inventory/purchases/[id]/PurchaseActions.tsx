'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, Confirm, LinkButton, TextButton } from '@/components/ui';
import { deletePurchase } from '@/lib/inventory-actions';
import { checkPostingNow } from '@/lib/inventory-billing-actions';
import { plainError } from '@/lib/plain-error';

/**
 * A saved purchase's own actions (owner, Dec 29 2026): delete it while nothing from it has gone anywhere
 * (`lock` says why not); edit it also once it is in Rent Manager, until its bill is paid (`editLock`, Dec 30
 * 2026); and look in Rent Manager for a posting whose answer was lost.
 */
export default function PurchaseActions({ purchaseId, lock, editLock, canEdit, lost }: {
  /** Why it can't be deleted; why it can't be edited (once in Rent Manager, an edit goes there too until the bill is paid). */
  purchaseId: string; lock: string | null; editLock: string | null; canEdit: boolean;
  /** Postings whose answer was lost, to look for in Rent Manager (needs the posting permission). */
  lost: { id: string; label: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<{ tone: 'info' | 'stop'; text: string } | null>(null);
  const look = async (id: string) => {
    setBusy(id); setSaid(null);
    const r = await checkPostingNow(id);
    setBusy(null);
    setSaid(r.ok ? { tone: 'info', text: r.found ? 'Found in Rent Manager and kept.' : 'Not in Rent Manager. It can be posted again, edited or deleted.' }
      : { tone: 'stop', text: plainError(r.error) });
    router.refresh();
  };
  return (
    <div className="n-stack">
      {said && <Alert tone={said.tone} slim title={said.text} />}
      {lost.map((p) => <Button key={p.id} size="sm" busy={busy === p.id} onClick={() => look(p.id)}>Look for the {p.label.toLowerCase()} in Rent Manager</Button>)}
      {canEdit && (lock && editLock ? <p className="n-muted">It can’t be edited or deleted: {editLock}</p> : (
        <>
          <div className="n-row">
            {!editLock && <LinkButton href={`/inventory/purchases/${purchaseId}/edit`}>Edit</LinkButton>}
            {!lock && <TextButton onClick={() => setAsking(true)}>Delete</TextButton>}
          </div>
          {lock && !editLock && <p className="n-muted">It can’t be deleted: {lock}</p>}
          {editLock && !lock && <p className="n-muted">It can’t be edited: {editLock}</p>}
        </>
      ))}
      {asking && <Confirm danger title="Delete this purchase?" confirmLabel="Delete it" busy={busy === 'delete'} onClose={() => setAsking(false)}
        onConfirm={async () => {
          setBusy('delete');
          const r = await deletePurchase(purchaseId);
          setBusy(null); setAsking(false);
          if (!r.ok) { setSaid({ tone: 'stop', text: plainError(r.error) }); router.refresh(); return; }
          router.push('/inventory/purchases');
        }}>
        Its lines, its appliances and its document are deleted. Nothing from it is in Rent Manager, so nothing changes there.
      </Confirm>}
    </div>
  );
}
