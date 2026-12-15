'use client';

import { useState } from 'react';
import { importSheetTab, sheetTabs, type TabResult } from '@/lib/leasing-sheet';
import { Alert, Button, Card, CardBody, CardHead, Field, plural } from '@/components/ui';
import { plainError } from '@/lib/plain-error';

type Choice = { id: string; name: string };
type Tab = { title: string; rows: number; property: string; on: boolean; result?: TabResult };

/** The property a tab is most likely for: the property whose name starts with the tab's first word. */
function guess(tab: string, properties: Choice[]): string {
  const w = tab.toLowerCase().replace(/\(inactive\)|\b20\d\d\b/g, '').trim().split(/\s+/)[0];
  if (!w || w.length < 3) return '';
  return properties.find((p) => p.name.toLowerCase().startsWith(w))?.id ?? '';
}

/**
 * Bring in the old Zillow inquiries sheet, once: paste its link, choose each tab's property (or leave a
 * tab out), and each tab is read in turn. Importing a tab again adds only its new rows.
 */
export default function SheetImport({ properties }: { properties: Choice[] }) {
  const [link, setLink] = useState('');
  const [sheet, setSheet] = useState<{ id: string; title: string } | null>(null);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const look = async () => {
    setBusy(true); setError(null);
    const r = await sheetTabs(link);
    setBusy(false);
    if ('error' in r) { setError(plainError(r.error)); return; }
    setSheet({ id: r.id, title: r.title });
    setTabs(r.tabs.map((t) => ({ ...t, property: guess(t.title, properties), on: !/^sheet\d*$/i.test(t.title) })));
  };
  const go = async () => {
    setBusy(true); setError(null);
    const next = [...tabs];
    for (let i = 0; i < next.length; i++) {
      if (!next[i].on) continue;
      const r = await importSheetTab({ id: sheet!.id, tab: next[i].title, property_id: next[i].property || null });
      next[i] = { ...next[i], result: r };
      setTabs([...next]);
      if ('error' in r && /refused|Not signed|permission/i.test(r.error)) break;
    }
    setBusy(false);
  };
  const line = (r: TabResult) => ('error' in r ? plainError(r.error)
    : [`${plural(r.added, 'lead')} added`, r.already ? `${r.already} already in` : '', r.matched ? `${r.matched} already leads from the inbox` : '',
      r.duplicate ? `${r.duplicate} marked duplicate` : '', r.noDate ? `${r.noDate} with no date` : ''].filter(Boolean).join(' · '));

  return (
    <Card className="n-span">
      <CardHead title="The old inquiries sheet" sub="Bring its history in once, so the reports start with real numbers. Read as you, with your access to the sheet; nothing is written to it." />
      <CardBody>
        <div className="n-stack loose">
          {error && <Alert tone="stop" title={error} />}
          {!sheet ? (
            <div className="n-inline-form">
              <input className="n-input" aria-label="The sheet’s link" placeholder="The sheet’s link" value={link} onChange={(e) => setLink(e.target.value)} />
              <Button busy={busy} disabled={!link.trim()} onClick={look}>Look at the sheet</Button>
            </div>
          ) : <>
            <p className="n-sub">{sheet.title}: choose each tab’s property, or leave it out. A row older than 45 days that the sheet left open comes in closed, so it doesn’t wait on Today.</p>
            <ul className="n-list">
              {tabs.map((t, i) => (
                <li key={t.title}>
                  <div className="n-stack tight">
                    <label className="n-check"><input type="checkbox" checked={t.on} disabled={busy}
                      onChange={(e) => setTabs(tabs.map((x, k) => (k === i ? { ...x, on: e.target.checked } : x)))} /> <span className="n-strong">{t.title}</span>
                      <span className="n-sub">&nbsp;· up to {t.rows.toLocaleString('en-US')} rows</span></label>
                    {t.on && <Field label="Property" htmlFor={`tab-${i}`}>
                      <select id={`tab-${i}`} className="n-select" value={t.property} disabled={busy}
                        onChange={(e) => setTabs(tabs.map((x, k) => (k === i ? { ...x, property: e.target.value } : x)))}>
                        <option value="">No property (one the portal doesn’t manage)</option>
                        {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </Field>}
                    {t.result && <span className={t.result.ok ? 'n-sub' : 'n-strong'}>{line(t.result)}</span>}
                  </div>
                </li>
              ))}
            </ul>
            <div className="n-row">
              <Button variant="primary" busy={busy} disabled={!tabs.some((t) => t.on)} onClick={go}>Bring in {plural(tabs.filter((t) => t.on).length, 'tab')}</Button>
              <Button variant="ghost" disabled={busy} onClick={() => { setSheet(null); setTabs([]); }}>Another sheet</Button>
            </div>
          </>}
        </div>
      </CardBody>
    </Card>
  );
}
