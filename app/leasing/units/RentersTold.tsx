'use client';

import { useState } from 'react';
import { confirmAgreedKnowledge, confirmKnowledge, dismissKnowledge } from '@/lib/leasing-autoreply-actions';
import { KNOWLEDGE_TOPICS, topicLabel } from '@/lib/leasing-autoreply-core';
import type { KnowledgeView, PlaceView } from '@/lib/leasing-data';
import { useRun } from '@/lib/useRun';
import { Alert, Badge, Button, Card, CardHead, DataTable, Drawer, Field, Seg, Toolbar, plural, useSticky, type Column, type Tone } from '@/components/ui';

type Show = 'waiting' | 'confirmed' | 'all';
const STATUS: Record<KnowledgeView['status'], { label: string; tone: Tone }> = {
  suggested: { label: 'To confirm', tone: 'warn' }, confirmed: { label: 'Confirmed', tone: 'ok' }, dismissed: { label: 'Set aside', tone: 'neutral' },
};
const monthWords = (m: string | null) => (m ? new Date(`${m.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const where = (k: Pick<KnowledgeView, 'street' | 'city' | 'place_id'>) => (k.place_id ? [k.street, k.city].filter(Boolean).join(', ') : 'Every building');

/*
 * What renters are told (owner, Dec 14 2026: "learn more about the properties and what is included"): what the
 * team told renters about each building (heat, parking, laundry...) and about renting with Nova (how to apply,
 * the fee), put together by the reading of the leasing inbox. Nothing here reaches a reply until a person
 * confirms it, as written or in their own words; one set aside is never said. Edit on Units confirms.
 */
export default function RentersTold({ rows, places, canEdit }: { rows: KnowledgeView[]; places: PlaceView[]; canEdit: boolean }) {
  const { run, busy } = useRun();
  // Remembered between visits, like every list's filters.
  const [show, setShow] = useSticky<Show>('leasing.units.told.show', rows.some((r) => r.status === 'suggested') ? 'waiting' : 'all');
  const [open, setOpen] = useState<KnowledgeView | 'new' | null>(null);
  const waiting = rows.filter((r) => r.status === 'suggested');
  const agreed = waiting.filter((r) => !r.conflict && r.said_count >= 2 && r.suggested).length;
  const confirmed = rows.filter((r) => r.status === 'confirmed').length;
  const list = show === 'waiting' ? waiting : show === 'confirmed' ? rows.filter((r) => r.status === 'confirmed') : rows;
  const cols: Column<KnowledgeView>[] = [
    { key: 'street', label: 'Building', sortValue: (k) => (k.place_id ? k.street ?? '' : ' '), render: (k) => <span className={k.place_id ? undefined : 'n-strong'}>{where(k)}</span> },
    { key: 'topic', label: 'About', sortValue: (k) => KNOWLEDGE_TOPICS.findIndex((t) => t.key === k.topic), render: (k) => topicLabel(k.topic) },
    { key: 'answer', label: 'What renters are told', noSort: true, render: (k) => <>
      <div>{k.answer ?? k.suggested ?? ''}</div>
      {k.conflict && k.status !== 'dismissed' && <div className="n-sub">Said differently before: {k.conflict}</div>}</> },
    { key: 'said_count', label: 'Team said it', sortValue: (k) => k.said_count, phoneHide: true, render: (k) => (k.said_count ? <>{plural(k.said_count, 'time')}<div className="n-sub">last {monthWords(k.said_last)}</div></> : <span className="n-sub">Added by hand</span>) },
    { key: 'status', label: 'Status', sortValue: (k) => ['suggested', 'confirmed', 'dismissed'].indexOf(k.status), render: (k) => <Badge tone={STATUS[k.status].tone}>{STATUS[k.status].label}</Badge> },
  ];
  return (
    <>
      <Card clip id="renters-told">
        <CardHead title="What renters are told" level={2}
          sub={rows.length ? `${plural(confirmed, 'fact')} confirmed; ${waiting.length} waiting. Replies say only what is confirmed: about every building, and about the buildings in the reply.`
            : 'Nothing yet. Read the inbox from Leasing setup › Learn from the inbox to have it suggested from what the team told renters, or add a fact yourself.'}
          actions={<>
            {canEdit && agreed > 0 && <Button size="sm" busy={busy} onClick={() => run(() => confirmAgreedKnowledge())}>{agreed === 1 ? 'Confirm the one said the same way twice or more' : `Confirm the ${agreed} said the same way twice or more`}</Button>}
            {canEdit && <Button size="sm" onClick={() => setOpen('new')}>Add a fact</Button>}
          </>} />
        {rows.length > 0 && <Toolbar>
          <Seg label="Show" value={show} onChange={setShow} items={[{ key: 'waiting', label: `To confirm (${waiting.length})` }, { key: 'confirmed', label: `Confirmed (${confirmed})` }, { key: 'all', label: 'Every fact' }]} />
        </Toolbar>}
        {rows.length > 0 && <DataTable columns={cols} rows={list} rowKey={(k) => k.id} onRowClick={canEdit ? (k) => setOpen(k) : undefined}
          defaultSort={{ key: 'street', dir: 'asc' }} stickyKey="leasing.units.told" pageSize={15} attention={(k) => k.status === 'suggested' && !!k.conflict}
          rowClass={(k) => (k.status === 'dismissed' ? 'dim' : undefined)} empty={show === 'waiting' ? 'Nothing waiting: every suggestion is confirmed or set aside.' : 'None yet.'} />}
      </Card>
      {open && <FactDrawer fact={open === 'new' ? null : open} places={places} onClose={() => setOpen(null)} />}
    </>
  );
}

function FactDrawer({ fact, places, onClose }: { fact: KnowledgeView | null; places: PlaceView[]; onClose: () => void }) {
  const { run, busy } = useRun();
  const [placeId, setPlaceId] = useState<string>(fact?.place_id ?? '');
  const [topic, setTopic] = useState<string>(fact?.topic ?? '');
  const [answer, setAnswer] = useState(fact?.answer ?? fact?.suggested ?? '');
  const done = (r: { ok: boolean }) => { if (r.ok) onClose(); };
  const save = () => run(() => confirmKnowledge({ id: fact?.id ?? null, placeId: placeId || null, topic, answer })).then(done);
  const dismiss = () => run(() => dismissKnowledge(fact!.id)).then(done);
  return (
    <Drawer title={fact ? `${topicLabel(fact.topic)}: ${where(fact)}` : 'Add a fact'} context="What renters are told" onClose={onClose}
      footer={<>
        {fact && fact.status !== 'dismissed' && <Button busy={busy} onClick={dismiss}>Set it aside</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!answer.trim() || (!fact && !topic)} onClick={save}>{fact?.status === 'confirmed' ? 'Save' : 'Confirm'}</Button>
      </>}>
      <div className="n-stack loose">
        {!fact && <div className="n-form-grid">
          <Field label="Building" htmlFor="kf-place">
            {/* Not a property filter: which building (a Rent Manager address) a new fact is about, or every building. */}
            <select id="kf-place" className="n-select" value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
              <option value="">Every building</option>
              {[...places].sort((a, b) => a.street.localeCompare(b.street)).map((p) => <option key={p.id} value={p.id}>{[p.street, p.city].filter(Boolean).join(', ')}</option>)}
            </select>
          </Field>
          <Field label="About" htmlFor="kf-topic">
            <select id="kf-topic" className="n-select" value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">Choose…</option>
              {KNOWLEDGE_TOPICS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </Field>
        </div>}
        {fact?.conflict && <Alert tone="warn" title="The team said it differently before">{fact.conflict}</Alert>}
        <Field label="What renters may be told" htmlFor="kf-answer" hint="One or two plain sentences. Replies use it as written, amounts and links included.">
          <textarea id="kf-answer" className="n-textarea" rows={3} maxLength={500} value={answer} onChange={(e) => setAnswer(e.target.value)} />
        </Field>
        {fact?.suggested && fact.answer && fact.answer !== fact.suggested && <p className="n-sub">The latest reading suggests: {fact.suggested}</p>}
        {fact && fact.evidence.length > 0 && <div className="n-stack tight">
          <div className="n-strong">What the team wrote, newest first</div>
          <ul className="n-bullets">{fact.evidence.map((e, i) => <li key={i}>{monthWords(e.month)}: {e.said}</li>)}</ul>
          {fact.said_count > fact.evidence.length && <p className="n-sub">{`And ${plural(fact.said_count - fact.evidence.length, 'more time')} since ${monthWords(fact.said_first)}.`}</p>}
        </div>}
      </div>
    </Drawer>
  );
}
