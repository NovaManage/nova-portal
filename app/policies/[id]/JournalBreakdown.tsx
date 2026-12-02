'use client';
import { Badge, Band, Button, DataTable, fmtMoney } from '@/components/ui';

import { useMemo, useState } from 'react';
import { monthLabel } from '@/lib/format';
import { useToast } from '@/components/Toast';

type Entry = {
  period_month: string;
  category: 'premium' | 'finance_charge';
  source: string;
  amount: number;
  property: string;
  gl_account: string | null;
  memo: string | null;
};

/**
 * What to key into Rent Manager: one line per month, per property, per account.
 * Grouped by month because that is how the entries get posted.
 */
export default function JournalBreakdown({ entries, projected }: {
  entries: Entry[]; projected: boolean;
}) {
  const toast = useToast();
  const [open, setOpen] = useState<string | null>(null);

  const months = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of entries) {
      if (!m.has(e.period_month)) m.set(e.period_month, []);
      m.get(e.period_month)!.push(e);
    }
    return [...m.entries()].sort();
  }, [entries]);

  const grandTotal = entries.reduce((s, e) => s + e.amount, 0);

  function copyAll() {
    const header = 'Month\tProperty\tAccount\tCategory\tAmount\tMemo';
    const lines = entries.map((e) => [
      e.period_month, e.property, e.gl_account ?? '', e.category,
      e.amount.toFixed(2), e.memo ?? '',
    ].join('\t'));
    navigator.clipboard.writeText([header, ...lines].join('\n'))
      .then(() => toast(`${entries.length} journal lines copied — paste into a sheet.`))
      .catch(() => toast('Could not copy to the clipboard.', false));
  }

  if (!entries.length) return null;

  /* One row per month with its premium, finance charge and lines; zero shows as $0.00. */
  const monthRows = months.map(([month, rows]) => {
    const premium = rows.filter((r) => r.category === 'premium').reduce((t, r) => t + r.amount, 0);
    const finance = rows.filter((r) => r.category === 'finance_charge').reduce((t, r) => t + r.amount, 0);
    return { month, rows, premium, finance, total: premium + finance, memo: rows.find((r) => r.memo)?.memo ?? null };
  });
  const opened = monthRows.find((m) => m.month === open) ?? null;
  const sentence = (v: string) => v.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

  return (
    <div className="n-card">
      <div className="n-card-head">
        <div>
          <h2>Journal entries</h2>
          {projected && (
            <div className="n-label n-strong">
              Projected — not posted until this policy goes live
            </div>
          )}
        </div>
        <div className="n-row">
          <span className="n-tabular" >
            {fmtMoney(grandTotal)} over {months.length} months
          </span>
          <Button size="sm" onClick={copyAll}>Copy all lines</Button>
        </div>
      </div>

      <DataTable rows={monthRows} rowKey={(m) => m.month} stickyKey="ins.policy.journal" caption="Journal entries by month"
        onRowClick={(m) => setOpen(open === m.month ? null : m.month)} selected={(m) => m.month === open}
        defaultSort={null} totalsLabel={() => `${months.length} months`}
        columns={[
          { key: 'month', label: 'Month', render: (m) => (<>{monthLabel(m.month)}{m.memo && <div><Badge tone="warn">Adjusted</Badge></div>}</>) },
          { key: 'premium', label: 'Premium', kind: 'money', total: 'sum' },
          { key: 'finance', label: 'Finance charge', kind: 'money', total: 'sum' },
          { key: 'total', label: 'Total', kind: 'money', total: 'sum' },
          { key: 'lines', label: 'Lines', noSort: true, render: (m) => (
            <Button size="sm" aria-expanded={open === m.month} onClick={() => setOpen(open === m.month ? null : m.month)}>
              {open === m.month ? 'Hide the lines' : `${m.rows.length} ${m.rows.length === 1 ? 'line' : 'lines'}`}
            </Button>) },
        ]} />
      {opened && (
        <div aria-live="polite">
          <Band>{monthLabel(opened.month)}: every line</Band>
          <DataTable rows={opened.rows.map((r, i) => ({ ...r, i }))} rowKey={(r) => String(r.i)} caption={`Journal lines, ${monthLabel(opened.month)}`}
            stickyKey="ins.policy.journal-lines"
            columns={[
              { key: 'property', label: 'Property' },
              { key: 'gl_account', label: 'Account', render: (r) => (r.gl_account
                ? <span className="n-mono">{r.gl_account}</span> : <span className="n-strong">Set on Setup</span>) },
              { key: 'category', label: 'Category', render: (r) => (<span className="n-row tight">
                <Badge tone={r.category === 'premium' ? 'info' : 'neutral'}>{sentence(r.category)}</Badge>
                {r.source !== 'schedule' && <Badge tone="warn">{sentence(r.source)}</Badge>}</span>) },
              { key: 'amount', label: 'Amount', kind: 'money', total: 'sum' },
            ]} totalsLabel={() => 'Total'} />
          {opened.memo && <div className="n-card-body n-footnote"><strong>Memo:</strong> {opened.memo}</div>}
        </div>
      )}

      <div className="n-card-body n-footnote">
        Open a month to see the per-property lines. “Copy all lines” puts every line on the
        clipboard as tab-separated text, ready to paste into a sheet.
      </div>
    </div>
  );
}
