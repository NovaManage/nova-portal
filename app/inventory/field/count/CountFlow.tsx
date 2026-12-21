'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Page, PageHead, QtyStepper, PhotoField, DoneMark, Button, Alert, Empty, Card, CardHead, CardBody } from '@/components/ui';
import { t, type Lang } from '@/lib/inventory-words';
import { findAppliance, saveCount } from '@/lib/inventory-actions';
import { upload, warmUpload } from '../field-client';
import { plainError } from '@/lib/plain-error';

type Item = { id: string; name: string; unit: string; counted: number | null };

export default function CountFlow({ lang, countId, items, seen: seenStart }: { lang: Lang; countId: string | null; items: Item[]; seen: number }) {
  const router = useRouter();
  const [at, setAt] = useState(0);
  const [n, setN] = useState(items[0]?.counted ?? 0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [seen, setSeen] = useState(seenStart);
  const [stage, setStage] = useState<'shelf' | 'appliances' | 'done'>(items.length ? 'shelf' : 'appliances');
  const [photoKey, setPhotoKey] = useState(0);
  useEffect(() => { if (countId) warmUpload('sticker'); }, [countId]);

  if (!countId) {
    return <Page template="form" label={t(lang, 'count')}>
      <PageHead title={t(lang, 'count')} actions={<Button variant="ghost" onClick={() => router.push('/inventory/field')}>{t(lang, 'home')}</Button>} />
      <Empty title={t(lang, 'no_count')} />
    </Page>;
  }
  if (stage === 'done') return <DoneMark title={t(lang, 'saved')} onDone={() => router.push('/inventory/field')} />;

  const item = items[at];
  async function next() {
    setBusy(true); setProblem(null);
    try {
      const r = await saveCount({ countId: countId!, itemId: item.id, counted: n });
      if (!r.ok) throw new Error(r.error);
      if (at + 1 < items.length) { setAt(at + 1); setN(items[at + 1].counted ?? 0); } else setStage('appliances');
    } catch (e) { setProblem(`${t(lang, 'failed')} ${plainError(String((e as any)?.message ?? e))}`); } finally { setBusy(false); }
  }

  async function sticker(photo: Blob) {
    setBusy(true); setProblem(null);
    try {
      const path = await upload('sticker', photo);
      const res = await fetch('/api/inventory/sticker', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(r.error ?? res.statusText);
      if (!r.readable || !r.serial) { setProblem(t(lang, 'not_read')); return; }
      const m = r.match ?? await findAppliance({ serial: r.serial });
      if (!m.ok) throw new Error(m.error);
      if (m.kind !== 'found') { setProblem(t(lang, 'no_box_match')); return; }
      const s = await saveCount({ countId: countId!, itemId: m.pieces[0].item_id, pieceId: m.pieces[0].id });
      if (!s.ok) throw new Error(s.error);
      setSeen((x) => x + 1);
    } catch (e) { setProblem(`${t(lang, 'failed')} ${plainError(String((e as any)?.message ?? e))}`); }
    finally { setBusy(false); setPhotoKey((k) => k + 1); }
  }

  const title = stage === 'shelf' ? t(lang, 'count_item', { item: item.name }) : t(lang, 'count_appliances');
  return (
    <Page template="form" label={title}>
      <PageHead title={title} lede={stage === 'shelf' ? t(lang, 'step_of', { n: at + 1, of: items.length }) : t(lang, 'count_seen', { n: seen })}
        actions={<Button variant="ghost" onClick={() => router.push('/inventory/field')}>{t(lang, 'home')}</Button>} />
      {problem && <Alert tone="stop" slim title={problem} />}
      {stage === 'shelf' && <>
        <QtyStepper label={title} value={n} min={0} onChange={setN} unit={item.unit === 'case' ? t(lang, 'cases') : t(lang, 'pieces')}
          less={t(lang, 'less')} more={t(lang, 'more')} />
        <Button variant="primary" block busy={busy} onClick={next}>{t(lang, 'next')}</Button>
      </>}
      {stage === 'appliances' && <>
        <PhotoField key={photoKey} label={t(lang, 'sticker_photo')} again={t(lang, 'sticker_photo')} busy={busy}
          line={busy ? t(lang, 'reading') : undefined} onPhoto={sticker} />
        <Card><CardHead title={t(lang, 'count_seen', { n: seen })} /><CardBody>
          <Button variant="primary" block onClick={() => setStage('done')}>{t(lang, 'count_done')}</Button>
        </CardBody></Card>
      </>}
    </Page>
  );
}
