'use client';

import { useState } from 'react';
import { monthLabel } from '@/lib/format';
import { Alert, DataTable, Money, fmtMoney } from '@/components/ui';
import { previewWriteOff, type WriteOffPreview } from '@/lib/actions';

/**
 * The review step for anything that writes off a policy's schedule.
 *
 * Cancelling and rewriting both post entries to the ledger. The form is filled in
 * first; "Review" asks the server what would be posted, using the same planner the
 * real action uses, and shows it month by month. Only then does the commit button
 * appear, naming the amount it will write off. Changing any field sends the person
 * back to review, so what they confirm is what they saw.
 */
export function useWriteOffReview(policyId: string, kind: 'cancel' | 'rewrite') {
  const [preview, setPreview] = useState<WriteOffPreview | null>(null);
  const [checking, setChecking] = useState(false);

  const review = async (form: HTMLFormElement) => {
    setChecking(true);
    try { setPreview(await previewWriteOff(policyId, new FormData(form), kind)); }
    finally { setChecking(false); }
  };
  const reset = () => setPreview(null);
  return { preview, checking, review, reset, ready: !!preview && preview.ok };
}

export default function WriteOffTable({ preview, refundLabel }: {
  preview: WriteOffPreview | null; refundLabel: string;
}) {
  if (!preview) return null;
  if (preview.ok === false) {
    return <Alert tone="stop" title="This can't be written off as entered.">{(preview as { error: string }).error}</Alert>;
  }
  return (
    <section className="n-stack tight" aria-live="polite" aria-labelledby="wo-title">
      <div className="n-section-title">
        <h3 id="wo-title" className="n-h3">What will be posted</h3>
        <span className="n-sub">{preview.entries} accrual {preview.entries === 1 ? 'entry' : 'entries'}</span>
      </div>
      <DataTable rows={preview.months} rowKey={(m) => m.month} caption="What will be written off, by month" compact cards={false}
        defaultSort={null} totalsLabel={() => 'Total written off'}
        columns={[
          { key: 'month', label: 'Month', render: (m) => monthLabel(m.month) },
          { key: 'amount', label: 'Written off', kind: 'money', total: fmtMoney(0 - preview.writtenOff) },
        ]} />
      <div className="n-pair"><span>{refundLabel}</span><Money value={preview.expectedRefund} /></div>
    </section>
  );
}
