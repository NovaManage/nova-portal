'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Page, PageHead, BigChoices, PhotoField, UnitPicker, DoneMark, Button, Alert, DL, type PickUnit } from '@/components/ui';
import { t, reasonWords, OTHER_UNIT_REASONS, type Lang, type WordKey } from '@/lib/inventory-words';
import { findAppliance, findUnits, flagUnknownAppliance, placeAppliance, receiveAppliance, type StickerMatch } from '@/lib/inventory-actions';
import { newId, upload, warmUpload } from '../field-client';
import { plainError } from '@/lib/plain-error';

type Piece = StickerMatch['pieces'][number];
type Read = { serial: string | null; brand: string | null; model: string | null; photo: string | null };
type Step = 'photo' | 'last' | 'choose' | 'none' | 'box' | 'piece' | 'unit' | 'why' | 'old' | 'installed' | 'done';

export default function FindFlow({ lang, kinds, recent }: { lang: Lang; kinds: { id: string; name: string }[]; recent: PickUnit[] }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>('photo');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [read, setRead] = useState<Read>({ serial: null, brand: null, model: null, photo: null });
  const [last, setLast] = useState('');
  const [match, setMatch] = useState<StickerMatch | null>(null);
  const [piece, setPiece] = useState<Piece | null>(null);
  const [how, setHow] = useState<'install' | 'move'>('install');
  const [unit, setUnit] = useState<PickUnit | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [oldOut, setOldOut] = useState<boolean | null>(null);
  const [doneLine, setDoneLine] = useState<string | undefined>(undefined);
  const [clientId] = useState(newId);
  // Storage tickets asked for as the page opens, so a photo goes up without that wait.
  useEffect(() => { warmUpload('sticker'); warmUpload('photo'); }, []);

  const kindName = (id: string) => kinds.find((k) => k.id === id)?.name ?? '';
  const search = useCallback(async (typed: string) => {
    const r = await findUnits(typed);
    return r.ok ? r.units.map((u) => ({ id: u.id, name: u.name, where: u.address ?? u.property })) : [];
  }, []);
  const fail = (e: unknown) => setProblem(`${t(lang, 'failed')} ${plainError(String((e as any)?.message ?? e))}`);
  const finish = (line?: string) => { setDoneLine(line); setStep('done'); };

  function opened(m: StickerMatch) {
    setMatch(m);
    if (m.kind === 'found') { setPiece(m.pieces[0]); setStep('piece'); }
    else if (m.kind === 'choose') setStep('choose');
    else setStep('none');
  }

  async function sticker(photo: Blob) {
    setBusy(true); setProblem(null);
    try {
      const path = await upload('sticker', photo);
      const res = await fetch('/api/inventory/sticker', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) });
      const r = await res.json();
      if (!res.ok) throw new Error(r.error);
      setRead({ serial: r.serial, brand: r.brand, model: r.model, photo: path });
      if (!r.readable || !r.serial) { setProblem(t(lang, 'not_read')); setStep('last'); return; }
      const m = r.match ?? await findAppliance({ serial: r.serial });
      if (!m.ok) throw new Error(m.error);
      opened(m);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function byLast() {
    setBusy(true); setProblem(null);
    try {
      const m = await findAppliance({ last });
      if (!m.ok) throw new Error(m.error);
      opened(m);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function arrived(pieceId: string | null, itemId: string | null) {
    setBusy(true); setProblem(null);
    try {
      const r = await receiveAppliance({ clientId, pieceId, itemId, ...read });
      if (!r.ok) throw new Error(r.error);
      finish(r.flagged ? t(lang, 'no_box_match') : t(lang, 'status_in_stock'));
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function notInPortal() {
    setBusy(true);
    try {
      const r = await flagUnknownAppliance(read);
      if (!r.ok) throw new Error(r.error);
      finish(t(lang, 'not_in_portal_done'));
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function place(photo: Blob | null) {
    if (!piece || !unit) return;
    setBusy(true); setProblem(null);
    try {
      const path = photo ? await upload('photo', photo) : null;
      const r = await placeAppliance({ clientId, pieceId: piece.id, unitId: unit.id, how, reason, oldOut, photo: path });
      if (!r.ok) {
        if (r.code === 'reason') { setStep('why'); return; }
        throw new Error(r.error);
      }
      finish();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  if (step === 'done') return <DoneMark title={t(lang, 'saved')} line={doneLine} after={doneLine ? 4000 : 2200} onDone={() => router.push('/inventory/field')} />;

  const status = (p: Piece) => p.status === 'installed' ? t(lang, 'status_installed', { unit: p.current_unit ?? '' })
    : t(lang, `status_${p.status}` as WordKey);
  const pieceItems = (list: Piece[]) => list.map((p) => ({ key: p.id, label: `${kindName(p.item_id)}\u00a0· ${p.serial ?? ''}`, line: status(p) }));
  // The unit picked differs from the one it was set aside for: one more question (plan 3.2).
  const afterUnit = (u: PickUnit) => { setUnit(u); setStep(how === 'move' || (piece?.intended_unit && piece.intended_unit !== u.name) ? 'why' : 'old'); };

  const titles: Record<Exclude<Step, 'done'>, string> = {
    photo: t(lang, 'sticker_photo'), last: t(lang, 'type_last'), choose: t(lang, 'pick_one'), none: t(lang, 'what_now'),
    box: t(lang, 'pick_one'), piece: t(lang, 'what_now'), unit: t(lang, 'which_unit'), why: how === 'move' ? t(lang, 'why') : t(lang, 'why_other_unit'),
    old: t(lang, 'old_one_out'), installed: t(lang, 'photo_installed'),
  };
  const title = titles[step];

  return (
    <Page template="form" label={title}>
      <PageHead title={title} lede={step === 'photo' ? t(lang, 'sticker_where') : undefined}
        actions={<Button variant="ghost" onClick={() => router.push('/inventory/field')}>{t(lang, 'cancel')}</Button>} />
      {problem && <Alert tone="stop" slim title={problem} />}

      {step === 'photo' && <PhotoField label={t(lang, 'sticker_photo')} again={t(lang, 'sticker_photo')} busy={busy}
        line={busy ? t(lang, 'reading') : undefined} onPhoto={sticker} required />}

      {step === 'last' && <>
        <input className="n-input n-unitpick-input" inputMode="text" autoCapitalize="characters" maxLength={8} aria-label={title}
          value={last} onChange={(e) => setLast(e.target.value)} />
        <Button variant="primary" block busy={busy} disabled={last.replace(/\W/g, '').length < 3} onClick={byLast}>{t(lang, 'find')}</Button>
        <BigChoices label={title} items={[{ key: 'again', label: t(lang, 'photo_again') }, { key: 'none', label: t(lang, 'not_in_portal') }]}
          onPick={(k) => (k === 'again' ? setStep('photo') : setStep('none'))} />
      </>}

      {step === 'choose' && match && <BigChoices label={title} items={pieceItems(match.pieces)}
        onPick={(k) => { setPiece(match.pieces.find((p) => p.id === k) ?? null); setStep('piece'); }} />}

      {step === 'none' && <BigChoices label={title} items={[
        ...((match?.expected.length ?? 0) > 0 ? [{ key: 'box', label: t(lang, 'it_arrived'), tone: 'main' as const }] : []),
        { key: 'last', label: t(lang, 'type_last') },
        { key: 'unknown', label: t(lang, 'not_in_portal') },
      ]} onPick={(k) => (k === 'box' ? setStep('box') : k === 'last' ? setStep('last') : notInPortal())} />}

      {step === 'box' && match && <BigChoices label={title}
        items={match.expected.map((e) => ({ key: e.item_id, label: kindName(e.item_id) }))}
        onPick={(k) => arrived(null, k)} />}

      {step === 'piece' && piece && <>
        <DL items={[
          { label: t(lang, 'appliance'), value: kindName(piece.item_id) },
          { label: t(lang, 'serial'), value: piece.serial ?? '', mono: true },
          { label: t(lang, 'what_now'), value: status(piece) },
          piece.intended_unit && piece.status !== 'installed' && { label: t(lang, 'which_unit'), value: t(lang, 'planned_for', { unit: piece.intended_unit }) },
        ]} />
        <BigChoices label={title} items={[
          ...(piece.status === 'ordered' ? [{ key: 'arrived', label: t(lang, 'it_arrived') }] : []),
          ...(['ordered', 'in_stock'].includes(piece.status) ? [{ key: 'install', label: t(lang, 'i_installed'), tone: 'main' as const }] : []),
          ...(piece.status === 'installed' ? [{ key: 'move', label: t(lang, 'i_moved') }] : []),
        ]} onPick={(k) => {
          if (k === 'arrived') arrived(piece.id, null);
          else { setHow(k === 'move' ? 'move' : 'install'); setStep('unit'); }
        }} />
      </>}

      {step === 'unit' && <UnitPicker label={title} recent={recent} recentLabel={t(lang, 'recent_units')} placeholder={t(lang, 'unit_search')}
        empty={t(lang, 'no_unit_found')} onSearch={search} onPick={afterUnit} />}

      {step === 'why' && <BigChoices label={title} value={reason}
        items={OTHER_UNIT_REASONS.map((r) => ({ key: r, label: reasonWords(r, lang) }))}
        onPick={(k) => { setReason(k); setStep(how === 'move' ? 'installed' : 'old'); }} />}

      {step === 'old' && <BigChoices label={title} value={oldOut == null ? null : oldOut ? 'yes' : 'no'}
        items={[{ key: 'yes', label: t(lang, 'yes') }, { key: 'no', label: t(lang, 'no') }]}
        onPick={(k) => { setOldOut(k === 'yes'); setStep('installed'); }} />}

      {step === 'installed' && <PhotoField label={t(lang, 'photo_installed')} again={t(lang, 'photo_again')} busy={busy}
        line={busy ? t(lang, 'saving') : undefined} longSide={1280} onPhoto={place} required />}
    </Page>
  );
}
