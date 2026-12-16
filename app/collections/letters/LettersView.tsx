'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useRun, type Res } from '@/lib/useRun';
import { useRmRead } from '@/components/collections/useRmRead';
import { refreshNow, makeLetters, removeSuggested, caseAction } from '@/lib/collections-actions';
import LetterPreview from '@/components/collections/LetterPreview';
import { useReason } from '@/components/collections/useReason';
import { cityOf } from '@/lib/collections';
import { matchesPick, NO_PICK, pickIsEmpty, type Foundation } from '@/lib/property-foundation';
import {
  Alert, Badge, Button, Card, CardHead, DataTable, Empty, Icon, MultiSelect, Pills, PropertyFilter, TabLinks, TextButton, Toolbar,
  usePropertyPick, useSticky, fmtDate, type Column,
} from '@/components/ui';
import BulkEdit from './BulkEdit';

type Kind = 'ntq' | 'reinstatement';
/** Where a letter is still wanted: a NTQ until it goes to the marshal; a reinstatement until the PM sends it. */
const WANTED: Record<Kind, (c: any) => boolean> = {
  ntq: (c) => ['approved', 'issued'].includes(c.stage),
  reinstatement: (c) => c.stage === 'reinstating' && !c.reinstatement_sent_on,
};

/** The letters to print together: tick them, print or download, or open one beside the list. */
type Printed = '' | 'new' | 'printed' | 'remove';
type F = { q: string; pm: string[]; town: string[]; show: Printed };
const START: F = { q: '', pm: [], town: [], show: '' };

export default function LettersView({ rows, kind, foundation, ntqName, reName, canEdit }: {
  rows: any[]; kind: Kind; foundation: Foundation; ntqName: string; reName: string; canEdit: boolean;
}) {
  const failed = useSearchParams().get('failed');
  // useRun says how it went and refreshes; these steps go on only when it worked, so `run` answers yes or no.
  const { run: runIt, busy } = useRun();
  const run = (fn: () => Promise<Res>) => runIt(fn).then((r) => r.ok);
  const reader = useRmRead(() => refreshNow());
  const [showAll, setShowAll] = useSticky('coll.letters.all', false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [view, setView] = useState<any>(null);
  const [bulk, setBulk] = useState<any[] | null>(null);
  const [f, setF] = useSticky<F>('coll.letters.filters', START);
  const [place, setPlace] = usePropertyPick('coll.letters');
  const reason = useReason();
  const name = kind === 'ntq' ? ntqName : reName;
  const sortKey = (c: any) => `${c.property_short ?? ''} ${c.unit ?? ''}`;
  /* The marshal serves by town, so NTQs are listed and printed town by town: each marshal's
     letters print on their own (owner, Nov 2026). The town is read from the letter's address. */
  const marshalOf = (c: any) => String(c.letters?.ntq?.facts?.marshal ?? '').split(',')[0].trim();
  // A letter with no address on file (made before Nov 2026, or by hand) is grouped by its marshal.
  const cityKey = (c: any) => cityOf(c.letters?.ntq?.facts?.address) || (marshalOf(c) ? `Town not on the letter` : 'No town or marshal on the letter');
  const byUnit = (a: any, b: any) => (kind === 'ntq' ? cityKey(a).localeCompare(cityKey(b)) : 0)
    || sortKey(a).localeCompare(sortKey(b), undefined, { numeric: true });

  const pile = useMemo(() => rows.filter((c) => c.letters?.[kind] && (showAll || WANTED[kind](c))).sort(byUnit), [rows, kind, showAll]);
  /* Find a letter (owner, Dec 16 2026): by tenant, unit, property, town or marshal, and by property, PM,
     town, printed or not, or suggested to remove. The property is the one foundation's filter. */
  const words = (c: any) => [c.name, c.unit, c.property_short, c.property_name, c.tenant_display_id, c.manager_name,
    c.letters?.[kind]?.facts?.address, marshalOf(c), c.letters?.[kind]?.facts?.owner].filter(Boolean).join(' ').toLowerCase();
  const pmOf = (c: any) => c.manager_name ?? 'Not set';
  const inPlace = pile.filter((c) => matchesPick(foundation, c.property_id, place));
  const q = f.q.trim().toLowerCase();
  const ready = inPlace.filter((c) => (!q || q.split(/\s+/).every((w) => words(c).includes(w)))
    && (!f.pm.length || f.pm.includes(pmOf(c)))
    && (kind !== 'ntq' || !f.town.length || f.town.includes(cityKey(c)))
    && (f.show === '' || (f.show === 'new' ? !c.letters[kind].printed_at : f.show === 'printed' ? Boolean(c.letters[kind].printed_at) : kind === 'ntq' && Boolean(c.remove))));
  const tally = (xs: string[]) => [...new Set(xs)].sort().map((k) => ({ key: k, label: k, count: xs.filter((x) => x === k).length }));
  const pmItems = tally(inPlace.map(pmOf));
  const townItems = tally(inPlace.map(cityKey));
  const dirty = f.q !== '' || f.pm.length > 0 || f.town.length > 0 || f.show !== '' || !pickIsEmpty(place);
  const suggested = kind === 'ntq' ? inPlace.filter((c) => c.remove) : [];
  const missing = useMemo(() => rows.filter((c) => !c.letters?.[kind] && WANTED[kind](c)).sort(byUnit), [rows, kind]);
  const count = (k: Kind) => rows.filter((c) => c.letters?.[k] && WANTED[k](c)).length;
  const fresh = ready.filter((c) => !c.letters[kind].printed_at);
  const chosen = ready.filter((c) => sel.has(c.id));
  const chosenOut = kind === 'ntq' ? chosen.filter((c) => c.remove) : [];
  const editable = chosen.filter((c) => c.letters?.ntq?.source === 'portal');
  const removeWords = (c: any) => c.remove.kind === 'paid' ? 'Close as paid' : `Hold until ${fmtDate(c.remove.until, { year: false })}`;
  const keep = async (c: any) => {
    const r = await reason.ask('Keep this letter', `Suggested to remove: ${c.remove.reason}. Say why the letter goes to the marshal anyway; it is not suggested again unless the tenant pays or promises again.`, { cta: 'Keep the letter' });
    if (r) await run(() => caseAction(c.id, { a: 'letter_keep', key: c.remove.key }, r.note));
  };
  const url = (ids: string[], dl = false) => `/api/collections/letters?kind=${kind}&ids=${ids.join(',')}${dl ? '&download=1' : ''}`;
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allOn = ready.length > 0 && chosen.length === ready.length;
  const openLetter = (c: any) => (kind === 'ntq' && c.letters[kind].path ? setView(c) : window.open(url([c.id]), '_blank'));

  /* A Made column that says nothing on every row is noise (the visual sweep: a dash on each line):
     it shows only when some letter listed carries the day it was made. */
  const anyMade = ready.some((c) => c.letters[kind].at);
  // The location tells letters apart only when the ones listed span more than one.
  const manyLocations = new Set(missing.map((c) => c.location_name ?? '')).size > 1;

  const cols: Column<any>[] = [
    // The box stays beside the name, however long the name: the name wraps, not the row.
    { key: 'name', label: 'Tenant', render: (c) => <span className="n-row nowrap"><input type="checkbox" checked={sel.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Select ${c.name}`} />
      <span className="n-grow"><Link href={`/collections/cases/${c.id}`}>{c.name}</Link></span></span> },
    { key: 'property_short', label: 'Property' },
    { key: 'unit', label: 'Unit' },
    { key: 'manager_name', label: 'PM', render: (c) => c.manager_name ?? 'Not set' },
    /* Paid, or a dated promise since the NTQ: suggested out of the pile with why, by the review's own
       rules; a person removes it with one click or keeps it (owner, Dec 16 2026). */
    ...(kind === 'ntq' && suggested.length ? [{ key: 'remove', label: 'Suggestion', sortValue: (c: any) => (c.remove ? 0 : 1),
      render: (c: any) => c.remove ? <span className="n-stack tight">
        <span><Badge tone="warn">Suggested to remove</Badge></span>
        <span className="n-sub">{c.remove.reason}</span>
        {canEdit && <span className="n-row">
          <Button size="sm" disabled={busy} onClick={() => run(() => removeSuggested([c.id]))}>{removeWords(c)}</Button>
          <TextButton onClick={() => keep(c)}>Keep</TextButton></span>}
      </span> : null }] : []),
    ...(anyMade ? [{ key: 'made', label: 'Made', sortValue: (c: any) => c.letters[kind].at ?? null,
      render: (c: any) => fmtDate(c.letters[kind].at?.slice(0, 10), { missing: 'Not recorded' }) }] : []),
    { key: 'printed', label: 'Printed here', sortValue: (c) => c.letters[kind].printed_at ?? '', render: (c) => c.letters[kind].printed_at ? fmtDate(c.letters[kind].printed_at.slice(0, 10)) : <Badge tone="info">New</Badge> },
    // A text link sits on the row's line; a ghost button's padding held it lower than the words beside it.
    { key: 'view', label: '', noSort: true, render: (c) => <span className="n-nowrap"><TextButton onClick={() => openLetter(c)} aria-label={`View the letter for ${c.name}`}>View</TextButton></span> },
  ];
  const missCols: Column<any>[] = [
    { key: 'name', label: 'Tenant', render: (c) => <Link href={`/collections/cases/${c.id}`}>{c.name}</Link> },
    { key: 'property_short', label: 'Property' }, { key: 'unit', label: 'Unit' },
    ...(manyLocations ? [{ key: 'location_name', label: 'Location' }] : []),
    { key: 'manager_name', label: 'PM', render: (c) => c.manager_name ?? 'Not set' },
    { key: 'approved_on', label: 'Approved', render: (c) => fmtDate(c.approved_on, { missing: 'Not recorded' }) },
  ];

  return (
    <div className="n-stack loose">
      {/* Letters that could not be opened come back here with why (lib/download-refused fileRefused). */}
      {failed && <Alert tone="stop" title="The letters could not be opened.">{failed}</Alert>}
      <TabLinks label="Letters" current={kind === 'ntq' ? '/collections/letters' : '/collections/letters?kind=reinstatement'} items={[
        { href: '/collections/letters', label: 'NTQ letters', count: count('ntq') },
        { href: '/collections/letters?kind=reinstatement', label: 'Reinstatement letters', count: count('reinstatement') },
      ]} />

      <Card clip>
        <CardHead title="Ready to print" sub={ready.length ? `${ready.length} letter${ready.length === 1 ? '' : 's'}${fresh.length ? `\u00a0· ${fresh.length} not printed here yet` : ''}` : 'Nothing to print.'}
          actions={<>
            <label className="n-check"><input type="checkbox" checked={showAll} onChange={(e) => { setShowAll(e.target.checked); setSel(new Set()); }} /> Include cases past this step</label>
            {fresh.length > 0 && <a className="n-btn sm" href={url(fresh.map((c) => c.id))} target="_blank" rel="noreferrer">Print the {fresh.length} new</a>}
            {chosen.length > 0 && <a className="n-btn sm" href={url(chosen.map((c) => c.id), true)}>Download {chosen.length}</a>}
            {chosen.length > 0 && <a className="n-btn sm primary" href={url(chosen.map((c) => c.id))} target="_blank" rel="noreferrer">Print {chosen.length} selected</a>}
          </>} />
        <Toolbar end={kind === 'ntq' && suggested.length > 0 ? <Pills label="Show" value={f.show} onChange={(k) => setF({ ...f, show: f.show === k ? '' : k })}
          items={[{ key: 'remove' as const, label: 'Suggested to remove', count: suggested.length }]} /> : undefined}>
          <div className="n-search"><Icon name="search" />
            <input className="n-input sm" placeholder="Tenant, unit, property, town or marshal" aria-label="Find a letter" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
          <PropertyFilter size="sm" foundation={foundation} rows={pile.map((c) => c.property_id)} value={place} onChange={setPlace} />
          <MultiSelect label="PM" all="Every PM" noun="PMs" value={f.pm} onChange={(v) => setF({ ...f, pm: v })} items={pmItems} />
          {kind === 'ntq' && <MultiSelect label="Town" all="Every town" noun="towns" value={f.town} onChange={(v) => setF({ ...f, town: v })} items={townItems} />}
          <select className="n-select sm" aria-label="Printed" value={f.show === 'remove' ? '' : f.show} onChange={(e) => setF({ ...f, show: e.target.value as Printed })}>
            <option value="">Printed or not</option><option value="new">Not printed here yet</option><option value="printed">Printed here</option></select>
          {dirty && <Button size="sm" variant="ghost" onClick={() => { setF(START); setPlace(NO_PICK); }}>Clear filters</Button>}
        </Toolbar>
        {ready.length > 0 && <div className="n-toolbar">
          <label className="n-check"><input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(ready.map((c) => c.id)))} /> Select all{ready.length < pile.length ? ' shown' : ''}</label>
          {chosen.length === 0 ? <span className="n-sub">Tick letters to print, download{kind === 'ntq' && canEdit ? ' or change' : ''} them together.</span>
            : <span className="n-row">
              <span className="n-sub">{chosen.length} selected</span>
              {kind === 'ntq' && canEdit && editable.length > 0 && <Button size="sm" onClick={() => setBulk(editable)}>Change {editable.length} letter{editable.length === 1 ? '' : 's'}…</Button>}
              {canEdit && chosenOut.length > 0 && <Button size="sm" busy={busy} onClick={() => run(() => removeSuggested(chosenOut.map((c) => c.id))).then((ok) => ok && setSel(new Set()))}>
                Remove the {chosenOut.length} suggested</Button>}
              <TextButton onClick={() => setSel(new Set())}>Clear</TextButton>
            </span>}</div>}
        <DataTable columns={cols} rows={ready} rowKey={(c) => c.id} stickyKey={`coll.letters.${kind}`} onRowClick={openLetter}
          groupBy={kind === 'ntq' ? cityKey : undefined}
          groupBand={kind === 'ntq' ? (city, rs) => {
            const marshals = [...new Set(rs.map(marshalOf).filter(Boolean))];
            const ids = rs.map((c) => c.id);
            return <span className="n-row between">
              <span><b>{city}</b>{marshals.length ? `\u00a0· ${marshals.join(', ')}` : ''}{'\u00a0· '}{rs.length} letter{rs.length === 1 ? '' : 's'}</span>
              <span className="n-btn-group">
                <a className="n-btn sm" href={url(ids, true)} aria-label={`Download the ${city} letters`}>Download</a>
                <a className="n-btn sm primary" href={url(ids)} target="_blank" rel="noreferrer" aria-label={`Print the ${city} letters`}>Print {rs.length}</a>
              </span>
            </span>;
          } : undefined}
          selected={(c) => sel.has(c.id)} caption="Letters ready to print"
          empty={dirty && pile.length ? <Empty title="No letters match.">Clear the filters to see every letter.</Empty>
            : <Empty title="No letters to print.">{kind === 'ntq' ? 'Each NTQ letter is made when the NTQ is issued.' : 'Reinstatement letters show here once the PM has one to send.'}</Empty>} />
      </Card>

      {bulk && <BulkEdit rows={bulk} onClose={() => { setBulk(null); setSel(new Set()); }} />}
      {reason.dialog}
      {view && <LetterPreview caseId={view.id} name={view.name} letter={view.letters.ntq} canEdit={canEdit} onClose={() => setView(null)} />}

      {missing.length > 0 && <Card clip>
        <CardHead title={kind === 'ntq' ? 'Letter not made yet' : 'Not printed in Rent Manager yet'}
          sub={kind === 'ntq' ? 'The portal makes each NTQ when it is issued. These are waiting to be issued, or their letter could not be made.'
            : `Print “${name}” in Rent Manager for these tenants; they show up above on the next read.`}
          actions={canEdit && (kind === 'ntq'
            ? missing.some((c) => c.issued_on) && <Button size="sm" variant="primary" busy={busy} onClick={() => run(() => makeLetters(missing.filter((c) => c.issued_on).map((c) => c.id)))}>Make the letters</Button>
            : <Button size="sm" busy={reader.reading} onClick={reader.read}>Read Rent Manager now</Button>)} />
        {reader.alert && <div className="n-card-body">{reader.alert}</div>}
        <DataTable columns={missCols} rows={missing} rowKey={(c) => c.id} rowHref={(c) => `/collections/cases/${c.id}`} stickyKey={`coll.letters.missing.${kind}`} caption="Letters not made yet" />
      </Card>}
    </div>
  );
}
