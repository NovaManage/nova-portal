'use client';

import { useMemo, useState } from 'react';
import { WithHidden } from '@/components/Hidden';
import {
  Badge, Button, Card, DataTable, Drawer, DL, Empty, Icon, PageHead, Seg, Toolbar, fmtDateTime, fmtInt, plural, useSticky,
  type Column,
} from '@/components/ui';
import { isSignInOnly } from '@/lib/change-log';

type Row = {
  id: string; changed_at: string; table_name: string; record_id: string; label?: string | null; section?: string;
  operation: string; changed_by: string | null; changed_by_name: string | null;
  changed_by_email: string | null; field_count: number; record_count: number;
  fields: string[] | null;
  detail: { field: string | null; old: string | null; new: string | null }[];
};

const RANGES = [
  { key: '7', label: '7 days' },
  { key: '30', label: '30 days' },
  { key: '90', label: '3 months' },
  { key: '365', label: 'A year' },
] as const;
type Range = (typeof RANGES)[number]['key'];

const OP: Record<string, { word: string; tone: 'ok' | 'stop' | 'info' }> = {
  INSERT: { word: 'Created', tone: 'ok' }, UPDATE: { word: 'Changed', tone: 'info' }, DELETE: { word: 'Deleted', tone: 'stop' },
};

/** "accrual_entries" → "Accrual entries": the database's names, said as words. */
const words = (s: string | null | undefined) => {
  const t = String(s ?? '').replace(/_/g, ' ').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '—';
};
/* A row with nobody signed in behind it was written by the portal itself (a sign-in time) or by
   the first import of the old sheet. It was labelled "Import", which was wrong for the sign-in
   times that fill most of the log, so it says "Automatic" and the footnote explains both. */
const AUTO = 'Automatic';
/* The database hands timestamps over as raw ISO text ("2026-11-17T02:48:04.05+00:00"); a
   before/after value that is one is said as a New York date and time like everywhere else.
   Postgres's own text form ("2026-11-17 02:48:04+00") is read the same way. */
const ISO_TIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}(?::?\d{2})?)$/;
const said = (v: string) => {
  const m = ISO_TIME.exec(v);
  if (!m) return v;
  const zone = m[3] === 'Z' ? 'Z' : m[3].length === 3 ? `${m[3]}:00` : m[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  return fmtDateTime(`${m[1]}T${m[2]}${zone}`);
};
const who = (r: Row) => r.changed_by_name ?? AUTO;
const PAGE = 200;

/**
 * Every change the database recorded, newest first, on the list template: filters for the
 * period, the table, who and what kind of change, all remembered for the session; a row opens
 * its before-and-after in a panel beside the list.
 */
export default function ChangeLogView({ rows: all, sections = [] }: {
  rows: Row[]; capped?: boolean; sections?: { key: string; label: string }[];
}) {
  // Sign-in times are left out unless asked for: they record no edit and crowd out the ones that do.
  const [signIns, setSignIns] = useSticky('changelog.signins', false);
  const signInCount = useMemo(() => all.filter(isSignInOnly).length, [all]);
  const rows = useMemo(() => (signIns ? all : all.filter((r) => !isSignInOnly(r))), [all, signIns]);
  const [range, setRange] = useSticky<Range>('changelog.range', '30');
  const [section, setSection] = useSticky('changelog.section', '');
  const [table, setTable] = useSticky('changelog.table', '');
  const [person, setPerson] = useSticky('changelog.who', '');
  const [op, setOp] = useSticky('changelog.op', '');
  const [q, setQ] = useSticky('changelog.q', '');
  const [open, setOpen] = useState<Row | null>(null);

  const options = useMemo(() => ({
    tables: [...new Set(rows.filter((r) => !section || r.section === section).map((r) => r.table_name))].sort(),
    people: [...new Set(rows.map(who))].sort(),
  }), [rows, section]);

  const filtered = useMemo(() => {
    const cutoff = Date.now() - Number(range) * 86400000;
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (new Date(r.changed_at).getTime() < cutoff) return false;
      if (section && r.section !== section) return false;
      if (table && r.table_name !== table) return false;
      if (op && r.operation !== op) return false;
      if (person && who(r) !== person) return false;
      if (!needle) return true;
      // What the screen says ("Automatic", New York times) is searchable as well as the raw values.
      return [r.table_name, words(r.table_name), r.label, who(r), ...(r.fields ?? []),
        ...(r.detail ?? []).flatMap((d) => [d.old, d.new, d.old && said(d.old), d.new && said(d.new)])]
        .filter(Boolean).join(' ').toLowerCase().includes(needle);
    });
  }, [rows, range, section, table, person, op, q]);

  const anyFilter = section || table || person || op || q;
  const clear = () => { setSection(''); setTable(''); setPerson(''); setOp(''); setQ(''); };
  const sectionLabel = (k?: string) => sections.find((s) => s.key === k)?.label ?? '';
  // "the last 30 days", "the last year" (the button says "A year"; the title said "the last a year").
  const period = `the last ${range === '365' ? 'year' : RANGES.find((r) => r.key === range)?.label.toLowerCase() ?? ''}`;

  const columns: Column<Row>[] = [
    { key: 'changed_at', label: 'When', kind: 'date', render: (r) => <span className="n-nowrap">{fmtDateTime(r.changed_at)}</span> },
    { key: 'who', label: 'Who', sortValue: who, render: (r) => r.changed_by_name
      ? <span title={r.changed_by_email ?? undefined}>{r.changed_by_name}</span> : <span className="n-muted">{AUTO}</span> },
    { key: 'table_name', label: 'What', sortValue: (r) => words(r.table_name),
      render: (r) => {
        // The section under the table's name, once the person sees more than one.
        const sub = [sections.length > 1 ? sectionLabel(r.section) : '', r.label].filter(Boolean).join(' · ');
        return <>{words(r.table_name)}{sub && <span className="n-sub">{sub}</span>}</>;
      } },
    { key: 'operation', label: 'Change', sortValue: (r) => OP[r.operation]?.word ?? r.operation,
      render: (r) => <Badge tone={OP[r.operation]?.tone ?? 'neutral'}>{OP[r.operation]?.word ?? r.operation}</Badge> },
    { key: 'fields', label: 'Fields', sortValue: (r) => (r.operation === 'UPDATE' ? (r.fields?.length ?? 0) : r.record_count),
      render: (r) => r.operation === 'UPDATE'
        ? <>{(r.fields ?? []).slice(0, 3).map(words).join(', ') || '—'}{(r.fields?.length ?? 0) > 3 && <span className="n-muted"> and {(r.fields?.length ?? 0) - 3} more</span>}</>
        : <>{plural(r.record_count, 'record')}{r.record_count > 25 && <span className="n-muted"> (first 25 shown)</span>}</> },
  ];

  return (
    <>
      <PageHead title={`${plural(filtered.length, 'change')} in ${period}`}
        lede="Who changed what, and what it was before. Open a row to see each field before and after." />
      <Card>
        <Toolbar end={<>
          {/* The title already counts what shows; "of" only says something once a filter narrows it. */}
          {anyFilter && <>
            <span className="n-sub n-tabular">{fmtInt(filtered.length)} of {fmtInt(rows.length)}</span>
            <Button size="sm" variant="ghost" onClick={clear}>Clear filters</Button>
          </>}
        </>}>
          <div className="n-search">
            <Icon name="search" />
            <input className="n-input" type="search" value={q} onChange={(e) => { setQ(e.target.value); }}
              placeholder="Field name, old or new value" aria-label="Search the changes" />
          </div>
          <Seg label="Period" value={range} onChange={(k) => { setRange(k); }} items={RANGES.map((r) => ({ key: r.key, label: r.label }))} />
          {/* Only the sections this person may see; one section needs no choice. */}
          {sections.length > 1 && (
            <select className="n-select" value={section} onChange={(e) => { setSection(e.target.value); setTable(''); }} aria-label="Section">
              <option value="">Every section</option>
              {sections.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          )}
          <select className="n-select" value={table} onChange={(e) => { setTable(e.target.value); }} aria-label="Table">
            <option value="">Every table</option>
            {options.tables.map((t) => <option key={t} value={t}>{words(t)}</option>)}
          </select>
          <select className="n-select" value={person} onChange={(e) => { setPerson(e.target.value); }} aria-label="Who">
            <option value="">Anyone</option>
            {options.people.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <select className="n-select" value={op} onChange={(e) => { setOp(e.target.value); }} aria-label="Kind of change">
            <option value="">Any change</option>
            <option value="INSERT">Created</option>
            <option value="UPDATE">Changed</option>
            <option value="DELETE">Deleted</option>
          </select>
          <label className="n-check">
            <input type="checkbox" checked={signIns} onChange={(e) => setSignIns(e.target.checked)} />
            Show sign-in times{signInCount ? ` (${fmtInt(signInCount)})` : ''}
          </label>
        </Toolbar>
        {/* Sorting covers the whole filtered list; the table shows the first 200 of that order.
            Keyed on the filters so a new filter starts again from the first 200. */}
        <DataTable key={[range, section, table, person, op, q].join('|')} pageSize={PAGE}
          columns={columns} rows={filtered} rowKey={(r) => r.id} stickyKey="changelog" caption="Changes"
          onRowClick={(r: Row) => setOpen(r)} selected={(r) => r.id === open?.id}
          empty={<Empty title={rows.length ? 'Nothing matches those filters' : 'No changes recorded yet'}
            action={anyFilter ? <Button size="sm" onClick={clear}>Clear filters</Button> : undefined}>
            {rows.length ? `Try a longer period than ${period}, or clear the filters.` : undefined}</Empty>} />
      </Card>

      {open && (
        <Drawer title={`${OP[open.operation]?.word ?? 'Changed'}: ${words(open.table_name)}`}
          context={`${fmtDateTime(open.changed_at)}\u00a0· ${who(open)}`} onClose={() => setOpen(null)}
          footer={<Button onClick={() => setOpen(null)}>Close</Button>}>
          <div className="n-stack">
            <DL items={[
              open.label ? { label: 'Record', value: open.label } : null,
              { label: 'By', value: open.changed_by_name ? <>{open.changed_by_name}{open.changed_by_email && <span className="n-sub">&nbsp;· {open.changed_by_email}</span>}</> : 'Automatic: written by the portal or an import, not by a person' },
              open.operation !== 'UPDATE' ? { label: 'Records', value: `${open.record_count}${open.record_count > 25 ? ' (first 25 shown)' : ''}` } : null,
            ]} />
            <DataTable cards={false} compact caption="Before and after" rowKey={(d: any) => String(d.i)}
              rows={(open.detail ?? []).map((d, i) => ({ ...d, i }))}
              columns={[
                { key: 'field', label: 'Field', render: (d: any) => words(d.field) },
                { key: 'old', label: 'Before', render: (d: any) => d.old != null
                  ? <span className="n-muted n-break"><WithHidden text={said(d.old)} /></span> : <span className="n-muted">{open.operation === 'INSERT' ? 'Nothing' : '—'}</span> },
                { key: 'new', label: 'After', render: (d: any) => d.new != null
                  ? <span className="n-break"><WithHidden text={said(d.new)} /></span> : <span className="n-muted">{open.operation === 'DELETE' ? 'Deleted' : '—'}</span> },
              ]}
              empty={<Empty title="No field detail recorded" />} />
          </div>
        </Drawer>
      )}
    </>
  );
}
