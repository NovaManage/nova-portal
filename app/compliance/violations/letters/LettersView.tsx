'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/client';
import { useRun } from '@/lib/useRun';
import type { InboxDoc } from '@/lib/compliance-violations-data';
import { discardLetter, letterLink, moveLetter, readLetter, setAsideLetter, startLetters, type CopyOf } from '@/lib/compliance-violations-actions';
import { docTypeLabel, setAsideType, KIND_SHORT, SEP, type Kind, type LetterDoc } from '@/lib/compliance-violations-core';
import {
  Alert, Badge, Button, Card, CardBody, CardHead, Confirm, Dialog, Empty, Field, FileDrop, Footnote, LinkButton, Page, PageHead,
  fmtDateTime, plural,
} from '@/components/ui';

type Progress = { name: string; state: 'uploading' | 'reading' | 'done' | 'copy' | 'failed'; note?: string; copy?: CopyOf };
const STATE = {
  uploading: { label: 'Uploading', tone: 'info' }, reading: { label: 'Reading', tone: 'info' }, done: { label: 'Done', tone: 'ok' },
  copy: { label: 'Uploaded before', tone: 'warn' }, failed: { label: 'Did not work', tone: 'stop' },
} as const;

/**
 * Upload, read, check. Files go straight from the browser to storage (a letter can be 20 MB, past what a
 * server action takes), each under its own row so storage's rule holds it to the uploader's properties.
 * Each file is then read with AI, one at a time; a file can hold several letters (a day's mail scanned
 * together), each checked and filed on its own. Nothing is filed until a person checks it.
 */
export default function LettersView({ inbox, canRead, forCase }: {
  inbox: InboxDoc[]; canRead: boolean; forCase: { id: string; kind: Kind; place: string; title: string } | null;
}) {
  const router = useRouter();
  const { run, busy } = useRun();
  const [progress, setProgress] = useState<Progress[]>([]);
  const [working, setWorking] = useState(false);
  const [aside, setAside] = useState<{ doc: InboxDoc; index: number | null; why: string } | null>(null);
  const [move, setMove] = useState<{ row: number; name: string; copy: CopyOf } | null>(null);
  const [discard, setDiscard] = useState<InboxDoc | null>(null);
  const caseQ = forCase ? `&case=${forCase.id}` : '';

  const upload = async (files: File[]) => {
    setWorking(true);
    const list: Progress[] = files.map((f) => ({ name: f.name, state: 'uploading' }));
    const show = () => setProgress([...list]);
    show();
    // The first letter read goes straight to checking (owner, Dec 14 2026: no separate click, so no
    // letter is left read and never filed); the check form then opens each next letter in turn.
    let first: string | null = null;
    try {
      const made = await startLetters(files.map((f) => ({ name: f.name, size: f.size, type: f.type })));
      if ('error' in made) { list.forEach((p) => { p.state = 'failed'; p.note = made.error; }); show(); return; }
      const sb = supabaseBrowser();
      for (let i = 0; i < files.length; i++) {
        const d = made.docs[i];
        if ('refused' in d) { list[i].state = 'failed'; list[i].note = d.refused; show(); continue; }
        const { error } = await sb.storage.from('compliance-docs').upload(d.path, files[i], { contentType: files[i].type, upsert: false });
        if (error) { list[i].state = 'failed'; list[i].note = `Not uploaded: ${error.message}`; show(); continue; }
        if (!canRead) { list[i].state = 'done'; list[i].note = 'Uploaded. Someone who may read letters with AI reads it next.'; show(); continue; }
        list[i].state = 'reading'; show();
        const r = await readLetter(d.id);
        if ('error' in r) { list[i].state = 'failed'; list[i].note = r.error; }
        else if (r.copyOf) { list[i].state = 'copy'; list[i].copy = r.copyOf; }
        else { list[i].state = 'done'; list[i].note = r.message; }
        if (!first && !('error' in r) && !r.copyOf && (r.documents ?? 0) > 0) first = d.id;
        show();
      }
    } catch (e: any) {
      list.forEach((p) => { if (p.state === 'uploading' || p.state === 'reading') { p.state = 'failed'; p.note = String(e?.message ?? e); } }); show();
    } finally {
      setWorking(false);
      // Only when every file was read: one that was refused or uploaded before has something to say here first.
      if (first && list.every((p) => p.state === 'done')) router.push(`/compliance/violations/letters/${first}?n=0${caseQ}`); else router.refresh();
    }
  };

  const openLetter = async (id: string) => {
    const w = window.open('', '_blank');
    const res = await letterLink(id);
    if (res.ok && w) w.location.href = res.url; else { w?.close(); await run(async () => res); }
  };

  const waiting = inbox.filter((d) => d.status === 'read');
  const unread = inbox.filter((d) => d.status === 'uploading');

  return (
    <Page template="list">
      <PageHead crumbs={[{ label: 'Violations and Section 8', href: '/compliance/violations' }, { label: 'Letters to check' }]}
        title="Letters to check"
        lede={inbox.length ? `${plural(waiting.length, 'file')} read and waiting${unread.length ? `${SEP}${unread.length} not read yet` : ''}.` : 'Nothing waiting. Upload a letter to start a case.'}
        short="Upload scanned letters from the city or the housing authority. The portal reads each one; you check what it found, then file it."
        actions={<LinkButton href={`/compliance/violations/letters/new${forCase ? `?case=${forCase.id}` : ''}`}>Enter one by hand</LinkButton>} />

      {forCase && <Alert tone="info" title={`Adding a letter to ${forCase.place}`}>{forCase.title}. The letters below are offered for this case when you file them.</Alert>}

      <Card aria-label="Upload letters">
        <CardHead title="Upload letters" sub="PDFs, or JPEG, PNG or WebP photos, up to 20 MB each and 20 at a time. A file with several letters in it is fine." />
        <CardBody>
          <div className="n-stack">
            <FileDrop label={working ? 'Uploading and reading…' : 'Drop scanned letters here'} accept="application/pdf,image/jpeg,image/png,image/webp"
              busy={working} onFiles={upload} />
            {!canRead && <p className="n-sub">You may upload letters; reading them with AI is for someone with “Read letters with AI”.</p>}
            {progress.length > 0 && <ul className="n-list">{progress.map((p, i) => (
              <li key={i}>
                <div className="n-row"><span className="n-strong">{p.name}</span>
                  <Badge tone={STATE[p.state].tone}>{STATE[p.state].label}</Badge></div>
                {p.note && <div className="n-sub">{p.note}</div>}
                {p.copy && <CopyNote copy={p.copy} forCase={forCase} caseQ={caseQ} onMove={() => setMove({ row: i, name: p.name, copy: p.copy! })} />}
              </li>))}
            </ul>}
          </div>
        </CardBody>
      </Card>

      {inbox.length === 0 ? <Empty ok title="No letters waiting">Every letter uploaded is on a case or set aside.</Empty> : inbox.map((d) => (
        <Card key={d.id} aria-label={d.file_name}>
          <CardHead title={d.file_name}
            sub={[`Uploaded ${fmtDateTime(d.created_at)}${d.uploader ? ` by ${d.uploader}` : ''}`, d.pages ? plural(d.pages, 'page') : null,
              d.status === 'read' ? plural(d.documents.length, 'letter') + ' found' : 'Not read yet'].filter(Boolean).join(SEP)}
            actions={<div className="n-row">
              <Button size="sm" variant="ghost" onClick={() => openLetter(d.id)}>Open the file</Button>
              {!d.case_id && <Button size="sm" variant="ghost" onClick={() => setDiscard(d)}>Remove</Button>}
            </div>} />
          <CardBody>
            {d.status === 'uploading' ? <div className="n-stack">
              {d.read_error && <Alert tone="warn" title="It could not be read">{d.read_error}</Alert>}
              <div className="n-row">
                {canRead && <Button busy={busy} onClick={() => run(() => readLetter(d.id))}>{d.read_error ? 'Read it again' : 'Read it'}</Button>}
                <LinkButton href={`/compliance/violations/letters/${d.id}?n=-1${caseQ}`}>Fill it in by hand</LinkButton>
              </div>
            </div> : <ul className="n-list">{d.documents.map((x, i) => <DocLine key={i} doc={d} x={x} i={i} caseQ={caseQ}
              onAside={() => setAside({ doc: d, index: i, why: setAsideType(x.doc_type) ? `${docTypeLabel(x.doc_type)}: not tracked here` : '' })} />)}</ul>}
          </CardBody>
        </Card>
      ))}

      <Footnote>Reading a letter uses the month’s AI budget; the same file uploaded twice is noticed and read once. A rental license is set aside here for the licenses and inspections tracker, built later.</Footnote>

      {move && forCase && (
        <Confirm title={`Move the letter to ${forCase.place}?`} confirmLabel="Move the letter" busy={busy} onClose={() => setMove(null)}
          onConfirm={() => run(() => moveLetter(move.copy.docId, move.copy.caseId!, forCase.id)).then(({ ok }) => {
            if (!ok) return;
            setProgress((all) => all.map((p, i) => (i === move.row ? { ...p, copy: { ...p.copy!, caseId: forCase.id, place: forCase.place } } : p)));
            setMove(null);
          })}>
          <p>{move.name} comes off the case at {move.copy.place ?? 'another address'} and goes on this one. Only the letter moves: the other case keeps its items, dates and work orders, and nothing is added to this case’s items.</p>
          <p className="n-sub">If the other case was opened by mistake, open it afterwards and delete or close it.</p>
        </Confirm>
      )}
      {aside && (
        <Dialog title="Set this letter aside" onClose={() => setAside(null)}
          footer={<div className="n-row">
            <Button variant="primary" busy={busy} disabled={!aside.why.trim()} onClick={() => run(() => setAsideLetter(aside.doc.id, aside.index, aside.why)).then(({ ok }) => { if (ok) setAside(null); })}>Set it aside</Button>
            <Button variant="ghost" onClick={() => setAside(null)}>Cancel</Button>
          </div>}>
          <Field label="Why" htmlFor="aside-why" hint="It stays in the portal with this reason, on no case.">
            <input id="aside-why" className="n-input" maxLength={300} value={aside.why} onChange={(e) => setAside({ ...aside, why: e.target.value })} />
          </Field>
        </Dialog>
      )}
      {discard && (
        <Confirm danger title={`Remove ${discard.file_name}?`} confirmLabel="Remove it" busy={busy} onClose={() => setDiscard(null)}
          onConfirm={() => run(() => discardLetter(discard.id)).then(({ ok }) => { if (ok) setDiscard(null); })}>
          <p>For an upload that went wrong: the file and what was read from it go. A letter you mean to keep but not track is set aside instead.</p>
        </Confirm>
      )}
    </Page>
  );
}

/** A file uploaded before: where the letter is, a way to it, and (when adding to another case) a way to move it here. */
function CopyNote({ copy, forCase, caseQ, onMove }: { copy: CopyOf; forCase: { id: string; kind: Kind; place: string } | null; caseQ: string; onMove: () => void }) {
  if (copy.caseId) {
    const here = copy.caseId === forCase?.id;
    const otherKind = !!forCase && !!copy.kind && copy.kind !== forCase.kind;
    return <>
      <div className="n-sub">{here ? 'This letter is on this case.' : `This letter is on the case at ${copy.place ?? 'another address'}, so it was not read again.`}
        {!here && otherKind ? ` That is a ${KIND_SHORT[copy.kind!]} case, so the letter can’t move to this ${KIND_SHORT[forCase!.kind]} one.` : ''}</div>
      <div className="n-row">
        {forCase && !here && !otherKind && <Button size="sm" onClick={onMove}>Move it to this case</Button>}
        <LinkButton size="sm" variant="ghost" href={`/compliance/violations/${copy.caseId}`}>{here ? 'Back to the case' : 'Open that case'}</LinkButton>
      </div>
    </>;
  }
  if (copy.status === 'read') return <>
    <div className="n-sub">This letter was read before and is still waiting to be checked.</div>
    <div className="n-row"><LinkButton size="sm" href={`/compliance/violations/letters/${copy.docId}?n=0${caseQ}`}>Check and file</LinkButton></div>
  </>;
  return <div className="n-sub">{copy.status === 'uploading' ? 'This file was uploaded before and has not been read yet. It is in the list below.'
    : copy.status === 'filed' ? 'This letter is on a case at a property you don’t have.' : 'This letter was uploaded before and set aside, on no case.'}</div>;
}

/**
 * One letter found in a file: what it is and where on the left, its buttons on the right, the same two
 * on every letter (owner, Dec 14 2026: they sat under one letter and beside the next, in two styles).
 */
function DocLine({ doc, x, i, caseQ, onAside }: { doc: InboxDoc; x: LetterDoc; i: number; caseQ: string; onAside: () => void }) {
  const dealt = x.filed_case_id || x.set_aside;
  const href = `/compliance/violations/letters/${doc.id}?n=${i}${caseQ}`;
  const notTracked = setAsideType(x.doc_type);
  return (
    <li>
      <div className="n-stack tight n-grow">
        <div className="n-row tight">
          <span className="n-strong">{docTypeLabel(x.doc_type)}</span>
          {x.kind && <Badge tone={x.kind === 'city' ? 'slate' : 'plum'}>{KIND_SHORT[x.kind]}</Badge>}
          {x.filed_case_id && <Badge tone="ok">Filed</Badge>}
          {x.set_aside && <Badge>Set aside</Badge>}
          {!dealt && x.unsure.length > 0 && <Badge tone="warn">{plural(x.unsure.length, 'thing')} to check</Badge>}
        </div>
        <div className="n-sub">{[x.address && `${x.address}${x.unit ? `, ${x.unit}` : ''}`, x.issuer_name, x.ref_no, x.pages && `pages ${x.pages}`, x.items.length ? plural(x.items.length, 'item') : null].filter(Boolean).join(SEP)}</div>
        {x.summary && <div>{x.summary}</div>}
        {x.set_aside && <div className="n-sub">{x.set_aside}</div>}
      </div>
      {!dealt && <div className="n-row tight end">
        <LinkButton size="sm" href={href}>{notTracked ? 'File it anyway' : 'Check and file'}</LinkButton>
        <Button size="sm" onClick={onAside}>Set it aside</Button>
      </div>}
    </li>
  );
}
