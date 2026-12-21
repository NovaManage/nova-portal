'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Page, PageHead, BigChoices, QtyStepper, PhotoField, UnitPicker, DoneMark, Button, Alert, DL, type PickUnit } from '@/components/ui';
import { t, reasonWords, TAKE_REASONS, type Lang } from '@/lib/inventory-words';
import { findUnits, recordTake, type TakeInput } from '@/lib/inventory-actions';
import { newId, startUpload, warmUpload, isOffline, keepForLater } from '../field-client';
import { plainError } from '@/lib/plain-error';

type Item = { id: string; name: string; unit: string; photo: boolean };
type Step = 'way' | 'item' | 'unit' | 'property' | 'qty' | 'why' | 'photo' | 'check' | 'done';

export default function TakeFlow({ lang, items, recent, properties }: {
  lang: Lang; items: Item[]; recent: PickUnit[]; properties: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>('way');
  const [way, setWay] = useState<'take' | 'return'>('take');
  const [item, setItem] = useState<Item | null>(null);
  const [unit, setUnit] = useState<PickUnit | null>(null);
  const [property, setProperty] = useState<{ id: string; name: string } | null>(null);
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState<string | null>(null);
  const [photo, setPhoto] = useState<Blob | null>(null);
  // The photo's upload, started when it is taken; Save only waits for whatever is left of it.
  const [sending, setSending] = useState<Promise<string> | null>(null);
  const [shrinking, setShrinking] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [kept, setKept] = useState(false);
  const [clientId] = useState(newId);
  useEffect(() => { warmUpload('photo'); }, []);

  const search = useCallback(async (typed: string) => {
    const r = await findUnits(typed);
    return r.ok ? r.units.map((u) => ({ id: u.id, name: u.name, where: u.address ?? u.property })) : [];
  }, []);

  const order: Step[] = way === 'take' ? ['way', 'item', 'unit', 'qty', 'why', 'photo', 'check'] : ['way', 'item', 'unit', 'qty', 'check'];
  const at = Math.max(0, order.indexOf(step === 'property' ? 'unit' : step));
  const back = () => { setProblem(null); setStep(step === 'property' ? 'unit' : order[Math.max(0, at - 1)]); };
  const unitWord = item?.unit === 'case' ? t(lang, 'cases') : t(lang, 'pieces');
  const needPhoto = way === 'take' && !!item?.photo;

  async function save() {
    if (!item) return;
    setBusy(true); setProblem(null);
    const input: TakeInput = { clientId, kind: way, itemId: item.id, qty, unitId: unit?.id ?? null, propertyId: property?.id ?? null,
      reason: way === 'take' ? (reason ?? 'other') : 'other', note: note.trim() || null, photos: [], lang };
    try {
      // An early upload that failed is tried once more, now: the signal may be back since the photo was taken.
      if (photo) input.photos = [await (sending ?? startUpload('photo', photo)).catch(() => startUpload('photo', photo))];
      const r = await recordTake(input);
      if (r.ok) { setStep('done'); return; }
      if (r.code === 'on_hand') setProblem(t(lang, 'only_on_hand', { n: r.n ?? 0 }));
      else if (r.code === 'took') setProblem(t(lang, 'only_took', { n: r.n ?? 0 }));
      else if (r.code === 'photo') { setProblem(t(lang, 'photo_needed')); setStep('photo'); }
      else setProblem(`${t(lang, 'failed')} ${plainError(r.error)}`);
    } catch (e) {
      if (isOffline(e)) { await keepForLater(input, input.photos.length ? null : photo); setKept(true); setStep('done'); }
      else setProblem(`${t(lang, 'failed')} ${plainError(String((e as any)?.message ?? e))}`);
    } finally { setBusy(false); }
  }

  if (step === 'done') {
    return <DoneMark title={t(lang, 'saved')} line={kept ? t(lang, 'waiting_signal') : undefined} after={kept ? 4000 : 2200}
      onDone={() => router.push('/inventory/field')} />;
  }

  const title = step === 'way' ? t(lang, 'take_or_back') : step === 'item' ? t(lang, way === 'take' ? 'which_item' : 'which_item_back')
    : step === 'unit' ? t(lang, 'which_unit') : step === 'property' ? t(lang, 'common_area') : step === 'qty' ? t(lang, 'how_many')
    : step === 'why' ? t(lang, 'why') : step === 'photo' ? t(lang, 'photo') : t(lang, 'check');

  return (
    <Page template="form" label={title}>
      <PageHead title={title} lede={t(lang, 'step_of', { n: at + 1, of: order.length })}
        actions={<Button variant="ghost" onClick={step === 'way' ? () => router.push('/inventory/field') : back}>
          {step === 'way' ? t(lang, 'cancel') : t(lang, 'back')}</Button>} />
      {problem && <Alert tone="stop" slim title={problem} />}

      {step === 'way' && <BigChoices label={title} value={null}
        items={[{ key: 'take', label: t(lang, 'i_took'), tone: 'main' }, { key: 'return', label: t(lang, 'i_brought') }]}
        onPick={(k) => { setWay(k as 'take' | 'return'); setStep('item'); }} />}

      {step === 'item' && <BigChoices label={title} value={item?.id ?? null} items={items.map((i) => ({ key: i.id, label: i.name }))}
        onPick={(k) => { setItem(items.find((i) => i.id === k) ?? null); setStep('unit'); }} />}

      {step === 'unit' && <>
        <UnitPicker label={title} recent={recent} recentLabel={t(lang, 'recent_units')} placeholder={t(lang, 'unit_search')}
          empty={t(lang, 'no_unit_found')} onSearch={search}
          onPick={(u) => { setUnit(u); setProperty(null); setStep('qty'); }} />
        <BigChoices label={t(lang, 'common_area')} items={[{ key: 'common', label: t(lang, 'common_area') }]} onPick={() => setStep('property')} />
      </>}

      {step === 'property' && <BigChoices label={title} items={properties.map((p) => ({ key: p.id, label: p.name }))}
        onPick={(k) => { setProperty(properties.find((p) => p.id === k) ?? null); setUnit(null); setStep('qty'); }} />}

      {step === 'qty' && <>
        <QtyStepper label={title} value={qty} onChange={setQty} unit={unitWord} less={t(lang, 'less')} more={t(lang, 'more')} />
        <Button variant="primary" block onClick={() => setStep(way === 'take' ? 'why' : 'check')}>{t(lang, 'next')}</Button>
      </>}

      {step === 'why' && <BigChoices label={title} value={reason} items={TAKE_REASONS.map((r) => ({ key: r, label: reasonWords(r, lang) }))}
        onPick={(k) => { setReason(k); setStep('photo'); }} />}

      {step === 'photo' && <>
        <PhotoField label={t(lang, 'photo')} again={t(lang, 'photo_again')} line={t(lang, 'photo_line')} required={needPhoto}
          longSide={1280} onPicking={() => setShrinking(true)}
          onPhoto={(b) => { setPhoto(b); setSending(startUpload('photo', b)); setShrinking(false); setProblem(null); }} />
        <label className="n-field">
          <span className="n-label">{t(lang, 'note')}</span>
          <textarea className="n-input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <Button variant="primary" block disabled={shrinking || (needPhoto && !photo)} onClick={() => setStep('check')}>{t(lang, 'next')}</Button>
      </>}

      {step === 'check' && item && <>
        <DL items={[
          { label: way === 'take' ? t(lang, 'i_took') : t(lang, 'i_brought'), value: `${qty} ${unitWord}\u00a0· ${item.name}` },
          { label: t(lang, 'which_unit'), value: unit ? unit.name : `${t(lang, 'common_area')}\u00a0· ${property?.name ?? ''}` },
          way === 'take' && { label: t(lang, 'why'), value: reasonWords(reason, lang) },
        ]} />
        <Button variant="primary" block busy={busy} onClick={save}>{busy ? t(lang, 'saving') : t(lang, 'save')}</Button>
      </>}
    </Page>
  );
}
