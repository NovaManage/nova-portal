'use client';

import { DataTable, Disclosure, fmtMoney } from '@/components/ui';
import type { Basis } from '@/lib/renewal-estimate';

/**
 * How the renewals still to be recorded are estimated (owner, Nov 27 2026: "it should be outlined
 * the calculation"). Each group of recent renewals an estimate drew on, with what it paid before and
 * after; every estimate's own working is on its line when a month is opened.
 */
export default function RenewalBasis({ bases, count }: { bases: Basis[]; count: number }) {
  if (!count) return null;
  return (
    <Disclosure summary={`How the ${count} renewal${count === 1 ? ' is' : 's are'} estimated`}>
      <div className="n-stack tight">
        <p className="n-sub n-m0">
          Each renewal not yet recorded is last year’s premium moved by how premiums moved on the policies renewed in the
          last twelve months: the same kind of policy on properties of a similar size (1–19, 20–59, 60 or more units)
          when there are at least three of those, else the same kind of policy, else every renewal. The change is what
          the group pays now over what it paid before. The cash then follows the expiring policy’s own terms: paid in
          full on the expiry date; financed or carrier installments on last year’s schedule moved on a term and scaled
          to the estimate; escrowed, nothing (the servicer pays). Open a month above to see each estimate worked out.
        </p>
        <DataTable caption="The renewals the estimates are based on" rows={bases} rowKey={(b) => b.label} defaultSort={null}
          columns={[
            { key: 'label', label: 'Group', noSort: true },
            { key: 'n', label: 'Renewals', kind: 'num', noSort: true, render: (b) => String(b.n) },
            { key: 'beforeCents', label: 'Paid before', kind: 'money', noSort: true, render: (b) => fmtMoney(b.beforeCents / 100) },
            { key: 'afterCents', label: 'Pay now', kind: 'money', noSort: true, render: (b) => fmtMoney(b.afterCents / 100) },
            { key: 'pct', label: 'Change', kind: 'num', noSort: true,
              render: (b) => (b.n ? `${b.pct >= 0 ? '+' : '−'}${Math.abs(b.pct * 100).toFixed(1)}%` : 'none') },
          ]} />
      </div>
    </Disclosure>
  );
}
