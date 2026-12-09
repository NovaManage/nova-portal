'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Alert } from '@/components/ui';
import { postPurchaseNow } from '@/lib/inventory-billing-actions';

/** Sends one purchase to Rent Manager now: its purchase order and the vendor bill tied to it. */
export default function PostPurchase({ purchaseId, again }: { purchaseId: string; again: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ tone: 'info' | 'stop'; text: string } | null>(null);
  return (
    <>
      {said && <Alert tone={said.tone} slim title={said.text} />}
      <Button busy={busy} onClick={async () => {
        setBusy(true); setSaid(null);
        const r = await postPurchaseNow(purchaseId);
        setBusy(false);
        setSaid(r.ok ? { tone: 'info', text: r.message } : { tone: 'stop', text: r.error });
        router.refresh();
      }}>{again ? 'Post the rest to Rent Manager' : 'Post to Rent Manager'}</Button>
    </>
  );
}
