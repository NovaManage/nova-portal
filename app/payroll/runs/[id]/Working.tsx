'use client';

import { useState } from 'react';
import type { Step, Col } from '@/lib/payroll-trace';
import { Hidden, WithHidden } from '@/components/Hidden';
import { Button, DataTable, Icon, type Column, fmtMoney } from '@/components/ui';

const cell = (v: any, kind: Col['kind']) => {
  if (v === null || v === undefined || v === '') return '—';
  if (kind === 'money') return fmtMoney(Number(v));
  if (kind === 'hours') return Number(v).toLocaleString('en-US', { maximumFractionDigits: 4 });
  if (kind === 'num') return Number(v).toLocaleString('en-US', { maximumFractionDigits: 4 });
  return String(v);
};

/**
 * The calculation, one step at a time.
 *
 * Steps open one at a time so the page stays readable however much is in it,
 * and each carries the rule in words above the numbers it produced — the point
 * being that someone can follow a figure on a bill back to the row in the file
 * it came from without anybody explaining it to them.
 */
export default function Working({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState<string | null>(steps[0]?.key ?? null);
  const [all, setAll] = useState(false);

  if (!steps?.length) {
    return <div className="n-card"><div className="n-empty">Nothing to show until the files are in.</div></div>;
  }

  return (
    <>
      <div className="n-card">
        <header className="n-card-head">
          <h2>How this run was worked out</h2>
          <Button size="sm" onClick={() => { setAll((v) => !v); setOpen(null); }}>
            {all ? 'One at a time' : 'Open everything'}
          </Button>
        </header>
        <div className="n-card-body">
          <p className="n-sub n-measure n-m0">
            Every figure on a bill is a rule applied to a row in a file. These are the rules in
            the order they were applied, each with what it actually produced this time, so a
            number on the export can be followed all the way back to the row it came from.
          </p>
        </div>
      </div>

      {steps.map((s, i) => {
        const isOpen = all || open === s.key;
        return (
          <div className="n-card" key={s.key}>
            <header className="n-card-head toggle"
              onClick={() => { setAll(false); setOpen(isOpen ? null : s.key); }}>
              <h2>
                <span className="n-tabular n-sub">{i + 1}</span>{' '}
                {s.title}
              </h2>
              <div className="n-row">
                {s.total && (
                  <span className="n-tabular n-small">
                    {s.total.label} {s.total.hidden || s.total.value == null ? <Hidden />
                      : s.total.label.toLowerCase().includes('hour')
                      ? s.total.value.toLocaleString('en-US', { maximumFractionDigits: 4 })
                      : fmtMoney(s.total.value)}
                  </span>
                )}
                <span className="n-badge">{s.rows.length}</span>
                <Button variant="ghost" size="sm" aria-expanded={isOpen}
                  aria-label={`${isOpen ? 'Close' : 'Open'} step ${i + 1}, ${s.title}`}><Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={16} /></Button>
              </div>
            </header>

            {isOpen && (
              <>
                <div className="n-card-body n-stack tight">
                  <p className="n-sub n-measure n-m0"><WithHidden text={s.what} /></p>
                  {s.formula && <p className="n-formula">{s.formula}</p>}
                </div>
                {s.rows.length > 0 && (
                  <DataTable<any> compact stickyKey={`payroll.run.working.${s.key}`} caption={s.title}
                    rows={s.rows.map((r, ri) => ({ ...r, __ri: ri }))} rowKey={(r) => String(r.__ri)}
                    attention={(r) => !!r.problem}
                    columns={s.columns.map((c, ci): Column<any> => ({
                      key: c.key, label: c.label,
                      kind: c.kind === 'money' ? 'money' : c.kind === 'num' || c.kind === 'hours' ? 'num' : 'text',
                      sortValue: c.hidden ? () => null : (r) => {
                        const v = r[c.key];
                        return c.kind && c.kind !== 'text' && v != null && v !== '' ? Number(v) : v;
                      },
                      render: (r) => (
                        <span className={c.kind && c.kind !== 'text' ? 'n-nowrap' : undefined}
                          title={ci === 0 && r.problem ? r.problem : undefined}>
                          {c.hidden ? <Hidden /> : cell(r[c.key], c.kind)}
                        </span>
                      ),
                    }))} />
                )}
                {s.note && (
                  <div className="n-card-body">
                    <p className="n-footnote n-m0"><WithHidden text={s.note} /></p>
                  </div>
                )}
                {s.rows.length === 0 && <div className="n-empty">Nothing at this step.</div>}
              </>
            )}
          </div>
        );
      })}
    </>
  );
}
