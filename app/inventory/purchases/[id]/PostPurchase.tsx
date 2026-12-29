'use client';

import { useState } from 'react';
import { Button, Alert, Confirm } from '@/components/ui';
import { postPurchaseNow } from '@/lib/inventory-billing-actions';

/**
 * Sends one purchase to Rent Manager now: its purchase order and the vendor bill tied to it. While the purchase
 * can still be edited or deleted, a confirm says first that posting ends that (owner, Dec 29 2026).
 */
export default function PostPurchase({ purchaseId, again, editable }: { purchaseId: string; again: boolean; editable: boolean }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<{ tone: 'info' | 'stop'; text: string } | null>(null);
  const post = async () => {
    setBusy(true); setSaid(null);
    const r = await postPurchaseNow(purchaseId);
    setBusy(false); setAsking(false);
    setSaid(r.ok ? { tone: 'info', text: r.message } : { tone: 'stop', text: r.error });
  };
  return (
    <>
      {said && <Alert tone={said.tone} slim title={said.text} />}
      <Button busy={busy && !asking} onClick={() => (editable ? setAsking(true) : post())}>{again ? 'Post the rest to Rent Manager' : 'Post to Rent Manager'}</Button>
      {asking && <Confirm title="Post it to Rent Manager?" confirmLabel="Post it" busy={busy} onClose={() => setAsking(false)} onConfirm={post}>
        Once it is in Rent Manager, it can’t be edited or deleted here: any change is made in Rent Manager. Check its lines, quantities and
        items first.
      </Confirm>}
    </>
  );
}
